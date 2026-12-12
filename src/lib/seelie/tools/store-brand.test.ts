import assert from "node:assert/strict";
import { test } from "node:test";

import { STORE_BRAND, withStoreBrand } from "./store-brand";

test("a product with no attributes gets the brand", () => {
  assert.deepEqual(withStoreBrand({}), { brand: STORE_BRAND });
});

test("the brand joins the other attributes, which are kept", () => {
  assert.deepEqual(withStoreBrand({ Fabric: "Cotton", Occasion: "Casual" }), {
    Fabric: "Cotton",
    Occasion: "Casual",
    brand: STORE_BRAND,
  });
});

test("another brand the model named is replaced, whatever its case", () => {
  assert.deepEqual(withStoreBrand({ Brand: "Generic", BRAND: "Anything", Fabric: "Rayon" }), {
    Fabric: "Rayon",
    brand: STORE_BRAND,
  });
});
