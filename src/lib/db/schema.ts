import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/* one row per thing HareWare did: a cron tick, a manual trigger, a button */
export const invocations = sqliteTable(
  "invocations",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    /** unix seconds */
    at: integer("at").notNull(),
    source: text("source", {
      enum: ["cron", "manual", "button", "command"],
    }).notNull(),
    action: text("action", {
      /* the table also holds rows of features since removed, under names no
         longer listed here; every read names the actions it wants */
      enum: ["social-ping", "mark-posted", "sheet-edit"],
    }).notNull(),
    outcome: text("outcome", {
      enum: ["ok", "skipped", "misconfigured", "failed"],
    }).notNull(),
    /** the line the log page shows */
    summary: text("summary").notNull(),
    /** the Discord user behind it, if any */
    actor: text("actor"),
  },
  // the log page reads newest-first
  (table) => [index("invocations_at").on(table.at)],
);

export type Invocation = typeof invocations.$inferInsert;
export type Row = typeof invocations.$inferSelect;
