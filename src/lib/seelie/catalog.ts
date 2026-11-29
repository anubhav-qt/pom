import "server-only";

import type { Api, Model, ModelThinkingLevel, ThinkingLevelMap } from "@paribelle/pi-ai";
import { getSupportedThinkingLevels } from "@paribelle/pi-ai";

import { availableModels, modelDefinitions, type ModelDefinition } from "./cliproxy";
import { AUTO_CANDIDATES, DEFAULT_MODEL, DEFAULT_THINKING, requireSeelieConfig } from "./config";

/**
 * The models Seelie can use: whatever the connected accounts serve (CLIProxyAPI's
 * /v1/models), described by CLIProxyAPI's model definitions (name, context, the
 * thinking levels each takes). Read once a minute at most.
 */

/** What the screen shows for a model. */
export type SeelieModel = {
  id: string;
  name: string;
  description: string;
  /** The channel serving it (antigravity, codex, claude, ...). */
  provider: string;
  /** The levels the thinking picker offers, weakest first. */
  thinkingLevels: ModelThinkingLevel[];
  contextWindow: number;
  images: boolean;
  /** It watches video (Gemini): drafts and attached clips go to it as video, not frames. */
  video: boolean;
};

/**
 * Auto: the picker's first choice and a new chat's default. Each reply runs on the daily
 * driver (GPT 6.1 Terra at medium thinking, through Codex) and the work that needs another
 * model goes to it by itself: pictures to the image model (gpt-image-2, Nano Banana as the
 * backup), a clip's sound and motion to Gemini when an Antigravity account is connected,
 * web search to whichever account answers. With no Codex account it runs on Gemini.
 */
export const AUTO_MODEL = "auto";

export type Catalog = {
  models: SeelieModel[];
  defaultModel: string;
  defaultThinking: ModelThinkingLevel;
  /** What Auto runs each reply on right now (null when no connected account serves a chat model). */
  auto: { model: string; name: string; thinking: ModelThinkingLevel } | null;
};

const TTL_MS = 60_000;
const THINKING_ORDER = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

type Loaded = { at: number; models: Map<string, Model<Api>>; catalog: Catalog };
let cached: Loaded | null = null;
let inflight: Promise<Loaded> | null = null;

/** The channels CLIProxyAPI keeps model definitions under (its /v1/models calls Codex's models "openai"). */
const CHANNELS = ["codex", "antigravity", "claude", "gemini"];

function apiFor(id: string, channel: string): { api: Api; path: string } {
  const lower = id.toLowerCase();
  if (lower.startsWith("gemini")) return { api: "google-generative-ai", path: "/v1beta" };
  // The Anthropic SDK appends /v1/messages itself.
  if (lower.startsWith("claude")) return { api: "anthropic-messages", path: "" };
  // Codex serves the Responses API (reasoning effort, pictures, tool calls).
  // GPT-5 and later take the Responses API whichever channel serves them.
  if (channel === "codex" || lower.includes("codex") || /^gpt-([5-9]|\d{2,})/.test(lower)) return { api: "openai-responses", path: "/v1" };
  return { api: "openai-completions", path: "/v1" };
}

/** Image generators (they answer with pictures) and models that aren't for chatting. */
function notForChat(id: string, def: ModelDefinition | undefined) {
  if (def?.supportedOutputModalities?.includes("image")) return true;
  return /(^|-)image(-|$)|^gpt-image|^codex-auto-review$/i.test(id);
}

/**
 * pi's level map from a definition. Gemini names the levels it takes, and those go on
 * the wire as `thinkingLevel`; Claude and the OpenAI models take any level as a token
 * budget or an effort. A level a model can't take is null, so the picker hides it.
 */
function thinkingMap(def: ModelDefinition | undefined): { reasoning: boolean; map?: ThinkingLevelMap } {
  const thinking = def?.thinking;
  if (!thinking) return { reasoning: false };
  const map: ThinkingLevelMap = {};
  if (thinking.levels?.length) {
    const levels = new Set(thinking.levels.map((l) => l.toLowerCase()));
    for (const level of THINKING_ORDER) {
      if (level === "off") map.off = thinking.zero_allowed ? undefined : null;
      else map[level] = levels.has(level) ? level : null;
    }
  } else {
    map.off = thinking.zero_allowed ? undefined : null;
    map.xhigh = null;
    map.max = null;
  }
  return { reasoning: true, map };
}

