import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

import { Type } from "@paribelle/pi-ai";

import { prepareToolArgs, withClearLists, withNullableOptionals } from "../tool-args";
import { fromNamedValues, NamedValues } from "./named-values";

test("a named-values field has no open keys for GPT to miss", () => {
  const schema = Type.Object({ facts: Type.Optional(NamedValues(Type.String())) });
  const seen = JSON.stringify(withNullableOptionals(withClearLists(schema)));
  assert.equal(seen.includes("patternProperties"), false);
});

test("Amazon facts sent as pairs reach the tool as pairs, blanks kept", () => {
  const schema = Type.Object({ facts: Type.Optional(NamedValues(Type.String())) });
  const args = prepareToolArgs("t", schema, { facts: [{ name: "style", value: "Straight" }, { name: "neck", value: "" }] });
  assert.deepEqual(fromNamedValues(args.facts as { name: string; value: string }[]), { style: "Straight", neck: "" });
});

test("pairs become an object, a later name winning", () => {
  const pairs = [
    { name: "style", value: "Straight" },
    { name: "number_of_items", value: "3" },
    { name: "style", value: "A-Line" },
  ];
  assert.deepEqual(fromNamedValues(pairs), { style: "A-Line", number_of_items: "3" });
});

test("no pairs given stays not given; an empty list is an empty object", () => {
  assert.equal(fromNamedValues(undefined), undefined);
  assert.deepEqual(fromNamedValues([]), {});
});

test("a pair needs a name", () => {
  const schema = Type.Object({ facts: NamedValues(Type.String()) });
  assert.throws(() => prepareToolArgs("t", schema, { facts: [{ name: "", value: "x" }] }), /name/);
});

test("no Seelie tool takes an object with open keys (Type.Record)", () => {
  const dir = new URL(".", import.meta.url);
  const sources = readdirSync(dir).filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"));
  const offenders = sources.filter((file) => readFileSync(new URL(file, dir), "utf8").includes("Type.Record("));
  assert.deepEqual(offenders, []);
});
