import "server-only";

import { Type } from "@paribelle/pi-ai";
import { inArray } from "drizzle-orm";

import { db } from "@/db";
import { channelListings, products } from "@/db/schema";
import { adjustStock } from "@/lib/inventory";
import { linkParibelleCatalogue } from "@/lib/paribelle";

import { AMAZON_BRAND } from "./amazon-brand";
import { noAmazonListingText } from "./amazon-errors";
import { amazonAccount, amazonAdapter, amazonSkuOf } from "./catalogue";
import { createStoreProducts, enabled as storeEnabled, rehost } from "./store";
import { defineTool, ToolError, type ToolContext } from "./types";
import { accountsFor, plural, StringEnum } from "./util";

/**
 * A new garment, start to end, in one approved step: its SKUs and stock in the OMS,
 * the product on paribelle.in, and the Amazon listing (a size family cloned from one of
 * our own listings, so Amazon's product type and fixed facts come from a listing that
 * already went through). Amazon's checks run first (VALIDATION_PREVIEW): if Amazon would
 * refuse it, nothing is made anywhere and its reasons come back.
 */

type Entry = Record<string, unknown>;
type Attrs = Record<string, Entry[]>;

/** What a template listing says about its own piece, never copied to a new one. */
const OWN = new Set([
  "externally_assigned_product_identifier",
  "merchant_suggested_asin",
  "child_parent_sku_relationship",
  "parentage_level",
  "item_name",
  "color",
  "size",
  "purchasable_offer",
  "list_price",
  "fulfillment_availability",
  "main_product_image_locator",
  "swatch_product_image_locator",
  "bullet_point",
  "product_description",
  "fabric_type",
]);

const Size = Type.Object({
  size: Type.String({ description: "S, M, L, XL, XXL, Free Size…" }),
  stock: Type.Integer({ minimum: 0 }),
  sku: Type.Optional(Type.String({ description: "Default: the code, a hyphen and the size (PB-1042-M)." })),
});

const params = Type.Object({
  name: Type.String({ description: "What shoppers see, e.g. 'Rani Pink Chikankari Anarkali Kurti'. No brand, no SEO filler." }),
  code: Type.String({ description: "The design's code, its parent SKU (e.g. PB-1042)." }),
  colour: Type.String(),
  fabric: Type.Optional(Type.String()),
  description: Type.String({ description: "A few plain sentences: fabric, work, fit, occasion. Only facts the owner gave or the photos show." }),
  bullets: Type.Optional(Type.Array(Type.String(), { maxItems: 5, description: "Amazon's key points, short and factual." })),
  sizes: Type.Array(Size, { minItems: 1, maxItems: 12 }),
  price: Type.Number({ minimum: 1, description: "Selling price in rupees, GST included." }),
  mrp: Type.Optional(Type.Number({ minimum: 1 })),
  photos: Type.Array(Type.String(), { minItems: 1, maxItems: 9, description: "Cover first: chat:N, asset:N or https URLs." }),
  amazonMainPhoto: Type.Optional(Type.String({ description: "Amazon's main photo on a pure white background (photo_edit makes one); default the cover." })),
  where: Type.Optional(StringEnum(["both", "paribelle", "amazon"], { description: "Default both." })),
  like: Type.Optional(Type.String({ description: "An Amazon seller SKU of ours for a similar garment, copied for Amazon's product type and fixed facts. Needed for Amazon." })),
  categoryNames: Type.Optional(Type.Array(Type.String(), { description: "paribelle.in categories (default Kurtis)." })),
  storeStatus: Type.Optional(StringEnum(["active", "draft"], { description: "paribelle.in: live (default) or a draft." })),
  hsnCode: Type.Optional(Type.String()),
});

type Params = {
  name: string;
  code: string;
  colour: string;
  fabric?: string;
  description: string;
  bullets?: string[];
  sizes: { size: string; stock: number; sku?: string }[];
  price: number;
  mrp?: number;
  photos: string[];
  amazonMainPhoto?: string;
  where?: "both" | "paribelle" | "amazon";
  like?: string;
  categoryNames?: string[];
  storeStatus?: "active" | "draft";
  hsnCode?: string;
};

function skuOf(a: Params, size: { size: string; sku?: string }) {
  return (size.sku?.trim() || `${a.code.trim()}-${size.size.trim().toUpperCase().replace(/\s+/g, "")}`);
}

/* -------------------------------------------------------------------------- */
/* Amazon                                                                     */
/* -------------------------------------------------------------------------- */

type Listing = { sku: string; productType: string; attributes: Attrs };
type Issue = { severity?: string; message?: string; attributeNames?: string[] };

