/**
 * GPT through Codex fills every field of a tool call, optional or not: a shoot number of 1,
 * empty text, empty lists, a 0-by-1 box. A made-up value then picks the wrong record (the
 * owner's earlier shoot) or trips a check. So for those models every optional field also takes
 * null ("not given"), and before a call is checked, null, empty text and empty lists in
 * optional fields are dropped, as if the model had left them out.
 */

import { validateToolArguments, type JsonObject, type TSchema } from "@paribelle/pi-ai";

type Schema = Record<string, unknown>;

function isSchema(value: unknown): value is Schema {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function allowsNull(schema: Schema): boolean {
  if (schema.type === "null") {
    return true;
  }
  if (Array.isArray(schema.type) && schema.type.includes("null")) {
    return true;
  }
  if (Array.isArray(schema.anyOf)) {
    return schema.anyOf.some((variant) => isSchema(variant) && allowsNull(variant));
  }
  return false;
}

function requiredOf(schema: Schema): Set<string> {
  if (Array.isArray(schema.required)) {
    return new Set(schema.required as string[]);
  }
  return new Set();
}

/** The schema the model sees: the same, with null allowed in every optional field, at every depth. */
export function withNullableOptionals<S>(schema: S): S {
  if (!isSchema(schema)) {
    return schema;
  }
  const out: Schema = { ...schema };
  if (isSchema(schema.items)) {
    out.items = withNullableOptionals(schema.items);
  }
  if (Array.isArray(schema.anyOf)) {
    out.anyOf = schema.anyOf.map((variant) => withNullableOptionals(variant));
  }
  if (isSchema(schema.properties)) {
    const required = requiredOf(schema);
    const properties: Schema = {};
    for (const [key, property] of Object.entries(schema.properties)) {
      const inner = withNullableOptionals(property);
      if (required.has(key) || !isSchema(inner) || allowsNull(inner)) {
        properties[key] = inner;
      } else {
        properties[key] = { anyOf: [inner, { type: "null" }] };
      }
    }
    out.properties = properties;
  }
  return out as S;
}

/** A field whose own description gives empty text or an empty list a meaning ("empty removes it"). */
function emptyMeansSomething(schema: Schema): boolean {
  if (typeof schema.description !== "string") {
    return false;
  }
  return /\bempty\b|\[\]/i.test(schema.description);
}

/** Whether a model left this optional field blank: null where null means nothing, empty text, an empty list. */
function isBlank(value: unknown, schema: Schema): boolean {
  if (value === null) {
    return !allowsNull(schema);
  }
  if (emptyMeansSomething(schema)) {
    return false;
  }
  if (typeof value === "string") {
    return value.trim() === "";
  }
  if (Array.isArray(value)) {
    return value.length === 0;
  }
  return false;
}

/**
 * The arguments with blank optional fields dropped, at every depth, read against the tool's own
 * schema (not the nullable one the model saw). Required fields are left as sent.
 */
export function withoutBlankOptionals(value: unknown, schema: unknown): unknown {
  if (!isSchema(schema)) {
    return value;
  }
  if (Array.isArray(value)) {
    if (!isSchema(schema.items)) {
      return value;
    }
    return value.map((item) => withoutBlankOptionals(item, schema.items));
  }
  if (!isSchema(value) || !isSchema(schema.properties)) {
    return value;
  }
  const required = requiredOf(schema);
  const out: Schema = {};
  for (const [key, field] of Object.entries(value)) {
    const fieldSchema = schema.properties[key];
    if (!isSchema(fieldSchema)) {
      out[key] = field;
      continue;
    }
    if (!required.has(key) && isBlank(field, fieldSchema)) {
      continue;
    }
    out[key] = withoutBlankOptionals(field, fieldSchema);
  }
  return out;
}

/**
 * A call's arguments as the tool takes them: blanks dropped, then checked against the tool's own
 * schema. The check runs here because the agent checks against the nullable schema the model
 * saw, which would quietly turn a wrong value (shoot 0) into null instead of refusing it.
 */
export function prepareToolArgs(name: string, schema: TSchema, args: unknown): Record<string, unknown> {
  const clean = withoutBlankOptionals(args, schema) as JsonObject;
  return validateToolArguments({ name, description: "", parameters: schema }, { type: "toolCall", id: name, name, arguments: clean });
}
