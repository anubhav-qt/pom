import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";

// undici 7 needs Node 20 or newer; production runs Node 24.
const NODE_MAJOR = Number(process.versions.node.split(".")[0]);
const skip = NODE_MAJOR < 20 ? "undici 7 needs Node 20+" : false;

// undici checks its timers about once a second, so each stall is longer than that.
const HEADERS_DELAY_MS = 2_000;
const BODY_DELAY_MS = 2_000;

let fetchWaiting: typeof import("./model-fetch").fetchWaiting;
let withModelFetch: typeof import("./model-fetch").withModelFetch;

let server: Server;
let base = "";

before(async () => {
  if (skip) return;
  const modelFetch = await import("./model-fetch");
  fetchWaiting = modelFetch.fetchWaiting;
  withModelFetch = modelFetch.withModelFetch;
  server = createServer((req, res) => {
    if (req.url === "/slow-headers") {
      setTimeout(() => {
        res.writeHead(200, { "content-type": "text/plain" });
        res.end("late hello");
      }, HEADERS_DELAY_MS);
      return;
    }
    if (req.url === "/slow-body") {
      res.writeHead(200, { "content-type": "text/plain" });
      res.write("first ");
      setTimeout(() => res.end("second"), BODY_DELAY_MS);
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  base = `http://127.0.0.1:${address.port}`;
});

after(() => {
  if (skip) return;
  server.closeAllConnections();
  server.close();
});

function causeCode(err: unknown): string | undefined {
  if (!(err instanceof Error)) return undefined;
  const cause = err.cause as { code?: string } | undefined;
  return cause?.code;
}

test("a short header wait gives up on a server that answers late", { skip }, async () => {
  const shortFetch = fetchWaiting(150);
  await assert.rejects(shortFetch(`${base}/slow-headers`), (err) => {
    assert.equal(causeCode(err), "UND_ERR_HEADERS_TIMEOUT");
    return true;
  });
});

test("a long header wait gets the late answer", { skip }, async () => {
  const longFetch = fetchWaiting(5_000);
  const response = await longFetch(`${base}/slow-headers`);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "late hello");
});

test("a short body wait gives up on a body that stalls", { skip }, async () => {
  const shortFetch = fetchWaiting(150);
  const response = await shortFetch(`${base}/slow-body`);
  await assert.rejects(response.text());
});

test("a long body wait reads a body that stalls", { skip }, async () => {
  const longFetch = fetchWaiting(5_000);
  const response = await longFetch(`${base}/slow-body`);
  assert.equal(await response.text(), "first second");
});

test("an abort still stops a long wait", { skip }, async () => {
  const longFetch = fetchWaiting(5_000);
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 100);
  await assert.rejects(longFetch(`${base}/slow-headers`, { signal: controller.signal }), { name: "AbortError" });
});

test("OpenAI, Anthropic and chat-completions calls get the waiting fetch", { skip }, () => {
  const options = withModelFetch("openai-responses", { maxTokens: 10 });
  assert.equal(typeof options?.fetch, "function");
  assert.equal(options?.maxTokens, 10);
  assert.equal(typeof withModelFetch("anthropic-messages", undefined)?.fetch, "function");
  assert.equal(typeof withModelFetch("openai-completions", undefined)?.fetch, "function");
});

test("Google calls keep their own fetch, since its adapter refuses another", { skip }, () => {
  const options = { maxTokens: 10 };
  assert.equal(withModelFetch("google-generative-ai", options), options);
  assert.equal(withModelFetch("google-generative-ai", undefined), undefined);
});
