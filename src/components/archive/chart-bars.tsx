/* A chart of anything but time: a row each, its label fitted beside its bar. */

import { cn } from "~/lib/utils";
import { percentText, type Slice } from "./chart-slice";
import {
  type Plot,
  reading,
  selectedIndex,
  sliceAt,
  titleOf,
} from "./chart-plot";
import {
  Card,
  CARD_WIDTH,
  edge,
  numberBox,
  Outline,
  placeCard,
  rightRounded,
  scaleOf,
  type Segment,
  segmentAt,
  tickText,
  useInspect,
  useWidth,
} from "./chart-marks";

/* the chart's labels are 14px in the page's face, and as wide as a hovered
   one in medium weight; a browser without OffscreenCanvas guesses */
let measure: OffscreenCanvasRenderingContext2D | null | undefined;
function textWidth(text: string) {
  if (measure === undefined) {
    measure =
      typeof OffscreenCanvas === "undefined"
        ? null
        : new OffscreenCanvas(1, 1).getContext("2d");
    if (measure)
      measure.font = `500 14px ${getComputedStyle(document.body).fontFamily}`;
  }
  return measure ? measure.measureText(text).width : text.length * 8;
}

/** a label as it fits in `room` pixels: whole, or cut with an ellipsis */
function fitted(label: string, room: number) {
  if (textWidth(label) <= room) return label;
  for (let n = label.length - 1; n > 0; n--) {
    const cut = `${label.slice(0, n).trimEnd()}…`;
    if (textWidth(cut) <= room) return cut;
  }
  return "…";
}

/** a name in up to two lines of `room`, broken between words, and cut
    only where two lines are not enough */
function wrapped(label: string, room: number): string[] {
  if (textWidth(label) <= room) return [label];
  const words = label.split(" ");
  for (let n = words.length - 1; n > 0; n--) {
    const first = words.slice(0, n).join(" ");
    if (textWidth(first) <= room)
      return [first, fitted(words.slice(n).join(" "), room)];
  }
  return [fitted(label, room)];
}

