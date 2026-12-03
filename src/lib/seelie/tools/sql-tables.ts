import { is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";

import * as schema from "@/db/schema";

/** Tables the reader never sees, and the columns it may see of the ones it half sees. */
export const HIDDEN_TABLES = ["seelie_chats", "seelie_runs", "seelie_messages", "seelie_tool_calls", "seelie_settings"];
export const PARTIAL: Record<string, string[]> = {
  users: ["id", "name", "role", "active", "created_at"],
  channel_accounts: ["id", "channel", "label", "active", "orders_synced_through", "returns_synced_through", "created_at"],
};

/** The columns of one table the reader can see. */
function visibleColumns(table: string, columns: string[]): string[] {
  const allowed = PARTIAL[table];
  if (!allowed) {
    return columns;
  }
  return columns.filter((c) => allowed.includes(c));
}

/**
 * Every table the reader can see with its columns, one per line ("orders: id, channel, …"),
 * read from src/db/schema.ts so it can't go stale.
 */
export function readableTables(): string {
  const lines: string[] = [];
  for (const value of Object.values(schema)) {
    if (!is(value, PgTable)) {
      continue;
    }
    const config = getTableConfig(value);
    if (HIDDEN_TABLES.includes(config.name)) {
      continue;
    }
    const columns = visibleColumns(
      config.name,
      config.columns.map((c) => c.name),
    );
    lines.push(`${config.name}: ${columns.join(", ")}`);
  }
  return lines.sort().join("\n");
}
