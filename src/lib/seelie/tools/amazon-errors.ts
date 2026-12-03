/** What the Amazon adapter throws: a message and, when Amazon answered, its JSON body. */
interface AmazonCallError {
  message?: string;
  body?: string;
}

/** True when Amazon answered that the SKU, item or listing isn't there. */
export function isAmazonNotFound(err: unknown): boolean {
  if (typeof err !== "object" || err === null) {
    return false;
  }
  const body = (err as AmazonCallError).body;
  if (typeof body !== "string") {
    return false;
  }
  return body.includes('"NOT_FOUND"');
}

/** The plain line for a seller SKU Amazon doesn't have, naming our own SKU when it was mapped. */
export function noAmazonListingText(amazonSku: string, ourSku: string): string {
  if (amazonSku === ourSku) {
    return `Amazon has no listing with seller SKU ${amazonSku}. amazon_listings lists ours.`;
  }
  return `Amazon has no listing with seller SKU ${amazonSku} (our SKU ${ourSku}). amazon_listings lists ours.`;
}
