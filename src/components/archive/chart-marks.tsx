/*
  What both charts are drawn with: the scale, the rounded marks, pointing at
  and choosing one, and the card that says what is under the pointer.
*/

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import { percentText } from "./chart-slice";
import { signed } from "./compare";
import { difference, type Plot, totalName } from "./chart-plot";

/** a series' mark in a legend or a card: a square, or a stroke for lines */
/* Other's edge: the next role's tone, round the mark */
const EDGE = "var(--role-2)";
export const edge = (plot: Plot, category: string, series: string) =>
  plot.edged(category, series)
    ? { stroke: EDGE, strokeWidth: 1, "data-edged": "" }
    : {};

export function Swatch({
  lines,
  dashed = false,
  edged = false,
  color,
}: {
  lines: boolean;
  dashed?: boolean;
  edged?: boolean;
  color: string;
}) {
  if (lines && dashed)
    return (
      <span
        aria-hidden
        className="w-3.5 shrink-0 border-t-2 border-dashed"
        style={{ borderColor: color }}
      />
    );
  return (
    <span
      aria-hidden
      className={cn(
        "shrink-0",
        lines ? "h-0.5 w-3.5 rounded-full" : "size-3 rounded-sm",
      )}
      style={{
        background: color,
        boxShadow: edged && !lines ? `inset 0 0 0 1px ${EDGE}` : undefined,
      }}
    />
  );
}

export function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    if (!ref.current) return;
    const observer = new ResizeObserver(([entry]) =>
      setWidth(entry!.contentRect.width),
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}

/** a place in the chart's svg, in its own pixels */
type Point = { x: number; y: number };

const pointIn = (event: PointerEvent | MouseEvent): Point => {
  const box = (
    event.currentTarget as SVGElement
  ).ownerSVGElement!.getBoundingClientRect();
  return { x: event.clientX - box.left, y: event.clientY - box.top };
};

/**
 * Which category is being read, and what opening it does. A mouse reads a
 * category by hovering and opens the segment it clicks (or, off the
 * segments, the whole category). A touch has no hover, so a tap pins the
 * card, which stays until another is tapped or something outside the chart
 * is, and the card's own buttons open. The keyboard reads the category it is
 * on and opens all of it with Enter. One tab stop for the chart; arrows move.
 * A category with nothing drawn has nothing to read or open, so it is passed
 * over by all three.
 */
