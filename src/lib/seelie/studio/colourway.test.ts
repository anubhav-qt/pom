import assert from "node:assert/strict";
import { test } from "node:test";

import { andList, coloursNamed, colourwayFor, lockColours, matchColour, namesColour, photosForLook, photosOfColour } from "./colourway";

const colours = ["bright pink", "dusty pink", "green", "rust orange"];

// The photos of shoot 94's garment, as gather saved them.
const photos = [
  { ref: "asset:1258", view: "worn front", note: "bright pink" },
  { ref: "asset:1259", view: "worn front", note: "dusty pink" },
  { ref: "asset:1260", view: "worn front and detail", note: "green" },
  { ref: "asset:1261", view: "worn front", note: "bright pink" },
  { ref: "asset:1263", view: "worn front", note: "rust orange" },
  { ref: "asset:1262", view: "colour collage", note: "four colours" },
  { ref: "asset:1270", view: "detail", note: "neckline embroidery" },
];

test("a look's colour is matched to the spec's spelling, or not at all", () => {
  assert.equal(matchColour(" Dusty Pink ", colours), "dusty pink");
  assert.equal(matchColour("pink", colours), null);
  assert.equal(matchColour("", colours), null);
});

test("a garment of several colours needs the look to name one of them", () => {
  assert.deepEqual(colourwayFor("Dusty pink", colours), { colour: "dusty pink" });
  assert.deepEqual(colourwayFor(undefined, colours), {
    error: "The garment comes in bright pink, dusty pink, green, rust orange: say which one this look shows (colour).",
  });
  assert.deepEqual(colourwayFor("  ", colours), colourwayFor(undefined, colours));
  assert.deepEqual(colourwayFor("pink", colours), {
    error: '"pink" isn\'t one of the garment\'s colourways (bright pink, dusty pink, green, rust orange).',
  });
});

test("a garment of one colour, or none written, needs no choice", () => {
  assert.deepEqual(colourwayFor(undefined, ["maroon"]), { colour: null });
  assert.deepEqual(colourwayFor("maroon", ["maroon"]), { colour: null });
  assert.deepEqual(colourwayFor(undefined, []), { colour: null });
  assert.deepEqual(colourwayFor(undefined, ["maroon", " "]), { colour: null });
});

test("a longer colour name wins over the shorter one inside it", () => {
  assert.deepEqual(coloursNamed("dusty pink", ["pink", "dusty pink"]), ["dusty pink"]);
  assert.deepEqual(coloursNamed("Pink and green", ["pink", "green"]), ["pink", "green"]);
  assert.deepEqual(coloursNamed("worn front", colours), []);
});

test("a dusty pink look sees only dusty pink photos and colourless details", () => {
  const refs = photosOfColour(photos, "dusty pink", colours).map((p) => p.ref);
  assert.deepEqual(refs, ["asset:1259", "asset:1270"]);
});

test("photos of every colour, or of two colours, are left out", () => {
  const two = [{ view: "worn front", note: "green and rust orange" }];
  assert.deepEqual(photosOfColour(two, "green", colours), []);
  assert.deepEqual(photosOfColour([{ view: "flat", note: "all colours" }], "green", colours), []);
});

test("a colour with no photo gives none", () => {
  assert.deepEqual(
    photosOfColour(photos, "rust orange", colours).map((p) => p.ref),
    ["asset:1263", "asset:1270"],
  );
  assert.deepEqual(photosOfColour(photos.slice(0, 2), "green", colours), []);
});

test("a photo names one colourway only when it names no other", () => {
  assert.equal(namesColour({ view: "worn front", note: "Dusty Pink" }, "dusty pink", colours), true);
  assert.equal(namesColour({ view: "worn front", note: "bright pink" }, "dusty pink", colours), false);
  assert.equal(namesColour({ view: "flat", note: "dusty pink and green" }, "dusty pink", colours), false);
  assert.equal(namesColour({ view: "detail" }, "dusty pink", colours), false);
});

test("a look sends every photo unless the product has colourways and it names one", () => {
  assert.equal(photosForLook(photos, undefined, ["maroon"]).length, photos.length);
  assert.equal(photosForLook(photos, undefined, colours).length, photos.length);
  assert.equal(photosForLook(photos, "pink", colours).length, photos.length);
  assert.deepEqual(photosForLook(photos, "Dusty Pink", colours).map((p) => p.ref), ["asset:1259", "asset:1270"]);
});

test("the lock asks for the look's colourway and the shared colours, not the others", () => {
  assert.deepEqual(lockColours("dusty pink", ["dusty pink", "gold zari", "Green"], colours), {
    shown: ["dusty pink", "gold zari"],
    others: ["bright pink", "green", "rust orange"],
  });
  assert.deepEqual(lockColours("dusty pink", [], colours).shown, ["dusty pink"]);
});

test("a list reads as words", () => {
  assert.equal(andList([]), "");
  assert.equal(andList(["a"]), "a");
  assert.equal(andList(["a", "b"]), "a and b");
  assert.equal(andList(["a", "b", "c"]), "a, b and c");
});
