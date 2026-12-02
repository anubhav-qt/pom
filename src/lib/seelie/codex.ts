import "server-only";

import { getCatalog } from "./catalog";
import { DEFAULT_MODEL, requireSeelieConfig } from "./config";
import { GeminiError, generateContent, HELPER_MODEL } from "./gemini";

/**
 * One-off Codex calls outside the chat loop, through CLIProxyAPI with the ChatGPT
 * sign-in (no API key): text and web search on the Responses API, and pictures on the
 * Images API (gpt-image-2). They stand in for the Gemini sub-calls when a Codex account
 * is connected, with Gemini as the backup.
 */

/** ChatGPT's image model, served to Codex sign-ins. */
export const CODEX_IMAGE_MODEL = "gpt-image-2";

/** Codex errors are caught where Gemini's are (tool errors, the image ledger). */
export class CodexError extends GeminiError {
  constructor(message: string, status: number, readonly resetAt: Date | null = null) {
    super(message, status);
    this.name = "CodexError";
  }
}

type CodexFailure = { message?: string; resets_at?: number; resets_in_seconds?: number; reset_seconds?: number };

function quotaReset(headers: Headers, error: CodexFailure | string | undefined): Date | null {
  const now = Date.now();
  const detail = typeof error === "object" ? error : undefined;
  const retryAfter = headers.get("retry-after");
  const dates = [
    Number(detail?.resets_at) * 1000,
    now + Number(detail?.resets_in_seconds ?? detail?.reset_seconds) * 1000,
  ];
  if (retryAfter) {
    const seconds = Number(retryAfter);
    dates.push(Number.isFinite(seconds) ? now + seconds * 1000 : Date.parse(retryAfter));
  }
  const reset = dates.find((at) => Number.isFinite(at) && at > now && at <= 8.64e15);
  return reset === undefined ? null : new Date(reset);
}

/** The Codex chat model for sub-calls (the daily driver, else any Codex model served), or null without a Codex account. */
export async function codexModel(): Promise<string | null> {
  const models = (await getCatalog().catch(() => null))?.models ?? [];
  const codex = models.filter((m) => m.provider === "codex");
  return (codex.find((m) => m.id === DEFAULT_MODEL) ?? codex[0])?.id ?? null;
}

async function post(path: string, body: BodyInit, headers: Record<string, string>, opts: { signal: AbortSignal; timeoutMs: number; what: string }) {
  const config = requireSeelieConfig();
  const res = await fetch(`${config.url}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${config.apiKey}`, ...headers },
    body,
    signal: AbortSignal.any([opts.signal, AbortSignal.timeout(opts.timeoutMs)]),
    cache: "no-store",
  }).catch((err: unknown) => {
    if (opts.signal.aborted) throw err;
    const timedOut = err instanceof Error && err.name === "TimeoutError";
    throw new CodexError(timedOut ? `${opts.what} took too long to answer.` : "CLIProxyAPI is unreachable.", 0);
  });
  const raw = await res.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    // Not JSON: reported below.
  }
  if (!res.ok) {
    const err = json?.error as CodexFailure | string | undefined;
    const why = (typeof err === "string" ? err : err?.message) ?? raw.slice(0, 300);
    const resetAt = res.status === 429 ? quotaReset(res.headers, err ?? undefined) : null;
    throw new CodexError(`${opts.what}: HTTP ${res.status}: ${why}`, res.status, resetAt);
  }
  if (!json) throw new CodexError(`${opts.what} gave an answer that isn't JSON.`, res.status);
  return json;
}

export interface CodexText {
  text: string;
  sources: { title: string; url: string }[];
  queries: string[];
}

type OutputItem = {
  type: string;
  action?: { query?: string; queries?: string[] };
  content?: { type: string; text?: string; annotations?: { type: string; url?: string; title?: string }[] }[];
};

/** A text answer (with web search when asked), from the daily driver unless `model` names another. */
export async function codexText(
  input: { system?: string; text: string; images?: { mimeType: string; data: string }[] },
  opts: { signal: AbortSignal; timeoutMs?: number; model?: string; effort?: "low" | "medium" | "high"; webSearch?: boolean },
): Promise<CodexText> {
  const model = opts.model ?? (await codexModel());
  if (!model) throw new CodexError("No ChatGPT (Codex) account is connected.", 0);
  const content = [
    { type: "input_text", text: input.text },
    ...(input.images ?? []).map((i) => ({ type: "input_image", image_url: `data:${i.mimeType};base64,${i.data}` })),
  ];
  const json = await post(
    "/v1/responses",
    JSON.stringify({
      model,
      stream: false,
      store: false,
      ...(input.system ? { instructions: input.system } : {}),
      input: [{ role: "user", content }],
      reasoning: { effort: opts.effort ?? "low" },
      ...(opts.webSearch ? { tools: [{ type: "web_search" }] } : {}),
    }),
    { "Content-Type": "application/json" },
    { signal: opts.signal, timeoutMs: opts.timeoutMs ?? 120_000, what: model },
  );
  const output = (json.output ?? []) as OutputItem[];
  const texts: string[] = [];
  const sources: CodexText["sources"] = [];
  const seen = new Set<string>();
  const queries: string[] = [];
  for (const item of output) {
    if (item.type === "web_search_call") queries.push(...(item.action?.queries ?? (item.action?.query ? [item.action.query] : [])));
    if (item.type !== "message") continue;
    for (const c of item.content ?? []) {
      if (c.type === "output_text" && c.text) texts.push(c.text);
      for (const a of c.annotations ?? []) {
        if (a.type !== "url_citation" || !a.url || seen.has(a.url)) continue;
        seen.add(a.url);
        sources.push({ title: a.title ?? "", url: a.url.replace(/[?&]utm_source=openai$/, "") });
      }
    }
  }
  return { text: texts.join("\n").trim(), sources, queries: [...new Set(queries)] };
}