function entries(value: unknown): Entry[] {
  return (Array.isArray(value) ? value : []).filter((e): e is Entry => !!e && typeof e === "object");
}

/** The template's own shape for a text attribute (its marketplace, language), with a new value. */
function like(template: Attrs, key: string, value: string | number, marketplaceId: string): Entry[] {
  const first = template[key]?.[0];
  if (!first) return [{ value, marketplace_id: marketplaceId, ...(typeof value === "string" ? { language_tag: "en_IN" } : {}) }];
  const out = structuredClone(first);
  if ("value" in out || !("size" in out)) out.value = value;
  else out.size = value;
  return [out];
}

async function readListing(account: Awaited<ReturnType<typeof amazonAccount>>, sku: string): Promise<Listing | null> {
  const adapter = amazonAdapter(account);
  if (!adapter.sellerId) throw new ToolError("The Amazon account has no seller id saved, so listings can't be written.");
  try {
    const res = (await adapter.call("GET", `/listings/2021-08-01/items/${adapter.sellerId}/${encodeURIComponent(sku)}`, {
      query: { marketplaceIds: adapter.marketplace, includedData: "summaries,attributes" },
    })) as { sku?: string; summaries?: { productType?: string }[]; attributes?: Record<string, unknown> };
    const productType = res.summaries?.[0]?.productType;
    if (!productType) return null;
    const attributes: Attrs = {};
    for (const [k, v] of Object.entries(res.attributes ?? {})) attributes[k] = entries(v);
    return { sku, productType, attributes };
  } catch {
    return null;
  }
}

function fixedFacts(template: Attrs): Attrs {
  const out: Attrs = {};
  for (const [k, v] of Object.entries(template)) {
    if (OWN.has(k) || k.startsWith("other_product_image_locator")) continue;
    out[k] = structuredClone(v);
  }
  return out;
}

function pictures(urls: string[], marketplaceId: string): Attrs {
  const out: Attrs = {};
  urls.slice(0, 9).forEach((url, i) => {
    const key = i === 0 ? "main_product_image_locator" : `other_product_image_locator_${i}`;
    out[key] = [{ media_location: url, marketplace_id: marketplaceId }];
  });
  return out;
}

function offer(template: Attrs, price: number, mrp: number | undefined, marketplaceId: string): Entry[] {
  const first = template.purchasable_offer?.[0];
  const out: Entry = first ? structuredClone(first) : { currency: "INR", marketplace_id: marketplaceId, audience: "ALL" };
  out.our_price = [{ schedule: [{ value_with_tax: price }] }];
  if (mrp) out.maximum_retail_price = [{ schedule: [{ value_with_tax: mrp }] }];
  delete out.start_at;
  delete out.end_at;
  delete out.discounted_price;
  return [out];
}

function stockLine(template: Attrs, quantity: number): Entry[] {
  const first = template.fulfillment_availability?.[0];
  // Amazon-fulfilled (FBA) stock is Amazon's count: it can't be set here.
  if (first && first.fulfillment_channel_code && first.fulfillment_channel_code !== "DEFAULT") return [structuredClone(first)];
  return [{ fulfillment_channel_code: "DEFAULT", quantity }];
}

type AmazonPlan = { sku: string; body: { productType: string; requirements: "LISTING"; attributes: Attrs } }[];

