/*
  One of Print Pricing's curves: Mixam's cheapest price at each point, drawn
  as the archive's line charts are (~/components/archive/charts). A point is
  coloured by the press Mixam would use, since the press is most of why the
  curve bends: past a few hundred copies Mixam moves a job from a digital
  press to an offset one, and the price per copy steps down. Pointing at a
  point says its price; clicking it prices that point above.
*/

import { ChevronRightIcon } from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "~/components/ui/collapsible";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";
import type { Offer, Quote } from "~/lib/services/mixam/quote";
import { cn } from "~/lib/utils";

/** what a curve's prices are shown as */
export type Per = "copy" | "total";

const USD = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});
/** dollars and cents, as Mixam shows them */
export const dollars = (n: number) => USD.format(n);

/** `YYYY-MM-DD` as "Mon, Dec 14" */
export const shipDay = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

/** Mixam's `printType` in the words its own page uses */
export const pressName = (press: string) =>
  press === "LITHO" ? "Offset" : press === "DIGITAL" ? "Digital" : press;

const PRESS_COLOR: Record<string, string> = {
  DIGITAL: "var(--series-1)",
  LITHO: "var(--series-2)",
};
const pressColor = (press: string) =>
  PRESS_COLOR[press] ?? "var(--series-neutral)";

type Plotted = { x: number; quote: Quote; best: Offer; y: number };

