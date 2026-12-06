import assert from "node:assert/strict";
import { test } from "node:test";

import { allowedValuesFrom, FamilyError, planFamily, refusalOf, sizeCode, sizeCodesFrom, skuOf, themeFor, type Attrs, type FamilyIn, type Listing } from "./amazon-family";

const MP = "A21TJRUUN4KGV";

/** The shape of a real child listing of ours (SALWAR_SUIT_SET, size L, Crimson Red), trimmed. */
function templateAttrs(): Attrs {
  return {
    item_name: [{ language_tag: "en_IN", value: "Paribelle Anarkali Embroidery Kurta Pant with Dupatta Set", marketplace_id: MP }],
    apparel_size: [{ body_type: "regular", size: "l", size_class: "alpha", size_system: "as5", marketplace_id: MP }],
    color: [{ language_tag: "en_IN", standardized_values: ["Crimson Red"], value: "Crimson Red", marketplace_id: MP }],
    model_name: [{ language_tag: "en_IN", value: "Floral Embroidery Co-ord Set", marketplace_id: MP }],
    design_name: [{ language_tag: "en_IN", value: "Paribelle Premium Cotton Flex Floral Embroidery Coord Set", marketplace_id: MP }],
    part_number: [{ value: "AR-KUHU", marketplace_id: MP }],
    generic_keyword: [{ language_tag: "en_IN", value: "heavy embroidery", marketplace_id: MP }],
    chest: [{ unit: "inches", value: 40, marketplace_id: MP }],
    care_instructions: [{ language_tag: "en_IN", value: "Hand Wash", marketplace_id: MP }],
    item_weight: [{ unit: "kilograms", value: 0.3, marketplace_id: MP }],
    supplier_declared_has_product_identifier_exemption: [{ value: true, marketplace_id: MP }],
    manufacturer: [{ language_tag: "en_IN", value: "Paribelle", marketplace_id: MP }],
    variation_theme: [{ name: "SIZE/COLOR" }],
    parentage_level: [{ value: "child", marketplace_id: MP }],
    child_parent_sku_relationship: [{ child_relationship_type: "variation", parent_sku: "AR-KUHU-HS96", marketplace_id: MP }],
    other_product_image_locator_1: [{ media_location: "https://old/1.jpg", marketplace_id: MP }],
    fulfillment_availability: [{ fulfillment_channel_code: "DEFAULT", quantity: 5 }],
    purchasable_offer: [
      {
        currency: "INR",
        audience: "ALL",
        minimum_seller_allowed_price: [{ schedule: [{ value_with_tax: 1399 }] }],
        maximum_seller_allowed_price: [{ schedule: [{ value_with_tax: 1449 }] }],
        maximum_retail_price: [{ schedule: [{ value_with_tax: 1449 }] }],
        our_price: [{ schedule: [{ value_with_tax: 1399 }] }],
        marketplace_id: MP,
      },
    ],
  };
}

const SIZES = [
  { code: "m", name: "M" },
  { code: "l", name: "L" },
  { code: "xl", name: "XL" },
  { code: "xxl", name: "XXL" },
];

function input(over: Partial<FamilyIn> = {}): FamilyIn {
  const template: Listing = { sku: "6N-2RXO-WGWQ", productType: "SALWAR_SUIT_SET", attributes: templateAttrs() };
  return {
    code: "PB-FLORAL",
    name: "Floral Cotton Kurta Set with Malmal Dupatta",
    description: "A cotton kurta and trousers with a malmal dupatta.",
    fabric: "Cotton",
    price: 1599,
    mrp: 1899,
    colours: [
      { colour: "Dusty Pink", photos: ["asset:1"], sizes: [{ size: "M", stock: 5 }, { size: "2XL", stock: 5 }] },
      { colour: "Green", photos: ["asset:2"], sizes: [{ size: "M", stock: 3 }] },
    ],
    photoUrls: [["https://new/pink.jpg"], ["https://new/green.jpg"]],
    template,
    parent: null,
    sizeCodes: SIZES,
    brand: "PariBelle",
    marketplaceId: MP,
    ...over,
  };
}