async function planAmazon(a: Params, images: string[], account: Awaited<ReturnType<typeof amazonAccount>>): Promise<AmazonPlan> {
  if (!a.like?.trim()) throw new ToolError("For Amazon, give `like`: the seller SKU of one of our Amazon listings for a similar garment (amazon_listings finds one).");
  const likeSku = await amazonSkuOf(account.id, a.like.trim());
  const template = await readListing(account, likeSku);
  if (!template) throw new ToolError(noAmazonListingText(likeSku, a.like.trim()));
  const marketplaceId = amazonAdapter(account).marketplace;
  const parentSku = entries(template.attributes.child_parent_sku_relationship)[0]?.parent_sku;
  const parent = typeof parentSku === "string" ? await readListing(account, parentSku) : null;
  const facts = fixedFacts(template.attributes);
  const text: Attrs = {
    item_name: like(template.attributes, "item_name", `${AMAZON_BRAND} ${a.name.trim()}`, marketplaceId),
    color: like(template.attributes, "color", a.colour.trim(), marketplaceId),
    product_description: like(template.attributes, "product_description", a.description.trim(), marketplaceId),
    ...(a.fabric ? { fabric_type: like(template.attributes, "fabric_type", a.fabric.trim(), marketplaceId) } : {}),
    ...(a.bullets?.length
      ? { bullet_point: a.bullets.map((b) => ({ ...(template.attributes.bullet_point?.[0] ?? { language_tag: "en_IN", marketplace_id: marketplaceId }), value: b.trim() })) }
      : {}),
  };
  const plan: AmazonPlan = [];
  const family = a.sizes.length > 1;
  if (family) {
    const theme = parent?.attributes.variation_theme ?? template.attributes.variation_theme;
    plan.push({
      sku: a.code.trim(),
      body: {
        productType: parent?.productType ?? template.productType,
        requirements: "LISTING",
        attributes: {
          ...(parent ? fixedFacts(parent.attributes) : facts),
          ...text,
          ...pictures(images, marketplaceId),
          parentage_level: [{ value: "parent", marketplace_id: marketplaceId }],
          ...(theme ? { variation_theme: structuredClone(theme) } : {}),
        },
      },
    });
  }
  for (const size of a.sizes) {
    plan.push({
      sku: skuOf(a, size),
      body: {
        productType: template.productType,
        requirements: "LISTING",
        attributes: {
          ...facts,
          ...text,
          size: like(template.attributes, "size", size.size.trim(), marketplaceId),
          ...pictures(images, marketplaceId),
          purchasable_offer: offer(template.attributes, a.price, a.mrp, marketplaceId),
          fulfillment_availability: stockLine(template.attributes, size.stock),
          ...(family
            ? {
                parentage_level: [{ value: "child", marketplace_id: marketplaceId }],
                child_parent_sku_relationship: [{ child_relationship_type: "variation", parent_sku: a.code.trim(), marketplace_id: marketplaceId }],
              }
            : {}),
        },
      },
    });
  }
  // Our brand, never Generic.
  for (const p of plan) {
    p.body.attributes.brand = [{ value: AMAZON_BRAND, marketplace_id: marketplaceId }];
    if (p.body.attributes.manufacturer) p.body.attributes.manufacturer = like(p.body.attributes, "manufacturer", AMAZON_BRAND, marketplaceId);
  }
  return plan;
}

