import "server-only";

import { readFile, stat } from "node:fs/promises";

import type { AgentMessage } from "@paribelle/pi-agent";
import type { VideoContent } from "@paribelle/pi-ai";

import { runFfmpeg } from "@/lib/reels/ffmpeg";

import { getCatalog } from "../catalog";
import { generateContent, HELPER_MODEL } from "../gemini";
import { mediaFolder, mediaPath, MediaError, videoFile } from "./files";
import { resolveRef } from "./refs";
import { makeWatchCopy, stillsAt } from "./render";

/**
 * What the model watches and listens to. Video blocks in the transcript carry only a
 * ref; the bytes are made here when a turn needs them (small watch copies, kept in
 * cache/) and are never stored with the chat.
 *
 *   asset:<id>[#<from>-<to>]      a clip or sound in Seelie's media, or a stretch of it
 *   video:<id>@<v>[#<from>-<to>]  a library version
 *   song:<id>[#<from>-<to>]       a library song's stretch
 */

export const WATCH_MAX_SECONDS = 120;
/** Videos sent with each turn: the latest few, within a budget the request can carry. */
const KEEP_WATCHING = 3;
const BUDGET_BYTES = 14 * 1024 * 1024;

export const WATCH_REF = /^(asset:\d{1,9}|video:\d{1,9}@\d{1,5}|song:\d{1,9})(?:#(\d{1,5}(?:\.\d{1,3})?)-(\d{1,5}(?:\.\d{1,3})?))?$/;

/** The watch copy (or listening copy) of a ref, as a block the model can take. */
export async function watchBlock(ref: string): Promise<VideoContent> {
  const m = WATCH_REF.exec(ref.trim());
  if (!m) throw new MediaError(`"${ref}" can't be watched: use asset:<id>, video:<id>@<version> or song:<id>, optionally #<from>-<to> in seconds.`);
  const [, base, fromText, toText] = m;
  const from = fromText ? Number(fromText) : 0;
  const to = toText ? Number(toText) : null;
  if (to !== null && to <= from) throw new MediaError(`${ref}: the stretch ends before it starts.`);

  const cache = await mediaFolder("cache");
  const media = await resolveRef(base, { chatImages: async () => [], workDir: cache });
  if (media.kind !== "video" && media.kind !== "audio") throw new MediaError(`${base} is ${media.kind === "image" ? "an image: look at it with video_assets info" : media.kind === "document" ? "a PDF: read it with pdf_read" : "subtitles"}, not something to watch.`);
  const length = Math.min(WATCH_MAX_SECONDS, (to ?? media.duration ?? WATCH_MAX_SECONDS) - from);
  if (media.duration && from >= media.duration) throw new MediaError(`${base} is ${media.duration} s long; ${from} s is past its end.`);

  const key = ref.trim().replace(/[^A-Za-z0-9]+/g, "-");
  let file: string;
  let mimeType: string;
  if (media.kind === "video") {
    mimeType = "video/mp4";
    const [, id, v] = /^video:(\d+)@(\d+)$/.exec(base) ?? [];
    if (id && !fromText) file = videoFile(Number(id), Number(v), "watch");
    else {
      file = mediaPath("cache", `watch960-${key}.mp4`);
      if (!(await exists(file))) await makeWatchCopy(media.file, file, { from, maxSeconds: length, hasAudio: media.hasAudio });
    }
  } else {
    mimeType = "audio/mpeg";
    file = mediaPath("cache", `listen-${key}.mp3`);
    if (!(await exists(file))) {
      await runFfmpeg(["-y", ...(from ? ["-ss", from.toFixed(3)] : []), "-t", length.toFixed(3), "-i", media.file, "-vn", "-ac", "1", "-c:a", "libmp3lame", "-b:a", "64k", file]);
    }
  }
  const data = await readFile(file).catch(() => {
    throw new MediaError(`${ref}'s watch copy is gone (an old draft whose files were cleared).`);
  });
  return { type: "video", data: data.toString("base64"), mimeType, ref: ref.trim() };
}

const exists = (file: string) => stat(file).then(() => true, () => false);

/** Stills a model that can't watch video sees for a clip: evenly through it (or its stretch). */
const STILLS_PER_CLIP = 6;

/** A clip as stills (JPEG, base64), for a model that sees pictures but not video. Null for a sound. */
export async function clipStills(ref: string, count = STILLS_PER_CLIP): Promise<{ at: number[]; data: string[] } | null> {
  const m = WATCH_REF.exec(ref.trim());
  if (!m) return null;
  const [, base, fromText, toText] = m;
  const media = await resolveRef(base, { chatImages: async () => [], workDir: await mediaFolder("cache") });
  if (media.kind !== "video") return null;
  const from = fromText ? Number(fromText) : 0;
  const to = Math.max(from + 0.1, toText ? Number(toText) : (media.duration ?? from + 1));
  const step = (to - from) / count;
  const at = Array.from({ length: count }, (_, i) => Math.round((from + step * (i + 0.5)) * 10) / 10);
  const frames = await stillsAt(media.file, at, 768);
  return { at, data: frames.map((f) => f.toString("base64")) };
}

/**
 * The transcript as one turn sends it: the latest few video blocks carry their bytes
 * (made from their refs when the transcript only kept the ref), older ones go empty,
 * which pi-ai turns into a line naming the ref. `cache` keeps bytes across the turns of
 * one run. A model that can't watch video (Codex) gets the latest clips as stills instead.
 */
export async function hydrateVideos(messages: AgentMessage[], cache: Map<string, string>, opts: { watch: boolean } = { watch: true }): Promise<AgentMessage[]> {
  if (!opts.watch) return clipsAsStills(messages, cache);
  const spots: { m: number; b: number }[] = [];
  messages.forEach((message, m) => {
    if (!("role" in message) || (message.role !== "user" && message.role !== "toolResult") || typeof message.content === "string") return;
    message.content.forEach((block, b) => {
      if (block.type === "video") spots.push({ m, b });
    });
  });
  if (!spots.length) return messages;

  const keep = new Map<string, string>();
  let budget = BUDGET_BYTES;
  for (const { m, b } of spots.slice(-KEEP_WATCHING).reverse()) {
    const block = (messages[m] as { content: VideoContent[] }).content[b];
    let data = block.data || (block.ref ? cache.get(block.ref) : undefined);
    if (!data && block.ref && WATCH_REF.test(block.ref)) {
      data = await watchBlock(block.ref).then(
        (v) => v.data,
        () => undefined,
      );
      if (data) cache.set(block.ref, data);
    }
    if (!data || data.length > budget) continue;
    budget -= data.length;
    keep.set(`${m}:${b}`, data);
  }

  return messages.map((message, m) => {
    if (!spots.some((s) => s.m === m)) return message;
    const content = (message as { content: { type: string }[] }).content.map((block, b) =>
      block.type === "video" ? { ...block, data: keep.get(`${m}:${b}`) ?? "" } : block,
    );
    return { ...message, content } as AgentMessage;
  });
}

/** Video blocks as stills and a line, for a model that sees pictures but not video. */
async function clipsAsStills(messages: AgentMessage[], cache: Map<string, string>): Promise<AgentMessage[]> {
  const refs: string[] = [];
  for (const message of messages) {
    if (!("role" in message) || (message.role !== "user" && message.role !== "toolResult") || typeof message.content === "string") continue;
    for (const block of message.content) if (block.type === "video" && block.ref) refs.push(block.ref);
  }
  if (!refs.length) return messages;
  const recent = new Set(refs.slice(-KEEP_WATCHING));
  const stills = new Map<string, { at: number[]; data: string[] } | null>();
  for (const ref of recent) {
    const key = `stills:${ref}`;
    const hit = cache.get(key);
    if (hit) {
      stills.set(ref, JSON.parse(hit) as { at: number[]; data: string[] });
      continue;
    }
    const made = WATCH_REF.test(ref) ? await clipStills(ref).catch(() => null) : null;
    stills.set(ref, made);
    if (made) cache.set(key, JSON.stringify(made));
  }

  return messages.map((message) => {
    if (!("role" in message) || (message.role !== "user" && message.role !== "toolResult") || typeof message.content === "string") return message;
    if (!message.content.some((b) => b.type === "video")) return message;
    const content = message.content.flatMap((block) => {
      if (block.type !== "video") return [block];
      const ref = block.ref ?? "a clip";
      if (block.mimeType.startsWith("audio/")) return [{ type: "text" as const, text: `(${ref} is a sound: you can't hear it yourself; video_watch has it listened to and described.)` }];
      const s = block.ref && recent.has(block.ref) ? stills.get(block.ref) : null;
      if (!s) return [{ type: "text" as const, text: `(${ref}: a clip. Look at it with video_watch: stills, and its motion and sound described.)` }];
      return [
        { type: "text" as const, text: `(${ref} as ${s.data.length} stills, at ${s.at.join(", ")} s. For sharper stills at chosen seconds, or its motion and sound described, use video_watch.)` },
        ...s.data.map((data) => ({ type: "image" as const, data, mimeType: "image/jpeg" })),
      ];
    });
    return { ...message, content } as AgentMessage;
  });
}

const heardCache = new Map<string, string>();

/**
 * Gemini watches and listens to a clip or sound and describes it, for a reply on a model
 * that can't (Codex): what happens, the motion and cuts, on-screen text, and the sound.
 * Null when no account serves Gemini Flash or it fails.
 */
export async function describeClip(ref: string, signal: AbortSignal): Promise<string | null> {
  const key = ref.trim();
  const hit = heardCache.get(key);
  if (hit) return hit;
  const models = (await getCatalog().catch(() => null))?.models ?? [];
  if (!models.some((m) => m.id === HELPER_MODEL)) return null;
  try {
    const clip = await watchBlock(key);
    const sound = clip.mimeType.startsWith("audio/");
    const res = await generateContent(
      HELPER_MODEL,
      {
        contents: [
          {
            role: "user",
            parts: [
              { inlineData: { mimeType: clip.mimeType, data: clip.data } },
              {
                text: sound
                  ? "Describe this sound for someone who can't hear it: speech written out word for word (Hindi in Roman letters), the music (genre, mood, tempo in BPM if you can, instruments, where it builds and peaks), effects and silences, with times as m:ss."
                  : "Describe this clip for someone who sees only a few stills of it: what happens moment by moment with times as m:ss, the people and the garments (colour, embroidery, neckline, sleeves, fit, how it moves), the camera and the cuts, on-screen text word for word, and the sound (speech written out, music mood and tempo, where it peaks). Facts only, no opinions.",
              },
            ],
          },
        ],
      },
      { signal, timeoutMs: 180_000 },
    );
    if (!res.text) return null;
    if (heardCache.size > 50) heardCache.delete(heardCache.keys().next().value!);
    heardCache.set(key, res.text);
    return res.text;
  } catch (err) {
    if (signal.aborted) throw err;
    console.warn("[seelie] Gemini describing", key, err instanceof Error ? err.message : err);
    return null;
  }
}
