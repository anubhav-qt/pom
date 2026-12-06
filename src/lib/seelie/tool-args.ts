/**
 * GPT through Codex fills every field of a tool call, optional or not: a shoot number of 1,
 * empty text, empty lists, a 0-by-1 box. A made-up value then picks the wrong record (the
 * owner's earlier shoot) or trips a check. So for those models every optional field also takes
 * null ("not given"), and before a call is checked, null, empty text and empty lists in
 * optional fields are dropped, as if the model had left them out.
 *
 * So a blank never empties a field, for any model: a filled-in null once wiped an MRP. A field
 * that can be emptied (one whose own schema takes null) is emptied by naming it in a `clear`
 * list beside it, which the model sees and the tool never does: the tool gets null there.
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

/** Whether a model left this optional field blank: null, empty text or an empty list. */
function isBlank(value: unknown): boolean {
  if (value === null) {
    return true;
  }
  if (typeof value === "string") {
    return value.trim() === "";
  }
  if (Array.isArray(value)) {
    return value.length === 0;
  }
  return false;
}

const CLEAR = "clear";

/** The optional fields of an object schema that can be emptied: those that take null. */
function clearableFields(schema: Schema): string[] {
  if (!isSchema(schema.properties) || CLEAR in schema.properties) {
    return [];
  }
  const required = requiredOf(schema);
  const out: string[] = [];
  for (const [key, property] of Object.entries(schema.properties)) {
    if (!required.has(key) && isSchema(property) && allowsNull(property)) {
      out.push(key);
    }
  }
  return out;
}

/** The schema the model sees: a `clear` list beside the fields that can be emptied, at every depth. */
export function withClearLists<S>(schema: S): S {
  if (!isSchema(schema)) {
    return schema;
  }
  const out: Schema = { ...schema };
  if (isSchema(schema.items)) {
    out.items = withClearLists(schema.items);
  }
  if (Array.isArray(schema.anyOf)) {
    out.anyOf = schema.anyOf.map((variant) => withClearLists(variant));
  }
  if (isSchema(schema.properties)) {
    const properties: Schema = {};
    for (const [key, property] of Object.entries(schema.properties)) {
      properties[key] = withClearLists(property);
    }
    const clearable = clearableFields(schema);
    if (clearable.length > 0) {
      properties[CLEAR] = {
        type: "array",
        items: { type: "string", enum: clearable },
        description: "Fields to empty. A field left out, null or blank keeps what it has.",
      };
    }
    out.properties = properties;
  }
  return out as S;
}

/** The fields a `clear` list names that can be emptied and weren't also given a value. */
function fieldsToClear(value: Schema, clearable: string[]): string[] {
  const named = value[CLEAR];
  if (!Array.isArray(named)) {
    return [];
  }
  return clearable.filter((key) => named.includes(key) && (value[key] === undefined || isBlank(value[key])));
}

/**
 * The arguments as the tool takes them, at every depth, read against the tool's own schema (not
 * the one the model saw): blank optional fields dropped, and the fields a `clear` list names
 * set to null. Required fields are left as sent.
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
  const clearable = clearableFields(schema);
  const out: Schema = {};
  for (const [key, field] of Object.entries(value)) {
    if (key === CLEAR && clearable.length > 0) {
      continue;
    }
    const fieldSchema = schema.properties[key];
    if (!isSchema(fieldSchema)) {
      out[key] = field;
      continue;
    }
    if (!required.has(key) && isBlank(field)) {
      continue;
    }
    out[key] = withoutBlankOptionals(field, fieldSchema);
  }
  for (const key of fieldsToClear(value, clearable)) {
    out[key] = null;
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