/** a round step that keeps an axis to about five intervals, for cents too */
function niceStep(span: number) {
  const rough = Math.max(span, 1e-6) / 5;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  return [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((s) => s >= rough)!;
}

const compact = (n: number) =>
  n >= 1000 ? `${n / 1000}k` : n.toLocaleString("en-US");

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(560);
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

const HEIGHT = 220;
const MARGIN = { top: 12, right: 16, bottom: 28, left: 64 };
/* room inside the plot, so the first and last points clear the axis labels */
const INSET = 12;

/* the points the curve skips, and why, grouped by why: "No price at 4 and
   100 pages: Mixam won't print this." */
function gaps(failed: Quote[], along: "copies" | "pages") {
  const by = new Map<string, number[]>();
  for (const q of failed)
    if ("problem" in q)
      by.set(q.problem, [...(by.get(q.problem) ?? []), q[along]]);
  const list = (xs: number[]) => {
    const words = xs.map((n) => n.toLocaleString("en-US"));
    return words.length < 2
      ? words.join("")
      : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
  };
  return [...by]
    .map(([why, xs]) => `No price at ${list(xs)} ${along}: ${why}.`)
    .join(" ");
}

export function PriceChart({
  title,
  quotes,
  along,
  log = false,
  aside,
  per,
  chosen,
  onPick,
  updating,
}: {
  title: string;
  quotes: Quote[];
  /** what changes along the curve */
  along: "copies" | "pages";
  /** space the curve's points by ratio rather than by difference */
  log?: boolean;
  /** beside the title: a control for this curve alone */
  aside?: ReactNode;
  per: Per;
  /** the point priced above, which the curve rings */
  chosen: number;
  onPick: (x: number) => void;
  /** a newer curve is being asked for */
  updating: boolean;
}) {
  const { ref, width } = useWidth();
  const [active, setActive] = useState<number | null>(null);
  const [keyboard, setKeyboard] = useState(false);

  const plotted: Plotted[] = useMemo(
    () =>
      quotes.flatMap((quote) => {
        if (!("offers" in quote)) return [];
        const best = quote.offers[0]!;
        return [
          {
            x: quote[along],
            quote,
            best,
            y: per === "copy" ? best.price / quote.copies : best.price,
          },
        ];
      }),
    [quotes, along, per],
  );
  const failed = quotes.filter((q) => "problem" in q);

  const plotW = Math.max(width - MARGIN.left - MARGIN.right, 1);
  const plotH = HEIGHT - MARGIN.top - MARGIN.bottom;
  const xs = plotted.map((p) => p.x);
  const [lo, hi] = [Math.min(...xs), Math.max(...xs)];
  const span = Math.max(plotW - 2 * INSET, 1);
  const scaleX = (v: number) => {
    if (hi === lo) return plotW / 2;
    return (
      INSET +
      (log
        ? ((Math.log(v) - Math.log(lo)) / (Math.log(hi) - Math.log(lo))) * span
        : ((v - lo) / (hi - lo)) * span)
    );
  };
  const x = (v: number) => MARGIN.left + scaleX(v);
  const peak = Math.max(...plotted.map((p) => p.y), 0);
  const yStep = niceStep(peak);
  const yMax = Math.max(Math.ceil(peak / yStep) * yStep, yStep);
  const y = (v: number) => MARGIN.top + plotH - (v / yMax) * plotH;
  const yTicks = Array.from(
    { length: Math.round(yMax / yStep) + 1 },
    (_, i) => i * yStep,
  );

  const xTicks = log
    ? [1, 10, 100, 1000, 10000, 100000]
        .flatMap((d) => [d, 2 * d, 5 * d])
        .filter((t) => t >= lo && t <= hi)
    : (() => {
        const step = niceStep(hi - lo);
        const ticks = [];
        for (let t = Math.ceil(lo / step) * step; t <= hi; t += step)
          ticks.push(t);
        return ticks;
      })();

  const nearest = (event: MouseEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const at = event.clientX - box.left;
    let best: number | null = null;
    for (let i = 0; i < plotted.length; i++)
      if (
        best === null ||
        Math.abs(x(plotted[i]!.x) - at) < Math.abs(x(plotted[best]!.x) - at)
      )
        best = i;
    return best;
  };

  const onKey = (event: KeyboardEvent<SVGSVGElement>) => {
    if (plotted.length === 0) return;
    const at = active ?? plotted.findIndex((p) => p.x === chosen);
    const move = {
      ArrowLeft: -1,
      ArrowRight: 1,
      Home: -Infinity,
      End: Infinity,
    }[event.key];
    if (move !== undefined) {
      event.preventDefault();
      setKeyboard(true);
      setActive(
        Math.max(0, Math.min(plotted.length - 1, (at < 0 ? 0 : at) + move)),
      );
    } else if (
      (event.key === "Enter" || event.key === " ") &&
      active !== null
    ) {
      event.preventDefault();
      onPick(plotted[active]!.x);
    }
  };

  const shown = active !== null ? plotted[active] : null;
  // the legend keeps one order, Digital before Offset, whichever comes first here
  const order = Object.keys(PRESS_COLOR);
  const rank = (press: string) =>
    order.includes(press) ? order.indexOf(press) : order.length;
  const presses = [...new Set(plotted.map((p) => p.best.press))].sort(
    (a, b) => rank(a) - rank(b),
  );

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="text-base font-semibold">{title}</h2>
          {aside}
        </div>
        <div className="text-muted-foreground flex items-center gap-3 text-xs">
          {presses.map((press) => (
            <span key={press} className="flex items-center gap-1.5">
              <span
                aria-hidden
                className="size-2.5 rounded-full"
                style={{ background: pressColor(press) }}
              />
              {pressName(press)}
            </span>
          ))}
        </div>
      </div>

      <div
        ref={ref}
        className={cn("relative transition-opacity", updating && "opacity-60")}
      >
        {plotted.length === 0 ? (
          <p
            className="text-muted-foreground flex items-center justify-center rounded-lg border text-sm"
            style={{ height: HEIGHT }}
          >
            {failed[0] && "problem" in failed[0]
              ? `${failed[0].problem}.`
              : "No prices."}
          </p>
        ) : (
          <svg
            width={width}
            height={HEIGHT}
            role="group"
            tabIndex={0}
            aria-label={`${title}. Arrow keys move between points, and Enter prices one above; the table below has every number.`}
            className="focus-visible:ring-ring/50 block overflow-visible rounded-md outline-none focus-visible:ring-3"
            onPointerMove={(e) => {
              setKeyboard(false);
              setActive(nearest(e));
            }}
            onPointerLeave={() => !keyboard && setActive(null)}
            onBlur={() => setActive(null)}
            onClick={(e) => {
              const i = nearest(e);
              if (i !== null) onPick(plotted[i]!.x);
            }}
            onKeyDown={onKey}
          >
            {yTicks.map((tick) => (
              <g key={tick} pointerEvents="none">
                {tick > 0 && (
                  <line
                    x1={MARGIN.left}
                    x2={MARGIN.left + plotW}
                    y1={y(tick)}
                    y2={y(tick)}
                    className="stroke-border"
                    strokeWidth={1}
                  />
                )}
                <text
                  x={MARGIN.left - 8}
                  y={y(tick)}
                  dy="0.32em"
                  textAnchor="end"
                  className="fill-muted-foreground text-xs tabular-nums"
                >
                  {yStep < 1
                    ? dollars(tick)
                    : `$${tick.toLocaleString("en-US")}`}
                </text>
              </g>
            ))}
            {xTicks.map((tick) => (
              <text
                key={tick}
                x={x(tick)}
                y={y(0) + 18}
                textAnchor="middle"
                className="fill-muted-foreground text-xs tabular-nums"
                pointerEvents="none"
              >
                {compact(tick)}
              </text>
            ))}

            {shown && (
              <line
                x1={x(shown.x)}
                x2={x(shown.x)}
                y1={MARGIN.top}
                y2={y(0)}
                className="stroke-muted-foreground/50"
                strokeWidth={1}
                pointerEvents="none"
              />
            )}

            <g pointerEvents="none">
              {plotted.slice(1).map((p, i) => {
                const from = plotted[i]!;
                /* a step from one press to another is drawn in neither's
                   colour, so the change of press reads as the change */
                const same = from.best.press === p.best.press;
                return (
                  <line
                    key={p.x}
                    x1={x(from.x)}
                    y1={y(from.y)}
                    x2={x(p.x)}
                    y2={y(p.y)}
                    stroke={
                      same ? pressColor(p.best.press) : "var(--series-neutral)"
                    }
                    strokeDasharray={same ? undefined : "4 4"}
                    strokeWidth={2}
                    strokeLinecap="round"
                  />
                );
              })}
              {plotted.map((p) =>
                p.x === chosen ? (
                  <circle
                    key={`ring-${p.x}`}
                    cx={x(p.x)}
                    cy={y(p.y)}
                    r={8}
                    fill="none"
                    className="stroke-foreground"
                    strokeWidth={1.5}
                  />
                ) : null,
              )}
              {plotted.map((p, i) => (
                <circle
                  key={p.x}
                  cx={x(p.x)}
                  cy={y(p.y)}
                  r={i === active ? 5 : 4}
                  fill={pressColor(p.best.press)}
                  stroke="var(--background)"
                  strokeWidth={2}
                />
              ))}
            </g>

            <line
              x1={MARGIN.left}
              x2={MARGIN.left + plotW}
              y1={y(0)}
              y2={y(0)}
              className="stroke-muted-foreground"
              strokeWidth={1}
              pointerEvents="none"
            />
          </svg>
        )}

        {shown && (
          <div
            role="status"
            className="bg-popover text-popover-foreground pointer-events-none absolute z-10 w-52 rounded-lg border p-2.5 text-xs shadow-md"
            style={{
              left: Math.max(0, Math.min(width - 208, x(shown.x) + 12)),
              top: Math.max(0, y(shown.y) - 92),
            }}
          >
            <p className="font-medium">
              {shown.quote.copies.toLocaleString("en-US")} copies ·{" "}
              {shown.quote.pages} pages
            </p>
            <p className="mt-1 tabular-nums">
              {dollars(shown.best.price)} ·{" "}
              {dollars(shown.best.price / shown.quote.copies)} a copy
            </p>
            <p className="text-muted-foreground mt-0.5">
              {pressName(shown.best.press)} · ships {shipDay(shown.best.ships)}
            </p>
          </div>
        )}
      </div>

      {plotted.length > 0 && failed.length > 0 && (
        <p className="text-muted-foreground text-xs">{gaps(failed, along)}</p>
      )}

      <Collapsible>
        <CollapsibleTrigger className="text-muted-foreground hover:text-foreground group -my-1 flex items-center gap-1 py-1 text-xs font-medium">
          <ChevronRightIcon className="size-3.5 transition-transform group-data-[panel-open]:rotate-90" />
          Every price
        </CollapsibleTrigger>
        <CollapsibleContent>
          <Table className="mt-2 text-xs">
            <TableHeader>
              <TableRow>
                <TableHead>{along === "copies" ? "Copies" : "Pages"}</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead className="text-right">A copy</TableHead>
                <TableHead>Press</TableHead>
                <TableHead>Ships</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {quotes.map((quote) => (
                <TableRow
                  key={quote[along]}
                  className={cn(quote[along] === chosen && "font-medium")}
                >
                  <TableCell className="tabular-nums">
                    {quote[along].toLocaleString("en-US")}
                  </TableCell>
                  {"offers" in quote ? (
                    <>
                      <TableCell className="text-right tabular-nums">
                        {dollars(quote.offers[0]!.price)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {dollars(quote.offers[0]!.price / quote.copies)}
                      </TableCell>
                      <TableCell>{pressName(quote.offers[0]!.press)}</TableCell>
                      <TableCell>{shipDay(quote.offers[0]!.ships)}</TableCell>
                    </>
                  ) : (
                    <TableCell colSpan={4} className="text-muted-foreground">
                      {quote.problem}
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CollapsibleContent>
      </Collapsible>
    </section>
  );
}
