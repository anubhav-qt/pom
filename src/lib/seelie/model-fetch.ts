import { Agent, fetch as undiciFetch } from "undici";

import { streamSimple, type Api, type Model, type SimpleStreamOptions, type TranscriptContext } from "@paribelle/pi-ai";

/**
 * How long a model call may wait for its first byte, and between bytes.
 * Node's own fetch gives up on headers after 5 minutes, while a long reasoning
 * reply can take longer: the model SDKs' own 10-minute timeout should decide instead.
 */
export const MODEL_WAIT_MS = 15 * 60 * 1000;

/** A fetch on undici's own Agent, which waits `waitMs` for headers and for the body. */
export function fetchWaiting(waitMs: number): typeof globalThis.fetch {
  const dispatcher = new Agent({ headersTimeout: waitMs, bodyTimeout: waitMs });
  const waitingFetch = (input: Parameters<typeof undiciFetch>[0], init?: Parameters<typeof undiciFetch>[1]) => {
    return undiciFetch(input, { ...init, dispatcher });
  };
  return waitingFetch as unknown as typeof globalThis.fetch;
}

const modelFetch = fetchWaiting(MODEL_WAIT_MS);

/** The stream options with the long-waiting fetch, for every model API that takes one. */
export function withModelFetch(api: Api, options: SimpleStreamOptions | undefined): SimpleStreamOptions | undefined {
  // Google's adapter refuses a custom fetch.
  if (api === "google-generative-ai") {
    return options;
  }
  return { ...options, fetch: modelFetch };
}

/** streamSimple, but a slow model's reply isn't cut off at Node's 5-minute header limit. */
export function streamWithModelFetch(model: Model<Api>, context: TranscriptContext, options?: SimpleStreamOptions) {
  return streamSimple(model, context, withModelFetch(model.api, options));
}
