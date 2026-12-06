import assert from "node:assert/strict";
import { test } from "node:test";

import { Type, validateToolArguments, type JsonObject } from "@paribelle/pi-ai";

import { prepareToolArgs, withClearLists, withNullableOptionals, withoutBlankOptionals } from "./tool-args";

const Box = Type.Object({ x: Type.Number(), y: Type.Number(), w: Type.Number(), h: Type.Number() });

/** A small photoshoot-like tool: required action, optional fields at the top and inside looks. */
const schema = Type.Object({
  action: Type.Union([Type.Literal("plan"), Type.Literal("shoot")]),
  shoot: Type.Optional(Type.Integer({ minimum: 1 })),
  garment: Type.Optional(Type.String()),
  title: Type.Optional(Type.String({ maxLength: 160 })),
  liked: Type.Optional(Type.Boolean()),
  lookIds: Type.Optional(Type.Array(Type.String())),
  logo: Type.Optional(Type.String({ description: "A URL; empty removes it." })),
  parent: Type.Optional(Type.Union([Type.String(), Type.Null()], { description: "null: no parent." })),
  box: Type.Optional(Box),
  looks: Type.Optional(
    Type.Array(
      Type.Object({
        id: Type.String(),
        source: Type.Optional(Type.String()),
        corrections: Type.Optional(Type.Array(Type.String())),
        anchor: Type.Optional(Type.Boolean()),
      }),
    ),
  ),
});

function nullable(field: unknown) {
  return { anyOf: [field, { type: "null" }] };
}

test("optional fields take null in the schema the model sees, required ones don't", () => {
  const seen = withNullableOptionals(schema) as unknown as { properties: Record<string, unknown> };
  assert.deepEqual(seen.properties.shoot, nullable(schema.properties.shoot));
  assert.deepEqual(seen.properties.action, schema.properties.action);
});

test("a field that already takes null is not wrapped again", () => {
  const seen = withNullableOptionals(schema) as unknown as { properties: Record<string, unknown> };
  assert.deepEqual(seen.properties.parent, schema.properties.parent);
});

test("optional fields inside list items take null too", () => {
  const seen = withNullableOptionals(schema) as unknown as {
    properties: { looks: { anyOf: [{ items: { properties: Record<string, unknown> } }] } };
  };
  const look = seen.properties.looks.anyOf[0].items.properties;
  assert.deepEqual(look.source, nullable(schema.properties.looks.items.properties.source));
  assert.deepEqual(look.id, schema.properties.looks.items.properties.id);
});

test("the tool's own schema is not changed", () => {
  const before = JSON.stringify(schema);
  withNullableOptionals(schema);
  assert.equal(JSON.stringify(schema), before);
});

test("nulls, empty text and empty lists in optional fields are dropped", () => {
  const sent = { action: "plan", shoot: null, garment: "", title: "  ", lookIds: [], liked: false };
  assert.deepEqual(withoutBlankOptionals(sent, schema), { action: "plan", liked: false });
});

test("blanks inside list items are dropped, the items kept", () => {
  const sent = { action: "plan", looks: [{ id: "hero", source: "", corrections: [], anchor: true }] };
  assert.deepEqual(withoutBlankOptionals(sent, schema), { action: "plan", looks: [{ id: "hero", anchor: true }] });
});

test("a blank never empties a field, even one that says empty or null removes it", () => {
  const sent = { action: "plan", logo: "", parent: null };
  assert.deepEqual(withoutBlankOptionals(sent, schema), { action: "plan" });
});

test("the model sees a clear list beside the fields that can be emptied", () => {
  const seen = withClearLists(schema) as unknown as { properties: Record<string, { items?: { enum?: string[] } }> };
  assert.deepEqual(seen.properties.clear.items?.enum, ["parent"]);
  assert.deepEqual(seen.properties.parent, schema.properties.parent);
});

test("an object with nothing to empty gets no clear list", () => {
  const seen = withClearLists(schema) as unknown as {
    properties: { looks: { items: { properties: Record<string, unknown> } } };
  };
  assert.equal("clear" in seen.properties.looks.items.properties, false);
});

test("clear lists go into list items too", () => {
  const changes = Type.Object({ changes: Type.Array(Type.Object({ id: Type.String(), mrp: Type.Optional(Type.Union([Type.Number(), Type.Null()])) })) });
  const seen = withClearLists(changes) as unknown as { properties: { changes: { items: { properties: Record<string, { items?: { enum?: string[] } }> } } } };
  assert.deepEqual(seen.properties.changes.items.properties.clear.items?.enum, ["mrp"]);
});

test("a tool with its own clear field keeps it as it is", () => {
  const own = Type.Object({ clear: Type.Optional(Type.Boolean()), parent: Type.Optional(Type.Union([Type.String(), Type.Null()])) });
  assert.deepEqual(withClearLists(own), own);
  assert.deepEqual(withoutBlankOptionals({ clear: true }, own), { clear: true });
});

