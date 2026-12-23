import { useEffect, useMemo, useRef, useState } from "react";
import {
  amountOf,
  applyFilters,
  membersAcross,
  type Filters,
  type Member,
} from "~/lib/credits/stats";
import type { ArchiveArticle } from "~/lib/credits/archive";
import type { ViewsSummary } from "~/lib/credits/views";
import { cn } from "~/lib/utils";
import { useShowsViews, type ViewProps } from "./archive-shell";
import { groupOf, type ChartConfig } from "./chart-config";
import {
  chartCount,
  measureNote,
  pairCount,
  perArticleText,
  drawnMembers,
  tooNewText,
  readSlice,
  sliceCount,
  sliceFilters,
  sliceKey,
  sliceMembers,
  type Slice,
} from "./chart-slice";
import { compared, filtersFor, stateFor, type Compared } from "./compare";
import { RowDetails, type OpenRow } from "./open-row";
import { SlicePanel } from "./slice-panel";
import { ThinViews } from "./views-notes";
import { ViewHeading } from "./view-heading";
import { partialKeys, type Plot, plotOf, titleOf } from "./chart-plot";
import { TimeChart } from "./chart-time";
import { BarChart } from "./chart-bars";
import { NumbersTable } from "./chart-numbers";
import { Swatch } from "./chart-marks";

export type ChartViewProps = ViewProps & {
  config: ChartConfig;
  /** the view's own title, or null to say what it shows, and what it answers */
  heading: { title: string | null; question: string | null };
  /** the series the legend has off */
  hidden: string[];
  setHidden: (hidden: string[]) => void;
  /** the slice open beside the chart, kept in the address as `?slice=` */
  opened: OpenRow;
  /** what a phone's Back from a slice says: the view it is on */
  back: string;
};

