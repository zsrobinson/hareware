/*
  The club's Sheet: the few facts WordPress does not hold, and the board's
  views of the archive. Four tabs, each read by its header row so the columns
  can be in any order:

    Overrides  who a printed byline really is, on one article
    Labels     which paragraph labels are credit lines, and their roles
    Ignored    articles whose problems are intended
    Views      each archive page's views, shared by the board (ADR 0015)

  HareWare reads it on every load and writes it from the signed-in pages, so
  nobody needs to open it in normal use. What it says is private: it never
  reaches WordPress, the repository, the log, or a page outside the board's.
*/

import { widest, type Rows, type Sheets } from "~/lib/services/google/sheets";
import { DEFAULT_LABELS, ROLES, isRole, type Label, type Role } from "./labels";

const TABS = {
  overrides: "Overrides",
  labels: "Labels",
  ignored: "Ignored",
  views: "Views",
} as const;
type Tab = keyof typeof TABS;

/** each tab's columns, in the order HareWare writes them */
const COLUMNS: Record<Tab, string[]> = {
  overrides: ["post_id", "role", "byline", "real_name", "note"],
  labels: ["label", "role"],
  ignored: ["post_id", "names", "note"],
  views: ["id", "page", "position", "view", "updated by", "updated at"],
};

/**
 * One fact about one article's credits: who a printed byline really is there,
 * or, with no `byline`, someone the article does not print. A row never
 * reaches past its own article (ADR 0013).
 */
export type Override = {
  postId: number;
  /** null for any role */
  role: Role | null;
  /** the printed name this replaces; null to add someone unprinted */
  byline: string | null;
  realName: string;
  note: string;
};

/**
 * something someone decided is fine: an article whose problems are intended,
 * or two similar names that are different people
 */
export type Ignored = {
  postId: number | null;
  /** a pair of names, as `pairKey` writes it */
  names: string | null;
  note: string;
};

/**
 * a row with a byline and no post id: it counts nowhere (ADR 0013), and
 * Settings offers to set it on the articles that print it
 */
export type Unscoped = {
  byline: string;
  role: Role | null;
  realName: string;
  note: string;
};

/**
 * A row of the Views tab as it stands. The declaration is the browser's to
 * read and check, as it reads a view from a link: the Worker passes it on as
 * the text it is (ADR 0012, ADR 0015).
 */
export type ViewRow = {
  row: number;
  id: string;
  page: string;
  position: string;
  view: string;
  updatedBy: string;
  updatedAt: string;
};

/** a row the Sheet holds that HareWare could not use, and why */
export type SheetProblem = { tab: string; row: number; message: string };

export type SheetState =
  | { status: "unconfigured"; missing: string[] }
  | { status: "failed"; reason: string }
  | {
      status: "read";
      overrides: Override[];
      unscoped: Unscoped[];
      ignored: Ignored[];
      /** null when the Labels tab is absent or empty: the defaults apply */
      labels: Label[] | null;
      /** every row of the Views tab with anything in it, unread */
      views: ViewRow[];
      problems: SheetProblem[];
      /** which tabs exist; a missing one is created on the first write */
      tabs: Record<Tab, boolean>;
    };

/* ---- reading -------------------------------------------------------------- */

export async function readSheet(sheets: Sheets): Promise<SheetState> {
  try {
    const found = await sheets.read(Object.values(TABS));
    const problems: SheetProblem[] = [];

    const read = table("overrides", found.get(TABS.overrides), problems)
      .map((row) => toOverride(row, problems))
      .filter((o) => o !== undefined);
    const overrides = read.filter((o): o is Override => "postId" in o);
    const unscoped = read.filter((o): o is Unscoped => !("postId" in o));
    const ignored = table("ignored", found.get(TABS.ignored), problems)
      .map((row) => toIgnored(row, problems))
      .filter((i): i is Ignored => i !== undefined);
    const labels = table("labels", found.get(TABS.labels), problems)
      .map((row) => toLabel(row, problems))
      .filter((l): l is Label => l !== undefined);

    return {
      status: "read",
      overrides,
      unscoped,
      ignored,
      labels: labels.length > 0 ? labels : null,
      views: table("views", found.get(TABS.views), problems).map(toViewRow),
      problems,
      tabs: {
        overrides: found.has(TABS.overrides),
        labels: found.has(TABS.labels),
        ignored: found.has(TABS.ignored),
        views: found.has(TABS.views),
      },
    };
  } catch (error) {
    return {
      status: "failed",
      reason: String(error instanceof Error ? error.message : error),
    };
  }
}

