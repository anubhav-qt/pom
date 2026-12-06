import "server-only";

import { Type } from "@paribelle/pi-ai";
import { inArray } from "drizzle-orm";

import { db } from "@/db";
import { channelListings, products } from "@/db/schema";
import { adjustStock } from "@/lib/inventory";
import { linkParibelleCatalogue } from "@/lib/paribelle";

import { AMAZON_BRAND } from "./amazon-brand";
import { schemaUrl } from "./amazon-definition";
import { noAmazonListingText } from "./amazon-errors";
import { allowedValuesFrom, entries, FamilyError, planFamily, refusalOf, sizeCodesFrom, skuOf, type Attrs, type ColourIn, type Listing, type PlannedListing, type SizeCode } from "./amazon-family";
import { amazonAccount, amazonAdapter, amazonSkuOf } from "./catalogue";
import { fetchPublic } from "./images";
import { fromNamedValues, NamedValues } from "./named-values";
import { createStoreProducts, enabled as storeEnabled, rehost } from "./store";
import { defineTool, ToolError, type ToolContext } from "./types";
import { accountsFor, plural, StringEnum } from "./util";

/**
 * A new garment, start to end, in one step: its SKUs and stock in the OMS, the product on
 * paribelle.in, and the Amazon family (one child per colour and size under a parent, built
 * from one of our own listings so Amazon's product type and fixed facts come from a listing
 * that already went through; see amazon-family.ts). Amazon's checks run first
 * (VALIDATION_PREVIEW): if Amazon would refuse it, nothing is made anywhere and its reasons
 * come back.
 */

type Issue = { severity?: string; message?: string; attributeNames?: string[] };
type AmazonAccount = Awaited<ReturnType<typeof amazonAccount>>;

const Size = Type.Object({
  size: Type.String({ description: "M, L, XL, 2XL, Free Size…" }),
  stock: Type.Integer({ minimum: 0 }),
  sku: Type.Optional(Type.String({ description: "Default: the code, the colour when there are several, and the size (PB-1042-M, PB-1042-DUSTY-PINK-M). Give the store's SKUs when the product is already on paribelle.in." })),
});

const Colour = Type.Object({
  colour: Type.String(),
  photos: Type.Array(Type.String(), { minItems: 1, maxItems: 9, description: "This colour's photos, cover first: chat:N, asset:N or https URLs." }),
  amazonMainPhoto: Type.Optional(Type.String({ description: "This colour's Amazon main photo on pure white (photo_edit makes one); default its cover." })),
  sizes: Type.Array(Size, { minItems: 1, maxItems: 12 }),
});

const params = Type.Object({
  name: Type.String({ description: "What shoppers see, e.g. 'Rani Pink Chikankari Anarkali Kurti'. No brand, no SEO filler." }),
  code: Type.String({ description: "The design's code, its parent SKU (e.g. PB-1042)." }),
  colours: Type.Array(Colour, { minItems: 1, maxItems: 10, description: "One entry per colour, each with its photos and sizes." }),
  fabric: Type.Optional(Type.String()),
  description: Type.String({ description: "A few plain sentences: fabric, work, fit, occasion. Only facts the owner gave or the photos show." }),
  bullets: Type.Optional(Type.Array(Type.String(), { maxItems: 5, description: "Amazon's key points, short and factual." })),
  price: Type.Number({ minimum: 1, description: "Selling price in rupees, GST included." }),
  mrp: Type.Optional(Type.Number({ minimum: 1 })),
  where: Type.Optional(StringEnum(["both", "paribelle", "amazon"], { description: "Default both. amazon when the product is already on paribelle.in." })),
  like: Type.Optional(Type.String({ description: "An Amazon seller SKU of ours for a similar garment (amazon_listings): its product type and fixed facts (care, weight, country, exemption, manufacturer) are copied. Needed for Amazon." })),
  amazonFacts: Type.Optional(
    NamedValues(Type.String(), {
      description: "Amazon facts about this design, each named by its Amazon attribute, e.g. pattern 'Floral Print', neck 'Round Neck': the ones Amazon's check asks for, from the photos and what the owner said, or a fixed fact that differs from `like`'s (a yes/no as 'true' or 'false', e.g. batteries_required 'false').",
    }),
  ),
  categoryNames: Type.Optional(Type.Array(Type.String(), { description: "paribelle.in categories (default Kurtis)." })),
  storeStatus: Type.Optional(StringEnum(["active", "draft"], { description: "paribelle.in: live (default) or a draft." })),
  hsnCode: Type.Optional(Type.String()),
});