/** a chart, the numbers it is drawn from, and what any of them counts */
export function ChartView({
  archive,
  filters,
  filterNote,
  filterState,
  config,
  heading,
  hidden,
  setHidden,
  opened,
  back,
}: ChartViewProps) {
  useShowsViews(config.count === "views");
  const shown = useMemo(
    () => applyFilters(archive.articles, filters),
    [archive, filters],
  );
  const { grouped, ranges, note, partial } = useMemo(() => {
    const counting = (articles: ArchiveArticle[], on: Filters, whole = false) =>
      groupOf(
        whole ? { ...config, top: 0 } : config,
        articles,
        on,
        archive.articles,
      );
    const { grouped, ranges, note }: Compared =
      config.compare === "none"
        ? { grouped: counting(shown, filters), ranges: null, note: null }
        : compared(counting, shown, filters, archive.articles, config.compare, {
            by: config.by,
            order: config.order,
            limit: config.by === "person" ? config.top || undefined : undefined,
          });
    return {
      grouped,
      ranges,
      note,
      partial: partialKeys(grouped.categories, config.by, filters),
    };
  }, [shown, config, filters, archive]);
  /* the one section the filters leave, whose colour one series takes */
  const section =
    filters.sections.length === 1 ? filters.sections[0] : undefined;
  const plot = useMemo(
    () => plotOf(grouped, config, hidden, partial, section, ranges),
    [grouped, config, hidden, partial, section, ranges],
  );

  const read = opened.open === null ? null : readSlice(opened.open, grouped);
  /* two ranges have no total: a mark is one of them */
  const slice = ranges && read?.series === null ? null : read;
  /* until views are read, nobody has any to be ranked by */
  const waiting = config.count === "views" && archive.views.status !== "read";
  /* a link to a mark this chart does not have, or a filter that took it away */
  const missing = !waiting && opened.open !== null && slice === null;
  useEffect(() => {
    if (missing) opened.close();
  });
  if (waiting) return <ViewsUnavailable views={archive.views} />;
  const unseen = noneCounted(
    grouped.measure,
    membersAcross(
      grouped,
      Object.keys(grouped.cells),
      grouped.series.map((s) => s.key),
    ),
  );
  if (unseen !== null)
    return <ViewsUnavailable views={archive.views} articles={unseen} />;
  const openSlice = (next: Slice, from: "chart" | "table") => {
    /* the table has every series, so the chart shows them all to match it */
    const drawn = from === "table" ? [] : hidden;
    /* an empty period has nothing to list */
    if (sliceMembers(grouped, next, drawn).length === 0) return;
    setHidden(drawn);
    opened.show(sliceKey(next));
  };

  return (
    <div className="space-y-4">
      <figure className="space-y-4">
        <ViewHeading
          figure
          title={heading.title ?? titleOf(plot)}
          question={heading.question}
          /* what is drawn, and which filters cut it */
          count={[
            ranges ? pairCount(grouped) : chartCount(grouped, hidden),
            config.values === "per-article" &&
              perArticleText(drawnMembers(grouped, hidden), grouped.measure),
            filterNote,
            measureNote(
              grouped.measure,
              [config.by, config.split],
              drawnMembers(grouped, hidden),
            ),
            tooNewText(drawnMembers(grouped, hidden), grouped.measure),
          ]
            .filter(Boolean)
            .join(" · ")}
        >
          {grouped.measure === "views" && (
            <ThinViews
              articles={drawnMembers(grouped, hidden).map(
                (m) => m.units[0]!.article,
              )}
              summary={archive.views}
            />
          )}
        </ViewHeading>
        {note && (
          <p className="bg-muted/50 rounded-lg border px-3 py-2 text-sm">
            {note}
          </p>
        )}
        {grouped.categories.length === 0 ? (
          <p
            data-sheet-anchor
            className="text-muted-foreground py-12 text-center text-sm"
          >
            Nothing matches these filters.
          </p>
        ) : (
          <>
            <Legend
              plot={plot}
              hidden={hidden}
              onToggle={(key) =>
                setHidden(
                  hidden.includes(key)
                    ? hidden.filter((k) => k !== key)
                    : [...hidden, key],
                )
              }
            />
            {plot.time ? (
              <TimeChart
                plot={plot}
                selected={slice}
                onOpen={(next) => openSlice(next, "chart")}
              />
            ) : (
              <BarChart
                plot={plot}
                selected={slice}
                onOpen={(next) => openSlice(next, "chart")}
              />
            )}
          </>
        )}
      </figure>

      <NumbersTable
        grouped={grouped}
        config={config}
        partial={partial}
        section={section}
        ranges={ranges}
        selected={slice}
        onOpen={(next) => openSlice(next, "table")}
      />

      {slice && (
        <RowDetails>
          <SlicePanel
            views={archive.views}
            key={sliceKey(slice)}
            {...sliceText(plot, slice, filterNote)}
            back={back}
            measure={grouped.measure}
            members={plot.members(slice)}
            filters={filtersFor(filters, ranges, slice.series)}
            seeing={
              ranges
                ? /* a range's bar is its category, on that range's dates */
                  sliceFilters(
                    grouped,
                    { by: config.by, split: "none" },
                    { category: slice.category, series: null },
                    plot.members(slice),
                    [],
                    stateFor(filterState, ranges, slice.series),
                  )
                : sliceFilters(
                    grouped,
                    config,
                    slice,
                    plot.members(slice),
                    hidden,
                    filterState,
                  )
            }
            onClose={opened.close}
            restoreFocus={() =>
              document.querySelector<HTMLElement>(
                `[data-category="${CSS.escape(slice.category)}"]`,
              )
            }
          />
        </RowDetails>
      )}
    </div>
  );
}

/**
 * In place of a count of views when there are none to count: still being
 * read, unreadable, or, for `articles` the filters leave, none of them
 * counted yet. Never drawn as zeros (~/lib/credits/views)
 */