/** the labels in force: the Sheet's when it has any */
export function labelsIn(state: SheetState): Label[] {
  return state.status === "read" && state.labels
    ? state.labels
    : DEFAULT_LABELS;
}

type Row = { row: number; cells: Record<string, string> };

/**
 * what a tab's first row names, or HareWare's own column order when it names
 * none of them. `trouble` is why the tab must not be written: a column that
 * cannot be told apart would be lost from every row. Only a missing `note` is
 * no trouble, as nothing is read wrong without one: it is counted as the
 * column after the last with anything in it, and the next save heads it
 */
function headings(tab: Tab, rows: Rows) {
  const known = COLUMNS[tab];
  if (rows.length === 0)
    return { columns: known, hasHeader: false, trouble: null };
  const first = rows[0]!.map((cell) => cell.trim().toLowerCase());
  if (!first.some((cell) => known.includes(cell)))
    return {
      columns: known,
      hasHeader: false,
      trouble: `The first row of the Sheet's ${TABS[tab]} tab must be its headings: ${known.join(", ")}. Nothing can be saved there until it is.`,
    };
  if (known.includes("note") && !first.includes("note")) {
    while (first.length < widest(rows)) first.push("");
    first.push("note");
  }
  const wrong = known.filter(
    (name) => first.filter((cell) => cell === name).length !== 1,
  );
  return {
    columns: first,
    hasHeader: true,
    trouble:
      wrong.length > 0
        ? `The first row of the Sheet's ${TABS[tab]} tab must have each of these headings once: ${wrong.join(", ")}. Nothing can be saved there until it does.`
        : null,
  };
}

/**
 * a tab's rows keyed by column name, from its header when it has one. A tab
 * typed in by hand without a header is read in HareWare's column order
 */
function table(
  tab: Tab,
  rows: Rows | undefined,
  problems: SheetProblem[],
): Row[] {
  if (!rows || rows.length === 0) return [];
  const { columns, hasHeader, trouble } = headings(tab, rows);
  if (trouble) problems.push({ tab: TABS[tab], row: 1, message: trouble });

  return rows
    .slice(hasHeader ? 1 : 0)
    .map((cells, index) => ({
      row: index + (hasHeader ? 2 : 1),
      cells: Object.fromEntries(
        columns.map((name, i) => [name, (cells[i] ?? "").trim()]),
      ),
    }))
    .filter(({ cells }) => Object.values(cells).some(Boolean));
}

function postIdOf(raw: string): number | null | undefined {
  if (!raw) return null;
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : undefined;
}

function roleOf(raw: string): Role | null | undefined {
  if (!raw) return null;
  const role = raw.toLowerCase();
  return isRole(role) ? role : undefined;
}

function toOverride(
  { row, cells }: Row,
  problems: SheetProblem[],
): Override | Unscoped | undefined {
  const postId = postIdOf(cells.post_id ?? "");
  const role = roleOf(cells.role ?? "");
  const byline = cells.byline || null;
  const realName = cells.real_name ?? "";
  const complaint =
    postId === undefined
      ? `"${cells.post_id}" is not a WordPress post id`
      : role === undefined
        ? `role must be blank or one of ${ROLES.join(", ")}, not "${cells.role}"`
        : !realName
          ? "real_name is empty"
          : postId === null && !byline
            ? "the row needs a post_id"
            : !byline && !role
              ? "a row that adds someone needs a role"
              : undefined;
  if (complaint) {
    problems.push({ tab: TABS.overrides, row, message: complaint });
    return undefined;
  }
  if (postId === null)
    return {
      byline: byline!,
      role: role as Role | null,
      realName,
      note: cells.note ?? "",
    };
  return {
    postId: postId as number,
    role: role as Role | null,
    byline,
    realName,
    note: cells.note ?? "",
  } satisfies Override;
}

const toViewRow = ({ row, cells }: Row): ViewRow => ({
  row,
  id: cells.id ?? "",
  page: cells.page ?? "",
  position: cells.position ?? "",
  view: cells.view ?? "",
  updatedBy: cells["updated by"] ?? "",
  updatedAt: cells["updated at"] ?? "",
});

