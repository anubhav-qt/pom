import assert from "node:assert/strict";
import { test } from "node:test";

import { cropsOnly } from "./detail-refs";

const photos = [{ ref: "asset:1259" }, { ref: "asset:1270" }];

test("a whole product photo given as a detail ref is dropped", () => {
  const details = [
    { ref: "asset:1259", role: "detail" },
    { ref: "asset:1300", role: "detail" },
  ];
  assert.deepEqual(cropsOnly(details, photos), [{ ref: "asset:1300", role: "detail" }]);
});

test("real crops all stay, and none at all is fine", () => {
  assert.deepEqual(cropsOnly([{ ref: "asset:1" }, { ref: "asset:2" }], photos).length, 2);
  assert.deepEqual(cropsOnly([], photos), []);
  assert.deepEqual(cropsOnly([{ ref: "asset:1259" }], []), [{ ref: "asset:1259" }]);
});
