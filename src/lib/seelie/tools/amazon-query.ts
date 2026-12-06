/** A query value as the model sends it: Amazon wants text, so numbers and true/false are written out. */
export type QueryValue = string | number | boolean;

/** The APIs whose calls all need marketplaceIds; the model often leaves it out. */
const NEEDS_MARKETPLACE = ["/listings/", "/catalog/", "/definitions/"];

/**
 * The path and query an amazon_api call really sends: a query the model wrote into the path
 * (…/SKU?marketplaceIds=…) is moved into the query (Amazon refused the doubled "?"), every
 * value is text, and marketplaceIds is filled in for the APIs that need it.
 */
export function amazonRequest(
  rawPath: string,
  rawQuery: Record<string, QueryValue> | undefined,
  marketplace: string,
): { path: string; query: Record<string, string> } {
  const [path, inPath] = splitPath(rawPath);
  const query: Record<string, string> = {};
  for (const [key, value] of inPath) {
    query[key] = value;
  }
  for (const [key, value] of Object.entries(rawQuery ?? {})) {
    query[key] = String(value);
  }
  const needsMarketplace = NEEDS_MARKETPLACE.some((prefix) => path.startsWith(prefix));
  if (needsMarketplace && !query.marketplaceIds) {
    query.marketplaceIds = marketplace;
  }
  return { path, query };
}

function splitPath(rawPath: string): [string, [string, string][]] {
  const mark = rawPath.indexOf("?");
  if (mark < 0) {
    return [rawPath, []];
  }
  const path = rawPath.slice(0, mark);
  const params = new URLSearchParams(rawPath.slice(mark + 1));
  return [path, [...params.entries()]];
}

const LISTING_ITEM = /^\/listings\/\d{4}-\d{2}-\d{2}\/items\/[^/]+\/([^/]+)$/;

/** The seller SKU a listings PUT writes (a whole listing, new or replaced), or null for any other call. */
export function listingPutSku(method: string, path: string): string | null {
  if (method !== "PUT") {
    return null;
  }
  const hit = LISTING_ITEM.exec(path);
  if (!hit) {
    return null;
  }
  return decodeURIComponent(hit[1]);
}
