/*
  What the signed-in pages may change in the Sheet, checked before anything is
  written. Each edit says how to log itself, and the log line never carries a
  real name: the log is not where the Sheet's secrets go. A view's words are
  the board's too, so a view is logged by its page and id alone.
*/

import type { Sheets } from "~/lib/services/google/sheets";
import { isRole, type Label } from "./labels";
import {
  changeCredits,
  changeLabel,
  creditKey,
  isPage,
  isViewId,
  VIEW_VERSION,
  setDifferentPeople,
  setIgnored,
  writeViews,
  type CreditChange,
  type LabelChange,
  type Named,
  type Page,
  type StoredView,
  type ViewWrite,
} from "./sheet";

/* a declaration is a few hundred characters; a Sheet cell holds 50,000 */
const MOST_VIEW = 8_000;

/** what every change to a page's views carries */
type OnPage = {
  page: Page;
  /** the page's starter views, when the writer's copy was them (./sheet) */
  starter: StoredView[] | null;
};

export type ViewEdit = OnPage &
  (
    | {
        kind: "view-save" | "view-rename";
        id: string;
        view: Record<string, unknown>;
        basedOn: string;
      }
    | {
        kind: "view-create";
        id: string;
        view: Record<string, unknown>;
        position?: number;
      }
    | { kind: "view-delete"; id: string; basedOn: string }
    | {
        kind: "view-reorder";
        order: string[];
        basedOn: string[];
        unreadable: string[];
      }
    | { kind: "views-restore" }
  );

export type Edit =
  | { kind: "credits"; changes: CreditChange[] }
  | ({ kind: "label" } & LabelChange)
  | { kind: "ignore"; postId: number; ignored: boolean }
  | { kind: "different-people"; names: [string, string]; different: boolean }
  | ViewEdit;

export const isViewEdit = (edit: Edit): edit is ViewEdit =>
  edit.kind.startsWith("view");

/* a declaration as the Views tab keeps it: checked whole by the browser,
   which reads it; here only that it is one, of a size a cell holds */
function storedView(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return undefined;
  const view = value as Record<string, unknown>;
  if (view.v !== VIEW_VERSION || "id" in view || "source" in view)
    return undefined;
  if (typeof view.label !== "string" || !view.label.trim()) return undefined;
  return JSON.stringify(view).length <= MOST_VIEW ? view : undefined;
}

function parseViewEdit(
  b: Record<string, unknown>,
): ViewEdit | { error: string } {
  if (!isPage(b.page)) return { error: "page must be articles or people" };
  const page = b.page;
  let starter: StoredView[] | null = null;
  if (b.starter !== undefined && b.starter !== null) {
    if (!Array.isArray(b.starter) || b.starter.length === 0)
      return { error: "starter must list the page's starter views" };
    starter = [];
    for (const each of b.starter as Record<string, unknown>[]) {
      const view = storedView(each?.view);
      if (!isViewId(each?.id) || !view)
        return { error: "every starter view needs an id and a declaration" };
      starter.push({ id: each.id, view });
    }
  }
  const id = isViewId(b.id) ? b.id : null;
  const basedOn = typeof b.basedOn === "string" ? b.basedOn.trim() : null;
  const view = storedView(b.view);
  const on = { page, starter };

  switch (b.kind) {
    case "view-save":
    case "view-rename":
      if (!id) return { error: "id must be a view's id" };
      if (basedOn === null)
        return { error: "basedOn must be the row's updated at" };
      if (!view)
        return { error: "view must be a declaration, with v 1 and a label" };
      return { ...on, kind: b.kind, id, view, basedOn };
    case "view-create": {
      if (!id) return { error: "id must be a view's id" };
      if (!view)
        return { error: "view must be a declaration, with v 1 and a label" };
      const position = Number(b.position);
      return {
        ...on,
        kind: "view-create",
        id,
        view,
        ...(b.position !== undefined && Number.isFinite(position)
          ? { position }
          : {}),
      };
    }
    case "view-delete":
      if (!id) return { error: "id must be a view's id" };
      if (basedOn === null)
        return { error: "basedOn must be the row's updated at" };
      return { ...on, kind: "view-delete", id, basedOn };
    case "view-reorder": {
      const ids = (v: unknown) =>
        Array.isArray(v) && v.every((x) => typeof x === "string")
          ? (v as string[])
          : null;
      const order = ids(b.order);
      const before = ids(b.basedOn);
      /* absent from a page opened before it was sent */
      const unreadable = ids(b.unreadable ?? []) ?? [];
      if (!order || !before || order.length === 0)
        return { error: "order and basedOn must list the page's view ids" };
      return {
        ...on,
        kind: "view-reorder",
        order,
        basedOn: before,
        unreadable,
      };
    }
    case "views-restore":
      if (!starter) return { error: "restoring needs the starter views" };
      return { ...on, kind: "views-restore" };
    default:
      return { error: "unknown edit" };
  }
}

