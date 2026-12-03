import assert from "node:assert/strict";
import { test } from "node:test";

import { missingRouteText, routeLines } from "./store-routes";

const doc = {
  paths: {
    "/api/v1/vendors/me": { get: { summary: "My vendor", tags: ["vendors"] } },
    "/api/v1/vendors/{id}": {
      patch: { summary: "Edit a vendor", parameters: [{ name: "id", in: "path", required: true }] },
    },
    "/api/v1/products": { get: { summary: "List products", parameters: [{ name: "page", in: "query" }] } },
  },
};

test("route lines show method, path, summary, tags and parameters", () => {
  assert.deepEqual(routeLines(doc), [
    "GET /vendors/me — My vendor [vendors]",
    "PATCH /vendors/{id} — Edit a vendor (path:id*)",
    "GET /products — List products (query:page)",
  ]);
  assert.deepEqual(routeLines(doc, "PRODUCTS"), ["GET /products — List products (query:page)"]);
});

test("a missing route lists the real routes that start the same way", () => {
  const text = missingRouteText("GET /vendors: Cannot GET /api/v1/vendors", "/vendors?page=1", doc);
  assert.equal(
    text,
    "GET /vendors: Cannot GET /api/v1/vendors\nThere is no such route. The routes under /vendors:\nGET /vendors/me — My vendor [vendors]\nPATCH /vendors/{id} — Edit a vendor (path:id*)",
  );
  assert.match(missingRouteText("x", "/api/v1/vendors", doc), /routes under \/vendors/);
});

test("with nothing close, it points at store_api_routes", () => {
  assert.equal(missingRouteText("m", "/admin/vendors", doc), "m\nThere is no such route; store_api_routes lists every route.");
  assert.equal(missingRouteText("m", "/", doc), "m\nThere is no such route; store_api_routes lists every route.");
});

test("a long list is cut, with the rest counted", () => {
  const paths: Record<string, Record<string, object>> = {};
  for (let i = 0; i < 15; i++) {
    paths[`/orders/r${i}`] = { get: {} };
  }
  const text = missingRouteText("m", "/orders/x", { paths });
  assert.equal(text.split("\n").length, 2 + 12 + 1);
  assert.match(text, /\(3 more: store_api_routes with filter "\/orders"\)$/);
});
