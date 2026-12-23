/*
  Settings' pen names: every row the Sheet's Overrides tab holds, pasting many
  at once, and rows with no article, which count nowhere until they are set on
  one (ADR 0013).
*/

import { ClipboardPasteIcon, XIcon } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useId, useMemo, useRef, useState } from "react";
import { FieldActions, FieldRow, FieldRows } from "~/components/field-row";
import { Button } from "~/components/ui/button";
import { Textarea } from "~/components/ui/textarea";
import {
  bylineKey,
  type Archive,
  type ArticleOverride,
  type UnscopedPenName,
} from "~/lib/credits/archive";
import {
  creditChanges,
  distinct,
  peopleAt,
  undone,
  type Wanted,
} from "~/lib/credits/changes";
import { ROLE_NAMES, ROLES, type Role } from "~/lib/credits/labels";
import type { SheetPayload } from "~/lib/credits/load";
import {
  creditKey,
  same,
  type CreditChange,
  type Named,
} from "~/lib/credits/sheet";
import { SHEET_KEY } from "./archive-data";
import { CannotEdit, useTrail } from "./archive-shell";
import { articleHref } from "./open-row";
import { useRemovals } from "./removals";
import { useEdit } from "./use-edit";
import { LIST, ROW, RowButtons, Section } from "./settings-section";

const overrideKey = (o: ArticleOverride) =>
  `${creditKey(o.postId, o.role, o.byline)}|${bylineKey(o.realName)}`;

/**
 * Every row the Sheet holds, each for one article: who a byline is there, or
 * someone the article does not print. They are set from an article's panel;
 * here they can be read in one place, removed, or pasted in many at once.
 */
export function PenNames({
  archive,
  reloadButton,
}: {
  archive: Archive;
  reloadButton: React.ReactNode;
}) {
  const trail = useTrail();
  const queryClient = useQueryClient();
  const canEdit = archive.sheet.status === "read";
  const [pasting, setPasting] = useState(false);
  /* where focus goes once a pasted list is saved and its box has gone */
  const pasteButton = useRef<HTMLButtonElement>(null);
  /* newest articles first: the rows someone is most likely looking for */
  const rows = useMemo(
    () => [...archive.overrides].sort((a, b) => b.postId - a.postId),
    [archive],
  );
  const removals = useRemovals(rows, overrideKey);

  const remove = (o: ArticleOverride) => {
    const where = `“${o.title ?? `article ${o.postId}`}”`;
    const here = () => {
      /* as last read, not as drawn: another row behind this byline may have
         been removed or put back just before */
      const now = queryClient.getQueryData<SheetPayload>(SHEET_KEY)?.sheet;
      return peopleAt(
        now?.status === "read" ? now.overrides : archive.overrides,
        o,
      );
    };
    const change = (was: Named[], now: Named[]) => ({
      kind: "credits" as const,
      changes: [{ postId: o.postId, role: o.role, byline: o.byline, was, now }],
    });
    const isIt = (person: Named) => same(person.realName, o.realName);
    const [what, on] = o.byline ? [o.byline, "on"] : [o.realName, "from"];
    removals.remove(o, {
      done: `Removed “${what}” ${on} ${where}`,
      restored: `Restored “${what}” on ${where}`,
      undoLabel: `Undo removing ${what} ${on} ${where}`,
      edit: () => {
        const was = here();
        return change(
          was,
          was.filter((person) => !isIt(person)),
        );
      },
      undo: () => {
        const was = here();
        return change(was, [
          ...was.filter((person) => !isIt(person)),
          { realName: o.realName, note: o.note },
        ]);
      },
    });
  };

  return (
    <Section
      title="Pen names"
      action={
        <div className="flex items-center gap-2">
          <Button
            ref={pasteButton}
            type="button"
            variant="outline"
            aria-expanded={pasting}
            disabled={!canEdit && !pasting}
            onClick={() => setPasting((on) => !on)}
          >
            <ClipboardPasteIcon /> Paste rows
          </Button>
          {reloadButton}
        </div>
      }
    >
      <p className="text-muted-foreground -mt-3 text-sm">
        Set from an article's panel in{" "}
        <a
          href="/articles"
          className="hover:text-foreground underline underline-offset-4"
        >
          Articles
        </a>
        .
      </p>
      {pasting && (
        <PasteRows
          archive={archive}
          canEdit={canEdit}
          onSaved={() => {
            setPasting(false);
            pasteButton.current?.focus();
          }}
        />
      )}

      {!canEdit ? (
        <CannotEdit what="Pen names" />
      ) : removals.entries.length === 0 ? (
        <p className="text-muted-foreground rounded-lg border px-4 py-6 text-center text-sm">
          None yet.
        </p>
      ) : (
        <ul className={LIST}>
          {removals.entries.map(({ key, item: o, removed }) =>
            removed ? (
              removals.removedRow(key)
            ) : (
              <li key={key} className={ROW}>
                <span className="min-w-0 flex-1">
                  {o.byline ? (
                    <>
                      <span className="font-medium">{o.byline}</span>
                      <span className="text-muted-foreground"> counts as </span>
                      {o.realName}
                    </>
                  ) : (
                    <>
                      <span className="text-muted-foreground">Adds </span>
                      {o.realName}
                    </>
                  )}
                  <a
                    href={articleHref(o.postId, trail)}
                    className="text-muted-foreground hover:text-foreground block truncate text-xs underline-offset-4 hover:underline"
                  >
                    {o.title ?? `Article ${o.postId}`} ·{" "}
                    {o.role ? ROLE_NAMES[o.role] : "any role"}
                  </a>
                </span>
                {(o.byline || o.role) && (
                  <RowButtons
                    name={o.byline ?? o.realName}
                    onRemove={() => remove(o)}
                    removeRef={removals.focusBack(key)}
                  />
                )}
              </li>
            ),
          )}
        </ul>
      )}
      {removals.status}

      <Unscoped archive={archive} />
    </Section>
  );
}