test("a colour and size family is one parent and one child per colour and size", () => {
  const plan = planFamily(input());
  assert.deepEqual(
    plan.map((p) => p.sku),
    ["PB-FLORAL", "PB-FLORAL-DUSTY-PINK-M", "PB-FLORAL-DUSTY-PINK-2XL", "PB-FLORAL-GREEN-M"],
  );
  const [parent, pinkM, pink2xl, greenM] = plan;
  assert.equal(parent.body.attributes.parentage_level[0].value, "parent");
  assert.equal(parent.body.attributes.color, undefined, "a parent of several colours has no colour");
  assert.equal(parent.body.attributes.apparel_size, undefined);
  for (const child of [pinkM, pink2xl, greenM]) {
    assert.equal(child.body.productType, "SALWAR_SUIT_SET");
    assert.equal(child.body.attributes.child_parent_sku_relationship[0].parent_sku, "PB-FLORAL");
    assert.deepEqual(child.body.attributes.variation_theme, [{ name: "SIZE/COLOR" }]);
  }
  assert.equal(greenM.body.attributes.color[0].value, "Green");
  assert.equal(greenM.body.attributes.color[0].standardized_values, undefined, "the template's colour code isn't kept");
  assert.equal(greenM.body.attributes.main_product_image_locator[0].media_location, "https://new/green.jpg");
  assert.equal(greenM.body.attributes.fulfillment_availability[0].quantity, 3);
});

test("each child gets its own Amazon size, never the template's", () => {
  const [, pinkM, pink2xl] = planFamily(input());
  assert.equal(pinkM.body.attributes.apparel_size[0].size, "m");
  assert.equal(pink2xl.body.attributes.apparel_size[0].size, "xxl");
  assert.equal(pink2xl.body.attributes.apparel_size[0].size_system, "as5", "the rest of the size stays as the template has it");
});

test("the template's own piece is not copied: name, measurements, keywords, old photos", () => {
  const [, child] = planFamily(input());
  const attrs = child.body.attributes;
  assert.equal(attrs.item_name[0].value, "PariBelle Floral Cotton Kurta Set with Malmal Dupatta");
  assert.equal(attrs.model_name[0].value, "Floral Cotton Kurta Set with Malmal Dupatta");
  assert.equal(attrs.design_name[0].value, "Floral Cotton Kurta Set with Malmal Dupatta");
  assert.equal(attrs.part_number[0].value, "PB-FLORAL");
  assert.equal(attrs.chest, undefined);
  assert.equal(attrs.generic_keyword, undefined);
  assert.equal(attrs.other_product_image_locator_1, undefined);
});

test("the template's garment details are not copied: they describe another design", () => {
  const attrs = templateAttrs();
  attrs.neck = [{ language_tag: "en_IN", value: "Collared", marketplace_id: MP }];
  attrs.number_of_pockets = [{ value: 2, marketplace_id: MP }];
  attrs.team_name = [{ language_tag: "en_IN", value: "Rajasthan Royals", marketplace_id: MP }];
  attrs.embellishment_feature = [{ language_tag: "en_IN", value: "Decorative Buttons", marketplace_id: MP }];
  attrs.number_of_items = [{ value: 2, marketplace_id: MP }];
  attrs.product_site_launch_date = [{ value: "2026-07-21T18:30:00.000Z", marketplace_id: MP }];
  const oldParent: Listing = { sku: "AR-KUHU-HS96", productType: "SALWAR_SUIT_SET", attributes: { neck: attrs.neck, sleeve: [{ type: [{ value: "Bell Sleeve" }], marketplace_id: MP }] } };
  const template: Listing = { sku: "6N-2RXO-WGWQ", productType: "SALWAR_SUIT_SET", attributes: attrs };
  const plan = planFamily(input({ template, parent: oldParent }));
  for (const listing of plan) {
    for (const key of ["neck", "sleeve", "number_of_pockets", "team_name", "embellishment_feature", "number_of_items", "product_site_launch_date"]) {
      assert.equal(listing.body.attributes[key], undefined, `${listing.sku} has ${key}`);
    }
  }
});

test("garment details Amazon asks for come from the facts given for this design", () => {
  const [parent, child] = planFamily(input({ facts: { neck: "Split Neck" } }));
  assert.equal(parent.body.attributes.neck[0].value, "Split Neck");
  assert.equal(child.body.attributes.neck[0].value, "Split Neck");
});

