/* The filters that are set, in words: a caption's, and the search box's. */

import { ROLE_NAMES } from "~/lib/credits/labels";
import { sortSections } from "~/lib/credits/sections";
import { type Period } from "~/lib/credits/stats";
import { formatDate } from "./dates";
import {
  periodNamed,
  PRESETS,
  roundedStart,
  type FilterState,
  type Searching,
} from "./filters";

/* what the box says it looks at: on People a chart's search is of the
   articles it counts, which saying so tells apart from the table's names */
export const SEARCHES: Record<
  Searching,
  { placeholder: string; note: string }
> = {
  articles: {
    placeholder: "Search articles by title or byline",
    note: "in a title or byline",
  },
  people: {
    placeholder: "Search names and bylines",
    note: "in a name or byline",
  },
};

/* "Fall 2025" for a range that is one, else its dates */
function customRange({ from, to }: FilterState): string {
  const named = periodNamed(from, to);
  if (named) return named;
  if (from && to) return `${formatDate(from)} to ${formatDate(to)}`;
  if (from) return `From ${formatDate(from)}`;
  if (to) return `Until ${formatDate(to)}`;
  return "Custom range";
}

export const chosenArticles = (ids: readonly number[]) =>
  `${ids.length} chosen ${ids.length === 1 ? "article" : "articles"}`;

/** the filters that are set, in words, for a view's caption */
export function describeFilters(
  state: FilterState,
  period?: Period,
  searching: Searching = "articles",
): string {
  const parts: string[] = [];
  const rounded = roundedStart(state, period);
  /* named even when it is the page's own range, which is not all time and
     would otherwise go unsaid */
  if (state.preset !== "all")
    parts.push(
      state.preset === "custom"
        ? customRange(state)
        : `${PRESETS.find((p) => p.id === state.preset)?.label ?? ""}${
            rounded ? `, from ${rounded.label}` : ""
          }`,
    );
  if (state.sections.length > 0)
    parts.push(
      state.sections.length <= 2
        ? sortSections(state.sections).join(", ")
        : `${state.sections.length} sections`,
    );
  if (state.roles.length > 0)
    parts.push(state.roles.map((role) => ROLE_NAMES[role]).join(", "));
  /* what a mark sent, by the mark, rather than its count of each */
  if (state.via && (state.articles.length > 0 || state.people.length > 0))
    parts.push(`from ${state.via}`);
  else {
    if (state.people.length > 0)
      parts.push(
        state.people.length <= 2
          ? state.people.join(" and ")
          : `${state.people.length} people`,
      );
    if (state.articles.length > 0) parts.push(chosenArticles(state.articles));
  }
  if (state.search.trim())
    parts.push(`“${state.search.trim()}” ${SEARCHES[searching].note}`);
  return parts.filter(Boolean).join(" · ");
}
