/** The brand every product Seelie lists on paribelle.in is under. */
export const STORE_BRAND = "PariBelle";

/**
 * Where paribelle.in keeps a product's brand: the `brand` attribute, which the
 * admin's Shop filters > Brand field reads and writes and the shop's filters list.
 */
const BRAND_KEY = "brand";

/** A product's attributes with its brand set to PariBelle, whatever brand they named. */
export function withStoreBrand(attributes: Record<string, string>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, value] of Object.entries(attributes)) {
    if (name.toLowerCase() === BRAND_KEY) continue;
    result[name] = value;
  }
  result[BRAND_KEY] = STORE_BRAND;
  return result;
}