/* the Sheet's write for a change to a page's views */
function viewWrite(edit: ViewEdit): ViewWrite {
  switch (edit.kind) {
    case "view-save":
    case "view-rename":
      return {
        kind: edit.kind === "view-save" ? "save" : "rename",
        id: edit.id,
        view: edit.view,
        basedOn: edit.basedOn,
      };
    case "view-create":
      return {
        kind: "create",
        id: edit.id,
        view: edit.view,
        position: edit.position,
      };
    case "view-delete":
      return { kind: "delete", id: edit.id, basedOn: edit.basedOn };
    case "view-reorder":
      return {
        kind: "reorder",
        order: edit.order,
        basedOn: edit.basedOn,
        unreadable: edit.unreadable,
      };
    case "views-restore":
      return { kind: "restore" };
  }
}

/* what pages sent when they wrote a role, a byline or the labels whole, as
   the page last saw them: a page still open from then would put back what
   others have changed since */
const OLD_KINDS = ["article-credits", "bylines", "labels"];

const text = (v: unknown) => (typeof v === "string" ? v.trim() : undefined);

function parseCredits(list: unknown): CreditChange[] | string {
  if (!Array.isArray(list) || list.length === 0) return "nothing to change";
  const people = (v: unknown): Named[] | undefined => {
    if (!Array.isArray(v)) return undefined;
    const named = v.map((p: Record<string, unknown> | null) => ({
      realName: text(p?.realName) ?? "",
      ...(p?.note === undefined ? {} : { note: text(p.note) ?? "" }),
    }));
    return named.every((p) => p.realName) ? named : undefined;
  };
  const changes: CreditChange[] = [];
  const seen = new Set<string>();
  for (const c of list as Record<string, unknown>[]) {
    const postId = c?.postId ?? null;
    const role = c?.role ?? null;
    const byline = text(c?.byline) || null;
    const was = people(c?.was);
    const now = people(c?.now);
    if (postId !== null && !(Number.isInteger(postId) && Number(postId) > 0))
      return "postId must be a WordPress post id, or null";
    if (role !== null && (typeof role !== "string" || !isRole(role)))
      return "role must be writer, image, other or null";
    if (!byline && (postId === null || role === null))
      return "a change needs a byline, or an article and a role";
    if (!was || !now) return "was and now must list people by name";
    const change = { postId: postId as number | null, role, byline, was, now };
    const key = creditKey(change.postId, role, byline);
    if (seen.has(key)) return "each byline can change once";
    seen.add(key);
    changes.push(change);
  }
  return changes;
}

function parseLabel(b: Record<string, unknown>): LabelChange | string {
  /* null for none, undefined for one that cannot be read */
  const label = (v: unknown): Label | null | undefined => {
    if (v === null) return null;
    const { label, role } = (v ?? {}) as Record<string, unknown>;
    const words = text(label)?.replace(/:$/, "").trim();
    return words && typeof role === "string" && isRole(role)
      ? { label: words, role }
      : undefined;
  };
  const was = label(b.was);
  const now = label(b.now);
  if (was === undefined || now === undefined || (!was && !now))
    return "a label needs text and a role";
  return {
    was,
    now,
    ...(Number.isInteger(b.at) && Number(b.at) >= 0
      ? { at: Number(b.at) }
      : {}),
    fromDefaults: b.fromDefaults === true,
  };
}