type Params = {
  name: string;
  code: string;
  colours: ColourIn[];
  fabric?: string;
  description: string;
  bullets?: string[];
  price: number;
  mrp?: number;
  where?: "both" | "paribelle" | "amazon";
  like?: string;
  amazonFacts?: { name: string; value: string }[];
  categoryNames?: string[];
  storeStatus?: "active" | "draft";
  hsnCode?: string;
};

/** Every piece: its colour, size, stock and SKU. */
function piecesOf(a: Params) {
  const several = a.colours.length > 1;
  return a.colours.flatMap((c) => c.sizes.map((s) => ({ colour: c.colour.trim(), size: s.size.trim(), stock: s.stock, sku: skuOf(a.code, c.colour, s, several) })));
}

/* -------------------------------------------------------------------------- */
/* Amazon                                                                     */
/* -------------------------------------------------------------------------- */

async function readListing(account: AmazonAccount, sku: string): Promise<Listing | null> {
  const adapter = amazonAdapter(account);
  if (!adapter.sellerId) throw new ToolError("The Amazon account has no seller id saved, so listings can't be written.");
  try {
    const res = (await adapter.call("GET", `/listings/2021-08-01/items/${adapter.sellerId}/${encodeURIComponent(sku)}`, {
      query: { marketplaceIds: adapter.marketplace, includedData: "summaries,attributes" },
    })) as { summaries?: { productType?: string }[]; attributes?: Record<string, unknown> };
    const productType = res.summaries?.[0]?.productType;
    if (!productType) return null;
    const attributes: Attrs = {};
    for (const [k, v] of Object.entries(res.attributes ?? {})) attributes[k] = entries(v);
    return { sku, productType, attributes };
  } catch {
    return null;
  }
}

/** A product type's rules file (its sizes, the values each attribute allows); null if it can't be read (Amazon's check still judges). */
async function amazonRules(account: AmazonAccount, productType: string, ctx: ToolContext): Promise<unknown> {
  const adapter = amazonAdapter(account);
  try {
    const definition = await adapter.call("GET", `/definitions/2020-09-01/productTypes/${encodeURIComponent(productType)}`, {
      query: { marketplaceIds: adapter.marketplace, requirements: "LISTING", locale: "en_IN" },
    });
    const url = schemaUrl(definition);
    if (!url) return null;
    ctx.progress("Reading Amazon's rules for this product type…");
    const file = await fetchPublic(url, ctx.signal, { maxBytes: 40 * 1024 * 1024, timeoutMs: 60_000, accept: "application/json" });
    return JSON.parse(file.bytes.toString("utf8"));
  } catch {
    return null;
  }
}

