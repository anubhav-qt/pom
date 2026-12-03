import assert from "node:assert/strict";
import { test } from "node:test";

import { mediaTimingErrors, validate, type Composition } from "./composition";

const SCENE = 'scene "hero"';

test("the live bug: a clip started at its source second is refused", () => {
  const errors = mediaTimingErrors(SCENE, '<video src="asset:1254" data-start="94" muted></video>', 2.78);
  assert.equal(errors.length, 2);
  assert.match(errors[0], /<video src="asset:1254"> has data-start="94", outside the scene \(0 to 2.78 s\)/);
  assert.match(errors[0], /data-media-start/);
  assert.match(errors[1], /needs data-duration/);
});

test("a clip inside the scene with its offset in data-media-start passes", () => {
  const html = '<video src="asset:1254" data-start="0" data-duration="2.78" data-media-start="94" muted></video>';
  assert.deepEqual(mediaTimingErrors(SCENE, html, 2.78), []);
});

test("a clip with no data-start starts at 0 and only needs data-duration", () => {
  assert.deepEqual(mediaTimingErrors(SCENE, '<video src="asset:1" data-duration="2"></video>', 2.78), []);
  assert.match(mediaTimingErrors(SCENE, '<video src="asset:1"></video>', 2.78)[0], /needs data-duration/);
});

test("a clip that runs past the scene's end is refused", () => {
  const errors = mediaTimingErrors(SCENE, '<video src="asset:1" data-start="1" data-duration="2"></video>', 2.78);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /plays to 3 s, past the scene's 2.78 s/);
});

test("ending exactly on the scene's end is fine", () => {
  assert.deepEqual(mediaTimingErrors(SCENE, '<video src="asset:1" data-start="0.78" data-duration="2"></video>', 2.78), []);
});

test("data-start at or past the scene's end, or below 0, is refused", () => {
  assert.equal(mediaTimingErrors(SCENE, '<video src="asset:1" data-start="2.78" data-duration="1"></video>', 2.78).length, 1);
  assert.equal(mediaTimingErrors(SCENE, '<video src="asset:1" data-start="-1" data-duration="1"></video>', 2.78).length, 1);
});

test("odd values are refused, not read as 0", () => {
  assert.match(mediaTimingErrors(SCENE, '<video src="asset:1" data-start="soon" data-duration="1"></video>', 3)[0], /data-start="NaN"/);
  assert.match(mediaTimingErrors(SCENE, '<video src="asset:1" data-duration=""></video>', 3)[0], /must be more than 0/);
  assert.match(mediaTimingErrors(SCENE, '<video src="asset:1" data-duration="0"></video>', 3)[0], /must be more than 0/);
});

test("audio is checked like video, in any case and quoting", () => {
  const errors = mediaTimingErrors(SCENE, "<AUDIO SRC='asset:9' DATA-START=40></AUDIO>", 3);
  assert.equal(errors.length, 2);
  assert.match(errors[0], /<audio src="asset:9"> has data-start="40"/);
});

test("data-media-start and data-playback-start are not read as data-start", () => {
  const html = '<video src="asset:1" data-media-start="94" data-playback-start="50" data-duration="2"></video>';
  assert.deepEqual(mediaTimingErrors(SCENE, html, 3), []);
});

test("every clip in the html is checked, and images are left alone", () => {
  const html = '<img src="chat:1"><video src="asset:1" data-duration="1"></video><video src="asset:2" data-start="9" data-duration="1"></video>';
  const errors = mediaTimingErrors(SCENE, html, 3);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /asset:2/);
});

test("no html means nothing to check", () => {
  assert.deepEqual(mediaTimingErrors(SCENE, undefined, 3), []);
  assert.deepEqual(mediaTimingErrors(SCENE, "", 3), []);
});

function reel(sceneHtml: string, overlayHtml?: string): Composition {
  const c: Composition = {
    width: 1080,
    height: 1080,
    fps: 30,
    duration: 4,
    scenes: [
      { id: "a", start: 0, duration: 2, html: '<div class="t">PariBelle</div>' },
      { id: "b", start: 2, duration: 2, html: sceneHtml },
    ],
  };
  if (overlayHtml) {
    c.overlays = [{ id: "logo", start: 1, duration: 3, html: overlayHtml }];
  }
  return c;
}

test("validate refuses a scene's clip that starts outside it", () => {
  const { errors } = validate(reel('<video src="asset:1254" data-start="94"></video>'), null);
  assert.ok(errors.some((e) => e.startsWith('scene "b": <video src="asset:1254"> has data-start="94"')));
});

test("validate checks an overlay's clips against the overlay's own length", () => {
  const ok = validate(reel('<div class="t">x</div>', '<video src="asset:1" data-duration="3"></video>'), null);
  assert.deepEqual(ok.errors, []);
  const bad = validate(reel('<div class="t">x</div>', '<video src="asset:1" data-duration="4"></video>'), null);
  assert.ok(bad.errors.some((e) => e.startsWith('overlay "logo": <video src="asset:1"> plays to 4 s')));
});

test("the clip template's own video is not checked twice or refused", () => {
  const c = reel("");
  c.scenes[1] = { id: "b", start: 2, duration: 2, template: "clip", params: { video: "asset:1", from: 94 } };
  assert.deepEqual(validate(c, null).errors, []);
});