/** an edit, or why the request is not one */
export function parseEdit(body: unknown): Edit | { error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const postId = Number(b.postId);
  const validPost = Number.isInteger(postId) && postId > 0;

  if (typeof b.kind === "string" && b.kind.startsWith("view"))
    return parseViewEdit(b);
  if (OLD_KINDS.includes(b.kind as string))
    return {
      error:
        "HareWare has been updated since this page was opened. Reload the page, then make the change again.",
    };

  switch (b.kind) {
    case "credits": {
      const changes = parseCredits(b.changes);
      return typeof changes === "string"
        ? { error: changes }
        : { kind: "credits", changes };
    }
    case "label": {
      const change = parseLabel(b);
      return typeof change === "string"
        ? { error: change }
        : { kind: "label", ...change };
    }
    case "ignore":
      if (!validPost) return { error: "postId must be a WordPress post id" };
      return { kind: "ignore", postId, ignored: b.ignored !== false };
    case "different-people": {
      const names = Array.isArray(b.names) ? b.names.map(text) : [];
      if (names.length !== 2 || names.some((n) => !n))
        return { error: "names must be two names" };
      return {
        kind: "different-people",
        names: names as [string, string],
        different: b.different !== false,
      };
    }
    default:
      return { error: "unknown edit" };
  }
}

/**
 * applies an edit; `who` signs the rows it writes. A change to views returns
 * the `updated at` it wrote. Throws `SheetConflict` where someone else changed
 * the same thing meanwhile
 */
export async function applyEdit(
  sheets: Sheets,
  edit: Edit,
  who: string,
): Promise<string | void> {
  if (isViewEdit(edit))
    return writeViews(sheets, edit.page, viewWrite(edit), {
      starter: edit.starter,
      who,
    });
  const day = new Date().toLocaleDateString("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  const note = `${who}, ${day}`;
  switch (edit.kind) {
    case "credits":
      return changeCredits(sheets, edit.changes, note);
    case "label":
      return changeLabel(sheets, edit);
    case "ignore":
      return setIgnored(sheets, edit.postId, edit.ignored, note);
    case "different-people":
      return setDifferentPeople(sheets, edit.names, edit.different, note);
  }
}

/** the log's line for an edit: what kind and where, never whose name */
export function describeEdit(edit: Edit): string {
  switch (edit.kind) {
    case "credits":
      return `changed who a byline is ${creditsAt(edit.changes)}`;
    case "label":
      return `${!edit.was ? "added" : !edit.now ? "removed" : "changed"} a credit label`;
    case "ignore":
      return `${edit.ignored ? "ignored" : "restored"} the problems on post ${edit.postId}`;
    case "different-people":
      return `${edit.different ? "marked" : "unmarked"} two similar names as different people`;
    default:
      return describeViewEdit(edit);
  }
}

function creditsAt(changes: CreditChange[]): string {
  const posts = new Set(changes.map((change) => change.postId));
  const unscoped = posts.delete(null) ? "in rows with no article" : "";
  const [only] = posts;
  const where =
    posts.size === 1
      ? `on post ${only}`
      : posts.size > 1
        ? `on ${posts.size} posts`
        : "";
  return [where, unscoped].filter(Boolean).join(" and ");
}

function describeViewEdit(edit: ViewEdit): string {
  const starter = edit.starter
    ? `, first writing its ${edit.starter.length} starter views`
    : "";
  switch (edit.kind) {
    case "view-save":
      return `saved view ${edit.id} on ${edit.page}${starter}`;
    case "view-rename":
      return `renamed view ${edit.id} on ${edit.page}${starter}`;
    case "view-create":
      return `added view ${edit.id} on ${edit.page}${starter}`;
    case "view-delete":
      return `deleted view ${edit.id} on ${edit.page}${starter}`;
    case "view-reorder":
      return `moved the views on ${edit.page}${starter}`;
    case "views-restore":
      return `restored the ${edit.starter?.length ?? 0} starter views on ${edit.page}`;
  }
}
