/* Settings' credit labels: which paragraphs are credit lines, and for what. */

import { IdCardIcon, TagIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { FieldActions, FieldRow, FieldRows } from "~/components/field-row";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { type Archive } from "~/lib/credits/archive";
import { ROLE_NAMES, ROLES, type Label, type Role } from "~/lib/credits/labels";
import { same } from "~/lib/credits/sheet";
import { CannotEdit } from "./archive-shell";
import { Choice } from "./choice";
import { useRefocus } from "./refocus";
import { useRemovals } from "./removals";
import { useEdit } from "./use-edit";
import { LIST, ROW, RowButtons, Section } from "./settings-section";

/* a row's name and what it means: side by side, or stacked on a phone */
const NAMED =
  "flex min-w-0 flex-1 flex-col sm:flex-row sm:items-baseline sm:gap-3";

export function Labels({ archive }: { archive: Archive }) {
  const save = useEdit();
  const removals = useRemovals(archive.labels, (label) =>
    label.label.toLowerCase(),
  );
  const refocus = useRefocus();
  const used = (label: string) =>
    archive.articles.filter((a) => a.credits.some((c) => same(c.label, label)))
      .length;
  const canEdit = archive.sheet.status === "read";
  const fromDefaults =
    archive.sheet.status === "read" && !archive.sheet.customLabels;
  const change = (was: Label | null, now: Label | null, at?: number) => ({
    kind: "label" as const,
    was,
    now,
    at,
    fromDefaults,
  });

  const remove = (label: Label) => {
    const index = archive.labels.indexOf(label);
    const uses = used(label.label);
    removals.remove(label, {
      done:
        uses > 0
          ? `Removed “${label.label}:”; ${uses} ${uses === 1 ? "article stops" : "articles stop"} counting it`
          : `Removed “${label.label}:”`,
      restored: `Restored “${label.label}:”`,
      undoLabel: `Undo removing ${label.label}:`,
      edit: () => change(label, null),
      undo: () => change(null, label, index),
    });
  };

  return (
    <Section id="labels" title="Credit labels">
      {canEdit ? (
        <AddLabel
          busy={save.isPending}
          onAdd={(label, done) =>
            save.mutate(
              { edit: change(null, label), done: `Added “${label.label}:”` },
              { onSuccess: done },
            )
          }
        />
      ) : (
        <CannotEdit what="Labels" />
      )}
      <ul className={LIST}>
        {removals.entries.map(({ key, item: label, removed }) =>
          removed ? (
            removals.removedRow(key)
          ) : (
            <LabelRow
              key={key}
              label={label}
              uses={used(label.label)}
              busy={save.isPending}
              canEdit={canEdit}
              removeRef={removals.focusBack(key)}
              editRef={refocus.ref(key)}
              onClosing={(as) => refocus.to(as.label.toLowerCase())}
              onSave={(next, done) =>
                save.mutate(
                  {
                    edit: change(label, next),
                    done: `Saved “${next.label}:”`,
                    undo: change(next, label),
                  },
                  { onSuccess: done },
                )
              }
              onRemove={() => remove(label)}
            />
          ),
        )}
      </ul>
      {removals.status}
    </Section>
  );
}

function LabelRow({
  label,
  uses,
  busy,
  canEdit,
  onSave,
  onClosing,
  onRemove,
  editRef,
  removeRef,
}: {
  label: Label;
  uses: number;
  busy: boolean;
  canEdit: boolean;
  onSave: (label: Label, done: () => void) => void;
  /** the form is about to give way to the row of this label */
  onClosing: (as: Label) => void;
  onRemove: () => void;
  editRef: (element: HTMLElement | null) => void;
  removeRef: (element: HTMLElement | null) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(label);

  if (editing)
    return (
      <li>
        <form
          className="flex flex-wrap items-center gap-2 px-3 py-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            if (!draft.label.trim()) return;
            const next = {
              ...draft,
              label: draft.label.trim().replace(/:$/, "").trim(),
            };
            onClosing(next);
            onSave(next, () => setEditing(false));
          }}
        >
          <Input
            autoFocus
            className="w-56"
            aria-label="Label"
            value={draft.label}
            onChange={(event) =>
              setDraft({ ...draft, label: event.target.value })
            }
          />
          <Choice
            label="Role"
            hideLabel
            width="w-32"
            value={draft.role}
            options={ROLES.map((role) => ({
              id: role,
              label: ROLE_NAMES[role],
            }))}
            onChange={(role) => setDraft({ ...draft, role })}
          />
          <span className="flex-1" />
          <Button type="submit" disabled={busy || !draft.label.trim()}>
            Save
          </Button>
          <Button
            variant="ghost"
            type="button"
            onClick={() => {
              onClosing(label);
              setEditing(false);
            }}
          >
            Cancel
          </Button>
        </form>
      </li>
    );

  return (
    <li className={ROW}>
      <span className={NAMED}>
        <span className="shrink-0 font-medium sm:w-40">{label.label}:</span>
        <span className="text-muted-foreground min-w-0 flex-1">
          {ROLE_NAMES[label.role]} ·{" "}
          {uses === 0
            ? "unused"
            : `${uses} ${uses === 1 ? "article" : "articles"}`}
        </span>
      </span>
      {canEdit && (
        <RowButtons
          name={`${label.label}:`}
          onEdit={() => {
            /* from the label as it is now: an Undo may have changed it since
               this form was last open */
            setDraft(label);
            setEditing(true);
          }}
          onRemove={onRemove}
          editRef={editRef}
          removeRef={removeRef}
        />
      )}
    </li>
  );
}