export function useInspect(
  count: number,
  container: RefObject<HTMLElement | null>,
  /** the series a point in a category's mark falls on, or null for none */
  hit: (index: number, at: Point) => string | null,
  open: (index: number, series: string | null) => void,
  /** whether a category has anything drawn */
  filled: (index: number) => boolean,
) {
  const [hovered, setHovered] = useState<number | null>(null);
  const [segment, setSegment] = useState<string | null>(null);
  const [focused, setFocused] = useState<number | null>(null);
  const [pinned, setPinned] = useState<number | null>(null);
  const [stop, setStop] = useState(0);
  /* what the click under way began as: a click event cannot say */
  const touch = useRef(false);

  useEffect(() => {
    if (pinned === null) return;
    const away = (event: globalThis.PointerEvent) => {
      if (!container.current?.contains(event.target as Node)) setPinned(null);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [pinned, container]);

  const at = hovered ?? focused ?? pinned;
  const active = at !== null && at < count && filled(at) ? at : null;
  const keyboard = focused !== null && focused < count ? focused : null;
  const marks = Array.from({ length: count }, (_, i) => i).filter(filled);
  /* the one tab stop: the last one moved to, or the nearest after it */
  const tabStop = marks.find((i) => i >= stop) ?? marks.at(-1);

  const mark = (index: number) => {
    if (!filled(index))
      return {
        "aria-hidden": true,
        onPointerEnter: () => setHovered(null),
      };
    return {
      "data-mark": index,
      role: "button",
      tabIndex: index === tabStop ? 0 : -1,
      className: "cursor-pointer outline-none",
      onPointerDown: (event: PointerEvent) => {
        touch.current = event.pointerType === "touch";
      },
      onPointerEnter: (event: PointerEvent) => {
        if (event.pointerType === "mouse") setHovered(index);
      },
      onPointerMove: (event: PointerEvent) => {
        if (event.pointerType === "mouse")
          setSegment(hit(index, pointIn(event)));
      },
      onClick: (event: MouseEvent) => {
        setStop(index);
        if (touch.current) setPinned((now) => (now === index ? null : index));
        else open(index, hit(index, pointIn(event)));
      },
      onFocus: (event: FocusEvent<SVGElement>) => {
        setStop(index);
        /* a click focuses too; only the keyboard's focus shows the card */
        if (event.currentTarget.matches(":focus-visible")) setFocused(index);
      },
      onBlur: () => setFocused(null),
      onKeyDown: (event: KeyboardEvent) => {
        if (event.key === "Escape") {
          setPinned(null);
          setFocused(null);
          return;
        }
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          open(index, null);
          return;
        }
        const next =
          event.key === "ArrowRight" || event.key === "ArrowDown"
            ? (marks.find((i) => i > index) ?? index)
            : event.key === "ArrowLeft" || event.key === "ArrowUp"
              ? (marks.findLast((i) => i < index) ?? index)
              : event.key === "Home"
                ? marks[0]
                : event.key === "End"
                  ? marks.at(-1)
                  : null;
        if (next == null) return;
        event.preventDefault();
        container.current
          ?.querySelector<SVGElement>(`[data-mark="${next}"]`)
          ?.focus();
      },
    };
  };

  return {
    active,
    keyboard,
    /** what the mouse would open: a series, null for the whole category, or undefined when no mouse is over the chart */
    segment: hovered !== null ? segment : undefined,
    /** a tapped card, whose rows open what they read */
    tapped: pinned !== null && active === pinned,
    mark,
    leave: () => {
      setHovered(null);
      setSegment(null);
    },
  };
}

export const CARD_WIDTH = 216;

type Box = { left: number; right: number; top: number; bottom: number };

/** a number drawn on the chart, as the box its text takes */
export const numberBox = (text: string, left: number, middle: number): Box => ({
  left,
  right: left + text.length * 7 + 2,
  top: middle - 9,
  bottom: middle + 9,
});

/**
 * Where the card goes: of `lefts` and `tops`, in order of preference, the
 * place that covers the fewest of the chart's other numbers, so reading one
 * column never hides its neighbours' totals.
 */
export function placeCard(
  lefts: number[],
  tops: number[],
  height: number,
  numbers: Box[],
) {
  let best = { left: lefts[0] ?? 0, top: tops[0] ?? 0, covered: Infinity };
  for (const top of tops)
    for (const left of lefts) {
      const covered = numbers.filter(
        (n) =>
          n.left < left + CARD_WIDTH &&
          n.right > left &&
          n.top < top + height &&
          n.bottom > top,
      ).length;
      if (covered < best.covered) best = { left, top, covered };
    }
  return best;
}

/** the card reading one category, put where `place` says once its height is known */
export function Card({
  plot,
  index,
  place,
  pointing,
  tapped,
  onOpen,
}: {
  plot: Plot;
  index: number;
  place: (height: number) => { left: number; top: number };
  /** what a click would open: a series, or (null) the whole category */
  pointing: string | null | undefined;
  /** tapped, so its rows are what a touch opens */
  tapped: boolean;
  onOpen: (series: string | null) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const card = ref.current;
    if (!card) return;
    const measure = () => setHeight(card.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(card);
    return () => observer.disconnect();
  }, []);

  const category = plot.categories[index]!;
  const total = plot.total(category.key);
  const many = plot.series.length > 1;
  const { left, top } = place(height);
  const row = (on: boolean) =>
    cn(
      "-mx-1.5 flex w-[calc(100%+0.75rem)] items-center gap-2 rounded-md px-1.5 text-left",
      on && "bg-muted",
      tapped && "hover:bg-muted py-1",
    );

  return (
    <div
      ref={ref}
      aria-hidden={!tapped}
      className={cn(
        "bg-popover text-popover-foreground absolute z-10 rounded-lg border px-3 py-2 text-xs shadow-md",
        !tapped && "pointer-events-none",
      )}
      style={{ left, top, width: CARD_WIDTH }}
    >
      <div className="mb-1 font-medium">
        {category.label}
        {plot.partial.has(category.key) && (
          <span className="text-muted-foreground font-normal">
            {" "}
            {plot.partial.get(category.key)}
          </span>
        )}
      </div>
      {(many || plot.share) &&
        plot.series.map((s) => {
          const n = plot.count(category.key, s.key);
          /* something to open: articles, even with none of their views read */
          const opens = plot.members({
            category: category.key,
            series: s.key,
          }).length;
          const content = (
            <>
              <Swatch
                lines={plot.config.draw === "lines"}
                dashed={plot.dashed(s.key)}
                edged={plot.edged(category.key, s.key)}
                color={plot.color(category.key, s.key)}
              />
              <span className="text-muted-foreground min-w-0 flex-1 truncate">
                {s.label}
              </span>
              <span className="font-semibold tabular-nums">
                {plot.figure(category.key, s.key, n)}
              </span>
              {plot.share && (
                <span className="text-muted-foreground w-9 text-right tabular-nums">
                  {percentText(plot.percent(category.key, s.key))}
                </span>
              )}
            </>
          );
          /* one series is the whole category, which the button below opens */
          return tapped && many ? (
            <button
              key={s.key}
              type="button"
              disabled={!opens}
              aria-label={`${s.label}: see ${
                plot.unread(category.key, s.key)
                  ? "articles not counted yet"
                  : plot.unit(n)
              }`}
              className={cn(row(false), !opens && "opacity-50")}
              onClick={() => onOpen(s.key)}
            >
              {content}
            </button>
          ) : (
            <div
              key={s.key}
              className={cn(row(pointing === s.key), !opens && "opacity-50")}
            >
              {content}
            </div>
          );
        })}
      {(many || !plot.share) && (
        <div
          className={cn(
            "flex gap-2",
            many && "mt-1 border-t pt-1",
            many && !tapped && row(pointing === null),
          )}
        >
          <span className="text-muted-foreground flex-1">
            {plot.ranges
              ? "Difference"
              : totalName(plot.config, many ? null : plot.grouped.measure)}
          </span>
          <span className="font-semibold tabular-nums">
            {plot.ranges
              ? signed(difference(plot, category.key))
              : plot.figure(category.key, null, total)}
          </span>
          {plot.share && <span className="w-9" />}
        </div>
      )}
      {tapped && !plot.ranges && (
        <Button
          variant="outline"
          size="sm"
          className="mt-2 w-full"
          disabled={!plot.filled(category.key)}
          onClick={() => onOpen(null)}
        >
          See{" "}
          {plot.unread(category.key, null)
            ? "the articles not counted yet"
            : plot.unit(total)}
        </Button>
      )}
    </div>
  );
}

/** a clean axis: the smallest round step that keeps it to six intervals or fewer */
function axis(peak: number): { max: number; ticks: number[] } {
  const top = Math.max(peak, 1);
  for (let magnitude = 1; ; magnitude *= 10)
    for (const m of [1, 2, 2.5, 5]) {
      const step = m * magnitude;
      if (!Number.isInteger(step)) continue;
      const max = Math.ceil(top / step) * step;
      if (max / step <= 6) {
        const ticks = [];
        for (let t = 0; t <= max; t += step) ticks.push(t);
        return { max, ticks };
      }
    }
}

/** a column's top two corners rounded, its base square */
export function topRounded(
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, h, w / 2);
  return `M${x},${y + h}V${y + radius}Q${x},${y} ${x + radius},${y}H${x + w - radius}Q${x + w},${y} ${x + w},${y + radius}V${y + h}Z`;
}

