import assert from "node:assert/strict";
import { test } from "node:test";

import { readableTables } from "./sql-tables";

const lines = readableTables().split("\n");
const columnsOf = (table: string) => lines.find((l) => l.startsWith(`${table}: `))?.slice(table.length + 2).split(", ") ?? null;

test("the real columns are listed for the tables GPT guessed wrong", () => {
  assert.ok(columnsOf("seelie_videos")?.includes("composition"));
  assert.ok(!columnsOf("seelie_videos")?.includes("storyboard"));
  assert.ok(columnsOf("seelie_assets")?.includes("file"));
  assert.ok(!columnsOf("seelie_assets")?.includes("path"));
  assert.ok(!columnsOf("reel_jobs")?.includes("video_id"));
  assert.ok(columnsOf("order_items")?.includes("external_sku"));
  assert.ok(!columnsOf("order_items")?.includes("sku"));
});

test("hidden tables are left out", () => {
  for (const table of ["seelie_chats", "seelie_runs", "seelie_messages", "seelie_tool_calls", "seelie_settings"]) {
    assert.equal(columnsOf(table), null);
  }
});

test("half-hidden tables show only their readable columns", () => {
  assert.deepEqual(columnsOf("users"), ["id", "name", "role", "active", "created_at"]);
  assert.ok(!columnsOf("channel_accounts")?.includes("credentials"));
});

test("tables come sorted, one per line", () => {
  assert.deepEqual([...lines].sort(), lines);
  assert.ok(lines.length > 20);
});
