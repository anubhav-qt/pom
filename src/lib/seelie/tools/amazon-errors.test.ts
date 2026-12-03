import assert from "node:assert/strict";
import { test } from "node:test";

import { isAmazonNotFound, noAmazonListingText } from "./amazon-errors";

test("Amazon's NOT_FOUND answer is recognised", () => {
  const err = { message: "[amazon] GET /listings/… failed", body: '{"errors":[{"code":"NOT_FOUND","message":"SKU \'PB-053-NAVY-M\' not found"}]}' };
  assert.equal(isAmazonNotFound(err), true);
});

test("other errors, or no body, are not NOT_FOUND", () => {
  assert.equal(isAmazonNotFound({ message: "x", body: '{"errors":[{"code":"InvalidInput"}]}' }), false);
  assert.equal(isAmazonNotFound({ message: "network down" }), false);
  assert.equal(isAmazonNotFound(new Error("boom")), false);
  assert.equal(isAmazonNotFound(null), false);
  assert.equal(isAmazonNotFound("NOT_FOUND"), false);
});

test("the plain line names our SKU only when it differs", () => {
  assert.equal(noAmazonListingText("PB-053-NAVY-M", "PB-053-NAVY-M"), "Amazon has no listing with seller SKU PB-053-NAVY-M. amazon_listings lists ours.");
  assert.equal(
    noAmazonListingText("70-Z3GA-UV01", "PB-053-NAVY-M"),
    "Amazon has no listing with seller SKU 70-Z3GA-UV01 (our SKU PB-053-NAVY-M). amazon_listings lists ours.",
  );
});
