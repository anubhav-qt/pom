/** The little of a store product this file reads. */
export interface LookupProduct {
  id: string;
  name: string;
  slug: string;
  sku: string | null;
  productVariants?: { id: string; sku: string }[] | null;
}

/** Store slugs end in a random tag ("…-dupatta-mvnes9z5"); the part before it comes from the name. */
function slugBase(slug: string): string {
  return slug.toLowerCase().replace(/-[a-z0-9]{8}$/, "");
}

function label(p: LookupProduct): string {
  return `${p.name} (id ${p.id})`;
}

/**
 * The plain line for a product id or slug the store doesn't have: it names the product the
 * model most likely meant (a variant's product, a product code, a slug with another tag), or
 * says how to find it.
 */
export function missingProductText(ref: string, catalogue: LookupProduct[]): string {
  const want = ref.trim().toLowerCase();
  const start = `No store product ${ref.trim()}.`;

  for (const p of catalogue) {
    const variant = p.productVariants?.find((v) => v.id.toLowerCase() === want);
    if (variant) {
      return `${start} That is the id of variant ${variant.sku} of ${label(p)}; use the product id.`;
    }
  }

  const byCode = catalogue.find((p) => p.sku?.toLowerCase() === want);
  if (byCode) {
    return `${start} That is the product code of ${label(byCode)}; use the product id.`;
  }

  // The ref may have another tag, or none; a slug's last word can look like a tag too.
  const base = slugBase(want);
  const sameName = catalogue.filter((p) => {
    const theirs = slugBase(p.slug);
    return theirs === base || theirs === want;
  });
  if (sameName.length > 0) {
    const names = sameName.slice(0, 3).map(label).join("; ");
    return `${start} Did you mean ${names}?`;
  }

  return `${start} It may have been deleted; store_products with search finds a product by name or code.`;
}