/* a line pasted from the Sheet's own columns: post id, role, byline, real
   name, note. `roles` is the role given, or every role the article prints
   the byline in when it is blank */
type Row = {
  line: number;
  postId: number;
  roles: Role[];
  byline: string;
  realName: string;
  note: string;
  title: string;
};
type Pasted = Row | { line: number; text: string; skip: string };

/* the Sheet's role words, and the ones the pages show */
const ROLE_WORDS = new Map<string, Role>([
  ...ROLES.map((r) => [r, r] as const),
  ...ROLES.map((r) => [ROLE_NAMES[r].toLowerCase(), r] as const),
]);

function parsePasted(text: string, archive: Archive): Pasted[] {
  const byId = new Map(archive.articles.map((a) => [a.id, a]));
  return text
    .split("\n")
    .map((text, i) => ({ text: text.trim(), line: i + 1 }))
    .filter(({ text }) => text)
    .map(({ text, line }): Pasted => {
      /* a spreadsheet copies as tabs; commas only when there are none, so a
         name with a comma in it survives */
      const [id = "", rawRole = "", byline = "", realName = "", note = ""] = (
        text.includes("\t") ? text.split("\t") : text.split(",")
      ).map((cell) => cell.trim());
      const skip = (why: string) => ({ line, text, skip: why });
      if (/^post_?id$/i.test(id)) return skip("the header row");
      const article = byId.get(Number(id));
      if (!article) return skip(`no published article is ${id || "blank"}`);
      const role = rawRole ? ROLE_WORDS.get(rawRole.toLowerCase()) : null;
      if (role === undefined) return skip(`“${rawRole}” is not a role`);
      if (!byline || !realName)
        return skip("it needs a byline and a real name");
      const roles = ROLES.filter(
        (r) =>
          (role === null || r === role) &&
          article.credits.some(
            (c) => c.role === r && c.bylines.some((b) => same(b, byline)),
          ),
      );
      if (roles.length === 0)
        return skip(`“${article.title}” does not print “${byline}”`);
      return {
        line,
        postId: article.id,
        roles,
        byline,
        realName,
        note,
        title: article.title,
      };
    });
}

/* who the pasted rows say each byline is, on each article and role: pasted
   names replace whatever that byline was there */
function wantedBy(rows: Row[], archive: Archive): Wanted[] {
  const byId = new Map(archive.articles.map((a) => [a.id, a]));
  const wanted = new Map<string, Wanted>();
  for (const { postId, roles, byline, realName, note } of rows)
    for (const role of roles) {
      const key = creditKey(postId, role, byline);
      const entry = wanted.get(key) ?? {
        article: byId.get(postId)!,
        role,
        byline,
        people: [],
      };
      wanted.set(key, entry);
      entry.people.push({ realName, ...(note ? { note } : {}) });
    }
  return [...wanted.values()];
}

