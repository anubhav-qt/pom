import assert from "node:assert/strict";
import { test } from "node:test";

import { missingProductText } from "./store-lookup";

const catalogue = [
  {
    id: "p-1",
    name: "Anarkali Set",
    slug: "anarkali-floral-set-mvnes9z5",
    sku: "PB-031",
    productVariants: [{ id: "v-1", sku: "PB-031-M" }],
  },
  { id: "p-2", name: "Gopi Dress", slug: "gopi-dress-muzf9gyx", sku: null, productVariants: null },
];

test("a variant id names its product", () => {
  assert.equal(
    missingProductText("V-1", catalogue),
    "No store product V-1. That is the id of variant PB-031-M of Anarkali Set (id p-1); use the product id.",
  );
});

test("a product code names its product", () => {
  assert.equal(
    missingProductText(" pb-031 ", catalogue),
    "No store product pb-031. That is the product code of Anarkali Set (id p-1); use the product id.",
  );
});

test("a slug with another tag, or none, finds the product with that name", () => {
  const expected = "No store product anarkali-floral-set-muwfb9zz. Did you mean Anarkali Set (id p-1)?";
  assert.equal(missingProductText("anarkali-floral-set-muwfb9zz", catalogue), expected);
  assert.equal(missingProductText("gopi-dress", catalogue), "No store product gopi-dress. Did you mean Gopi Dress (id p-2)?");
  const straight = [{ id: "p-3", name: "Straight Kurta", slug: "kurta-straight-mvfbcrkz", sku: null }];
  assert.equal(missingProductText("kurta-straight", straight), "No store product kurta-straight. Did you mean Straight Kurta (id p-3)?");
});

test("nothing close says how to find it", () => {
  assert.equal(
    missingProductText("6a3f5b64-dc4d-4812-a859-7a8455d7e6c3", catalogue),
    "No store product 6a3f5b64-dc4d-4812-a859-7a8455d7e6c3. It may have been deleted; store_products with search finds a product by name or code.",
  );
  assert.equal(missingProductText("x", []), "No store product x. It may have been deleted; store_products with search finds a product by name or code.");
});
