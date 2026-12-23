/*
  What a chart draws, worked out before anything is drawn: its categories and
  series, what each is called, counted and colored, and the ranges it compares.
  The charts (./chart-time, ./chart-bars), their numbers (./chart-numbers) and
  the legend all read one Plot, so they cannot disagree.
*/

import { ROLE_NAMES, ROLES, type Role } from "~/lib/credits/labels";
import {
  amountOf,
  easternDate,
  isPeriod,
  periodBounds,
  type Filters,
  type Grouped,
  type Measure,
  type Member,
} from "~/lib/credits/stats";
import { COUNTS, GROUPINGS, SPLITS, type ChartConfig } from "./chart-config";
import {
  columnSeries,
  perArticle,
  percentText,
  sliceMembers,
  unitOf,
  type Slice,
} from "./chart-slice";
import { NEUTRAL, seriesColor } from "./colors";
import { againstName, spanLabel, type Compared } from "./compare";

/** what a chart counts, as its one series and its table's column are named */
const measureName = (measure: Measure) =>
  COUNTS.find((c) => c.id === measure)!.label;

/* the chart's title: one series drawn is named in it, as a legend would */
export function titleOf(plot: Plot) {
  const { config, grouped, series } = plot;
  const what = measureName(grouped.measure);
  const by = GROUPINGS.find((g) => g.id === config.by)!.label.toLowerCase();
  const one =
    config.split !== "none" && series.length === 1 ? series[0]! : null;
  const split =
    config.split === "none" || one
      ? ""
      : `, split by ${SPLITS.find((s) => s.id === config.split)!.label.toLowerCase()}`;
  const values =
    config.values === "share"
      ? config.split === "none"
        ? ", as a share of all"
        : ", as a share of each"
      : config.values === "running"
        ? ", as a running total"
        : config.values === "per-article"
          ? ", per article"
          : plot.ranges && config.compare !== "none"
            ? `, against ${againstName(config.compare)}`
            : "";
  return one
    ? `${one.label} ${what.toLowerCase()} by ${by}${values}`
    : `${what} by ${by}${split}${values}`;
}

/** what a period the chart cannot show whole is short of */
export type Incomplete = "so far" | "in part";

/** which periods a view cannot show whole: still running, or cut by the filter */
export function partialKeys(
  periods: readonly { key: string }[],
  by: string,
  filters: Filters,
) {
  const partial = new Map<string, Incomplete>();
  if (!isPeriod(by)) return partial;
  const today = easternDate(new Date().toISOString());
  for (const category of periods) {
    const { from, to } = periodBounds(category.key, by);
    if (to > today) partial.set(category.key, "so far");
    else if (
      (filters.from && from < filters.from) ||
      (filters.to && to > filters.to)
    )
      partial.set(category.key, "in part");
  }
  return partial;
}

export type Series = { key: string; label: string };

/**
 * Everything a drawing needs, worked out once: which series are on, what each
 * mark's value is, and what a reading of it says.
 */
export type Plot = {
  config: ChartConfig;
  grouped: Grouped;
  time: boolean;
  categories: Series[];
  /** the series drawn, in stacking order, without those the legend has off */
  series: Series[];
  /** every series, drawn or not */
  all: Series[];
  partial: Map<string, Incomplete>;
  /** values as percentages */
  share: boolean;
  /** the count behind a mark: as counted, so far for a running total, or
      per article */
  count: (category: string, series: string) => number;
  /** a number as its reading says it: "468 words", "468 words per article" */
  unit: (n: number) => string;
  /** the series a category's total covers (see chart-slice) */
  columnSeries: string[];
  /** the category's total: what its whole column's members come to */
  total: (category: string) => number;
  /** what a share in the category is taken of */
  whole: (category: string) => number;
  /** what a mark, or a whole category, counts */
  members: (slice: Slice) => Member[];
  /** what a mark shows: its count, or its share */
  value: (category: string, series: string) => number;
  /** whether the category has anything to open: articles, even where none
      of their views could be read */
  filled: (category: string) => boolean;
  /** a mark with articles none of whose views could be read: its 0 is no
      answer, so it is said and drawn as unread, never as zero */
  unread: (category: string, series: string | null) => boolean;
  /** a mark's number as text: "–" where it is unread */
  figure: (category: string, series: string | null, n: number) => string;
  percent: (category: string, series: string) => number;
  color: (category: string, series: string) => string;
  /** a line drawn dashed: the second of the roles' grey pair, which is
      too near the first in tone to tell apart at a line's width */
  dashed: (series: string) => boolean;
  /** a mark drawn with an edge: Other, the faintest role, which is too
      near the page in tone to find by its fill alone */
  edged: (category: string, series: string) => boolean;
  /** the two ranges, when each category is the range on screen against an earlier one */
  ranges: Compared["ranges"];
};

const nameOf = (dimension: string, key: string, label: string) =>
  dimension === "role" ? (ROLE_NAMES[key as Role] ?? label) : label;

