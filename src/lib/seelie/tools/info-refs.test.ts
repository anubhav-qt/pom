import assert from "node:assert/strict";
import { test } from "node:test";

import { infoRefs } from "./info-refs";

test("refs are used as given", () => {
  assert.deepEqual(infoRefs(["song:12", "asset:3"], undefined), ["song:12", "asset:3"]);
});

test("a single ref stands in when refs is missing or empty", () => {
  assert.deepEqual(infoRefs(undefined, "song:12"), ["song:12"]);
  assert.deepEqual(infoRefs([], "song:12"), ["song:12"]);
});

test("refs wins over ref when both are sent", () => {
  assert.deepEqual(infoRefs(["asset:3"], "song:12"), ["asset:3"]);
});

test("nothing, or a blank ref, gives no refs", () => {
  assert.deepEqual(infoRefs(undefined, undefined), []);
  assert.deepEqual(infoRefs([], "  "), []);
});
