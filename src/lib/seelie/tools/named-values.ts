import { Type, type TSchema } from "@paribelle/pi-ai";

/**
 * Named values as a list of { name, value } pairs, where a tool would take an object with
 * open keys. TypeBox's Type.Record sends such an object as `patternProperties`, which GPT
 * can't fill: it left Amazon's design details out of list_product. A list of pairs it can.
 */
export function NamedValues<T extends TSchema>(value: T, options: { description?: string; maxItems?: number } = {}) {
  const pair = Type.Object({ name: Type.String({ minLength: 1 }), value });
  return Type.Array(pair, options);
}

/** The pairs as an object, the way the tool uses them; a later pair with the same name wins. */
export function fromNamedValues<V>(pairs: { name: string; value: V }[]): Record<string, V>;
export function fromNamedValues<V>(pairs: { name: string; value: V }[] | undefined): Record<string, V> | undefined;
export function fromNamedValues<V>(pairs: { name: string; value: V }[] | undefined): Record<string, V> | undefined {
  if (pairs === undefined) {
    return undefined;
  }
  const out: Record<string, V> = {};
  for (const pair of pairs) {
    out[pair.name] = pair.value;
  }
  return out;
}

/** An object as pairs, so the model reads a stored value in the shape it writes back. */
export function toNamedValues<V>(record: Record<string, V>): { name: string; value: V }[] {
  return Object.entries(record).map(([name, value]) => ({ name, value }));
}