export function plotOf(
  grouped: Grouped,
  config: ChartConfig,
  hidden: string[],
  partial: Map<string, Incomplete>,
  /** the one section the filters leave, if they leave one */
  section: string | undefined,
  ranges: Compared["ranges"] = null,
): Plot {
  const { split, by } = config;
  const all = grouped.series.map((s) => ({
    key: s.key,
    label: ranges
      ? spanLabel(s.key === "then" ? ranges.then : ranges.now)
      : split === "none"
        ? COUNTS.find((c) => c.id === grouped.measure)!.label
        : nameOf(split, s.key, s.label),
  }));
  const series = all.filter((s) => !hidden.includes(s.key));
  const allKeys = all.map((s) => s.key);
  const columns = columnSeries(grouped, hidden);
  const members = (slice: Slice) => sliceMembers(grouped, slice, hidden);
  const unread = (category: string, key: string | null) => {
    if (grouped.measure !== "views") return false;
    const list = members({ category, series: key });
    return list.length > 0 && amountOf(list, grouped.measure).counted === 0;
  };
  /* per article, each number is its list's words or views over the
     articles it counted, so it is still worked out from the list */
  const average = config.values === "per-article";
  const count = average
    ? (category: string, key: string) =>
        grouped.values[category]?.[key] === undefined
          ? 0
          : (perArticle(members({ category, series: key }), grouped.measure) ??
            0)
    : (category: string, key: string) => grouped.values[category]?.[key] ?? 0;
  /* a total is what the list its column opens comes to, worked out once */
  const totals = new Map<string, number>();
  const total = (category: string) => {
    const known = totals.get(category);
    if (known !== undefined) return known;
    const column = members({ category, series: null });
    const n = average
      ? (perArticle(column, grouped.measure) ?? 0)
      : amountOf(column, grouped.measure).value;
    totals.set(category, n);
    return n;
  };
  const share = config.values === "share";
  /* a split shares out each category; one series shares out everything */
  const whole = (category: string) =>
    split === "none" ? grouped.total : total(category);
  const percent = (category: string, key: string) => {
    const of = whole(category);
    return of ? (count(category, key) / of) * 100 : 0;
  };
  return {
    config,
    grouped,
    time: isPeriod(by),
    categories: grouped.categories.map((c) => ({
      key: c.key,
      label: nameOf(by, c.key, c.label),
    })),
    series,
    all,
    partial,
    share,
    count,
    unit: (n) =>
      `${unitOf(n, grouped.measure)}${average ? " per article" : ""}`,
    columnSeries: columns,
    total,
    whole,
    members,
    value: share ? percent : count,
    filled: (category) =>
      members({ category, series: null }).length > 0 &&
      series.some((s) => members({ category, series: s.key }).length > 0),
    unread,
    figure: (category, key, n) =>
      unread(category, key) ? "–" : n.toLocaleString(),
    percent,
    /* one series by section or role takes each bar's own colour; else the
       section it is cut to, or a grey that names nothing. The earlier of
       two ranges is the same, fainter, and the legend's grey stands for
       every bar's colour */
    color: (category, key) => {
      const own =
        split !== "none"
          ? seriesColor(key, allKeys, split)
          : by === "section" || by === "role"
            ? category
              ? seriesColor(category, [], by)
              : NEUTRAL
            : section
              ? seriesColor(section, [], "section")
              : NEUTRAL;
      return ranges && key === "then"
        ? `color-mix(in oklab, ${own} 40%, transparent)`
        : own;
    },
    dashed: (key) => split === "role" && key === ROLES[1],
    edged: (category, key) =>
      split === "role"
        ? key === ROLES[2]
        : split === "none" && by === "role" && category === ROLES[2],
    ranges,
  };
}

/** one category in words: what its mark says to a screen reader */
export function reading(plot: Plot, category: Series) {
  const total = plot.total(category.key);
  const parts = plot.series.map((s) => {
    const n = plot.count(category.key, s.key);
    if (plot.unread(category.key, s.key)) return `${s.label} views unavailable`;
    return plot.share
      ? `${s.label} ${percentText(plot.percent(category.key, s.key))} (${n.toLocaleString()})`
      : `${s.label} ${n.toLocaleString()}`;
  });
  const partly = plot.partial.has(category.key)
    ? ` (${plot.partial.get(category.key)})`
    : "";
  const sofar = plot.config.values === "running" ? " so far" : "";
  if (plot.ranges) return `${category.label}: ${parts.join(", ")}`;
  const whole = plot.unread(category.key, null)
    ? "views unavailable"
    : `${plot.unit(total)}${sofar}`;
  return `${category.label}${partly}: ${whole}${
    plot.series.length > 1 || plot.share ? `. ${parts.join(", ")}` : ""
  }`;
}

/** what a category of two ranges has changed by */
export const difference = (plot: Plot, category: string) =>
  plot.count(category, "now") - plot.count(category, "then");

/** a column's total, named by what it counts where there is one series */
export const totalName = (config: ChartConfig, single: Measure | null) =>
  `${single ? measureName(single) : "Total"}${config.values === "running" ? " so far" : ""}`;

/** what a category's mark opens: one series in it, or (null) all of it */
export function sliceAt(
  plot: Plot,
  index: number,
  series: string | null,
): Slice {
  return {
    category: plot.categories[index]!.key,
    /* with nothing split, the one series is the whole category; of two
       ranges, a category is the one on screen */
    series: plot.ranges
      ? (series ?? "now")
      : plot.config.split === "none"
        ? null
        : series,
  };
}

export const selectedIndex = (plot: Plot, selected: Slice | null) => {
  const index = selected
    ? plot.categories.findIndex((c) => c.key === selected.category)
    : -1;
  return index === -1 ? null : index;
};