test("the fixed facts come from the template, so the owner is never asked for them", () => {
  const [, child] = planFamily(input());
  const attrs = child.body.attributes;
  assert.equal(attrs.supplier_declared_has_product_identifier_exemption[0].value, true);
  assert.equal(attrs.care_instructions[0].value, "Hand Wash");
  assert.equal(attrs.item_weight[0].value, 0.3);
  assert.equal(attrs.brand[0].value, "PariBelle");
  assert.equal(attrs.manufacturer[0].value, "PariBelle");
});

test("the offer is our price and MRP, without the template's price limits", () => {
  const [, child] = planFamily(input());
  const offer = child.body.attributes.purchasable_offer[0];
  assert.deepEqual(offer.our_price, [{ schedule: [{ value_with_tax: 1599 }] }]);
  assert.deepEqual(offer.maximum_retail_price, [{ schedule: [{ value_with_tax: 1899 }] }]);
  assert.equal(offer.minimum_seller_allowed_price, undefined);
  assert.equal(offer.maximum_seller_allowed_price, undefined);
  const noMrp = planFamily(input({ mrp: undefined }))[1].body.attributes.purchasable_offer[0];
  assert.deepEqual(noMrp.maximum_retail_price, [{ schedule: [{ value_with_tax: 1599 }] }], "never the template's lower MRP");
});

test("the parent has the template's fixed facts too, with the old parent's own on top", () => {
  const attrs = templateAttrs();
  attrs.batteries_required = [{ value: false, marketplace_id: MP }];
  const oldParent: Listing = {
    sku: "AR-KUHU-HS96",
    productType: "SALWAR_SUIT_SET",
    attributes: { care_instructions: [{ language_tag: "en_IN", value: "Dry Clean", marketplace_id: MP }] },
  };
  const [parent] = planFamily(input({ template: { sku: "6N-2RXO-WGWQ", productType: "SALWAR_SUIT_SET", attributes: attrs }, parent: oldParent }));
  assert.equal(parent.sku, "PB-FLORAL");
  assert.equal(parent.body.attributes.batteries_required[0].value, false, "Amazon asks a parent this too");
  assert.equal(parent.body.attributes.item_weight[0].value, 0.3);
  assert.equal(parent.body.attributes.care_instructions[0].value, "Dry Clean");
});

test("yes and no facts go to Amazon as true and false", () => {
  const [parent, child] = planFamily(input({ facts: { batteries_required: " False ", is_fragile: "true" } }));
  for (const listing of [parent, child]) {
    assert.deepEqual(listing.body.attributes.batteries_required, [{ value: false, marketplace_id: MP }]);
    assert.deepEqual(listing.body.attributes.is_fragile, [{ value: true, marketplace_id: MP }]);
  }
});

test("owner facts replace the template's", () => {
  const [, child] = planFamily(input({ facts: { pattern: "Floral Print", care_instructions: "Machine Wash" } }));
  assert.equal(child.body.attributes.pattern[0].value, "Floral Print");
  assert.equal(child.body.attributes.care_instructions[0].value, "Machine Wash");
  assert.equal(child.body.attributes.care_instructions[0].language_tag, "en_IN");
});

test("one colour in one size is a single listing with no parent", () => {
  const plan = planFamily(input({ colours: [{ colour: "Green", photos: ["asset:2"], sizes: [{ size: "L", stock: 2 }] }], photoUrls: [["https://new/green.jpg"]] }));
  assert.deepEqual(plan.map((p) => p.sku), ["PB-FLORAL-L"]);
  assert.equal(plan[0].body.attributes.parentage_level, undefined);
  assert.equal(plan[0].body.attributes.child_parent_sku_relationship, undefined);
  assert.equal(plan[0].body.attributes.variation_theme, undefined);
});

test("one colour in several sizes keeps the colour on the parent", () => {
  const plan = planFamily(input({ colours: [{ colour: "Green", photos: ["asset:2"], sizes: [{ size: "M", stock: 1 }, { size: "L", stock: 1 }] }], photoUrls: [["https://new/green.jpg"]] }));
  assert.deepEqual(plan.map((p) => p.sku), ["PB-FLORAL", "PB-FLORAL-M", "PB-FLORAL-L"]);
  assert.equal(plan[0].body.attributes.color[0].value, "Green");
});

test("a size Amazon doesn't have is refused before anything is sent", () => {
  assert.throws(() => planFamily(input({ colours: [{ colour: "Green", photos: ["a"], sizes: [{ size: "7XL", stock: 1 }] }] })), FamilyError);
});

