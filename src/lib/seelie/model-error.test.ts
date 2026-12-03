import assert from "node:assert/strict";
import { test } from "node:test";

import { limitReset, plainModelError } from "./model-error";

// Errors as the live chats stored them (12-01 and 12-02).
const COOLDOWN =
  'codex API error (429): {"code":"model_cooldown","last_upstream_error":"usage_limit_reached: The usage limit has been reached","message":"All credentials for model gpt-6.1-terra are cooling down via provider codex (last error: usage_limit_reached: The usage limit has been reached)","model":"gpt-6.1-terra","provider":"codex","reset_seconds":201351,"reset_time":"55h55m50s"}';
const LIMIT =
  'codex API error (429): {"eligible_promo":null,"limit_window_minutes":10080,"message":"The usage limit has been reached","plan_type":"team","resets_at":1796394558,"resets_in_seconds":295150,"type":"usage_limit_reached"}';
const TOS =
  '{"error":{"code":403,"message":"This service has been disabled in this account for violation of Terms of Service. Please submit an appeal to continue using this product.","status":"PERMISSION_DENIED","details":[{"@type":"type.googleapis.com/google.rpc.ErrorInfo","reason":"TOS_VIOLATION","domain":"cloudcode-pa.googleapis.com"}]}}';
const TIMEOUT =
  "Request timed out. Node.js fetch timed out waiting for response headers; configure a matching undici fetch and fetchOptions.dispatcher with an Agent whose headersTimeout is at least the SDK timeout.";

// 2026-12-01 10:00 IST.
const NOW = new Date("2026-12-01T04:30:00Z");

test("the usage limit says when it opens again, from resets_at, in India time", () => {
  // resets_at 1796394558 is 2026-12-04 19:59 IST.
  assert.equal(plainModelError(LIMIT, NOW), "The Codex account has used up its limit. It opens again on Fri, 4 Dec, 7:59 pm (India time).");
});

test("the proxy's cooldown counts reset_seconds from now", () => {
  // 201351 s after 12-01 10:00 IST is 12-03 17:55 IST.
  assert.equal(plainModelError(COOLDOWN, NOW), "The Codex account has used up its limit. It opens again on Thu, 3 Dec, 5:55 pm (India time).");
});

test("resets_in_seconds counts from now when resets_at has passed", () => {
  const later = new Date(1796394558 * 1000 + 60_000);
  const reset = limitReset(LIMIT, later);
  assert.equal(reset?.getTime(), later.getTime() + 295150 * 1000);
});

test("the limit with no reset time still reads plainly", () => {
  assert.equal(plainModelError('codex API error (429): {"type":"usage_limit_reached"}', NOW), "The Codex account has used up its limit. Try again later.");
});

test("escaped JSON inside a string is read too", () => {
  const escaped = 'codex API error (429): {\\"type\\":\\"usage_limit_reached\\",\\"resets_at\\":1796394558}';
  assert.match(plainModelError(escaped, NOW), /Fri, 4 Dec, 7:59 pm/);
});

test("the disabled Google account says to connect another in Settings", () => {
  assert.equal(plainModelError(TOS, NOW), "Google has disabled the Google account Seelie uses. Connect another account in Settings.");
});

test("a timeout says to try again", () => {
  assert.equal(plainModelError(TIMEOUT, NOW), "The model took too long to answer. Please try again.");
});

test("any other error is kept as it came", () => {
  assert.equal(plainModelError("The model answered with an error.", NOW), "The model answered with an error.");
  assert.equal(plainModelError("", NOW), "");
});
