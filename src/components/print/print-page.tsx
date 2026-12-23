/*
  Print Pricing: what Mixam would charge for a magazine, and how that moves
  with the number of copies and of pages. The page is a static shell (ADR
  0012); this asks Mixam itself for its options and prices
  (~/lib/services/mixam/read), as Mixam's own quote page does.

  What is chosen lives in the address, so a magazine can be sent to someone
  as a link, and Back leaves the page rather than undoing a choice.
*/

import { useQueries, useQuery } from "@tanstack/react-query";
import { LoaderCircleIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { queryClient } from "~/lib/query-client";
import type { Catalog } from "~/lib/services/mixam/catalog";
import { quotesQuery, type Quote, type Spec } from "~/lib/services/mixam/quote";
import { useHydrated } from "~/lib/use-hydrated";
import { PageActions } from "../page-actions";
import { printCatalogQuery, printPointQuery } from "../queries";
import { ReadFailed, Reading } from "../read-state";
import { Chips } from "./chips";
import {
  dollars,
  PriceChart,
  pressName,
  shipDay,
  type Per,
} from "./price-chart";
import { PrintOptions } from "./print-options";
import {
  addressOf,
  choiceOf,
  copiesCurve,
  pagesCurve,
  type Choice,
  type Scale,
} from "./print-state";

export function PrintPage() {
  const hydrated = useHydrated();
  const query = useQuery(printCatalogQuery, queryClient);

  if (!hydrated || !query.data)
    return hydrated && query.isError ? (
      <ReadFailed
        message={query.error.message}
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
      />
    ) : (
      <Reading>Reading Mixam's options…</Reading>
    );
  return <PrintPricing catalog={query.data} />;
}

/* `value`, once it has held still for `ms`: a slider dragged across fifty
   page counts asks Mixam for one */
function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

function PrintPricing({ catalog }: { catalog: Catalog }) {
  const [choice, setChoice] = useState<Choice>(() =>
    choiceOf(window.location.search, catalog),
  );
  const [per, setPer] = useState<Per>("copy");
  const [scale, setScale] = useState<Scale>("linear");
  const settled = useSettled(choice, 350);

  useEffect(() => {
    const url = `${window.location.pathname}?${addressOf(settled)}`;
    window.history.replaceState(window.history.state, "", url);
  }, [settled]);

  /* the price above the curves, asked first so it comes first */
  const point = { copies: settled.copies, pages: settled.pages };
  const priced = useQuery(
    printPointQuery(settled.spec, point, catalog),
    queryClient,
  );
  const byCopies = useCurve(
    settled.spec,
    copiesCurve(settled, catalog, scale),
    [settled.pages],
    catalog,
  );
  const byPages = useCurve(
    settled.spec,
    [settled.copies],
    pagesCurve(settled, catalog),
    catalog,
  );
  const pending = choice !== settled || byCopies.pending || byPages.pending;

  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,25rem)_minmax(0,1fr)]">
      <PageActions>
        <Chips
          label="Show prices"
          value={per}
          options={[
            { id: "copy", label: "Per copy" },
            { id: "total", label: "Total" },
          ]}
          onChange={setPer}
        />
      </PageActions>

      <PrintOptions catalog={catalog} choice={choice} onChange={setChoice} />

      <div className="min-w-0 space-y-10">
        <PriceNow
          choice={settled}
          quote={priced.data ?? null}
          pending={choice !== settled || priced.isFetching}
          failed={priced.isError}
          onRetry={() => void priced.refetch()}
        />
        <Curve
          title="By quantity"
          read={byCopies}
          along="copies"
          log={scale === "log"}
          aside={
            <Chips
              label="Space quantities"
              value={scale}
              options={[
                { id: "linear", label: "Linear" },
                { id: "log", label: "Log" },
              ]}
              onChange={setScale}
            />
          }
          per={per}
          chosen={settled.copies}
          pending={pending}
          onPick={(copies) => setChoice({ ...choice, copies })}
        />
        <Curve
          title={`By pages, at ${settled.copies.toLocaleString("en-US")} copies`}
          read={byPages}
          along="pages"
          per={per}
          chosen={settled.pages}
          pending={pending}
          onPick={(pages) => setChoice({ ...choice, pages })}
        />
        <p className="text-muted-foreground text-xs">
          Mixam's own prices for its cheapest way to print each, shipped to
          College Park, read from mixam.com within the last hour.
        </p>
      </div>
    </div>
  );
}

