/* It is always this day in the tests, and time runs on from it. The pages
   open on ranges that end today (the last three months, this semester), so on
   the real day an article "three days ago" leaves the semester each January
   and June, and one dated 2026 leaves the page for good. Either would fail
   the check every merge needs, with nothing broken. */
const TODAY = "2026-11-09T16:00:00Z";

const ahead = Date.parse(TODAY) - Date.now();

globalThis.Date = new Proxy(Date, {
  construct: (real, args: unknown[], target) =>
    Reflect.construct(
      real,
      args.length > 0 ? args : [real.now() + ahead],
      target,
    ) as object,
  get: (real, key) =>
    key === "now"
      ? () => real.now() + ahead
      : (Reflect.get(real, key) as unknown),
});
