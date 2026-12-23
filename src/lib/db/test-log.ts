import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

/**
 * An empty log for tests. D1 is SQLite, so this is the real migrations and runs
 * the real queries, behind as much of D1's interface as ~/lib/log uses
 */
export function testLog(): D1Database {
  const db = new DatabaseSync(":memory:");
  const dir = new URL("../../../migrations/", import.meta.url);
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")))
    db.exec(readFileSync(new URL(file, dir), "utf8"));

  const prepare = (sql: string) => ({
    bind: (...values: (string | number | null)[]) => ({
      run: () => Promise.resolve(db.prepare(sql).run(...values)),
      all: () => Promise.resolve({ results: db.prepare(sql).all(...values) }),
      first: () => Promise.resolve(db.prepare(sql).get(...values) ?? null),
    }),
  });
  return { prepare } as unknown as D1Database;
}