test("a field named in clear reaches the tool as null, and clear itself doesn't", () => {
  const sent = { action: "plan", clear: ["parent"] };
  assert.deepEqual(withoutBlankOptionals(sent, schema), { action: "plan", parent: null });
});

test("clear can't empty a field that can't be emptied", () => {
  const sent = { action: "plan", clear: ["garment", "action"] };
  assert.deepEqual(withoutBlankOptionals(sent, schema), { action: "plan" });
});

test("a value given for a field wins over clearing it", () => {
  const sent = { action: "plan", parent: "kurtas", clear: ["parent"] };
  assert.deepEqual(withoutBlankOptionals(sent, schema), { action: "plan", parent: "kurtas" });
});

test("required fields are left as sent, even when blank", () => {
  const sent = { action: "plan", looks: [{ id: "" }] };
  assert.deepEqual(withoutBlankOptionals(sent, schema), sent);
});

test("fields the schema doesn't know are left alone", () => {
  const sent = { action: "plan", extra: "" };
  assert.deepEqual(withoutBlankOptionals(sent, schema), sent);
});

test("odd inputs come back as they are", () => {
  assert.equal(withoutBlankOptionals(null, schema), null);
  assert.equal(withoutBlankOptionals("plan", schema), "plan");
  assert.deepEqual(withoutBlankOptionals([1, 2], schema), [1, 2]);
});

test("the original arguments object is not changed", () => {
  const sent = { action: "plan", shoot: null, title: "" };
  withoutBlankOptionals(sent, schema);
  assert.deepEqual(sent, { action: "plan", shoot: null, title: "" });
});

test("a GPT call with null and blanks passes both checks and arrives clean", () => {
  const sent = {
    action: "plan",
    shoot: null,
    garment: "floral-kurta-set",
    title: "",
    lookIds: [],
    box: null,
    looks: [{ id: "hero", source: "", corrections: [] }],
  };
  const prepared = prepareToolArgs("photoshoot", schema, sent);
  const tool = { name: "photoshoot", description: "", parameters: withNullableOptionals(schema) };
  const checked = validateToolArguments(tool, { type: "toolCall", id: "1", name: "photoshoot", arguments: prepared as JsonObject });
  assert.deepEqual(checked, { action: "plan", garment: "floral-kurta-set", looks: [{ id: "hero" }] });
});

test("a wrong value is refused against the tool's own schema, not turned into null", () => {
  assert.throws(() => prepareToolArgs("photoshoot", schema, { action: "plan", shoot: 0 }), /shoot: must be >= 1/);
});

test("a missing required field is still refused", () => {
  assert.throws(() => prepareToolArgs("photoshoot", schema, { shoot: 2 }), /action/);
});

test("values the model really gave pass both checks unchanged", () => {
  const sent = { action: "shoot", shoot: 3, liked: false, lookIds: ["hero"], box: { x: 0.1, y: 0.2, w: 0.5, h: 0.5 }, parent: "kurtas" };
  const prepared = prepareToolArgs("photoshoot", schema, sent);
  const tool = { name: "photoshoot", description: "", parameters: withNullableOptionals(withClearLists(schema)) };
  const checked = validateToolArguments(tool, { type: "toolCall", id: "1", name: "photoshoot", arguments: prepared as JsonObject });
  assert.deepEqual(checked, sent);
});

/** store_update_products, cut down: the MRP takes null, which empties it. */
const storeChange = Type.Object({
  changes: Type.Array(
    Type.Object({
      id: Type.String(),
      status: Type.Optional(Type.String()),
      price: Type.Optional(Type.Number({ minimum: 1 })),
      mrp: Type.Optional(Type.Union([Type.Number({ minimum: 1 }), Type.Null()])),
    }),
  ),
});

function bothChecks(sent: unknown, seen: unknown) {
  const prepared = prepareToolArgs("store_update_products", storeChange, sent);
  const tool = { name: "store_update_products", description: "", parameters: seen as typeof storeChange };
  return validateToolArguments(tool, { type: "toolCall", id: "1", name: "store_update_products", arguments: prepared as JsonObject });
}

test("making a product live with every field filled in as null keeps its MRP", () => {
  const sent = { changes: [{ id: "floral-kurta-set", status: "active", price: null, mrp: null, clear: null }] };
  const checked = bothChecks(sent, withNullableOptionals(withClearLists(storeChange)));
  assert.deepEqual(checked, { changes: [{ id: "floral-kurta-set", status: "active" }] });
});

test("an MRP is still taken off when the model names it in clear", () => {
  const sent = { changes: [{ id: "floral-kurta-set", clear: ["mrp"] }] };
  assert.deepEqual(bothChecks(sent, withClearLists(storeChange)), { changes: [{ id: "floral-kurta-set", mrp: null }] });
  assert.deepEqual(bothChecks(sent, withNullableOptionals(withClearLists(storeChange))), { changes: [{ id: "floral-kurta-set", mrp: null }] });
});
