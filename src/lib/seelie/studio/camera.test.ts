import assert from "node:assert/strict";
import { test } from "node:test";

import { cameraLine } from "./camera";

const macro = "a 100mm macro lens at f/5.6";

test("a camera that names a lens is kept", () => {
  assert.equal(cameraLine(" a 35mm lens, low angle ", macro), "a 35mm lens, low angle");
  assert.equal(cameraLine("85 mm at f/2.8", macro), "85 mm at f/2.8");
  assert.equal(cameraLine("macro", macro), "macro");
  assert.equal(cameraLine("tilt-shift lens", macro), "tilt-shift lens");
});

test("a camera word that names no lens falls back to the kind's lens", () => {
  assert.equal(cameraLine("catalogue", macro), macro);
  assert.equal(cameraLine("match hero", macro), macro);
  assert.equal(cameraLine("100mmx", macro), macro);
});

test("no camera at all uses the kind's lens, or none", () => {
  assert.equal(cameraLine(undefined, macro), macro);
  assert.equal(cameraLine("   ", macro), macro);
  assert.equal(cameraLine("catalogue", null), null);
});