test("sizes match Amazon's loosely", () => {
  assert.equal(sizeCode("2XL", SIZES), "xxl");
  assert.equal(sizeCode(" xl ", SIZES), "xl");
  assert.equal(sizeCode("XX-L", SIZES), "xxl");
  assert.equal(sizeCode("3XL", [{ code: "3xl", name: "3XL" }]), "3xl");
  assert.equal(sizeCode("Free Size", null), "free size", "without Amazon's list, Amazon's own check judges");
  assert.throws(() => sizeCode("", SIZES), /no size/);
});

test("Amazon's sizes are read from its rules file, wherever the enum sits", () => {
  const schema = {
    properties: {
      apparel_size: {
        items: {
          properties: {
            size: { anyOf: [{ enum: ["m", "l"], enumNames: ["M", "L"] }, { enum: ["xxl"] }] },
            size_system: { enum: ["as5"] },
          },
        },
      },
    },
  };
  assert.deepEqual(sizeCodesFrom(schema), [
    { code: "m", name: "M" },
    { code: "l", name: "L" },
    { code: "xxl", name: "xxl" },
  ]);
  assert.equal(sizeCodesFrom({ properties: {} }), null);
  assert.equal(sizeCodesFrom(null), null);
});

test("the theme covers what varies", () => {
  assert.deepEqual(themeFor([{ name: "SIZE/COLOR" }], true, true), [{ name: "SIZE/COLOR" }]);
  assert.deepEqual(themeFor([{ name: "SIZE" }], true, true), [{ name: "SIZE/COLOR" }]);
  assert.deepEqual(themeFor([{ name: "SIZE" }], false, true), [{ name: "SIZE" }]);
  assert.deepEqual(themeFor(undefined, true, false), [{ name: "COLOR" }]);
});

test("SKUs: given, or the code, the colour when there are several, and the size", () => {
  assert.equal(skuOf("PB-1", "Dusty Pink", { size: "x l", stock: 1 }, true), "PB-1-DUSTY-PINK-XL");
  assert.equal(skuOf("PB-1", "Dusty Pink", { size: "M", stock: 1 }, false), "PB-1-M");
  assert.equal(skuOf("PB-1", "Rust / Orange", { size: "M", stock: 1 }, true), "PB-1-RUST-ORANGE-M");
  assert.equal(skuOf("PB-1", "Green", { size: "M", stock: 1, sku: " STORE-7 " }, true), "STORE-7");
});

test("a number fact stays a number where our listings hold a number", () => {
  const attrs = templateAttrs();
  attrs.number_of_items = [{ value: 2, marketplace_id: MP }];
  const template: Listing = { sku: "6N-2RXO-WGWQ", productType: "SALWAR_SUIT_SET", attributes: attrs };
  const [, child] = planFamily(input({ template, facts: { number_of_items: " 3 ", style: "Ethnic" } }));
  assert.equal(child.body.attributes.number_of_items[0].value, 3);
  assert.equal(child.body.attributes.style[0].value, "Ethnic");
});

test("a number-like fact stays text where our listings hold text", () => {
  const [, child] = planFamily(input({ facts: { care_instructions: "30" } }));
  assert.equal(child.body.attributes.care_instructions[0].value, "30");
});

test("the values an attribute allows are read from Amazon's rules", () => {
  const rules = {
    properties: {
      occasion_type: { items: { properties: { value: { anyOf: [{ type: "string" }, { enum: ["casual", "festive"], enumNames: ["Casual", "Festive"] }] } } } },
      style: { items: { properties: { value: { type: "string" } } } },
    },
  };
  assert.deepEqual(allowedValuesFrom(rules, "occasion_type"), ["casual", "festive"]);
  assert.equal(allowedValuesFrom(rules, "style"), null, "any text");
  assert.equal(allowedValuesFrom(rules, "nothing_here"), null);
  assert.equal(allowedValuesFrom(null, "style"), null);
});

test("Amazon's refusal names each missing attribute once, and other complaints once", () => {
  const refused = [
    { sku: "A-M", errors: ["'Style' is required but missing. (style)", "'Occasion' is required but missing. (occasion_type)", "Bad image"] },
    { sku: "A-L", errors: ["'Occasion' is required but missing. (occasion_type)", "Bad image"] },
  ];
  assert.deepEqual(refusalOf(refused), { missing: ["style", "occasion_type"], otherErrors: ["Bad image"] });
});
