/**
 * Amazon's product type definition (GET /definitions/2020-09-01/productTypes/{type}) only
 * links to its rules: a JSON Schema file of several MB behind a signed S3 URL. The model
 * can't read that (the URL is long and signed, the file too big), so amazon_api fetches it
 * and hands back this short summary instead: the fields Amazon requires, the fields it
 * requires only in some cases, and the allowed values of each required field.
 */

type Json = Record<string, unknown>;

/** The most allowed values listed for one field. */
const MAX_VALUES = 30;
/** The most "required when" rules listed. */
const MAX_RULES = 40;

export interface FieldSummary {
  name: string;
  title?: string;
  values?: string[];
  moreValues?: number;
}

export interface RequiredWhen {
  when: string[];
  require: string[];
}

export interface DefinitionSummary {
  productType: string;
  displayName?: string;
  requirements?: string;
  required: FieldSummary[];
  requiredWhen: RequiredWhen[];
  fields: number;
  note: string;
}

function isJson(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function strings(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((v): v is string => typeof v === "string");
}

/** True for one product type's definition, not the product type search (a query in the path is ignored). */
export function isDefinitionPath(path: string): boolean {
  const [bare] = path.split("?");
  return /^\/definitions\/2020-09-01\/productTypes\/[^/]+$/.test(bare);
}

/** The signed URL of the rules file in a definition response, if it has one. */
export function schemaUrl(definition: unknown): string | null {
  if (!isJson(definition) || !isJson(definition.schema) || !isJson(definition.schema.link)) {
    return null;
  }
  const resource = definition.schema.link.resource;
  if (typeof resource !== "string" || !resource.startsWith("https://")) {
    return null;
  }
  return resource;
}

/** A field's allowed values: Amazon keeps them on the field's `value` item. */
function allowedValues(field: Json): string[] {
  if (!isJson(field.items) || !isJson(field.items.properties)) {
    return [];
  }
  const value = field.items.properties.value;
  if (!isJson(value)) {
    return [];
  }
  const names = strings(value.enumNames);
  const codes = strings(value.enum);
  if (names.length === codes.length && names.length > 0) {
    return codes.map((code, i) => (names[i] === code ? code : `${code} (${names[i]})`));
  }
  return codes;
}

function fieldSummary(name: string, properties: Json): FieldSummary {
  const field = properties[name];
  const out: FieldSummary = { name };
  if (!isJson(field)) {
    return out;
  }
  if (typeof field.title === "string") {
    out.title = field.title;
  }
  const values = allowedValues(field);
  if (values.length > 0) {
    out.values = values.slice(0, MAX_VALUES);
    if (values.length > MAX_VALUES) {
      out.moreValues = values.length - MAX_VALUES;
    }
  }
  return out;
}

/** The fields a condition looks at: its `properties` and `required`, at the top level. */
function conditionFields(condition: unknown): string[] {
  if (!isJson(condition)) {
    return [];
  }
  const names = new Set<string>(strings(condition.required));
  if (isJson(condition.properties)) {
    for (const name of Object.keys(condition.properties)) {
      names.add(name);
    }
  }
  return [...names];
}

function requiredWhenRules(schema: Json): RequiredWhen[] {
  const rules: RequiredWhen[] = [];
  const seen = new Set<string>();
  const allOf = Array.isArray(schema.allOf) ? schema.allOf : [];
  for (const rule of allOf) {
    if (!isJson(rule) || !isJson(rule.then)) {
      continue;
    }
    const require = strings(rule.then.required);
    if (require.length === 0) {
      continue;
    }
    const when = conditionFields(rule.if);
    const key = `${when.join(",")}=>${require.join(",")}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    rules.push({ when, require });
    if (rules.length >= MAX_RULES) {
      break;
    }
  }
  return rules;
}

/** The definition response and its rules file, as the short summary the model reads. */
export function summariseDefinition(definition: unknown, schema: unknown): DefinitionSummary {
  const def = isJson(definition) ? definition : {};
  const rules = isJson(schema) ? schema : {};
  const properties = isJson(rules.properties) ? rules.properties : {};
  const out: DefinitionSummary = {
    productType: typeof def.productType === "string" ? def.productType : "",
    required: strings(rules.required).map((name) => fieldSummary(name, properties)),
    requiredWhen: requiredWhenRules(rules),
    fields: Object.keys(properties).length,
    note: "Amazon's own rules for this product type. list_product copies one of our listings and Amazon checks it before anything is made, so missing fields come back there too.",
  };
  if (typeof def.displayName === "string") {
    out.displayName = def.displayName;
  }
  if (typeof def.requirements === "string") {
    out.requirements = def.requirements;
  }
  return out;
}
