import assert from "node:assert/strict";
import { test } from "node:test";

import { amazonRequest, listingPutSku } from "./amazon-query";

const IN = "A21TJRUUN4KGV";

test("listings, catalog and definitions calls get marketplaceIds when it's missing", () => {
  const listing = amazonRequest("/listings/2021-08-01/items/S/PB-1", { includedData: "summaries" }, IN);
  assert.deepEqual(listing, { path: "/listings/2021-08-01/items/S/PB-1", query: { includedData: "summaries", marketplaceIds: IN } });
  assert.equal(amazonRequest("/catalog/2022-04-01/items/B0X", undefined, IN).query.marketplaceIds, IN);
  assert.equal(amazonRequest("/definitions/2020-09-01/productTypes/KURTA", {}, IN).query.marketplaceIds, IN);
});

test("a marketplaceIds the model gave is kept", () => {
  assert.equal(amazonRequest("/listings/2021-08-01/items/S/PB-1", { marketplaceIds: "OTHER" }, IN).query.marketplaceIds, "OTHER");
});

test("other APIs are left without one", () => {
  assert.deepEqual(amazonRequest("/feeds/2021-06-30/feeds", { feedTypes: "X" }, IN).query, { feedTypes: "X" });
});

test("a query written into the path moves into the query", () => {
  const out = amazonRequest("/listings/2021-08-01/items/S/PB-1?marketplaceIds=A21TJRUUN4KGV&includedData=issues", undefined, IN);
  assert.deepEqual(out, { path: "/listings/2021-08-01/items/S/PB-1", query: { marketplaceIds: IN, includedData: "issues" } });
});

test("numbers and true/false become text, and the query wins over the path", () => {
  const out = amazonRequest("/fba/inventory/v1/summaries?details=false", { details: true, pageSize: 50 }, IN);
  assert.deepEqual(out.query, { details: "true", pageSize: "50" });
});

test("a whole-listing PUT names its SKU; anything else doesn't", () => {
  assert.equal(listingPutSku("PUT", "/listings/2021-08-01/items/S1/PB-FLORAL-SET"), "PB-FLORAL-SET");
  assert.equal(listingPutSku("PUT", "/listings/2021-08-01/items/S1/PB%2F1"), "PB/1");
  assert.equal(listingPutSku("PATCH", "/listings/2021-08-01/items/S1/PB-1"), null);
  assert.equal(listingPutSku("GET", "/listings/2021-08-01/items/S1/PB-1"), null);
  assert.equal(listingPutSku("PUT", "/feeds/2021-06-30/documents"), null);
});