export function ViewsUnavailable({
  views,
  articles,
}: {
  views: ViewsSummary;
  /** how many articles are on screen, none with views read */
  articles?: number;
}) {
  return (
    <p
      data-sheet-anchor
      role="status"
      className="text-muted-foreground py-12 text-center text-sm"
    >
      {articles !== undefined
        ? `None of ${articles === 1 ? "this article's" : `these ${articles} articles'`} views are counted yet: ${
            articles === 1 ? "it is" : "each is"
          } newer than the last read of views.`
        : views.status === "reading"
          ? "Reading views from Jetpack…"
          : `Views are unavailable, so none are counted here.${
              views.status === "unavailable" ? ` ${views.reason}` : ""
            }`}
    </p>
  );
}

/**
 * How many articles a count of views has on screen, when not one of them
 * has views read; null where any has, or it counts something else
 */
export function noneCounted(
  measure: string,
  members: readonly Member[],
): number | null {
  if (measure !== "views" || members.length === 0) return null;
  return amountOf(members, "views").counted === 0 ? members.length : null;
}

/** a slice's title ("News · Fall 2026") and caption: its count, and the filters */
function sliceText(plot: Plot, slice: Slice, filterNote: string) {
  const category = plot.categories.find((c) => c.key === slice.category)!;
  const partly = plot.partial.get(category.key);
  const where = [
    plot.config.values === "running" && "through",
    category.label,
    partly,
  ]
    .filter(Boolean)
    .join(" ");
  /* a column the legend has cut names the series it still has */
  const keys =
    slice.series !== null
      ? [slice.series]
      : plot.columnSeries.length < plot.all.length
        ? plot.columnSeries
        : [];
  const series = plot.all.filter((s) => keys.includes(s.key));
  const title = series.length
    ? `${series.map((s) => s.label).join(", ")} · ${where}`
    : where.charAt(0).toUpperCase() + where.slice(1);
  const whole = plot.share ? plot.whole(slice.category) : undefined;
  return {
    title,
    caption: [
      sliceCount(plot.grouped.measure, plot.members(slice), whole),
      plot.config.values === "per-article" &&
        perArticleText(plot.members(slice), plot.grouped.measure),
      /* the earlier range's dates are in the title, and are not the filters' */
      slice.series !== "then" && filterNote,
      tooNewText(plot.members(slice), plot.grouped.measure),
    ]
      .filter(Boolean)
      .join(" · "),
  };
}

/** "Fall 2026 so far": each period the chart cannot show whole, by name */
const partialNote = (plot: Plot) =>
  plot.categories
    .filter((c) => plot.partial.has(c.key))
    .map((c) => `${c.label} ${plot.partial.get(c.key)}`)
    .join(", ");

function Legend({
  plot,
  hidden,
  onToggle,
}: {
  plot: Plot;
  hidden: string[];
  onToggle: (key: string) => void;
}) {
  const [stop, setStop] = useState(0);
  const toggles = useRef<HTMLDivElement>(null);
  const lines = plot.config.draw === "lines";
  const at = Math.min(stop, plot.all.length - 1);
  /* a period's marks are faded where it is partial, so its swatch is too */
  const faded = plot.series.slice(0, 3).map((s) => plot.color("", s.key));
  /* said even with one series, which the title names: a pale mark with
     nothing to say why reads as one switched off */
  const partial = plot.partial.size > 0 && (
    <span className="text-muted-foreground flex items-center gap-1.5 px-1.5 py-0.5">
      {lines ? (
        <span
          aria-hidden
          className="w-3.5 border-t-2 border-dotted border-current"
        />
      ) : (
        <span
          aria-hidden
          className="size-3 rounded-sm opacity-45"
          style={{
            background:
              faded.length > 1
                ? `linear-gradient(90deg, ${faded.join(", ")})`
                : faded[0],
          }}
        />
      )}
      {partialNote(plot)}
    </span>
  );
  if (plot.all.length <= 1)
    return partial && <div className="flex text-sm">{partial}</div>;

  return (
    /* a gap, not a rule, sets the partial periods apart: a rule is left
       hanging when they wrap */
    <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm">
      <div
        ref={toggles}
        role="toolbar"
        aria-label="Series"
        className="flex flex-wrap items-center gap-1"
        onKeyDown={(event) => {
          /* one tab stop for the legend; arrows move along it */
          const last = plot.all.length - 1;
          const next =
            event.key === "ArrowRight" || event.key === "ArrowDown"
              ? Math.min(last, at + 1)
              : event.key === "ArrowLeft" || event.key === "ArrowUp"
                ? Math.max(0, at - 1)
                : event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? last
                    : null;
          if (next === null) return;
          event.preventDefault();
          setStop(next);
          toggles.current
            ?.querySelector<HTMLElement>(`[data-series="${next}"]`)
            ?.focus();
        }}
      >
        {plot.all.map((series, index) => {
          const off = hidden.includes(series.key);
          return (
            <button
              key={series.key}
              type="button"
              data-series={index}
              tabIndex={index === at ? 0 : -1}
              aria-pressed={!off}
              title={off ? "Show" : "Hide"}
              onFocus={() => setStop(index)}
              onClick={() => onToggle(series.key)}
              className={cn(
                "hover:bg-muted focus-visible:ring-ring/50 flex items-center gap-1.5 rounded-md px-1.5 py-0.5 outline-none focus-visible:ring-3",
                off && "text-muted-foreground line-through opacity-60",
              )}
            >
              <Swatch
                lines={lines}
                dashed={plot.dashed(series.key)}
                edged={plot.edged("", series.key)}
                color={plot.color("", series.key)}
              />
              {series.label}
            </button>
          );
        })}
      </div>
      {partial}
    </div>
  );
}