async function putAmazon(account: Awaited<ReturnType<typeof amazonAccount>>, plan: AmazonPlan, preview: boolean) {
  const adapter = amazonAdapter(account);
  const out: { sku: string; status?: string; errors: string[] }[] = [];
  for (const { sku, body } of plan) {
    try {
      const res = (await adapter.call("PUT", `/listings/2021-08-01/items/${adapter.sellerId}/${encodeURIComponent(sku)}`, {
        query: { marketplaceIds: adapter.marketplace, ...(preview ? { mode: "VALIDATION_PREVIEW" } : {}) },
        body,
      })) as { status?: string; issues?: Issue[] };
      const errors = (res.issues ?? []).filter((i) => i.severity === "ERROR").map((i) => `${i.message ?? "Refused"}${i.attributeNames?.length ? ` (${i.attributeNames.join(", ")})` : ""}`);
      out.push({ sku, status: res.status, errors });
    } catch (err) {
      const e = err as { message?: string; body?: string };
      out.push({ sku, errors: [`${e.message ?? String(err)}${e.body ? `: ${e.body.slice(0, 600)}` : ""}`] });
    }
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* The OMS                                                                    */
/* -------------------------------------------------------------------------- */

async function omsProducts(a: Params, cover: string | null) {
  const skus = a.sizes.map((s) => skuOf(a, s));
  const known = new Set((await db.select({ sku: products.sku }).from(products).where(inArray(products.sku, skus))).map((r) => r.sku));
  const made: string[] = [];
  for (const size of a.sizes) {
    const sku = skuOf(a, size);
    if (known.has(sku)) continue;
    const [row] = await db
      .insert(products)
      .values({ sku, name: `${a.name.trim()} - ${a.colour.trim()} - ${size.size.trim()}`, imageUrl: cover, hsnCode: a.hsnCode?.trim() || null })
      .onConflictDoNothing()
      .returning({ id: products.id });
    if (!row) continue;
    if (size.stock > 0) await adjustStock({ productId: row.id, delta: size.stock, reason: "manual", note: "New product (Seelie list_product)" });
    made.push(sku);
  }
  return { made, already: [...known] };
}

async function linkAmazon(accountId: number, skus: string[]) {
  const rows = await db.select({ id: products.id, sku: products.sku }).from(products).where(inArray(products.sku, skus));
  for (const r of rows) {
    await db.insert(channelListings).values({ productId: r.id, channelAccountId: accountId, externalSku: r.sku }).onConflictDoNothing();
  }
}

/* -------------------------------------------------------------------------- */

export const listProduct = defineTool({
  name: "list_product",
  label: "New product everywhere",
  description: [
    "A new garment in one step: its size SKUs and stock in the OMS, the product on paribelle.in (live unless storeStatus is draft), and the Amazon",
    "listing (one child per size under a parent SKU = code when there are several sizes), copied from one of our Amazon listings for a similar",
    "garment (`like`) for the product type and fixed facts. Amazon checks every listing first; if it would refuse any, nothing is made anywhere",
    "and its reasons come back to fix. Photos: chat:N, asset:N or URLs, cover first; Amazon's main photo should be on pure white",
    "(make it with photo_edit first and pass it as amazonMainPhoto). The OMS keeps stock; a size SKU that already exists is left as it is.",
  ].join(" "),
  parameters: params,
  kind: "market",
  ownerOnly: true,
  summary: (a) => {
    const where = a.where === "paribelle" ? "paribelle.in" : a.where === "amazon" ? "Amazon" : "paribelle.in and Amazon";
    return `Put ${a.name} (${a.colour}) on ${where} at ₹${a.price}${a.mrp ? ` (MRP ₹${a.mrp})` : ""}, sizes ${a.sizes.map((s) => `${s.size}×${s.stock}`).join(", ")}`;
  },
  async execute(raw, ctx) {
    const a = raw as Params;
    const where = a.where ?? "both";
    const toStore = where !== "amazon";
    const toAmazon = where !== "paribelle";
    const skus = a.sizes.map((s) => skuOf(a, s));
    if (new Set(skus).size !== skus.length) throw new ToolError("Two sizes share a SKU; give each size its own.");
    if (!storeEnabled()) throw new ToolError("paribelle.in's store API isn't set up here, and it hosts the photos both channels use.");

    ctx.progress("Putting the photos on paribelle.in's image host…");
    const refs = [...new Set([...(a.amazonMainPhoto ? [a.amazonMainPhoto] : []), ...a.photos])];
    const hosted = await rehost(refs, ctx);
    const photos = a.photos.map((p) => hosted.get(p)!).filter(Boolean);
    const amazonPhotos = [...new Set([...(a.amazonMainPhoto ? [hosted.get(a.amazonMainPhoto)!] : []), ...photos])].filter(Boolean);

    let amazon: Awaited<ReturnType<typeof amazonAccount>> | null = null;
    let plan: AmazonPlan = [];
    if (toAmazon) {
      amazon = await amazonAccount();
      ctx.progress("Asking Amazon to check the listing…");
      plan = await planAmazon(a, amazonPhotos, amazon);
      const checked = await putAmazon(amazon, plan, true);
      const refused = checked.filter((c) => c.errors.length);
      if (refused.length) {
        return {
          data: {
            made: "nothing (Amazon would refuse it, so nothing was made anywhere)",
            amazonRefused: refused,
            next: "Fix what Amazon names (a different `like` listing, a value it wants) and call list_product again, or use where: paribelle for the store alone.",
          },
        };
      }
    }

    ctx.progress("Adding the SKUs to the OMS…");
    const oms = await omsProducts(a, photos[0] ?? null);

    let store: unknown = null;
    if (toStore) {
      ctx.progress("Putting it on paribelle.in…");
      store = await createStoreProducts(
        [
          {
            name: a.name.trim(),
            description: a.description,
            code: a.code.trim(),
            status: a.storeStatus ?? "active",
            images: a.photos,
            categoryNames: a.categoryNames,
            hsnCode: a.hsnCode,
            attributes: a.fabric ? { Fabric: a.fabric } : undefined,
            variants: a.sizes.map((s) => ({ sku: skuOf(a, s), colour: a.colour, size: s.size.trim(), price: a.price, mrp: a.mrp, stock: s.stock })),
          },
        ],
        ctx as ToolContext,
      );
      const [paribelle] = (await accountsFor().catch(() => [])).filter((x) => x.channel === "paribelle");
      if (paribelle) await linkParibelleCatalogue(paribelle).catch(() => null);
    }

    let listed: unknown = null;
    if (amazon && plan.length) {
      ctx.progress(`Listing ${plural(plan.length, "SKU")} on Amazon…`);
      const done = await putAmazon(amazon, plan, false);
      await linkAmazon(amazon.id, skus);
      listed = done.map((d) => ({ sku: d.sku, status: d.status ?? "failed", ...(d.errors.length ? { errors: d.errors } : {}) }));
    }

    const omsAlready = oms.already.length ? { alreadyInOms: oms.already } : {};
    return {
      data: {
        oms: { added: oms.made, ...omsAlready },
        ...(toStore ? { paribelle: store } : {}),
        ...(toAmazon ? { amazon: listed, note: "Amazon takes a few minutes to show a new listing; ACCEPTED means it's on its way." } : {}),
      },
    };
  },
});