export function BarChart({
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
  const { categories, series, config } = plot;
  const sideBySide = config.draw === "grouped" && series.length > 1;
  const { max, ticks } = scaleOf(plot);
  /* a stack of shares is always 100: the value at its end says nothing */
  const ends = !sideBySide && !(plot.share && config.split !== "none");
  /* names are what a reader looks for: on a phone they take nearly half */
  const labelW = Math.min(180, width * 0.45);
  /* each name in two lines before it is cut, never drawn past the chart's edge */
  const labels = categories.map((c) => wrapped(c.label, labelW - 14));
  const twoLines = labels.some((lines) => lines.length > 1);
  const row = Math.max(
    sideBySide ? series.length * 8 + 12 : 0,
    twoLines ? 38 : 26,
  );
  /* a stacked bar, in the middle of its row */
  const barTop = (row - 16) / 2;
  const plotW = Math.max(60, width - labelW - (ends ? 48 : 20));
  const plotH = categories.length * row;
  const height = plotH + 22;
  const x = (v: number) => labelW + (v / max) * plotW;
  const endText = (key: string, sum: number) =>
    plot.share ? percentText(sum) : plot.figure(key, null, plot.total(key));

  /* each row's segments: where they are drawn, and where a click finds them */
  const rows: Segment[][] = categories.map((category, index) => {
    const values = series.map((s) => plot.value(category.key, s.key));
    if (sideBySide) {
      const barH = (row - 10) / series.length;
      return series.flatMap((s, i) => {
        if (values[i]! <= 0) return [];
        const top = index * row + 5 + i * barH;
        const end = labelW + Math.max(1, x(values[i]!) - labelW);
        return [
          {
            key: s.key,
            d: rightRounded(
              labelW,
              top + 1,
              end - labelW,
              Math.max(1, barH - 2),
              3,
            ),
            box: { x0: labelW, x1: end, y0: top, y1: top + barH },
          },
        ];
      });
    }
    const top = index * row + barTop;
    const present = series.filter((_, i) => values[i]! > 0);
    let base = 0;
    return present.map((s, i) => {
      const v = plot.value(category.key, s.key);
      /* a 2px surface gap between stacked segments */
      const start = x(base) + (i > 0 ? 2 : 0);
      const w = Math.max(1, x(base + v) - x(base) - (i > 0 ? 2 : 0));
      base += v;
      return {
        key: s.key,
        d:
          i === present.length - 1
            ? rightRounded(start, top, w, 16, 4)
            : `M${start},${top}h${w}v16h${-w}Z`,
        box: { x0: start, x1: start + w, y0: top, y1: top + 16 },
      };
    });
  });

  const inspect = useInspect(
    categories.length,
    ref,
    (index, at) => segmentAt(rows[index] ?? [], at),
    (index, at) => onOpen(sliceAt(plot, index, at)),
    (index) => plot.filled(categories[index]!.key),
  );
  const { active, keyboard } = inspect;
  const chosen = selectedIndex(plot, selected);
  const outlined = (key: string, index: number) =>
    chosen === index && selected?.series === key
      ? "selected"
      : active === index && inspect.segment === key
        ? "pointed"
        : null;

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
        aria-label={`${titleOf(plot)}. Arrow keys move between rows, and Enter lists what a row counts; the table below has every number.`}
        className="block"
      >
        {[...new Set([active, chosen])].map(
          (index) =>
            index !== null && (
              <rect
                key={index}
                x={0}
                y={index * row}
                width={width}
                height={row}
                rx={4}
                className="fill-muted"
                pointerEvents="none"
              />
            ),
        )}
        {ticks.map((tick) => (
          <g key={tick} pointerEvents="none">
            {tick > 0 && (
              <line
                x1={x(tick)}
                x2={x(tick)}
                y1={0}
                y2={plotH}
                className="stroke-border"
                strokeWidth={1}
              />
            )}
            <line
              x1={x(tick)}
              x2={x(tick)}
              y1={plotH}
              y2={plotH + 4}
              className="stroke-muted-foreground/60"
              strokeWidth={1}
            />
            <text
              x={x(tick)}
              y={plotH + 16}
              textAnchor="middle"
              className="fill-muted-foreground text-xs tabular-nums"
            >
              {tickText(plot, tick)}
            </text>
          </g>
        ))}
        {categories.map((category, index) => {
          const sum = series.reduce(
            (total, s) => total + plot.value(category.key, s.key),
            0,
          );
          const segments = rows[index]!;
          return (
            <g key={category.key} pointerEvents="none">
              <text
                y={index * row + row / 2}
                textAnchor="end"
                className={cn(
                  "fill-foreground text-sm",
                  (active === index || chosen === index) && "font-medium",
                )}
              >
                {labels[index]!.map((line, at) => (
                  <tspan
                    key={at}
                    x={labelW - 10}
                    dy={
                      at > 0
                        ? "1.1em"
                        : labels[index]!.length > 1
                          ? "-0.23em"
                          : "0.32em"
                    }
                  >
                    {line}
                  </tspan>
                ))}
                {labels[index]!.join(" ") !== category.label && (
                  <title>{category.label}</title>
                )}
              </text>
              {segments.map((segment) => (
                <path
                  key={segment.key}
                  d={segment.d}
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
              {ends && (
                <text
                  x={x(sum) + 6}
                  y={index * row + row / 2}
                  dy="0.32em"
                  className="fill-muted-foreground text-xs tabular-nums"
                >
                  {endText(category.key, sum)}
                </text>
              )}
            </g>
          );
        })}
        <line
          x1={labelW}
          x2={labelW}
          y1={0}
          y2={plotH}
          className="stroke-muted-foreground"
          strokeWidth={1}
          pointerEvents="none"
        />
        {categories.map((category, index) => (
          <rect
            key={category.key}
            x={0}
            y={index * row}
            width={width}
            height={row}
            fill="transparent"
            data-category={category.key}
            aria-label={reading(plot, category)}
            {...inspect.mark(index)}
          />
        ))}
        {keyboard !== null && (
          <rect
            x={1}
            y={keyboard * row + 1}
            width={Math.max(1, width - 2)}
            height={row - 2}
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
            /* under the row (over it near the end), clear of the others' numbers */
            const numbers = ends
              ? categories.flatMap((c, i) => {
                  if (i === active) return [];
                  const sum = series.reduce(
                    (total, s) => total + plot.value(c.key, s.key),
                    0,
                  );
                  return [
                    numberBox(
                      endText(c.key, sum),
                      x(sum) + 6,
                      i * row + row / 2,
                    ),
                  ];
                })
              : [];
            const lefts = [labelW, ...numbers.map((n) => n.right + 8)]
              .filter((left) => left + CARD_WIDTH <= width)
              .sort((a, b) => a - b);
            const below = (active + 1) * row + 4;
            const above = active * row - 4 - card;
            const late = active > categories.length - 5 && active > 3;
            return placeCard(
              lefts.length ? lefts : [Math.max(0, width - CARD_WIDTH)],
              (late ? [above, below] : [below, above]).filter(
                (top) => top >= 0,
              ),
              card,
              numbers,
            );
          }}
        />
      )}
    </div>
  );
}
