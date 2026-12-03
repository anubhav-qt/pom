import assert from "node:assert/strict";
import { test } from "node:test";

import { Type, validateToolArguments, type JsonObject } from "@paribelle/pi-ai";

import { prepareToolArgs, withNullableOptionals, withoutBlankOptionals } from "./tool-args";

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

test("empty text is kept where the field says empty means something", () => {
  const sent = { action: "plan", logo: "" };
  assert.deepEqual(withoutBlankOptionals(sent, schema), { action: "plan", logo: "" });
});

test("null is kept where the field takes null on purpose", () => {
  const sent = { action: "plan", parent: null };
  assert.deepEqual(withoutBlankOptionals(sent, schema), { action: "plan", parent: null });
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
  const sent = { action: "shoot", shoot: 3, liked: false, lookIds: ["hero"], box: { x: 0.1, y: 0.2, w: 0.5, h: 0.5 }, parent: null };
  const prepared = prepareToolArgs("photoshoot", schema, sent);
  const tool = { name: "photoshoot", description: "", parameters: withNullableOptionals(schema) };
  const checked = validateToolArguments(tool, { type: "toolCall", id: "1", name: "photoshoot", arguments: prepared as JsonObject });
  assert.deepEqual(checked, sent);
});
