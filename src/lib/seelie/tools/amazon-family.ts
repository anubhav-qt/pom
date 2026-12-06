/**
 * A new Amazon size-and-colour family, built from one of our own listings (`like`).
 * The template gives the product type and the facts that stay the same (care, weight,
 * country, exemption, manufacturer; see SAME); everything about the template's own design
 * is replaced (name, colour, size, price, photos) or left out (its measurements, neck, work).
 * Pure: list_product reads the listings and Amazon's rules, then calls planFamily.
 */

export type Entry = Record<string, unknown>;
export type Attrs = Record<string, Entry[]>;
export type Listing = { sku: string; productType: string; attributes: Attrs };

/**
 * The facts a template listing shares with any garment of ours of its kind: who makes and
 * packs it, where, its tax code and declarations, the category, the parcel and its care.
 * Only these are copied. Everything else describes the template's own design (its neck,
 * sleeves, pockets, work, even a cricket team someone once typed in) and would be untrue
 * of the new one: Amazon's check asks for any of those it needs, and they come from `facts`.
 */
const SAME = new Set([
  "brand",
  "manufacturer",
  "rtip_manufacturer_contact_information",
  "packer_contact_information",
  "importer_contact_information",
  "country_of_origin",
  "external_product_information",
  "supplier_declared_dg_hz_regulation",
  "supplier_declared_has_product_identifier_exemption",
  "batteries_required",
  "condition_type",
  "merchant_shipping_group",
  "skip_offer",
  "recommended_browse_nodes",
  "department",
  "target_gender",
  "age_range_description",
  "care_instructions",
  "item_weight",
  "item_package_weight",
  "item_dimensions",
  "item_package_dimensions",
]);

export type SizeIn = { size: string; stock: number; sku?: string };
export type ColourIn = { colour: string; photos: string[]; amazonMainPhoto?: string; sizes: SizeIn[] };

/** One allowed size: Amazon's code and the name sellers see. */
export type SizeCode = { code: string; name: string };

export type FamilyIn = {
  code: string;
  name: string;
  description: string;
  fabric?: string;
  bullets?: string[];
  price: number;
  mrp?: number;
  colours: ColourIn[];
  /** Amazon's photo URLs for each colour, main photo first, in the order of `colours`. */
  photoUrls: string[][];
  /** Facts that differ from the template, by Amazon attribute name. */
  facts?: Record<string, string>;
  template: Listing;
  parent: Listing | null;
  /** Amazon's allowed sizes for the product type; null when its rules couldn't be read. */
  sizeCodes: SizeCode[] | null;
  brand: string;
  marketplaceId: string;
};

export type PlannedListing = { sku: string; body: { productType: string; requirements: "LISTING"; attributes: Attrs } };

export class FamilyError extends Error {}

