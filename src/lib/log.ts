/* The invocation log: what HareWare did, and nothing authoritative. ADR 0007. */

import type { Invocation, Row } from "./db/schema";

export type { Invocation, Row };

/*
  Plain D1 statements rather than drizzle's query builder: the builder cost
  about half a millisecond of CPU a query on a fresh isolate, of the 10 ms a
  request gets (ADR 0016). `./db/schema` is still the table's one description,
  which drizzle-kit writes the migrations from; keep these columns in step
  with it.
*/
const COLUMNS = "id, at, source, action, outcome, summary, actor";

const now = () => Math.floor(Date.now() / 1000);

/**
 * writes one row. Never throws, so a failed write cannot fail what it records.
 */
export async function record(
  db: D1Database | undefined,
  entry: Omit<Invocation, "at">,
) {
  if (!db) return;

  try {
    await db
      .prepare(
        "insert into invocations (at, source, action, outcome, summary, actor) values (?, ?, ?, ?, ?, ?)",
      )
      .bind(
        now(),
        entry.source,
        entry.action,
        entry.outcome,
        entry.summary,
        entry.actor ?? null,
      )
      .run();
  } catch (error) {
    console.error("[log] could not record an invocation", error);
  }
}

/** the newest invocations of these actions, for the log page */
export async function recent(
  db: D1Database,
  actions: Row["action"][],
  limit = 100,
): Promise<Row[]> {
  if (actions.length === 0) return [];
  const { results } = await db
    .prepare(
      `select ${COLUMNS} from invocations where action in (${actions.map(() => "?").join(", ")}) order by at desc limit ?`,
    )
    .bind(...actions, limit)
    .all<Row>();
  return results;
}

/**
 * How the last run of an action from this `source` ended, or null when unknown.
 * Per source, so a failed manual run cannot suppress the next cron alert.
 */
export async function lastOutcome(
  db: D1Database | undefined,
  action: Row["action"],
  source: Row["source"],
): Promise<Row["outcome"] | null> {
  if (!db) return null;

  try {
    const row = await db
      .prepare(
        "select outcome from invocations where action = ? and source = ? order by at desc limit 1",
      )
      .bind(action, source)
      .first<Pick<Row, "outcome">>();

    return row?.outcome ?? null;
  } catch (error) {
    console.error("[log] could not read the last outcome", error);
    return null;
  }
}
