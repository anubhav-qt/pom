import assert from "node:assert/strict";
import { test } from "node:test";

import { accountLine, missingAccountError, notAmazonError } from "./account-text";

// The live accounts: only Amazon is connected.
const amazon = { id: 2, channel: "amazon", label: "Paribelle — Amazon (production)", active: true };
const site = { id: 5, channel: "paribelle", label: "paribelle.in shop", active: true };

test("an account reads as its id, channel and label", () => {
  assert.equal(accountLine(amazon), "2 Amazon 'Paribelle — Amazon (production)'");
  assert.equal(accountLine(site), "5 paribelle.in 'paribelle.in shop'");
  assert.equal(accountLine({ id: 9, channel: "etsy", label: "x" }), "9 etsy 'x'");
});

test("a guessed account id lists the real ones and says to leave accountId out", () => {
  assert.equal(
    missingAccountError(0, [amazon]),
    "No marketplace account 0. The accounts are: 2 Amazon 'Paribelle — Amazon (production)'. Leave accountId out to use the connected account.",
  );
  assert.match(missingAccountError(1, [amazon, site]), /2 Amazon .*, 5 paribelle.in/);
});

test("with no accounts at all it says none is connected", () => {
  assert.equal(missingAccountError(1, []), "No marketplace account 1: none is connected.");
});

test("naming a non-Amazon account for an Amazon job names the Amazon account", () => {
  assert.equal(
    notAmazonError(5, [amazon, site]),
    "Account 5 paribelle.in 'paribelle.in shop' isn't an Amazon account. The Amazon account is 2 Amazon 'Paribelle — Amazon (production)'; leave accountId out to use it.",
  );
});

test("no Amazon account at all says so", () => {
  assert.equal(notAmazonError(undefined, [site]), "No Amazon account is connected.");
  assert.equal(notAmazonError(5, [site]), "No Amazon account is connected.");
});

test("an Amazon account that isn't active is named", () => {
  assert.equal(notAmazonError(undefined, [{ ...amazon, active: false }]), "No active Amazon account: 2 Amazon 'Paribelle — Amazon (production)' isn't active.");
});