function toIgnored({ row, cells }: Row, problems: SheetProblem[]) {
  const postId = postIdOf(cells.post_id ?? "");
  const names = cells.names || null;
  if (postId === undefined || (postId === null && !names)) {
    problems.push({
      tab: TABS.ignored,
      row,
      message:
        postId === undefined
          ? `"${cells.post_id}" is not a WordPress post id`
          : "the row needs a post_id or a pair of names",
    });
    return undefined;
  }
  return { postId, names, note: cells.note ?? "" } satisfies Ignored;
}

function toLabel({ row, cells }: Row, problems: SheetProblem[]) {
  const label = (cells.label ?? "").replace(/:$/, "").trim();
  const role = roleOf(cells.role ?? "");
  if (!label || !role) {
    problems.push({
      tab: TABS.labels,
      row,
      message: !label
        ? "label is empty"
        : `role must be one of ${ROLES.join(", ")}, not "${cells.role}"`,
    });
    return undefined;
  }
  return { label, role } satisfies Label;
}

/* ---- writing -------------------------------------------------------------- */

/*
  Every write reads the tab, makes one change to what it just read, and writes
  the tab back whole in one call. A change says what it takes the tab to hold
  ("this byline was X, now Y"); where the tab says otherwise, someone else
  changed the same thing, and it is refused rather than either side lost. Rows
  and columns HareWare does not know go back as they were.

  Google offers no lock, so one gap is left: a save that reads the tab between
  another's read and its write overwrites that other save whole. The gap is the
  one call that writes, with nothing done in between.
*/

/** refused because of what the Sheet says now: someone changed it meanwhile */
export class SheetConflict extends Error {}

/**
 * `change` is given the rows with HareWare's columns first, in its order, and
 * then the tab's others, which a row keeps by keeping its cells. It may change
 * the rows in place, and returns null when the tab already says it all
 */
async function rewrite(
  sheets: Sheets,
  tab: Tab,
  change: (rows: Rows) => Rows | null,
): Promise<void> {
  const title = TABS[tab];
  const found = await sheets.read([title]);
  const old = found.get(title) ?? [];
  const { columns, trouble } = headings(tab, old);
  if (trouble) throw new Error(trouble);

  /* where each column is in the tab: HareWare's, then the rest */
  const known = COLUMNS[tab].map((name) => columns.indexOf(name));
  const places = [
    ...known,
    ...Array.from({ length: widest(old) }, (_, at) => at).filter(
      (at) => !known.includes(at),
    ),
  ];
  const changed = change(
    old.slice(1).map((cells) => places.map((at) => cells[at] ?? "")),
  );
  if (!changed) return;

  if (!found.has(title)) await sheets.addTab(title);
  await sheets.replace(
    title,
    [
      /* as typed, with `note` where it was missing */
      columns.map((name, at) => old[0]?.[at] || name),
      ...changed.map((cells) => {
        const row: string[] = [];
        places.forEach((at, i) => (row[at] = cells[i] ?? ""));
        return row;
      }),
    ],
    old,
  );
}

const blank = (cells: string[]) => cells.every((cell) => !cell.trim());

/* a post id as typed: "0123" and "123" are one article */
const isPost = (cell: string, postId: number) =>
  cell.trim() !== "" && Number(cell.trim()) === postId;

/** someone a byline is. Without a `note`, a row keeps the one it has, and a
    new row is signed */
export type Named = { realName: string; note?: string };

/**
 * Who one byline is on one article and role: it was these people, now it is
 * those. No `byline` is the people a role adds that the article does not
 * print, no `role` a row for any role, and no `postId` a row that counts
 * nowhere (ADR 0013). The other way round, it is its own undo.
 */
export type CreditChange = {
  postId: number | null;
  role: Role | null;
  byline: string | null;
  was: Named[];
  now: Named[];
};

/** which change a row belongs to: a post id typed "0123" is 123 */
export const creditKey = (
  postId: string | number | null,
  role: string | null,
  byline: string | null,
) =>
  [
    String(postId ?? "").trim() && Number(postId),
    (role ?? "").trim().toLowerCase(),
    fold(byline ?? ""),
  ].join("|");

