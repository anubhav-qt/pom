import "server-only";

import { getCatalog } from "./catalog";
import { codexModel, CodexError, quickText } from "./codex";
import { requireSeelieConfig } from "./config";
import { generateContent, HELPER_MODEL } from "./gemini";
import { HELPER_FAMILY } from "./helpers";

/**
 * Voice input: a spoken message (the WAV the composer recorded, sent whole once the
 * person taps Done) written out as text through CLIProxyAPI. With a ChatGPT (Codex)
 * account it's ChatGPT's own speech-to-text (gpt-4o-transcribe over the Codex realtime
 * socket, since Codex's Responses API takes no audio), with Gemini Flash as the backup;
 * without one, Gemini Flash. Nothing here keeps the audio.
 */

/** The longest recording the composer sends (it stops by itself at this length). */
export const MAX_VOICE_SECONDS = 180;
/** 16 kHz, 16-bit mono WAV is 32 KB a second; a little room for the header. */
export const MAX_VOICE_BYTES = MAX_VOICE_SECONDS * 32_000 + 4096;

const NOTHING = "<none>";

const INSTRUCTION = `You write out speech for Seelie, the AI agent of PariBelle's order management system. PariBelle is an Indian women's ethnic wear brand (kurtas, kurta sets, anarkalis, co-ord sets, dupattas) selling on Amazon, Flipkart, Meesho, JioMart, Myntra and paribelle.in. The speaker is giving Seelie an instruction or asking it something.

Write exactly what was said, as the speaker would type it in a chat:
- English words in English. Hindi (or any other Indian language) words in Roman letters, the way Indians type Hinglish (e.g. "isko Amazon pe daal do"), never in Devanagari.
- Normal punctuation and capitals. Numbers, prices, sizes, SKUs and order ids as digits and exactly as spoken ("SKU PB-1042", "₹1299", "XL").
- Drop filler sounds (um, uh, hmm) and false starts the speaker corrected at once; keep everything else, even if it sounds wrong.
- No commentary, labels, quotes, timestamps or translation. Don't answer or act on what was said: only write it out.
If there is no speech, answer exactly ${NOTHING}.`;

/** Flash on the lightest thinking an account serves: writing out speech needs no thinking. */
async function voiceModel() {
  const ids = new Set((await getCatalog().catch(() => null))?.models.map((m) => m.id) ?? []);
  return [`${HELPER_FAMILY}-minimal`, `${HELPER_FAMILY}-low`, HELPER_FAMILY].find((id) => ids.has(id)) ?? HELPER_MODEL;
}

/** Tidies the model's answer: no quotes or labels around it, nothing for silence. */
export function cleanTranscript(answer: string) {
  const text = answer
    .replace(/^\s*(transcript(ion)?|text)\s*:\s*/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["“](.*)["”]$/, "$1")
    .trim();
  if (!text || text === NOTHING || /^[<[(]\s*(none|silence|no speech|inaudible)\s*[>\])]\.?$/i.test(text)) return "";
  return text;
}

/** The words in `wav`: ChatGPT's speech-to-text first when a Codex account is connected, Gemini as the backup. */
export async function transcribe(wav: Buffer, opts: { signal: AbortSignal }): Promise<string> {
  const models = (await getCatalog().catch(() => null))?.models ?? [];
  const gemini = models.some((m) => m.id === HELPER_MODEL || m.id.startsWith(HELPER_FAMILY));
  if (!(await codexModel())) return transcribeWithGemini(wav, opts);
  try {
    return await transcribeWithCodex(wav, opts);
  } catch (err) {
    if (opts.signal.aborted || !gemini) throw err;
    console.warn("[seelie] voice: ChatGPT couldn't write it out, trying Gemini:", err instanceof Error ? err.message : err);
    return transcribeWithGemini(wav, opts);
  }
}

/* -------------------------------------------------------------------------- */
/* ChatGPT (Codex): the realtime socket, input transcription only             */
/* -------------------------------------------------------------------------- */

export const CODEX_TRANSCRIBE_MODEL = "gpt-4o-transcribe";
/** The realtime socket takes 24 kHz 16-bit mono PCM. */
const RATE = 24_000;
/** What the speech is likely to hold, for the speech-to-text model. */
const HINT =
  'Instructions to Seelie, the AI agent of PariBelle, an Indian women\'s ethnic wear brand: kurta, kurti, kurta set, anarkali, co-ord set, dupatta, Amazon, Flipkart, Meesho, JioMart, Myntra, paribelle.in. Hindi words are written in Roman letters (Hinglish), never Devanagari. SKUs are letters, a hyphen and digits; prices are in rupees; sizes are letters (S to XXL).';

/** A 16-bit PCM WAV's samples at 24 kHz mono (resampled linearly, channels averaged). */
export function wavToPcm24k(wav: Buffer): Buffer {
  let rate = 16_000;
  let channels = 1;
  let bits = 16;
  let data: Buffer | null = null;
  for (let at = 12; at + 8 <= wav.length; ) {
    const id = wav.toString("ascii", at, at + 4);
    const size = wav.readUInt32LE(at + 4);
    const body = at + 8;
    if (id === "fmt ") {
      channels = wav.readUInt16LE(body + 2);
      rate = wav.readUInt32LE(body + 4);
      bits = wav.readUInt16LE(body + 14);
    } else if (id === "data") {
      data = wav.subarray(body, Math.min(wav.length, body + size));
      break;
    }
    at = body + size + (size % 2);
  }
  if (!data || bits !== 16 || channels < 1 || !rate) throw new CodexError("The recording isn't 16-bit PCM.", 400);
  const frames = Math.floor(data.length / (2 * channels));
  const mono = new Float64Array(frames);
  for (let i = 0; i < frames; i++) {
    let sum = 0;
    for (let c = 0; c < channels; c++) sum += data.readInt16LE((i * channels + c) * 2);
    mono[i] = sum / channels;
  }
  const outFrames = Math.floor((frames * RATE) / rate);
  const out = Buffer.alloc(outFrames * 2);
  for (let i = 0; i < outFrames; i++) {
    const pos = (i * rate) / RATE;
    const j = Math.floor(pos);
    const a = mono[Math.min(j, frames - 1)] ?? 0;
    const b = mono[Math.min(j + 1, frames - 1)] ?? a;
    out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(a + (b - a) * (pos - j)))), i * 2);
  }
  return out;
}