/** rows copied from a spreadsheet, checked against the articles before saving */
function PasteRows({
  archive,
  canEdit,
  onSaved,
}: {
  archive: Archive;
  canEdit: boolean;
  onSaved: () => void;
}) {
  const save = useEdit();
  const id = useId();
  const [text, setText] = useState("");
  const parsed = parsePasted(text, archive);
  const valid = parsed.filter((p): p is Row => !("skip" in p));
  const skipped = parsed.filter(
    (p) => "skip" in p && p.skip !== "the header row",
  );
  const wanted = wantedBy(valid, archive);
  const rows = wanted.length;

  return (
    <FieldRows>
      <FieldRow icon={ClipboardPasteIcon} label="Rows" htmlFor={id} top>
        <div className="space-y-3">
          <Textarea
            id={id}
            autoFocus
            rows={5}
            placeholder="Post id, role, byline, real name, note: one row per line"
            value={text}
            onChange={(event) => setText(event.target.value)}
            className="font-mono text-sm placeholder:font-sans"
          />
          {parsed.length > 0 && (
            <>
              <p className="text-muted-foreground text-sm tabular-nums">
                {valid.length} to save
                {skipped.length > 0 && ` · ${skipped.length} skipped`}
              </p>
              <ul className={LIST}>
                {parsed.map((p) => (
                  <li
                    key={p.line}
                    className="flex flex-wrap items-baseline gap-x-2 px-3 py-1.5"
                  >
                    {"skip" in p ? (
                      <span className="text-muted-foreground">
                        Line {p.line} skipped: {p.skip}
                      </span>
                    ) : (
                      <>
                        <span className="font-medium">{p.byline}</span>
                        <span className="text-muted-foreground">counts as</span>
                        <span>{p.realName}</span>
                        <span className="text-muted-foreground ml-auto truncate">
                          {p.title} ·{" "}
                          {p.roles.map((r) => ROLE_NAMES[r]).join(", ")}
                        </span>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </FieldRow>
      <FieldActions>
        <Button
          variant="outline"
          disabled={rows === 0 || !canEdit || save.isPending}
          onClick={() => {
            const changes = creditChanges(archive.overrides, wanted);
            save.mutate(
              {
                edit: { kind: "credits", changes },
                done: `Saved ${rows} ${rows === 1 ? "row" : "rows"}${skipped.length > 0 ? ` · ${skipped.length} skipped` : ""}`,
                undo: { kind: "credits", changes: undone(changes) },
              },
              {
                /* what was skipped stays, to fix and paste again */
                onSuccess: () => {
                  if (skipped.length > 0)
                    setText(
                      skipped
                        .map((p) => ("text" in p ? p.text : ""))
                        .join("\n"),
                    );
                  else {
                    setText("");
                    onSaved();
                  }
                },
              },
            );
          }}
        >
          {save.isPending ? "Saving…" : "Save rows"}
        </Button>
      </FieldActions>
    </FieldRows>
  );
}

/**
 * Rows with a byline and no post id, which count nowhere (ADR 0013). Each can
 * be set on the articles that print the byline and have no row for it, after
 * seeing which, or removed; both can be undone.
 */
function Unscoped({ archive }: { archive: Archive }) {
  const save = useEdit();
  const [showing, setShowing] = useState<string | null>(null);
  if (archive.unscoped.length === 0) return null;
  const keyOf = (u: UnscopedPenName) => bylineKey(u.byline);

  return (
    <div className="space-y-2">
      <p className="text-muted-foreground text-sm">
        These rows name no article, so they count nowhere.
      </p>
      <ul className={LIST}>
        {archive.unscoped.map((u) => {
          const key = keyOf(u);
          const count = u.targets.length;
          const roles = [...new Set(u.rows.map((row) => row.role))];
          const retired = roles.map((role): CreditChange => ({
            postId: null,
            role,
            byline: u.byline,
            was: u.rows
              .filter((row) => row.role === role)
              .map(({ realName, note }) => ({ realName, note })),
            now: [],
          }));
          return (
            <li key={key} className="space-y-2 py-1.5 pr-1.5 pl-3">
              <div className="flex min-h-8 items-center gap-x-3">
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{u.byline}</span>
                  <span className="text-muted-foreground"> counted as </span>
                  {u.realNames.join(" and ")}
                  {u.role && (
                    <span className="text-muted-foreground">
                      {" "}
                      · {ROLE_NAMES[u.role]}
                    </span>
                  )}
                </span>
                <span className="text-muted-foreground ml-auto flex">
                  {count > 0 && (
                    <Button
                      variant="ghost"
                      aria-expanded={showing === key}
                      onClick={() => setShowing(showing === key ? null : key)}
                    >
                      Set on {count} {count === 1 ? "article" : "articles"}
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove ${u.byline}`}
                    disabled={save.isPending}
                    onClick={() =>
                      save.mutate({
                        edit: { kind: "credits", changes: retired },
                        done: `Removed “${u.byline}”`,
                        undo: { kind: "credits", changes: undone(retired) },
                      })
                    }
                  >
                    <XIcon />
                  </Button>
                </span>
              </div>
              {showing === key && (
                <div className="space-y-2 pb-1">
                  <ul className="text-muted-foreground text-sm">
                    {u.targets.map((t) => (
                      <li key={t.postId} className="truncate">
                        {t.title} ·{" "}
                        {t.roles.map((r) => ROLE_NAMES[r]).join(", ")}
                      </li>
                    ))}
                  </ul>
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      disabled={save.isPending}
                      onClick={() => {
                        /* each role takes the names of the rows meant for it */
                        const changes = [
                          ...retired,
                          ...u.targets.flatMap((t) =>
                            t.roles.map((role): CreditChange => ({
                              postId: t.postId,
                              role,
                              byline: u.byline,
                              was: [],
                              now: distinct(
                                u.rows
                                  .filter(
                                    (r) => r.role === null || r.role === role,
                                  )
                                  .map(({ realName }) => ({ realName })),
                              ),
                            })),
                          ),
                        ];
                        save.mutate(
                          {
                            edit: { kind: "credits", changes },
                            done: `Set “${u.byline}” on ${count} ${count === 1 ? "article" : "articles"}`,
                            undo: { kind: "credits", changes: undone(changes) },
                          },
                          { onSuccess: () => setShowing(null) },
                        );
                      }}
                    >
                      Set on these
                    </Button>
                    <Button variant="ghost" onClick={() => setShowing(null)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