/** gpt-image-2's sizes: portrait, landscape or square, from an aspect like "3:4". */
export function codexSize(aspect: string | undefined): string {
  const [w, h] = (aspect ?? "1:1").split(":").map(Number);
  if (!w || !h || Math.abs(w / h - 1) < 0.1) return "1024x1024";
  return w < h ? "1024x1536" : "1536x1024";
}

/**
 * One picture from gpt-image-2: from the prompt alone, or from reference pictures
 * (Images API edits, the references in the order given) and the prompt.
 */
export async function codexImage(
  input: { prompt: string; images: { mimeType: string; data: Buffer }[]; size: string },
  opts: { signal: AbortSignal; timeoutMs?: number },
): Promise<{ bytes: Buffer; mimeType: string }> {
  const what = CODEX_IMAGE_MODEL;
  const timing = { signal: opts.signal, timeoutMs: opts.timeoutMs ?? 300_000, what };
  let json: Record<string, unknown>;
  if (!input.images.length) {
    json = await post(
      "/v1/images/generations",
      JSON.stringify({ model: CODEX_IMAGE_MODEL, prompt: input.prompt, size: input.size, quality: "high", n: 1 }),
      { "Content-Type": "application/json" },
      timing,
    );
  } else {
    const form = new FormData();
    form.set("model", CODEX_IMAGE_MODEL);
    form.set("prompt", input.prompt);
    form.set("size", input.size);
    form.set("quality", "high");
    form.set("n", "1");
    input.images.forEach((img, i) => {
      const ext = img.mimeType === "image/png" ? "png" : img.mimeType === "image/webp" ? "webp" : "jpg";
      form.append("image[]", new Blob([new Uint8Array(img.data)], { type: img.mimeType }), `ref-${i + 1}.${ext}`);
    });
    json = await post("/v1/images/edits", form, {}, timing);
  }
  const first = (json.data as { b64_json?: string }[] | undefined)?.[0];
  if (!first?.b64_json) throw new CodexError(`${what} gave no picture.`, 200);
  return { bytes: Buffer.from(first.b64_json, "base64"), mimeType: "image/png" };
}

/** True when a connected account serves Gemini Flash (the Gemini sub-calls' model). */
async function geminiServed(): Promise<boolean> {
  const models = (await getCatalog().catch(() => null))?.models ?? [];
  return models.some((m) => m.id === HELPER_MODEL);
}

/**
 * A text sub-call (naming a chat, compacting it, a web search) on whichever account
 * answers: Codex first when one is connected, Gemini Flash as the backup (and the other
 * way round when there's no Codex). The first error is the one reported when both fail.
 */
export async function quickText(
  input: { system: string; text: string },
  opts: { signal: AbortSignal; timeoutMs?: number; webSearch?: boolean; effort?: "low" | "medium" | "high" },
): Promise<CodexText> {
  const viaCodex = async () => codexText(input, { signal: opts.signal, timeoutMs: opts.timeoutMs, webSearch: opts.webSearch, effort: opts.effort });
  const viaGemini = async () => {
    const res = await generateContent(
      HELPER_MODEL,
      {
        systemInstruction: { parts: [{ text: input.system }] },
        contents: [{ role: "user", parts: [{ text: input.text }] }],
        ...(opts.webSearch ? { tools: [{ googleSearch: {} }] } : {}),
      },
      { signal: opts.signal, timeoutMs: opts.timeoutMs },
    );
    return { text: res.text, sources: res.sources, queries: res.queries };
  };
  const [first, second] = (await codexModel()) ? [viaCodex, viaGemini] : [viaGemini, viaCodex];
  try {
    const res = await first();
    if (res.text) return res;
    throw new CodexError("No answer came back.", 200);
  } catch (err) {
    if (opts.signal.aborted) throw err;
    if (first === viaCodex && !(await geminiServed())) throw err;
    if (first === viaGemini && !(await codexModel())) throw err;
    try {
      return await second();
    } catch {
      throw err;
    }
  }
}