function isEntry(value: unknown): value is Entry {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function entries(value: unknown): Entry[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter(isEntry);
}

/** The words of a colour as a SKU part: "Dusty Pink" is DUSTY-PINK. */
function skuPart(text: string): string {
  return text
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** A size's SKU: given, or the code, the colour when there are several, and the size. */
export function skuOf(code: string, colour: string, size: SizeIn, severalColours: boolean): string {
  const given = size.sku?.trim();
  if (given) {
    return given;
  }
  const sizePart = size.size.trim().toUpperCase().replace(/\s+/g, "");
  if (severalColours) {
    return `${code.trim()}-${skuPart(colour)}-${sizePart}`;
  }
  return `${code.trim()}-${sizePart}`;
}

/** A size name compared loosely: "2XL", "XXL" and "xx-l" are the same size. */
function sameSize(name: string): string {
  const flat = name.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const many = /^([2-9])XL$/.exec(flat);
  if (many) {
    return `${"X".repeat(Number(many[1]))}L`;
  }
  return flat;
}

/** Amazon's code for a size; without Amazon's list, the size in lower case for Amazon's check to judge. */
export function sizeCode(size: string, codes: SizeCode[] | null): string {
  if (!codes || codes.length === 0) {
    return size.trim().toLowerCase();
  }
  const wanted = sameSize(size);
  const hit = codes.find((c) => sameSize(c.name) === wanted || sameSize(c.code) === wanted);
  if (!hit) {
    const names = codes.map((c) => c.name).slice(0, 40).join(", ");
    throw new FamilyError(`Amazon has no size "${size}" for this product type. Its sizes: ${names}.`);
  }
  return hit.code;
}

/** Every enum/enumNames pair under a schema node, as allowed sizes. */
function collectCodes(node: unknown, out: Map<string, string>) {
  if (Array.isArray(node)) {
    for (const item of node) {
      collectCodes(item, out);
    }
    return;
  }
  if (!isEntry(node)) {
    return;
  }
  if (Array.isArray(node.enum)) {
    const names = Array.isArray(node.enumNames) ? node.enumNames : [];
    node.enum.forEach((code, i) => {
      if (typeof code !== "string" || out.has(code)) {
        return;
      }
      const name = names[i];
      out.set(code, typeof name === "string" ? name : code);
    });
  }
  for (const value of Object.values(node)) {
    if (typeof value === "object") {
      collectCodes(value, out);
    }
  }
}

/** The sizes Amazon allows in a product type's rules (apparel_size's size), or null if it has none. */
export function sizeCodesFrom(schema: unknown): SizeCode[] | null {
  if (!isEntry(schema) || !isEntry(schema.properties)) {
    return null;
  }
  const field = schema.properties.apparel_size;
  if (!isEntry(field) || !isEntry(field.items) || !isEntry(field.items.properties)) {
    return null;
  }
  const out = new Map<string, string>();
  collectCodes(field.items.properties.size, out);
  if (out.size === 0) {
    return null;
  }
  return [...out].map(([code, name]) => ({ code, name }));
}

/** The values Amazon's rules allow for an attribute, as Amazon's codes; null where it takes any. */
export function allowedValuesFrom(schema: unknown, attribute: string): string[] | null {
  if (!isEntry(schema) || !isEntry(schema.properties)) {
    return null;
  }
  const field = schema.properties[attribute];
  if (!isEntry(field) || !isEntry(field.items) || !isEntry(field.items.properties)) {
    return null;
  }
  const out = new Map<string, string>();
  collectCodes(field.items.properties.value, out);
  if (out.size === 0) {
    return null;
  }
  return [...out.keys()];
}

/** What Amazon's check said, each thing once: the attributes it wants, then its other complaints. */
export function refusalOf(refused: { sku: string; errors: string[] }[]): { missing: string[]; otherErrors: string[] } {
  const missing = new Set<string>();
  const otherErrors = new Set<string>();
  for (const listing of refused) {
    for (const error of listing.errors) {
      const wanted = /required but missing\. \(([^)]+)\)$/.exec(error);
      if (wanted) {
        missing.add(wanted[1]);
      } else {
        otherErrors.add(error);
      }
    }
  }
  return { missing: [...missing], otherErrors: [...otherErrors] };
}

/** The template's own shape for a text attribute (its marketplace, language), with a new value. */
export function withValue(template: Attrs, key: string, value: string | number | boolean, marketplaceId: string): Entry[] {
  const first = template[key]?.[0];
  if (!first) {
    const fresh: Entry = { value, marketplace_id: marketplaceId };
    if (typeof value === "string") {
      fresh.language_tag = "en_IN";
    }
    return [fresh];
  }
  const out = structuredClone(first);
  delete out.standardized_values;
  if ("value" in out || !("size" in out)) {
    out.value = value;
  } else {
    out.size = value;
  }
  return [out];
}

export function fixedFacts(template: Attrs): Attrs {
  const out: Attrs = {};
  for (const [key, value] of Object.entries(template)) {
    if (SAME.has(key)) {
      out[key] = structuredClone(value);
    }
  }
  return out;
}

export function pictures(urls: string[], marketplaceId: string): Attrs {
  const out: Attrs = {};
  urls.slice(0, 9).forEach((url, i) => {
    let key = `other_product_image_locator_${i}`;
    if (i === 0) {
      key = "main_product_image_locator";
    }
    out[key] = [{ media_location: url, marketplace_id: marketplaceId }];
  });
  return out;
}

/** The template's offer with our price and MRP; its own price limits and sale are dropped. */
export function offer(template: Attrs, price: number, mrp: number | undefined, marketplaceId: string): Entry[] {
  const first = template.purchasable_offer?.[0];
  let out: Entry = { currency: "INR", marketplace_id: marketplaceId, audience: "ALL" };
  if (first) {
    out = structuredClone(first);
  }
  out.our_price = [{ schedule: [{ value_with_tax: price }] }];
  out.maximum_retail_price = [{ schedule: [{ value_with_tax: mrp ?? price }] }];
  delete out.minimum_seller_allowed_price;
  delete out.maximum_seller_allowed_price;
  delete out.discounted_price;
  delete out.start_at;
  delete out.end_at;
  return [out];
}

export function stockLine(template: Attrs, quantity: number): Entry[] {
  const first = template.fulfillment_availability?.[0];
  // Amazon-fulfilled (FBA) stock is Amazon's count: it can't be set here.
  if (first && first.fulfillment_channel_code && first.fulfillment_channel_code !== "DEFAULT") {
    return [structuredClone(first)];
  }
  return [{ fulfillment_channel_code: "DEFAULT", quantity }];
}

/** The family's theme: the template's when it covers what varies, else one that does. */
export function themeFor(template: Entry[] | undefined, byColour: boolean, bySize: boolean): Entry[] {
  const first = template?.[0];
  const name = typeof first?.name === "string" ? first.name.toUpperCase() : "";
  const coversColour = !byColour || name.includes("COLOR");
  const coversSize = !bySize || name.includes("SIZE");
  if (first && coversColour && coversSize) {
    return [structuredClone(first)];
  }
  if (byColour && bySize) {
    return [{ name: "SIZE/COLOR" }];
  }
  if (byColour) {
    return [{ name: "COLOR" }];
  }
  return [{ name: "SIZE" }];
}

/** The size attribute for one child: apparel_size with the size changed, or a plain size. */
function sizeAttrs(a: FamilyIn, size: string): Attrs {
  const template = a.template.attributes;
  const apparel = template.apparel_size?.[0];
  if (apparel) {
    const out = structuredClone(apparel);
    out.size = sizeCode(size, a.sizeCodes);
    return { apparel_size: [out] };
  }
  return { size: withValue(template, "size", size.trim(), a.marketplaceId) };
}

/** Text every listing of the family shares, and the owner's facts that differ from the template. */
function sharedText(a: FamilyIn, colour: string | null): Attrs {
  const template = a.template.attributes;
  const mp = a.marketplaceId;
  const out: Attrs = {
    item_name: withValue(template, "item_name", `${a.brand} ${a.name.trim()}`, mp),
    product_description: withValue(template, "product_description", a.description.trim(), mp),
  };
  if (colour) {
    out.color = withValue(template, "color", colour.trim(), mp);
  }
  if (template.model_name) {
    out.model_name = withValue(template, "model_name", a.name.trim(), mp);
  }
  if (template.design_name) {
    out.design_name = withValue(template, "design_name", a.name.trim(), mp);
  }
  if (template.part_number) {
    out.part_number = withValue(template, "part_number", a.code.trim(), mp);
  }
  if (a.fabric) {
    out.fabric_type = withValue(template, "fabric_type", a.fabric.trim(), mp);
  }
  if (a.bullets?.length) {
    const shape = template.bullet_point?.[0] ?? { language_tag: "en_IN", marketplace_id: mp };
    out.bullet_point = a.bullets.map((b) => ({ ...structuredClone(shape), value: b.trim() }));
  }
  for (const [key, value] of Object.entries(a.facts ?? {})) {
    out[key] = withValue(template, key, factValue(value, template[key]?.[0]?.value), mp);
  }
  return out;
}

/**
 * A fact as Amazon wants it: "true" and "false" are yes/no answers, not text, and a number
 * stays a number where our listings hold one there (number_of_items: 3, not "3").
 */
function factValue(text: string, sample: unknown): string | number | boolean {
  const trimmed = text.trim();
  const lower = trimmed.toLowerCase();
  if (lower === "true") {
    return true;
  }
  if (lower === "false") {
    return false;
  }
  if (typeof sample === "number" && trimmed !== "" && Number.isFinite(Number(trimmed))) {
    return Number(trimmed);
  }
  return trimmed;
}

/** Our brand on every listing, and as the manufacturer where the template names one. */
function ourBrand(attrs: Attrs, brand: string, marketplaceId: string) {
  attrs.brand = [{ value: brand, marketplace_id: marketplaceId }];
  if (attrs.manufacturer) {
    attrs.manufacturer = withValue(attrs, "manufacturer", brand, marketplaceId);
  }
}

/** The listings to send: a parent when there's more than one piece, then one child per colour and size. */
export function planFamily(a: FamilyIn): PlannedListing[] {
  const mp = a.marketplaceId;
  const template = a.template.attributes;
  const severalColours = a.colours.length > 1;
  const sizeNames = new Set(a.colours.flatMap((c) => c.sizes.map((s) => sameSize(s.size))));
  const pieces = a.colours.reduce((n, c) => n + c.sizes.length, 0);
  const family = pieces > 1;
  const theme = themeFor(a.parent?.attributes.variation_theme ?? template.variation_theme, severalColours, sizeNames.size > 1);

  const plan: PlannedListing[] = [];
  if (family) {
    // The template's facts first: Amazon asks a new parent for some (batteries) that our
    // older parents were made without. The old parent's own facts win where it has them.
    let facts = fixedFacts(template);
    if (a.parent) {
      facts = { ...facts, ...fixedFacts(a.parent.attributes) };
    }
    let colour: string | null = null;
    if (!severalColours) {
      colour = a.colours[0].colour;
    }
    plan.push({
      sku: a.code.trim(),
      body: {
        productType: a.parent?.productType ?? a.template.productType,
        requirements: "LISTING",
        attributes: {
          ...facts,
          ...sharedText(a, colour),
          ...pictures(a.photoUrls[0] ?? [], mp),
          parentage_level: [{ value: "parent", marketplace_id: mp }],
          variation_theme: theme,
        },
      },
    });
  }

  const facts = fixedFacts(template);
  a.colours.forEach((colour, i) => {
    for (const size of colour.sizes) {
      const attributes: Attrs = {
        ...facts,
        ...sharedText(a, colour.colour),
        ...sizeAttrs(a, size.size),
        ...pictures(a.photoUrls[i] ?? [], mp),
        purchasable_offer: offer(template, a.price, a.mrp, mp),
        fulfillment_availability: stockLine(template, size.stock),
      };
      if (family) {
        attributes.parentage_level = [{ value: "child", marketplace_id: mp }];
        attributes.child_parent_sku_relationship = [{ child_relationship_type: "variation", parent_sku: a.code.trim(), marketplace_id: mp }];
        attributes.variation_theme = theme;
      }
      plan.push({
        sku: skuOf(a.code, colour.colour, size, severalColours),
        body: { productType: a.template.productType, requirements: "LISTING", attributes },
      });
    }
  });

  for (const listing of plan) {
    ourBrand(listing.body.attributes, a.brand, mp);
  }
  return plan;
}