export function rightRounded(
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w, h / 2);
  return `M${x},${y}H${x + w - radius}Q${x + w},${y} ${x + w},${y + radius}V${y + h - radius}Q${x + w},${y + h} ${x + w - radius},${y + h}H${x}Z`;
}

export const tickText = (plot: Plot, tick: number) =>
  plot.share ? `${tick}%` : tick.toLocaleString();

/** a full stack of shares is out of 100; anything else is scaled to its biggest mark */
export function scaleOf(plot: Plot) {
  const { draw, split } = plot.config;
  const stacked = draw === "stacked";
  if (plot.share && split !== "none" && stacked)
    return { max: 100, ticks: [0, 25, 50, 75, 100] };
  const peak = Math.max(
    0,
    ...plot.categories.map((c) =>
      stacked
        ? plot.series.reduce((sum, s) => sum + plot.value(c.key, s.key), 0)
        : Math.max(0, ...plot.series.map((s) => plot.value(c.key, s.key))),
    ),
  );
  return axis(peak);
}

/** a drawn segment, and the box a click on it falls in */
export type Segment = {
  key: string;
  d: string;
  box: { x0: number; x1: number; y0: number; y1: number };
};

/** the series of the segment under a point, with a pixel to spare round thin ones */
export function segmentAt(segments: Segment[], at: Point): string | null {
  return (
    segments.find(
      ({ box }) =>
        at.x >= box.x0 - 1 &&
        at.x <= box.x1 + 1 &&
        at.y >= box.y0 - 1 &&
        at.y <= box.y1 + 1,
    )?.key ?? null
  );
}

/** the segment a slice is open on, outlined; fainter, the one a click would open */
export function Outline({
  d,
  as,
}: {
  d: string;
  as: "selected" | "pointed" | null;
}) {
  if (!as) return null;
  return (
    <path
      d={d}
      fill="none"
      className="stroke-foreground"
      strokeOpacity={as === "pointed" ? 0.35 : 1}
      strokeWidth={1.5}
    />
  );
}

/** the same for a line's point */
export function Ring({
  x,
  y,
  as,
}: {
  x: number;
  y: number;
  as: "selected" | "pointed" | null;
}) {
  if (!as) return null;
  return (
    <circle
      cx={x}
      cy={y}
      r={7}
      fill="none"
      className="stroke-foreground"
      strokeOpacity={as === "pointed" ? 0.35 : 1}
      strokeWidth={1.5}
    />
  );
}