function titleFromId(id: string) {
  return id.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

async function load(): Promise<Loaded> {
  const config = requireSeelieConfig();
  const listed = await availableModels();
  // /v1/models says "openai" for Codex's models, whose definitions (image input, thinking
  // levels, context) are kept under "codex": every channel's definitions are read.
  const channels = [...new Set([...CHANNELS, ...listed.map((m) => m.owned_by).filter(Boolean)])];
  const definitions = new Map<string, ModelDefinition>();
  const lists = await Promise.all(channels.map((channel) => modelDefinitions(channel).catch(() => [] as ModelDefinition[])));
  for (const defs of lists) for (const def of defs) if (!definitions.has(def.id)) definitions.set(def.id, def);

  const models = new Map<string, Model<Api>>();
  const infos: SeelieModel[] = [];
  for (const { id, owned_by } of listed) {
    const def = definitions.get(id);
    const channel = owned_by === "openai" ? "codex" : owned_by;
    // Image generators answer with pictures, not the text and tool calls Seelie runs on.
    if (notForChat(id, def)) continue;
    if (models.has(id)) continue;
    const { api, path } = apiFor(id, channel);
    const { reasoning, map } = thinkingMap(def);
    // CLIProxyAPI's Codex definitions don't always list input modalities, and without
    // "image" pi swaps every picture (attachments, stills, tool results) for a placeholder
    // line: the model then says it can't see the garment. Every model on the Responses API
    // (GPT-5 and later, Codex) takes pictures, so a missing list there means yes.
    const listedInputs = def?.supportedInputModalities;
    const images = listedInputs?.length ? listedInputs.includes("image") : api === "openai-responses" || api === "anthropic-messages" || api === "google-generative-ai";
    // Only pi's Gemini converter sends video; other APIs get a placeholder line.
    const video = api === "google-generative-ai" && (def?.supportedInputModalities?.includes("video") ?? false);
    const model: Model<Api> = {
      id,
      name: def?.display_name ?? titleFromId(id),
      api,
      provider: channel,
      baseUrl: config.url + path,
      input: ["text", ...(images ? (["image"] as const) : []), ...(video ? (["video"] as const) : [])],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      reasoning,
      ...(map ? { thinkingLevelMap: map } : {}),
      contextWindow: def?.context_length ?? 128_000,
      maxTokens: def?.max_completion_tokens ?? 32_000,
    };
    models.set(id, model);
    infos.push({
      id,
      name: model.name,
      description: def?.description ?? model.name,
      provider: channel,
      thinkingLevels: getSupportedThinkingLevels(model),
      contextWindow: model.contextWindow,
      images,
      video,
    });
  }

  infos.sort((a, b) => (a.id === DEFAULT_MODEL ? -1 : b.id === DEFAULT_MODEL ? 1 : a.provider.localeCompare(b.provider) || a.name.localeCompare(b.name)));
  const pick = AUTO_CANDIDATES.find((c) => models.has(c.model)) ?? (infos[0] ? { model: infos[0].id, thinking: DEFAULT_THINKING } : null);
  const picked = pick ? models.get(pick.model) : undefined;
  const auto = pick && picked ? { model: pick.model, name: picked.name, thinking: effectiveThinking(picked, pick.thinking) } : null;
  // Auto heads the picker. It sees pictures whatever it runs on (clips go to it as stills).
  if (auto && picked) {
    infos.unshift({
      id: AUTO_MODEL,
      name: "Auto",
      description: `${auto.name} at ${auto.thinking} thinking for every reply; pictures, clips and searches go to the model made for them by themselves.`,
      provider: "auto",
      thinkingLevels: [],
      contextWindow: picked.contextWindow,
      images: true,
      video: picked.input.includes("video"),
    });
  }
  return {
    at: Date.now(),
    models,
    catalog: { models: infos, defaultModel: AUTO_MODEL, defaultThinking: auto?.thinking ?? (DEFAULT_THINKING as ModelThinkingLevel), auto },
  };
}

async function current(force = false) {
  if (!force && cached && Date.now() - cached.at < TTL_MS) return cached;
  inflight ??= load()
    .then((next) => (cached = next))
    .finally(() => (inflight = null));
  return inflight;
}

export async function getCatalog(force = false): Promise<Catalog> {
  return (await current(force)).catalog;
}

/** pi's model object for an id (for Auto, what Auto runs on now), or null when no connected account serves it. */
export async function resolveModel(id: string): Promise<Model<Api> | null> {
  if (id === AUTO_MODEL) {
    const auto = (await current()).catalog.auto ?? (await current(true)).catalog.auto;
    return auto ? resolveModel(auto.model) : null;
  }
  const state = await current();
  return state.models.get(id) ?? (await current(true)).models.get(id) ?? null;
}

/** The level a model will actually run at for the one asked for (the nearest it takes). */
export function effectiveThinking(model: Model<Api>, level: string): ModelThinkingLevel {
  const supported = getSupportedThinkingLevels(model);
  if ((supported as string[]).includes(level)) return level as ModelThinkingLevel;
  const want = THINKING_ORDER.indexOf(level as (typeof THINKING_ORDER)[number]);
  if (want < 0) return supported.at(-1) ?? "off";
  for (let i = want; i < THINKING_ORDER.length; i++) if (supported.includes(THINKING_ORDER[i])) return THINKING_ORDER[i];
  for (let i = want - 1; i >= 0; i--) if (supported.includes(THINKING_ORDER[i])) return THINKING_ORDER[i];
  return "off";
}

export function forgetCatalog() {
  cached = null;
}