/** whether these rows' names are those people, whatever their order */
const arePeople = (names: string[], people: Named[]) =>
  names.every((name) => people.some((p) => same(name, p.realName))) &&
  people.every((p) => names.some((name) => same(name, p.realName)));

/**
 * makes changes to who bylines are, all of them or none. Only a row whose
 * name goes is removed and only a name not there is added, so the rest keep
 * their notes; a row with no name yet is nobody's to judge, and stays.
 *
 * One byline's roles on an article are judged together: all are as they were,
 * or all are as wanted already, as when a save is sent twice. A row for any
 * role that has gone, beside a role still to be given its name, is one that
 * someone else split first, and that name may be one they removed
 */
export async function changeCredits(
  sheets: Sheets,
  changes: CreditChange[],
  note = "",
) {
  await rewrite(sheets, "overrides", (rows) => {
    const REAL_NAME = 3;
    const NOTE = 4;
    const byKey = new Map(
      changes.map((c) => [
        creditKey(c.postId, c.role, c.byline),
        { ...c, there: [] as Rows },
      ]),
    );
    for (const cells of rows) {
      const [postId, role, byline, realName] = cells;
      if (realName!.trim())
        byKey.get(creditKey(postId!, role!, byline!))?.there.push(cells);
    }

    const all = [...byKey.values()].map((change) => ({
      ...change,
      names: change.there.map((cells) => cells[REAL_NAME]!),
      group: creditKey(change.postId, null, change.byline),
    }));
    const groups = Map.groupBy(all, (change) => change.group);

    const gone = new Set<string[]>();
    const added: Rows = [];
    for (const { postId, role, byline, now, there, group } of all) {
      const together = groups.get(group)!;
      if (
        !together.every(({ names, was }) => arePeople(names, was)) &&
        !together.every(({ names, now }) => arePeople(names, now))
      )
        throw new SheetConflict(
          postId === null
            ? `Someone changed the rows for “${byline}” that name no article`
            : `Someone changed who ${byline ? `“${byline}” is` : "is added"} on article ${postId} meanwhile`,
        );
      for (const cells of there)
        if (!now.some((person) => same(person.realName, cells[REAL_NAME]!)))
          gone.add(cells);
      for (const person of now) {
        const kept = there.find((c) => same(c[REAL_NAME]!, person.realName));
        if (kept) {
          kept[REAL_NAME] = person.realName;
          kept[NOTE] = person.note ?? kept[NOTE]!;
        } else
          added.push([
            String(postId ?? ""),
            role ?? "",
            byline ?? "",
            person.realName,
            person.note ?? note,
          ]);
      }
    }
    return [...rows.filter((cells) => !gone.has(cells)), ...added];
  });
}

/**
 * One credit label added (it `was` null), changed, or removed (`now` null).
 * `at` puts an added one back where it was in the list. `fromDefaults` says
 * the page showed the defaults, because the tab had none
 */
export type LabelChange = {
  was: Label | null;
  now: Label | null;
  at?: number;
  fromDefaults: boolean;
};

export async function changeLabel(
  sheets: Sheets,
  { was, now, at, fromDefaults }: LabelChange,
) {
  await rewrite(sheets, "labels", (rows) => {
    const labelIn = ([label, role]: string[]) =>
      toLabel({ row: 0, cells: { label: label!, role: role! } }, []);
    /* the first label written puts the defaults in the tab with it, or it
       alone would replace them (see `labelsIn`) */
    if (!rows.some(labelIn)) {
      if (!fromDefaults)
        throw new SheetConflict("Someone cleared the Labels tab meanwhile");
      rows.push(...DEFAULT_LABELS.map(({ label, role }) => [label, role]));
    }

    const is = (label: Label | null) => (cells: string[]) => {
      const read = labelIn(cells);
      return Boolean(
        label &&
        read &&
        same(read.label, label.label) &&
        read.role === label.role,
      );
    };
    const isWas = is(was);
    const there = rows.some(isWas);
    if (!there && (now === null || rows.some(is(now)))) return null;
    if (was && !there)
      throw new SheetConflict(
        `Someone changed the label “${was.label}:” meanwhile`,
      );
    if (
      now &&
      rows.some(
        (cells) =>
          !isWas(cells) && same(labelIn(cells)?.label ?? "", now.label),
      )
    )
      throw new SheetConflict(`“${now.label}:” is already a label`);

    if (now === null) {
      const rest = rows.filter((cells) => !isWas(cells));
      if (!rest.some(labelIn))
        throw new SheetConflict(
          "Keep at least one label, or nothing is read as a credit",
        );
      return rest;
    }
    if (was)
      return rows.map((cells) =>
        isWas(cells) ? [now.label, now.role, ...cells.slice(2)] : cells,
      );
    const next = rows.filter(labelIn)[at ?? Infinity];
    const place = next ? rows.indexOf(next) : rows.length;
    return rows.toSpliced(place, 0, [now.label, now.role]);
  });
}