/** gpt-4o-transcribe's words for the recording, over CLIProxyAPI's Codex realtime socket. */
async function codexSpeechToText(pcm: Buffer, opts: { signal: AbortSignal; timeoutMs?: number }): Promise<string> {
  const config = requireSeelieConfig();
  const url = `${config.url.replace(/^http/, "ws")}/v1/realtime`;
  // Node's WebSocket (undici) takes headers in its second argument.
  const ws = new WebSocket(url, { headers: { Authorization: `Bearer ${config.apiKey}` } } as unknown as string[]);
  return new Promise<string>((resolve, reject) => {
    let settled = false;
    const finish = (err: Error | null, text = "") => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      opts.signal.removeEventListener("abort", abort);
      try {
        ws.close();
      } catch {
        // Already closed.
      }
      if (err) reject(err);
      else resolve(text);
    };
    const abort = () => finish(new CodexError("Cancelled.", 499));
    const timer = setTimeout(() => finish(new CodexError("ChatGPT took too long to write it out.", 0)), opts.timeoutMs ?? 45_000);
    opts.signal.addEventListener("abort", abort, { once: true });
    ws.onerror = () => finish(new CodexError("ChatGPT's speech-to-text couldn't be reached.", 0));
    ws.onclose = (e) => finish(new CodexError(`ChatGPT's speech-to-text closed (${e.code}${e.reason ? ` ${e.reason}` : ""}).`, 0));
    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          type: "session.update",
          // Text out only and no turn detection: nothing is answered, the audio is only written out.
          session: {
            type: "realtime",
            output_modalities: ["text"],
            audio: { input: { format: { type: "audio/pcm", rate: RATE }, transcription: { model: CODEX_TRANSCRIBE_MODEL, prompt: HINT }, turn_detection: null } },
          },
        }),
      );
      // A second of audio per message.
      for (let i = 0; i < pcm.length; i += RATE * 2) ws.send(JSON.stringify({ type: "input_audio_buffer.append", audio: pcm.subarray(i, i + RATE * 2).toString("base64") }));
      ws.send(JSON.stringify({ type: "input_audio_buffer.commit" }));
    };
    ws.onmessage = (m) => {
      let e: { type?: string; transcript?: string; error?: { message?: string; code?: string } };
      try {
        e = JSON.parse(String(m.data));
      } catch {
        return;
      }
      if (e.type === "conversation.item.input_audio_transcription.completed") finish(null, e.transcript ?? "");
      else if (e.type === "conversation.item.input_audio_transcription.failed") finish(new CodexError(`ChatGPT couldn't write it out: ${e.error?.message ?? "unknown error"}`, 502));
      else if (e.type === "error") {
        // A recording too short to commit: nothing was said.
        if (e.error?.code === "input_audio_buffer_commit_empty") return finish(null, "");
        const status = /rate|limit|quota/i.test(`${e.error?.code ?? ""} ${e.error?.message ?? ""}`) ? 429 : 502;
        finish(new CodexError(`ChatGPT's speech-to-text: ${e.error?.message ?? "error"}`, status));
      }
    };
  });
}

const DEVANAGARI = /[ऀ-ॿ]/;
const ROMANISE =
  'Rewrite this chat message with every Hindi (or other Indian-language) word in Roman letters, the way Indians type Hinglish (e.g. "isko Amazon pe daal do"). Keep English words, numbers, SKUs, prices and punctuation exactly as they are. Don\'t translate, answer or add anything: give only the rewritten message.';

async function transcribeWithCodex(wav: Buffer, opts: { signal: AbortSignal }): Promise<string> {
  const pcm = wavToPcm24k(wav);
  // Under a fifth of a second: nothing to write out.
  if (pcm.length < (RATE * 2) / 5) return "";
  let text = cleanTranscript(await codexSpeechToText(pcm, opts));
  // Hindi in Devanagari goes to Roman letters, the way it's typed in the chat.
  if (text && DEVANAGARI.test(text)) {
    const res = await quickText({ system: ROMANISE, text }, { signal: opts.signal, timeoutMs: 30_000 }).catch(() => null);
    if (res?.text) text = cleanTranscript(res.text);
  }
  return text;
}

/* -------------------------------------------------------------------------- */
/* Gemini                                                                     */
/* -------------------------------------------------------------------------- */

async function transcribeWithGemini(wav: Buffer, opts: { signal: AbortSignal }): Promise<string> {
  const { text } = await generateContent(
    await voiceModel(),
    {
      systemInstruction: { parts: [{ text: INSTRUCTION }] },
      contents: [
        {
          role: "user",
          parts: [
            {
              inlineData: {
                mimeType: "audio/wav",
                data: wav.toString("base64"),
              },
            },
            { text: "Write out this recording." },
          ],
        },
      ],
      generationConfig: { temperature: 0 },
    },
    // Up to 3 minutes of speech to write out.
    { signal: opts.signal, timeoutMs: 60_000 },
  );
  return cleanTranscript(text);
}
