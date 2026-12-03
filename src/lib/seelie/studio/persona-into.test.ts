import assert from "node:assert/strict";
import { test } from "node:test";

import { personaTarget } from "./persona-into";

const asha = { id: 3, name: "Asha" };

test("no persona named saves a new persona quietly", () => {
  assert.deepEqual(personaTarget(undefined, null), { into: null, note: null });
});

test("a persona that exists is saved into", () => {
  assert.deepEqual(personaTarget(3, asha), { into: asha, note: null });
});

test("a persona id that doesn't exist saves a new persona and says so", () => {
  const result = personaTarget(7, null);
  assert.equal(result.into, null);
  assert.equal(result.note, "There's no persona 7, so this is a new persona.");
});