/** lists an article as fine as it is, or takes it off that list */
export async function setIgnored(
  sheets: Sheets,
  postId: number,
  ignored: boolean,
  note = "",
) {
  await listed(
    sheets,
    ([id]) => isPost(id!, postId),
    ignored ? [String(postId), "", note] : null,
  );
}

/* the Ignored tab with a row for this, or none; a row already there stays as
   whoever wrote it left it */
const listed = (
  sheets: Sheets,
  isIt: (cells: string[]) => boolean,
  row: string[] | null,
) =>
  rewrite(sheets, "ignored", (rows) => {
    if (rows.some(isIt) === (row !== null)) return null;
    return row ? [...rows, row] : rows.filter((cells) => !isIt(cells));
  });

/** records that two similar names are different people, or undoes it */
export async function setDifferentPeople(
  sheets: Sheets,
  names: [string, string],
  different: boolean,
  note = "",
) {
  const key = pairKey(names);
  await listed(
    sheets,
    ([, names]) => names!.trim() === key,
    different ? ["", key, note] : null,
  );
}

/** a pair of names as the Ignored tab stores it, in a fixed order */
export function pairKey(names: [string, string]) {
  return [...names].sort().join(" | ");
}

/** names compared as people type them: case and spacing do not count */
export const same = (a: string, b: string) => fold(a) === fold(b);
const fold = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

/* ---- views ---------------------------------------------------------------- */

/** the archive pages that have views, as the Views tab's page column names them */
export const PAGES = ["articles", "people"] as const;
export type Page = (typeof PAGES)[number];
export const isPage = (value: unknown): value is Page =>
  PAGES.includes(value as Page);

/** the declaration format the Views tab holds; a row of another is not read */
export const VIEW_VERSION = 1;

/** a view's id, as its row and a link name it */
export const isViewId = (value: unknown): value is string =>
  typeof value === "string" && /^[a-z0-9][a-z0-9-]{0,47}$/.test(value);

/**
 * A view as the Views tab stores it: the declaration, with `"v": 1`, less
 * its id and page, which are columns of their own. The browser shapes and
 * checks it; here it is only written down.
 */
export type StoredView = { id: string; view: Record<string, unknown> };

/**
 * One change to a page's views. Each carries what its writer's copy was
 * based on: a view's `updated at`, or for a reorder the order it saw.
 */
export type ViewWrite =
  | {
      kind: "save" | "rename";
      id: string;
      view: Record<string, unknown>;
      basedOn: string;
    }
  | {
      kind: "create";
      id: string;
      view: Record<string, unknown>;
      /** where it goes; after the page's last view otherwise */
      position?: number;
    }
  | { kind: "delete"; id: string; basedOn: string }
  | {
      kind: "reorder";
      order: string[];
      basedOn: string[];
      /** ids of rows the page could not read, which keep their places */
      unreadable: string[];
    }
  /** the page's views replaced by its starter set */
  | { kind: "restore" };

/* the Views tab's columns, in HareWare's order */
const ID = 0;
const PAGE = 1;
const POSITION = 2;
const VIEW = 3;
const BY = 4;
const AT = 5;

/** a page's views in order: by position, then as the tab lists them */
export function inOrder<T extends { position: number }>(rows: T[]): T[] {
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => a.row.position - b.row.position || a.index - b.index)
    .map(({ row }) => row);
}

/**
 * Changes one page's views and returns the `updated at` the change has. It touches
 * only the rows the write means; and a page with no rows yet, which shows
 * its starter set, gets that set written with the change, so the first write
 * keeps the views everyone was looking at. `starter` is that set as the
 * writer saw it: given when its copy was the starter set, which refuses if
 * someone has written the page since, and absent when its copy was the tab,
 * which refuses if the page's rows have gone.
 *
 * A move changes positions alone, which is not a change to any view: it
 * leaves `updated by` and `updated at` as they were, so nobody editing one
 * of them meets a conflict because a tab moved.
 */
