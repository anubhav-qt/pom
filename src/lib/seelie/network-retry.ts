/** How long to wait before trying a failed GET again. */
export const NETWORK_RETRY_MS = 1_500;

function isTimeout(err: unknown): boolean {
  return err instanceof Error && err.name === "TimeoutError";
}

/**
 * Runs `send`; a GET that fails on the network ("fetch failed") is sent once more after
 * a short wait. Never a POST or DELETE (it may have been done already), a timeout
 * (it already waited long), or a request the caller stopped.
 */
export async function retryGetOnce<T>(method: string, send: () => Promise<T>, opts: { signal?: AbortSignal; waitMs?: number } = {}): Promise<T> {
  try {
    return await send();
  } catch (err) {
    if (method !== "GET") throw err;
    if (opts.signal?.aborted) throw err;
    if (isTimeout(err)) throw err;
    await new Promise((resolve) => setTimeout(resolve, opts.waitMs ?? NETWORK_RETRY_MS));
    if (opts.signal?.aborted) throw err;
    return send();
  }
}
