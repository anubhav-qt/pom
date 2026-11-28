import "server-only";

import { Type, type Api, type Model, type ModelThinkingLevel, type Static } from "@paribelle/pi-ai";

import { effectiveThinking, getCatalog, resolveModel } from "./catalog";
import { defineTool } from "./tools/types";
import { StringEnum } from "./tools/util";
import type { HelperState } from "./types";

/**
 * Seelie's helpers: one reply hands the parts of a request that don't need each other
 * (different questions, or the same job over several things) to up to MAX_HELPERS helpers,
 * which work at the same time, each with Seelie's tools, the thinking Seelie picks for it
 * and the same approvals, and answer back to Seelie. The engine runs them (engine.ts
 * runHelpers); this is the tool the model sees, the model a helper runs on and what
 * a helper is told.
 */

export const MAX_HELPERS = 8;
/** The most tool calls one helper may make. */
export const HELPER_MAX_CALLS = 30;
/** Helpers run on Gemini 3.8 Flash when a connected account serves it (Antigravity first); Seelie picks the thinking. */
export const HELPER_FAMILY = "gemini-3.8-flash";

const TIERS = ["minimal", "low", "medium", "high"] as const;
const ORDER = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

export const helpersParameters = Type.Object({
  jobs: Type.Array(
    Type.Object({
      title: Type.String({ minLength: 1, maxLength: 80, description: "A few words for the card, e.g. 'Stock of the Anarkali kurtis'." }),
      task: Type.String({
        minLength: 1,
        maxLength: 6000,
        description:
          "Everything the helper needs, complete on its own (it doesn't see this chat): what to find or do, the ids, SKUs, dates and filters, images as chat:N, and exactly what to report back.",
      }),
      thinking: StringEnum(TIERS, {
        description:
          "How hard it thinks, picked for this part alone: minimal or low for lookups and simple changes, medium for a few steps, high for analysis, judgement or careful writing.",
      }),
    }),
    { minItems: 1, maxItems: MAX_HELPERS },
  ),
});

export type HelperJob = Static<typeof helpersParameters>["jobs"][number];

/** The tool as the model sees it. The engine runs it; it's never in toolsFor, so helpers can't start helpers. */
export const helpersTool = defineTool({
  name: "helpers",
  label: "Helpers",
  description: [
    `Start up to ${MAX_HELPERS} helpers at once, one per part of the work that doesn't need the others' results (different questions, or the same job over several things), then put their answers together.`,
    "Each helper has your tools, the thinking you pick for it and the same approvals, sees only its task (not this chat), and answers back to you, not the user.",
  ].join(" "),
  parameters: helpersParameters,
  kind: "read",
  summary: (a) => {
    const titles = a.jobs.map((j) => j.title);
    return `${titles.length === 1 ? "1 helper" : `${titles.length} helpers at once`}: ${titles.join(", ")}`;
  },
  async execute() {
    throw new Error("Helpers run in the engine.");
  },
});

/** What the main reply is told about helpers. */
export function helpersSection() {
  return [
    "Helpers (the helpers tool): work in parallel every time the work allows it. It's how you answer fast without cutting corners.",
    `- Whenever the work splits into two or more parts that each take more than one step and don't need each other's results, hand them to helpers in one helpers call (up to ${MAX_HELPERS}), so they run at the same time, then answer from what they report. That's different questions in one request ("check stock of these, pull last week's ad results and draft a caption") and the same job over several things (compare each of these products, review each video, fix each listing). Plan the split before your first call.`,
    "- Pick each helper's thinking for its own part: minimal or low for lookups and simple changes, medium for a few steps, high for analysis, judgement or careful writing. Spend thinking where quality matters, not everywhere.",
    "- Do it yourself when it's one quick lookup, when one step needs another's result (those go in order), or when a single tool call already takes all the things at once (one call for 40 orders, not 40 helpers). Your own independent calls still go out together in one reply.",
    "- A helper sees only its task: write it complete, with the ids, SKUs, dates, filters and chat:N images it needs and exactly what to report back.",
    "- Their changes ask the user like yours; a helper doesn't wait for the others. Check what they report before you state it, and say if a helper failed or a change is waiting.",
  ].join("\n");
}

/** What a helper is told, after Seelie's own system prompt. */
export function helperSection(job: HelperJob, index: number, total: number) {
  return [
    `You are helper ${index + 1} of ${total} that Seelie started for one part of a bigger request. Your job: ${job.title}.`,
    "- Do only this job, with your tools; other helpers are doing the other parts at the same time.",
    "- Your answer goes back to Seelie, not the user: give the facts, numbers and ids it asked for, what you changed, what's waiting for approval and anything that failed. Complete, short, no greetings.",
    "- You can't ask questions. If something is unclear, make the sensible choice and say which.",
  ].join("\n");
}

/** What the main reply reads back: each helper's answer. */
export function helpersReport(states: HelperState[]) {
  return states
    .map((h, i) => {
      const how = h.status === "done" ? "" : h.status === "stopped" ? " (stopped before it finished)" : " (failed)";
      return `Helper ${i + 1}, "${h.title}"${how}:\n${h.answer?.trim() || "(no answer)"}`;
    })
    .join("\n\n");
}

/**
 * The model a helper runs on: Gemini 3.8 Flash (the variant named for the tier asked,
 * else the plain one, else the nearest tier), Antigravity's first; the reply's own model
 * when no account serves it. The tier becomes the nearest thinking level the model takes.
 */
export async function helperModel(tier: string, fallback: Model<Api>): Promise<{ model: Model<Api>; thinking: ModelThinkingLevel }> {
  // A reply on Codex keeps its helpers on Codex (the same model, at the tier's level).
  if (fallback.provider === "codex") return { model: fallback, thinking: effectiveThinking(fallback, tier) };
  const catalog = await getCatalog().catch(() => null);
  const suffix = (id: string) => (id === HELPER_FAMILY ? "" : id.slice(HELPER_FAMILY.length + 1));
  const flash = (catalog?.models ?? [])
    .filter((m) => m.id === HELPER_FAMILY || (m.id.startsWith(`${HELPER_FAMILY}-`) && (ORDER.includes(suffix(m.id)) || suffix(m.id) === "preview")))
    .sort((a, b) => Number(b.provider === "antigravity") - Number(a.provider === "antigravity"));
  const want = ORDER.indexOf(tier);
  const distance = (id: string) => (ORDER.includes(suffix(id)) ? Math.abs(ORDER.indexOf(suffix(id)) - want) : ORDER.length);
  const pick =
    flash.find((m) => suffix(m.id) === tier) ??
    flash.find((m) => !ORDER.includes(suffix(m.id))) ??
    [...flash].sort((a, b) => distance(a.id) - distance(b.id))[0];
  const model = (pick && (await resolveModel(pick.id).catch(() => null))) || fallback;
  return { model, thinking: effectiveThinking(model, tier) };
}
