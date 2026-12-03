import assert from "node:assert/strict";
import { test } from "node:test";

import { retryGetOnce } from "./network-retry";

function failingThen<T>(failures: Error[], value: T) {
  let calls = 0;
  const send = async () => {
    calls += 1;
    const failure = failures[calls - 1];
    if (failure) throw failure;
    return value;
  };
  return { send, calls: () => calls };
}

const networkError = () => new TypeError("fetch failed");
const timeoutError = () => Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });

test("a GET that fails on the network is sent once more", async () => {
  const s = failingThen([networkError()], "ok");
  assert.equal(await retryGetOnce("GET", s.send, { waitMs: 1 }), "ok");
  assert.equal(s.calls(), 2);
});

test("a GET that fails twice gives the second error", async () => {
  const s = failingThen([networkError(), new TypeError("fetch failed again")], "ok");
  await assert.rejects(retryGetOnce("GET", s.send, { waitMs: 1 }), /fetch failed again/);
  assert.equal(s.calls(), 2);
});

test("a POST or DELETE is never sent twice", async () => {
  for (const method of ["POST", "DELETE"]) {
    const s = failingThen([networkError()], "ok");
    await assert.rejects(retryGetOnce(method, s.send, { waitMs: 1 }), /fetch failed/);
    assert.equal(s.calls(), 1);
  }
});

test("a timeout is not retried", async () => {
  const s = failingThen([timeoutError()], "ok");
  await assert.rejects(retryGetOnce("GET", s.send, { waitMs: 1 }), { name: "TimeoutError" });
  assert.equal(s.calls(), 1);
});

test("a request the caller stopped is not retried, even during the wait", async () => {
  const stopped = new AbortController();
  stopped.abort();
  const s = failingThen([networkError()], "ok");
  await assert.rejects(retryGetOnce("GET", s.send, { signal: stopped.signal, waitMs: 1 }));
  assert.equal(s.calls(), 1);

  const later = new AbortController();
  const t = failingThen([networkError()], "ok");
  setTimeout(() => later.abort(), 5);
  await assert.rejects(retryGetOnce("GET", t.send, { signal: later.signal, waitMs: 50 }), /fetch failed/);
  assert.equal(t.calls(), 1);
});

test("a GET that works is sent once", async () => {
  const s = failingThen([], "ok");
  assert.equal(await retryGetOnce("GET", s.send), "ok");
  assert.equal(s.calls(), 1);
});