type CurveRead = {
  /** what to draw: this curve's answers so far, or the last curve's until
      this one has finished */
  quotes: Quote[];
  /** Mixam is still being asked */
  pending: boolean;
  /** asked, and not one point answered */
  failed: boolean;
  /** ask Mixam again for the points it didn't answer */
  retry: () => void;
};

/* Mixam's prices along a curve, every pairing of `copies` and `pages`, each
   point its own query: the curve fills in as they answer, and a point Mixam
   didn't answer is a gap rather than the end of the curve */
function useCurve(
  spec: Spec,
  copies: number[],
  pages: number[],
  catalog: Catalog,
): CurveRead {
  const points = copies.flatMap((c) =>
    pages.map((p) => ({ copies: c, pages: p })),
  );
  const results = useQueries(
    { queries: points.map((p) => printPointQuery(spec, p, catalog)) },
    queryClient,
  );
  const quotes: Quote[] = [];
  let waiting = 0;
  let answered = 0;
  results.forEach((result, i) => {
    if (result.data) {
      quotes.push(result.data);
      answered++;
    } else if (result.isError)
      quotes.push({ ...points[i]!, problem: "Mixam didn't answer" });
    else waiting++;
  });

  /* the last finished curve, drawn faded while the next is asked */
  const [last, setLast] = useState({ of: "", quotes: [] as Quote[] });
  const of = `${quotesQuery(spec, copies, pages)}#${answered}`;
  if (waiting === 0 && answered > 0 && last.of !== of) setLast({ of, quotes });

  return {
    quotes: waiting > 0 && last.quotes.length > 0 ? last.quotes : quotes,
    pending: waiting > 0,
    failed: waiting === 0 && answered === 0,
    retry: () => {
      for (const result of results) if (result.isError) void result.refetch();
    },
  };
}

function Curve({
  read,
  pending,
  ...chart
}: {
  title: string;
  read: CurveRead;
  along: "copies" | "pages";
  log?: boolean;
  aside?: ReactNode;
  per: Per;
  chosen: number;
  pending: boolean;
  onPick: (x: number) => void;
}) {
  const plotted = read.quotes.some((q) => "offers" in q);
  if (read.failed || (!plotted && read.pending))
    return (
      <section className="space-y-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="text-base font-semibold">{chart.title}</h2>
          {chart.aside}
        </div>
        {read.failed ? (
          <ReadFailed
            message="Mixam didn't answer just now"
            onRetry={read.retry}
            retrying={false}
          />
        ) : (
          <Reading>Asking Mixam…</Reading>
        )}
      </section>
    );
  return <PriceChart {...chart} quotes={read.quotes} updating={pending} />;
}

/* Mixam's own "Choose price and shipping date", for the chosen point */
function PriceNow({
  choice,
  quote,
  pending,
  failed,
  onRetry,
}: {
  choice: Choice;
  quote: Quote | null;
  pending: boolean;
  failed: boolean;
  onRetry: () => void;
}) {
  const what = `${choice.copies.toLocaleString("en-US")} ${choice.copies === 1 ? "copy" : "copies"} of ${choice.pages} pages${choice.spec.cover ? " and a cover" : ""}`;
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h2 className="text-base font-semibold">Price</h2>
        <span className="text-muted-foreground flex items-center gap-1.5 text-sm">
          {what}
          {pending && <LoaderCircleIcon className="size-3.5 animate-spin" />}
        </span>
      </div>
      {!quote && failed && !pending ? (
        <ReadFailed
          message="Mixam didn't answer just now"
          onRetry={onRetry}
          retrying={pending}
        />
      ) : !quote ? (
        <p className="text-muted-foreground rounded-lg border px-4 py-6 text-center text-sm">
          Asking Mixam…
        </p>
      ) : "problem" in quote ? (
        <p className="text-muted-foreground rounded-lg border px-4 py-6 text-center text-sm">
          {quote.problem}.
        </p>
      ) : (
        <ul className="divide-y rounded-lg border text-sm">
          {quote.offers.map((offer, i) => (
            <li
              key={`${offer.price}-${offer.ships}`}
              className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-3 py-2.5"
            >
              <span>
                <span className="font-medium">
                  {i === 0 ? "Best value" : `Ships ${shipDay(offer.ships)}`}
                </span>
                <span className="text-muted-foreground">
                  {" "}
                  · {i === 0 && `ships ${shipDay(offer.ships)} · `}
                  {pressName(offer.press)}
                </span>
              </span>
              <span className="tabular-nums">
                <span className="font-medium">{dollars(offer.price)}</span>
                <span className="text-muted-foreground">
                  {" "}
                  · {dollars(offer.price / quote.copies)} a copy
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