export async function writeViews(
  sheets: Sheets,
  page: Page,
  write: ViewWrite,
  {
    starter,
    who,
    at = new Date().toISOString(),
  }: { starter: StoredView[] | null; who: string; at?: string },
): Promise<string> {
  const conflict = (message: string) => {
    throw new SheetConflict(message);
  };
  const stored = (view: Record<string, unknown>) => JSON.stringify(view);
  const rowOf = ({ id, view }: StoredView, position: number) => [
    id,
    page,
    String(position),
    stored(view),
    "",
    "",
  ];

  let wrote = at;
  await rewrite(sheets, "views", (rows) => {
    const ofPage = (cells: string[]) =>
      !blank(cells) && same(cells[PAGE] ?? "", page);
    let next = rows;
    const stamped = new Set<string[]>();

    if (write.kind === "restore") {
      if (!starter) conflict("Restoring needs the starter views");
      const fresh = starter!.map((view, i) => rowOf(view, i + 1));
      fresh.forEach((cells) => stamped.add(cells));
      next = [...next.filter((cells) => !ofPage(cells)), ...fresh];
    } else if (starter) {
      if (next.some(ofPage))
        conflict("Someone saved this page's views since you opened it");
      const fresh = starter.map((view, i) => rowOf(view, i + 1));
      fresh.forEach((cells) => stamped.add(cells));
      next.push(...fresh);
    } else if (!next.some(ofPage))
      conflict("This page's views left the Sheet since you opened it");

    const find = (id: string) =>
      next.find((cells) => ofPage(cells) && cells[ID]!.trim() === id);
    const changed = (cells: string[] | undefined, basedOn: string) => {
      if (!cells) conflict("Someone deleted this view since you opened it");
      if ((cells![AT] ?? "").trim() !== basedOn)
        conflict("Someone changed this view since you opened it");
      return cells!;
    };
    /* the ids in order, less the rows the page could not read: those it
       names, and any after the first with one id */
    const order = (unreadable: string[]) =>
      inOrder(
        next
          .filter(ofPage)
          .map((cells) => ({
            id: cells[ID]!.trim(),
            position: Number(cells[POSITION]) || 0,
          }))
          .filter(
            ({ id }, i, all) =>
              all.findIndex((each) => each.id === id) === i &&
              !unreadable.includes(id),
          ),
      ).map(({ id }) => id);
    /* the same write sent again, as when its first answer was lost */
    const already = (
      cells: string[] | undefined,
      view: Record<string, unknown>,
    ) => {
      if (cells?.[VIEW] !== stored(view)) return false;
      wrote = cells[AT]!.trim();
      return true;
    };

    switch (write.kind) {
      case "save":
      case "rename": {
        if (!starter && already(find(write.id), write.view)) return null;
        const cells = changed(find(write.id), write.basedOn);
        cells[VIEW] = stored(write.view);
        stamped.add(cells);
        break;
      }
      case "create": {
        if (already(find(write.id), write.view)) return null;
        if (find(write.id)) conflict("Someone made a view with this id first");
        const last = Math.max(
          0,
          ...next.filter(ofPage).map((cells) => Number(cells[POSITION]) || 0),
        );
        const cells = rowOf(write, write.position ?? last + 1);
        next.push(cells);
        stamped.add(cells);
        break;
      }
      case "delete": {
        const cells = changed(find(write.id), write.basedOn);
        next = next.filter((each) => each !== cells);
        break;
      }
      case "reorder": {
        const now = order(write.unreadable);
        const equal = (a: string[], b: string[]) =>
          a.length === b.length && a.every((id, i) => id === b[i]);
        if (!equal(now, write.basedOn))
          conflict("Someone changed this page's views since you opened it");
        if (!equal([...now].sort(), [...write.order].sort()))
          conflict("A move has to keep every view");
        write.order.forEach((id, index) => {
          find(id)![POSITION] = String(index + 1);
        });
        break;
      }
    }

    for (const cells of stamped) {
      cells[BY] = who;
      cells[AT] = at;
    }
    return next;
  });
  return wrote;
}