/* a guess at the role a new label credits, for one offered from Problems */
const roleFor = (label: string): Role =>
  /image|photo|picture|illustrat|graphic|art\b|draw|cartoon|thumbnail|video/i.test(
    label,
  )
    ? "image"
    : "writer";

function AddLabel({
  busy,
  onAdd,
}: {
  busy: boolean;
  onAdd: (label: Label, done: () => void) => void;
}) {
  const id = useId();
  /* Problems links here with the unknown line's label to add */
  const [offered] = useState(() =>
    typeof window === "undefined"
      ? null
      : new URLSearchParams(window.location.search).get("label"),
  );
  const [label, setLabel] = useState(offered ? `${offered}:` : "");
  const [role, setRole] = useState<Role>(offered ? roleFor(offered) : "image");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!offered) return;
    input.current?.scrollIntoView({ block: "center" });
    input.current?.focus({ preventScroll: true });
  }, [offered]);

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!label.trim()) return;
        /* Add disables as the field clears, which would leave focus on
           the page */
        onAdd({ label: label.trim().replace(/:$/, ""), role }, () => {
          setLabel("");
          input.current?.focus();
        });
      }}
    >
      <FieldRows>
        <FieldRow icon={TagIcon} label="Label" htmlFor={id}>
          <Input
            ref={input}
            id={id}
            placeholder="Photos by:"
            value={label}
            onChange={(event) => setLabel(event.target.value)}
          />
        </FieldRow>
        <FieldRow icon={IdCardIcon} label="Role" inline>
          <Choice
            label="Role"
            hideLabel
            width="w-full"
            value={role}
            options={ROLES.map((r) => ({ id: r, label: ROLE_NAMES[r] }))}
            onChange={setRole}
          />
        </FieldRow>
        <FieldActions>
          <Button
            type="submit"
            variant="outline"
            disabled={!label.trim() || busy}
          >
            Add
          </Button>
          {offered && (
            <a
              href="/problems"
              className="text-muted-foreground hover:text-foreground ml-auto text-sm underline-offset-4 hover:underline"
            >
              Back to Problems
            </a>
          )}
        </FieldActions>
      </FieldRows>
    </form>
  );
}
