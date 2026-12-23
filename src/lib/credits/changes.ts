/*
  What a page's edit changes in the Sheet, worked out from the rows the page
  shows: each byline touched, with who it was and who it is now, and no
  others. The Worker checks "was" against the tab as it is (./sheet).
*/

import type { ArchiveArticle } from "./archive";
import type { Role } from "./labels";
import {
  creditKey,
  same,
  type CreditChange,
  type Named,
  type Override,
} from "./sheet";

/** who one byline should be on one article and role */
export type Wanted = {
  article: Pick<ArchiveArticle, "id" | "credits">;
  role: Role;
  /** null for the people the article does not print */
  byline: string | null;
  people: Named[];
};

/** the people the Sheet names for one byline, article and role, with notes */
export const peopleAt = (
  overrides: Override[],
  { postId, role, byline }: Pick<Override, "postId" | "role" | "byline">,
): Named[] =>
  overrides
    .filter(
      (o) =>
        creditKey(o.postId, o.role, o.byline) ===
        creditKey(postId, role, byline),
    )
    .map(({ realName, note }) => ({ realName, note }));

/**
 * The changes that make each byline who is wanted. A row for any role covers
 * the role being set too, so it is first split into one for each role that
 * prints the byline: otherwise it would stand beside the new names, or take
 * the other roles' with it. Every role it covers is sent, changed or not, as
 * who it named there is only right while nobody has split the row already.
 */
export function creditChanges(
  overrides: Override[],
  wanted: Wanted[],
): CreditChange[] {
  const changes = new Map<string, CreditChange>();
  const covered = new Set<CreditChange>();
  const at = (postId: number, role: Role | null, byline: string | null) => {
    const key = creditKey(postId, role, byline);
    const was = peopleAt(overrides, { postId, role, byline });
    const change = changes.get(key) ?? { postId, role, byline, was, now: was };
    changes.set(key, change);
    return change;
  };

  for (const { article, role, byline, people } of wanted) {
    if (byline) {
      const anyRole = at(article.id, null, byline);
      if (anyRole.now.length > 0)
        for (const credit of article.credits)
          if (credit.bylines.some((b) => same(b, byline))) {
            const own = at(article.id, credit.role, byline);
            own.now = distinct([...own.now, ...anyRole.now]);
            covered.add(own);
          }
      anyRole.now = [];
    }
    at(article.id, role, byline).now = distinct(people);
  }
  return [...changes.values()].filter((change) => {
    const { was, now } = change;
    return (
      covered.has(change) ||
      was.length !== now.length ||
      now.some(
        (person) =>
          !was.some(
            (before) =>
              before.realName === person.realName &&
              (person.note ?? before.note) === before.note,
          ),
      )
    );
  });
}

/** each person once, however often they are given */
export const distinct = (people: Named[]) =>
  people.filter(
    (person, i) =>
      people.findIndex((other) => same(other.realName, person.realName)) === i,
  );

/** the change that takes these back, refused if someone has changed them since */
export const undone = (changes: CreditChange[]): CreditChange[] =>
  changes.map((change) => ({ ...change, was: change.now, now: change.was }));