async function planAmazon(a: Params, photoUrls: string[][], account: AmazonAccount, ctx: ToolContext): Promise<{ plan: PlannedListing[]; rules: unknown }> {
  if (!a.like?.trim()) throw new ToolError("For Amazon, give `like`: the seller SKU of one of our Amazon listings for a similar garment (amazon_listings finds one).");
  const likeSku = await amazonSkuOf(account.id, a.like.trim());
  const template = await readListing(account, likeSku);
  if (!template) throw new ToolError(noAmazonListingText(likeSku, a.like.trim()));
  const parentSku = entries(template.attributes.child_parent_sku_relationship)[0]?.parent_sku;
  let parent: Listing | null = null;
  if (typeof parentSku === "string") {
    parent = await readListing(account, parentSku);
  }
  const rules = await amazonRules(account, template.productType, ctx);
  let sizeCodes: SizeCode[] | null = null;
  if (template.attributes.apparel_size) {
    sizeCodes = sizeCodesFrom(rules);
  }
  try {
    const plan = planFamily({
      code: a.code,
      name: a.name,
      description: a.description,
      fabric: a.fabric,
      bullets: a.bullets,
      price: a.price,
      mrp: a.mrp,
      colours: a.colours,
      photoUrls,
      facts: fromNamedValues(a.amazonFacts),
      template,
      parent,
      sizeCodes,
      brand: AMAZON_BRAND,
      marketplaceId: amazonAdapter(account).marketplace,
    });
    return { plan, rules };
  } catch (err) {
    if (err instanceof FamilyError) throw new ToolError(err.message);
    throw err;
  }
}

/**
 * Amazon's refusal, each thing once. What it wants is about this design (its style, length,
 * pieces, occasion): the model fills it from the photos and calls again, without the owner.
 */
function refusalData(refused: { sku: string; errors: string[] }[], rules: unknown) {
  const { missing, otherErrors } = refusalOf(refused);
  const wanted = missing.map((attribute) => {
    const allowed = allowedValuesFrom(rules, attribute);
    if (allowed) {
      return { attribute, pickOneOf: allowed.slice(0, 60) };
    }
    return { attribute };
  });
  let next = "Fix what Amazon names (amazonFacts, or a different `like`) and call list_product again, or use where: paribelle for the store alone.";
  if (wanted.length) {
    next =
      "Put a value for every attribute in amazonWants into amazonFacts (from pickOneOf where given), worked out from the photos and what the owner said, and call list_product again now. These describe the garment, so don't ask the owner.";
  }
  return {
    made: "nothing (Amazon would refuse it, so nothing was made anywhere)",
    ...(wanted.length ? { amazonWants: wanted } : {}),
    ...(otherErrors.length ? { otherErrors } : {}),
    listingsRefused: refused.length,
    next,
  };
}

