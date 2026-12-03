import assert from "node:assert/strict";
import { test } from "node:test";

import { editFailureText } from "./edit-failures";

test("one photo gives just its error", () => {
  const text = editFailureText([{ from: "asset:18", error: "There's no asset:18.", notes: [] }]);
  assert.equal(text, "There's no asset:18.");
});

test("several photos give one plain line each, never JSON", () => {
  const text = editFailureText([
    { from: "asset:18", error: "There's no asset:18.", notes: [] },
    { from: "asset:19", error: "There's no asset:19.", notes: [] },
  ]);
  assert.equal(text, "Every edit failed.\nasset:18: There's no asset:18.\nasset:19: There's no asset:19.");
  assert.ok(!text.includes("{"));
});

test("notes follow the error in brackets", () => {
  const text = editFailureText([{ from: "asset:3", error: "Too small.", notes: ["size: 120 KB", "crop: none"] }]);
  assert.equal(text, "Too small. (size: 120 KB; crop: none)");
});

test("a missing error or an empty list still reads plainly", () => {
  assert.equal(editFailureText([{ from: "asset:3" }]), "The edit failed.");
  assert.equal(editFailureText([]), "The edit failed.");
});
