import assert from "node:assert/strict";
import { test } from "node:test";

import { planTarget, type NamedShoot } from "./plan-into";

const brownShoot: NamedShoot = { id: 1, title: "Ivory Floral Kurta Set", chatId: "chat-a", garmentKey: "pb-001-brown" };

test("no shoot named starts a new shoot quietly", () => {
  assert.deepEqual(planTarget(undefined, null, "floral-cotton", "chat-a"), { into: null, note: null });
});

test("this garment's shoot in this chat is planned into", () => {
  const result = planTarget(1, brownShoot, "pb-001-brown", "chat-a");
  assert.equal(result.into, brownShoot);
});

test("another garment's shoot is left alone and a new shoot starts", () => {
  const result = planTarget(1, brownShoot, "floral-cotton", "chat-a");
  assert.equal(result.into, null);
  assert.match("note" in result ? String(result.note) : "", /another garment.*new shoot/);
});

test("another chat's shoot is left alone and a new shoot starts", () => {
  const result = planTarget(1, brownShoot, "pb-001-brown", "chat-b");
  assert.equal(result.into, null);
  assert.match("note" in result ? String(result.note) : "", /another chat.*new shoot/);
});

test("a shoot number that doesn't exist starts a new shoot", () => {
  const result = planTarget(99, null, "floral-cotton", "chat-a");
  assert.equal(result.into, null);
  assert.match("note" in result ? String(result.note) : "", /no shoot 99/);
});

test("an old shoot with no garment or chat saved is planned into", () => {
  const old: NamedShoot = { id: 2, title: "Old", chatId: null, garmentKey: null };
  assert.equal(planTarget(2, old, "floral-cotton", "chat-a").into, old);
});
