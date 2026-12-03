/**
 * A product sold in several colourways is shot one colourway at a time. The image model
 * copies every product photo it gets, so a dusty pink look must only see the dusty pink
 * photos: given the bright pink, green and rust ones too, it mixes their motifs and hues.
 * A photo's colourway is read from its note and view ("worn front", note "dusty pink").
 */

/** The colourway the look names, in the spec's own spelling, or null if it isn't one. */
export function matchColour(colour: string, colourways: string[]): string | null {
  const want = colour.trim().toLowerCase();
  const found = colourways.find((c) => c.trim().toLowerCase() === want);
  if (!found) {
    return null;
  }
  return found.trim();
}

/**
 * The one colourway a look shows. A product sold in one colourway needs no choice; one sold
 * in several must name which, or the image model gets every colourway's photos at once.
 */
export function colourwayFor(colour: string | undefined, colourways: string[]): { colour: string | null } | { error: string } {
  const named = colourways.map((c) => c.trim()).filter(Boolean);
  if (named.length < 2) {
    return { colour: null };
  }
  const list = named.join(", ");
  if (!colour?.trim()) {
    return { error: `The garment comes in ${list}: say which one this look shows (colour).` };
  }
  const found = matchColour(colour, named);
  if (!found) {
    return { error: `"${colour.trim()}" isn't one of the garment's colourways (${list}).` };
  }
  return { colour: found };
}

/** The colourways a photo's words name; "pink" doesn't count inside "dusty pink". */
export function coloursNamed(text: string, colourways: string[]): string[] {
  const words = text.toLowerCase();
  const named = colourways.filter((c) => c.trim() && words.includes(c.trim().toLowerCase()));
  return named.filter((c) => !named.some((other) => other !== c && other.toLowerCase().includes(c.toLowerCase())));
}

/** A photo of every colourway at once ("colour collage", "four colours"). */
function showsAllColours(text: string): boolean {
  return /colou?rs\b|collage/i.test(text);
}

interface ColourPhoto {
  view: string;
  note?: string;
}

function photoText(photo: ColourPhoto): string {
  return `${photo.view} ${photo.note ?? ""}`;
}

/** The photo names this colourway and no other. */
export function namesColour(photo: ColourPhoto, colour: string, colourways: string[]): boolean {
  const named = coloursNamed(photoText(photo), colourways);
  if (named.length !== 1) {
    return false;
  }
  return named[0].toLowerCase() === colour.toLowerCase();
}

/**
 * The photos a look of one colourway may use: those naming that colourway, and those naming
 * none (a detail of the shared embroidery). Photos of other colourways, and photos of every
 * colourway at once, are left out.
 */
export function photosOfColour<P extends ColourPhoto>(photos: P[], colour: string, colourways: string[]): P[] {
  return photos.filter((photo) => {
    const named = coloursNamed(photoText(photo), colourways);
    if (named.length === 0) {
      return !showsAllColours(photoText(photo));
    }
    return namesColour(photo, colour, colourways);
  });
}

/** The photos a look sends: all of them, or only its colourway's when the product has several. */
export function photosForLook<P extends ColourPhoto>(photos: P[], colour: string | undefined, colourways: string[]): P[] {
  const way = colourwayFor(colour, colourways);
  if ("error" in way) {
    return photos;
  }
  if (!way.colour) {
    return photos;
  }
  return photosOfColour(photos, way.colour, colourways);
}

/**
 * The colours the garment lock asks for in a look of one colourway: that colourway first,
 * then the garment's other colours (zari, embroidery) that aren't another colourway.
 */
export function lockColours(colour: string, colours: string[], colourways: string[]): { shown: string[]; others: string[] } {
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const others = colourways.map((c) => c.trim()).filter((c) => c && !same(c, colour));
  const shared = colours.map((c) => c.trim()).filter((c) => c && !same(c, colour) && !others.some((o) => same(o, c)));
  return { shown: [colour, ...shared], others };
}

/** "a", "a and b", "a, b and c". */
export function andList(items: string[]): string {
  if (items.length < 2) {
    return items.join("");
  }
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}
