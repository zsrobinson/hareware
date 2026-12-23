/* A chart along time: columns, stacked or beside each other, or lines. */

import { useIsPhone } from "~/components/panel";
import { cn } from "~/lib/utils";
import { percentText, type Slice } from "./chart-slice";
import { shortLabel } from "./dates";
import {
  type Plot,
  reading,
  selectedIndex,
  type Series,
  sliceAt,
  titleOf,
} from "./chart-plot";
import {
  Card,
  CARD_WIDTH,
  edge,
  Outline,
  Ring,
  scaleOf,
  type Segment,
  segmentAt,
  tickText,
  topRounded,
  useInspect,
  useWidth,
} from "./chart-marks";

export function TimeChart({
  plot,
  selected,
  onOpen,
}: {
  plot: Plot;
  /** the slice open beside the chart, which its marks show */
  selected: Slice | null;
  onOpen: (slice: Slice) => void;
}) {
  const { ref, width } = useWidth();
  const phone = useIsPhone();
  const { categories, series, partial, config } = plot;
  const lines = config.draw === "lines";
  const sideBySide = config.draw === "grouped" && series.length > 1;
  const stackedShare =
    plot.share && config.split !== "none" && config.draw === "stacked";
  const { max, ticks } = scaleOf(plot);

  const height = 280 + (stackedShare ? 14 : 0);
  /* one period is a point a series, with no line to follow, so each point
     carries its value instead of the line's name at its end */
  const single = lines && categories.length === 1;
  const labelRoom =
    lines && !single && series.length >= 2 && series.length <= 5 && width > 480;
  const longestTick = Math.max(...ticks.map((t) => tickText(plot, t).length));
  const margin = {
    top: 16,
    right: labelRoom ? 104 : 8,
    bottom: stackedShare ? 44 : 30,
    left: longestTick * 7 + 12,
  };
  const plotW = Math.max(100, width - margin.left - margin.right);
  const plotH = height - margin.top - margin.bottom;
  const band = plotW / categories.length;
  const barW = Math.min(28, band * 0.68);
  const y = (v: number) => margin.top + plotH - (v / max) * plotH;
  const cx = (index: number) => margin.left + band * index + band / 2;

  /* every label when they fit, short forms when that makes them fit, and only then every nth */
  const longest = Math.max(...categories.map((c) => c.label.length));
  const short = longest * 6.5 > band - 4;
  const shortest = Math.max(
    ...categories.map((c) => shortLabel(c.label).length),
  );
  const every = short ? Math.max(1, Math.ceil((shortest * 6.5 + 6) / band)) : 1;

  /* labels at the lines' last points: series that end level share one
     ("Writing, Image"), and the rest are spread apart so converging lines
     never stack them */
  const labels: { keys: string[]; text: string; y: number }[] = [];
  if ((labelRoom || single) && categories.length > 0) {
    const lastKey = categories[categories.length - 1]!.key;
    const level = new Map<number, Series[]>();
    for (const s of series) {
      const v = plot.value(lastKey, s.key);
      level.set(v, [...(level.get(v) ?? []), s]);
    }
    const ends = [...level]
      .map(([value, those]) => ({ value, those, y: y(value) }))
      .sort((a, b) => a.y - b.y);
    /* top-down with 14px between them, then lifted if the last one fell below the axis */
    const placed: number[] = [];
    for (const end of ends)
      placed.push(Math.max(end.y, (placed.at(-1) ?? -Infinity) + 14));
    const overflow = Math.max(0, (placed.at(-1) ?? 0) - (margin.top + plotH));
    ends.forEach((end, i) =>
      labels.push({
        keys: end.those.map((s) => s.key),
        text: [
          single &&
            (plot.share
              ? percentText(end.value)
              : plot.figure(lastKey, end.those[0]!.key, end.value)),
          (!single || series.length > 1) &&
            end.those.map((s) => s.label).join(", "),
        ]
          .filter(Boolean)
          .join(" "),
        y: Math.max(margin.top, placed[i]! - overflow),
      }),
    );
  }
  const labelY = new Map(
    labels.flatMap((label) => label.keys.map((key) => [key, label.y])),
  );

  /* each column's segments: where they are drawn, and where a click finds them */
  const columns: Segment[][] = categories.map((category, index) => {
    if (lines) return [];
    if (sideBySide) {
      const w = Math.min(14, (band * 0.8) / series.length);
      const start = cx(index) - (w * series.length) / 2;
      return series.flatMap((s, i) => {
        const v = plot.value(category.key, s.key);
        if (v <= 0) return [];
        const top = y(v);
        const box = { x0: start + i * w, x1: start + (i + 1) * w };
        /* a 2px surface gap between neighbours */
        return [
          {
            key: s.key,
            d: topRounded(
              box.x0 + 1,
              top,
              Math.max(1, w - 2),
              Math.max(1, y(0) - top),
              3,
            ),
            box: { ...box, y0: top, y1: y(0) },
          },
        ];
      });
    }
    let base = 0;
    const present = series.filter((s) => plot.value(category.key, s.key) > 0);
    return present.map((s, i) => {
      const v = plot.value(category.key, s.key);
      const top = y(base + v);
      const bottom = y(base);
      base += v;
      /* a 2px surface gap between stacked segments */
      const h = Math.max(1, bottom - top - (i > 0 ? 2 : 0));
      const left = cx(index) - barW / 2;
      const d =
        i === present.length - 1
          ? topRounded(left, top, barW, h, 4)
          : `M${left},${top}h${barW}v${h}h${-barW}Z`;
      return {
        key: s.key,
        d,
        box: { x0: left, x1: left + barW, y0: top, y1: bottom },
      };
    });
  });

  const inspect = useInspect(
    categories.length,
    ref,
    (index, at) => {
      if (!lines) return segmentAt(columns[index] ?? [], at);
      /* the point nearest the pointer, if it is near */
      const key = categories[index]!.key;
      const near = series
        .map((s) => ({
          key: s.key,
          off: Math.abs(y(plot.value(key, s.key)) - at.y),
        }))
        .sort((a, b) => a.off - b.off)[0];
      return near && near.off <= 10 ? near.key : null;
    },
    (index, at) => onOpen(sliceAt(plot, index, at)),
    (index) => plot.filled(categories[index]!.key),
  );
  const { active, keyboard } = inspect;
  const chosen = selectedIndex(plot, selected);
  /* the segment a slice is open on, and the one the mouse would open */
  const outlined = (key: string, index: number) =>
    chosen === index && selected?.series === key
      ? "selected"
      : active === index && inspect.segment === key
        ? "pointed"
        : null;
  /* each column's total on its cap, where there is room for it */
  const totals = !lines && !sideBySide && !plot.share && band >= 28;
  const capOf = (key: string) =>
    series.reduce((sum, s) => sum + plot.value(key, s.key), 0);

  return (
    <div
      ref={ref}
      data-sheet-anchor
      className="relative"
      onPointerLeave={inspect.leave}
    >
      <svg
        width={width}
        height={height}
        role="group"
        aria-label={`${titleOf(plot)}. Arrow keys move between periods, and Enter lists what a period counts; the table below has every number.`}
        className="block overflow-visible"
      >
        {[...new Set([active, chosen])].map(
          (index) =>
            index !== null && (
              <rect
                key={index}
                x={margin.left + band * index}
                y={margin.top}
                width={band}
                height={plotH}
                className="fill-muted"
                pointerEvents="none"
              />
            ),
        )}

        {ticks.map((tick) => (
          <g key={tick} pointerEvents="none">
            {tick > 0 && (
              <line
                x1={margin.left}
                x2={margin.left + plotW}
                y1={y(tick)}
                y2={y(tick)}
                className="stroke-border"
                strokeWidth={1}
              />
            )}
            <line
              x1={margin.left - 4}
              x2={margin.left}
              y1={y(tick)}
              y2={y(tick)}
              className="stroke-muted-foreground/60"
              strokeWidth={1}
            />
            <text
              x={margin.left - 8}
              y={y(tick)}
              dy="0.32em"
              textAnchor="end"
              className="fill-muted-foreground text-xs tabular-nums"
            >
              {tickText(plot, tick)}
            </text>
          </g>
        ))}

        {!lines &&
          categories.map((category, index) => {
            const segments = columns[index]!;
            const total = plot.total(category.key);
            return (
              <g key={category.key} pointerEvents="none">
                {/* faded where the period is not whole, as its legend entry says */}
                {partial.has(category.key) &&
                  segments.map((segment) => (
                    /* or the gridlines show through it */
                    <path
                      key={segment.key}
                      d={segment.d}
                      className="fill-background"
                    />
                  ))}
                {segments.map((segment) => (
                  <path
                    key={segment.key}
                    d={segment.d}
                    fillOpacity={partial.has(category.key) ? 0.45 : undefined}
                    style={{ fill: plot.color(category.key, segment.key) }}
                    {...edge(plot, category.key, segment.key)}
                  />
                ))}
                {segments.map((segment) => (
                  <Outline
                    key={segment.key}
                    d={segment.d}
                    as={outlined(segment.key, index)}
                  />
                ))}
                {totals && (total > 0 || plot.unread(category.key, null)) && (
                  <text
                    x={cx(index)}
                    y={y(capOf(category.key)) - 6}
                    textAnchor="middle"
                    /* outlined, so no gridline runs through it */
                    strokeWidth={4}
                    className={cn(
                      "fill-muted-foreground text-xs tabular-nums [paint-order:stroke]",
                      active === index || chosen === index
                        ? "stroke-muted"
                        : "stroke-background",
                    )}
                  >
                    {plot.figure(category.key, null, total)}
                  </text>
                )}
              </g>
            );
          })}

        {categories.map((category, index) => (
          <g key={category.key} pointerEvents="none">
            {(index === categories.length - 1 ||
              (index % every === 0 &&
                categories.length - 1 - index >= every)) && (
              <text
                x={cx(index)}
                y={y(0) + 18}
                textAnchor="middle"
                className={cn(
                  "text-xs",
                  active === index || chosen === index
                    ? "fill-foreground font-medium"
                    : "fill-muted-foreground",
                )}
              >
                {short ? shortLabel(category.label) : category.label}
              </text>
            )}
            {stackedShare &&
              (index === categories.length - 1 ||
                (index % every === 0 &&
                  categories.length - 1 - index >= every)) && (
                <text
                  x={cx(index)}
                  y={y(0) + 32}
                  textAnchor="middle"
                  className="fill-muted-foreground text-[11px] tabular-nums"
                >
                  {/* what each share is of, in words where there is room */}
                  {band * every >= 72
                    ? plot.unit(plot.total(category.key))
                    : plot.total(category.key).toLocaleString()}
                </text>
              )}
          </g>
        ))}

        {lines &&
          series.map((s) => {
            /* a period none of whose views were read is no point on the
               line, which breaks there rather than dropping to zero */
            const points = categories.map((c, i) => ({
              key: c.key,
              x: cx(i),
              y: y(plot.value(c.key, s.key)),
              gap: plot.unread(c.key, s.key),
            }));
            const end = points[points.length - 1];
            const dashed = plot.dashed(s.key);
            /* the line into a partial period is dotted, so it is not read as
               a drop, nor as the dashed series */
            return (
              <g
                key={s.key}
                style={{ color: plot.color("", s.key) }}
                pointerEvents="none"
              >
                {points
                  .slice(1)
                  .map((point, i) =>
                    point.gap || points[i]!.gap ? null : (
                      <line
                        key={point.key}
                        x1={points[i]!.x}
                        y1={points[i]!.y}
                        x2={point.x}
                        y2={point.y}
                        stroke="currentColor"
                        strokeWidth={2}
                        strokeLinecap="round"
                        strokeDasharray={
                          partial.has(point.key) || partial.has(points[i]!.key)
                            ? "0 5"
                            : dashed
                              ? "6 5"
                              : undefined
                        }
                      />
                    ),
                  )}
                {points.map((point, i) => (
                  <Ring
                    key={point.key}
                    x={point.x}
                    y={point.y}
                    as={outlined(s.key, i)}
                  />
                ))}
                {points.map((point, i) =>
                  !point.gap && (points.length <= 40 || i === active) ? (
                    <circle
                      key={point.key}
                      cx={point.x}
                      cy={point.y}
                      r={4}
                      fill={
                        partial.has(point.key)
                          ? "var(--background)"
                          : "currentColor"
                      }
                      stroke={
                        partial.has(point.key)
                          ? "currentColor"
                          : "var(--background)"
                      }
                      strokeWidth={2}
                    />
                  ) : null,
                )}
                {labelRoom && end && (
                  <line
                    x1={end.x + 6}
                    x2={width - margin.right + 16}
                    y1={end.y}
                    y2={labelY.get(s.key) ?? end.y}
                    stroke="currentColor"
                    strokeWidth={1}
                  />
                )}
              </g>
            );
          })}
        {labels.map((label) => (
          <text
            key={label.keys.join()}
            x={single ? cx(0) + 10 : width - margin.right + 20}
            y={label.y}
            dy="0.32em"
            className="fill-foreground text-xs tabular-nums"
            pointerEvents="none"
          >
            {label.text}
          </text>
        ))}

        <line
          x1={margin.left}
          x2={margin.left + plotW}
          y1={y(0)}
          y2={y(0)}
          className="stroke-muted-foreground"
          strokeWidth={1}
          pointerEvents="none"
        />

        {/* the whole column and its label is the target, drawn last so it is on top */}
        {categories.map((category, index) => (
          <rect
            key={category.key}
            x={margin.left + band * index}
            y={margin.top}
            width={band}
            height={plotH + 24}
            fill="transparent"
            data-category={category.key}
            aria-label={reading(plot, category)}
            {...inspect.mark(index)}
          />
        ))}
        {keyboard !== null && (
          <rect
            x={margin.left + band * keyboard + 1}
            y={margin.top + 1}
            width={Math.max(1, band - 2)}
            height={plotH + 22}
            rx={4}
            fill="none"
            className="stroke-ring"
            strokeWidth={2}
            pointerEvents="none"
          />
        )}
      </svg>
      {active !== null && (
        <Card
          plot={plot}
          index={active}
          pointing={inspect.segment}
          tapped={inspect.tapped}
          onOpen={(series) => onOpen(sliceAt(plot, active, series))}
          place={(card) => {
            /* over the plot: a phone's card, which is tapped open and stays
               and would hide the columns and their axis, or one with no
               room beside its column */
            const over = {
              left: Math.max(
                0,
                Math.min(width - CARD_WIDTH, cx(active) - CARD_WIDTH / 2),
              ),
              top: -card - 8,
            };
            if (phone) return over;
            /* the highest thing drawn in a column: its total, its tallest
               bar, or its highest point */
            const peak = (key: string) =>
              lines
                ? Math.min(...series.map((s) => y(plot.value(key, s.key)) - 6))
                : sideBySide
                  ? Math.min(...series.map((s) => y(plot.value(key, s.key))))
                  : y(capOf(key)) - (totals && plot.total(key) > 0 ? 18 : 0);
            /* beside the column, the right first, in the room above every
               mark it would cover, so reading one column hides no other.
               A line runs on to the next point, and from this one */
            const slack = lines ? band : 0;
            for (const left of [
              cx(active) + band / 2 + 8,
              cx(active) - band / 2 - 8 - CARD_WIDTH,
            ]) {
              if (left < 0 || left + CARD_WIDTH > width) continue;
              const under = categories.flatMap((c, i) =>
                (i !== active || lines) &&
                cx(i) + band / 2 > left - slack &&
                cx(i) - band / 2 < left + CARD_WIDTH + slack
                  ? [peak(c.key)]
                  : [],
              );
              const top = Math.min(
                margin.top,
                Math.min(y(0), ...under) - 6 - card,
              );
              if (top >= 0) return { left, top };
            }
            return over;
          }}
        />
      )}
    </div>
  );
}