async function putAmazon(account: AmazonAccount, plan: PlannedListing[], preview: boolean) {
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

async function omsProducts(a: Params, coverOf: Map<string, string | null>) {
  const pieces = piecesOf(a);
  const skus = pieces.map((p) => p.sku);
  const known = new Set((await db.select({ sku: products.sku }).from(products).where(inArray(products.sku, skus))).map((r) => r.sku));
  const made: string[] = [];
  for (const piece of pieces) {
    if (known.has(piece.sku)) continue;
    const [row] = await db
      .insert(products)
      .values({ sku: piece.sku, name: `${a.name.trim()} - ${piece.colour} - ${piece.size}`, imageUrl: coverOf.get(piece.colour) ?? null, hsnCode: a.hsnCode?.trim() || null })
      .onConflictDoNothing()
      .returning({ id: products.id });
    if (!row) continue;
    if (piece.stock > 0) await adjustStock({ productId: row.id, delta: piece.stock, reason: "manual", note: "New product (Seelie list_product)" });
    made.push(piece.sku);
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

function summaryOf(a: Params) {
  let where = "paribelle.in and Amazon";
  if (a.where === "paribelle") where = "paribelle.in";
  if (a.where === "amazon") where = "Amazon";
  const colours = a.colours.map((c) => `${c.colour} (${c.sizes.map((s) => `${s.size}×${s.stock}`).join(", ")})`).join("; ");
  const mrp = a.mrp ? ` (MRP ₹${a.mrp})` : "";
  return `Put ${a.name} on ${where} at ₹${a.price}${mrp}: ${colours}`;
}

export const listProduct = defineTool({
  name: "list_product",
  label: "New product everywhere",
  description: [
    "A new garment in one step, in one or several colours and sizes: its SKUs and stock in the OMS, the product on paribelle.in (live unless",
    "storeStatus is draft), and the Amazon family (one child per colour and size under a parent SKU = code), copied from one of our Amazon",
    "listings for a similar garment (`like`) for the product type and fixed facts: care, weight, dimensions, country, manufacturer, packer,",
    "HSN and the barcode (GTIN) exemption all come from it, so never ask the owner for them. Its design details (neck, sleeves, pattern, work)",
    "are not copied; any Amazon asks for go in amazonFacts, read from the photos. Amazon checks every listing first; if it would",
    "refuse any, nothing is made anywhere and its reasons come back: fix them (another `like`, or amazonFacts) and call again.",
    "Photos: chat:N, asset:N or URLs, cover first; Amazon's main photo should be on pure white (photo_edit, then amazonMainPhoto).",
    "The OMS keeps stock; a SKU that already exists is left as it is. Already on paribelle.in: where amazon, with the store's SKUs.",
  ].join(" "),
  parameters: params,
  kind: "market",
  ownerOnly: true,
  summary: (a) => summaryOf(a as Params),
  async execute(raw, ctx) {
    const a = raw as Params;
    const where = a.where ?? "both";
    const toStore = where !== "amazon";
    const toAmazon = where !== "paribelle";
    const pieces = piecesOf(a);
    const skus = pieces.map((p) => p.sku);
    if (new Set(skus).size !== skus.length) throw new ToolError("Two pieces share a SKU; give each colour and size its own.");
    const colourNames = a.colours.map((c) => c.colour.trim().toLowerCase());
    if (new Set(colourNames).size !== colourNames.length) throw new ToolError("A colour is listed twice; give each colour once, with all its sizes.");
    if (!storeEnabled()) throw new ToolError("paribelle.in's store API isn't set up here, and it hosts the photos both channels use.");

    ctx.progress("Putting the photos on paribelle.in's image host…");
    const refs = a.colours.flatMap((c) => [...(c.amazonMainPhoto ? [c.amazonMainPhoto] : []), ...c.photos]);
    const hosted = await rehost(refs, ctx);
    const hostedOf = (list: string[]) => list.map((p) => hosted.get(p)).filter((u): u is string => !!u);
    const amazonPhotos = a.colours.map((c) => [...new Set(hostedOf([...(c.amazonMainPhoto ? [c.amazonMainPhoto] : []), ...c.photos]))]);
    const coverOf = new Map(a.colours.map((c) => [c.colour.trim(), hostedOf(c.photos)[0] ?? null]));

    let amazon: AmazonAccount | null = null;
    let plan: PlannedListing[] = [];
    if (toAmazon) {
      amazon = await amazonAccount();
      ctx.progress("Asking Amazon to check the listing…");
      const planned = await planAmazon(a, amazonPhotos, amazon, ctx);
      plan = planned.plan;
      const checked = await putAmazon(amazon, plan, true);
      const refused = checked.filter((c) => c.errors.length);
      if (refused.length) {
        return { data: refusalData(refused, planned.rules) };
      }
    }

    ctx.progress("Adding the SKUs to the OMS…");
    const oms = await omsProducts(a, coverOf);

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
            images: [...new Set(a.colours.flatMap((c) => c.photos))],
            categoryNames: a.categoryNames,
            hsnCode: a.hsnCode,
            attributes: a.fabric ? [{ name: "Fabric", value: a.fabric }] : undefined,
            variants: a.colours.flatMap((c) =>
              c.sizes.map((s) => ({
                sku: skuOf(a.code, c.colour, s, a.colours.length > 1),
                colour: c.colour.trim(),
                size: s.size.trim(),
                price: a.price,
                mrp: a.mrp,
                stock: s.stock,
                images: c.photos,
              })),
            ),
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
