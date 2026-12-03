import assert from "node:assert/strict";
import { test } from "node:test";

import { isDefinitionPath, schemaUrl, summariseDefinition } from "./amazon-definition";

const definition = {
  productType: "SALWAR_SUIT_SET",
  displayName: "Salwar Suit Set",
  requirements: "LISTING",
  schema: { link: { resource: "https://selling-partner-definitions.s3.amazonaws.com/schema/x.json?X-Amz-Signature=abc", verb: "GET" } },
};

const schema = {
  required: ["item_name", "brand", "color"],
  properties: {
    item_name: { title: "Item Name", type: "array" },
    brand: { title: "Brand Name", type: "array" },
    color: {
      title: "Colour",
      items: { properties: { value: { enum: ["red", "blue"], enumNames: ["Red", "blue"] } } },
    },
    fabric_type: { title: "Fabric Type" },
  },
  allOf: [
    { if: { required: ["parentage_level"], properties: { parentage_level: {} } }, then: { required: ["variation_theme"] } },
    { if: { required: ["parentage_level"], properties: { parentage_level: {} } }, then: { required: ["variation_theme"] } },
    { if: { properties: { is_expiration_dated_product: {} } }, then: { required: [] } },
  ],
};

test("only one product type's definition path matches, not the search", () => {
  assert.equal(isDefinitionPath("/definitions/2020-09-01/productTypes/SALWAR_SUIT_SET"), true);
  assert.equal(isDefinitionPath("/definitions/2020-09-01/productTypes/KURTA?marketplaceIds=A21TJRUUN4KGV"), true);
  assert.equal(isDefinitionPath("/definitions/2020-09-01/productTypes"), false);
  assert.equal(isDefinitionPath("/definitions/2020-09-01/productTypes?keywords=kurta"), false);
  assert.equal(isDefinitionPath("/definitions/2020-09-01/productTypes/KURTA/extra"), false);
  assert.equal(isDefinitionPath("/listings/2021-08-01/items/A1/SKU"), false);
});

test("the rules file link is found, and anything else gives null", () => {
  assert.equal(schemaUrl(definition), definition.schema.link.resource);
  assert.equal(schemaUrl({}), null);
  assert.equal(schemaUrl({ schema: { link: { resource: "http://plain.example/x" } } }), null);
  assert.equal(schemaUrl(null), null);
});

test("required fields come with their titles and allowed values", () => {
  const summary = summariseDefinition(definition, schema);
  assert.equal(summary.productType, "SALWAR_SUIT_SET");
  assert.equal(summary.displayName, "Salwar Suit Set");
  assert.equal(summary.requirements, "LISTING");
  assert.equal(summary.fields, 4);
  assert.deepEqual(summary.required, [
    { name: "item_name", title: "Item Name" },
    { name: "brand", title: "Brand Name" },
    { name: "color", title: "Colour", values: ["red (Red)", "blue"] },
  ]);
});

test("required-when rules are listed once, and empty ones are dropped", () => {
  const summary = summariseDefinition(definition, schema);
  assert.deepEqual(summary.requiredWhen, [{ when: ["parentage_level"], require: ["variation_theme"] }]);
});

test("long value lists are cut, with the rest counted", () => {
  const many = Array.from({ length: 45 }, (_, i) => `v${i}`);
  const big = { required: ["size"], properties: { size: { items: { properties: { value: { enum: many } } } } } };
  const [size] = summariseDefinition(definition, big).required;
  assert.equal(size.values?.length, 30);
  assert.equal(size.moreValues, 15);
});

test("a broken or empty rules file still gives a plain summary", () => {
  const summary = summariseDefinition(definition, "not json");
  assert.deepEqual(summary.required, []);
  assert.deepEqual(summary.requiredWhen, []);
  assert.equal(summary.fields, 0);
});
