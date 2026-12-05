/*
  Print Pricing: what Mixam would charge for a magazine, and how that moves
  with the number of copies and of pages. The page is a static shell (ADR
  0012); this asks the gated /api/print/ for Mixam's options and prices
  (~/lib/print-api), and draws the refusal itself when the answer is no.

  What is chosen lives in the address, so a magazine can be sent to someone
  as a link, and Back leaves the page rather than undoing a choice.
*/

import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { queryClient } from "~/lib/query-client";
import { Refused } from "~/lib/gated";
import type { Catalog } from "~/lib/services/mixam/catalog";
import { quotesQuery, type Quote } from "~/lib/services/mixam/quote";
import { useHydrated } from "~/lib/use-hydrated";
import { DenialMessage } from "../gated";
import { LoaderCircle } from "../loader-circle";
import { PageActions } from "../page-actions";
import { printCatalogQuery, printQuotesQuery } from "../queries";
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
} from "./print-state";

export function PrintPage() {
  const hydrated = useHydrated();
  const query = useQuery(printCatalogQuery, queryClient);

  if (query.error instanceof Refused)
    return <DenialMessage refusal={query.error.body} />;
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
  const settled = useSettled(choice, 350);

  useEffect(() => {
    const url = `${window.location.pathname}?${addressOf(settled)}`;
    window.history.replaceState(window.history.state, "", url);
  }, [settled]);

  const byCopies = useQuery(
    printQuotesQuery(
      quotesQuery(settled.spec, copiesCurve(settled, catalog), [settled.pages]),
    ),
    queryClient,
  );
  const byPages = useQuery(
    printQuotesQuery(
      quotesQuery(settled.spec, [settled.copies], pagesCurve(settled, catalog)),
    ),
    queryClient,
  );
  /* the chosen point is on both curves; whichever has it says its price */
  const now = useMemo(
    () =>
      [...(byCopies.data ?? []), ...(byPages.data ?? [])].find(
        (q) => q.copies === settled.copies && q.pages === settled.pages,
      ) ?? null,
    [byCopies.data, byPages.data, settled],
  );
  const refused = [byCopies.error, byPages.error].find(
    (e) => e instanceof Refused,
  );
  if (refused instanceof Refused)
    return <DenialMessage refusal={refused.body} />;

  const pending =
    choice !== settled ||
    byCopies.isPlaceholderData ||
    byPages.isPlaceholderData;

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
          quote={now}
          pending={pending || byCopies.isLoading}
        />
        <Curve
          title="By quantity"
          query={byCopies}
          along="copies"
          per={per}
          chosen={settled.copies}
          pending={pending}
          onPick={(copies) => setChoice({ ...choice, copies })}
        />
        <Curve
          title={`By pages, at ${settled.copies.toLocaleString("en-US")} copies`}
          query={byPages}
          along="pages"
          per={per}
          chosen={settled.pages}
          pending={pending}
          onPick={(pages) => setChoice({ ...choice, pages })}
        />
        <p className="text-muted-foreground text-xs">
          Mixam's own prices for its cheapest way to print each, shipped to
          College Park, read from mixam.com at most six hours ago.
        </p>
      </div>
    </div>
  );
}

function Curve({
  query,
  pending,
  ...chart
}: {
  title: string;
  query: ReturnType<typeof useQuery<Quote[]>>;
  along: "copies" | "pages";
  per: Per;
  chosen: number;
  pending: boolean;
  onPick: (x: number) => void;
}) {
  if (!query.data)
    return query.isError ? (
      <section className="space-y-3">
        <h2 className="text-base font-semibold">{chart.title}</h2>
        <ReadFailed
          message={query.error!.message}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      </section>
    ) : (
      <section className="space-y-3">
        <h2 className="text-base font-semibold">{chart.title}</h2>
        <Reading>Asking Mixam…</Reading>
      </section>
    );
  return <PriceChart {...chart} quotes={query.data} updating={pending} />;
}

/* Mixam's own "Choose price and shipping date", for the chosen point */
function PriceNow({
  choice,
  quote,
  pending,
}: {
  choice: Choice;
  quote: Quote | null;
  pending: boolean;
}) {
  const what = `${choice.copies.toLocaleString("en-US")} ${choice.copies === 1 ? "copy" : "copies"} of ${choice.pages} pages${choice.spec.cover ? " and a cover" : ""}`;
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h2 className="text-base font-semibold">Price</h2>
        <span className="text-muted-foreground flex items-center gap-1.5 text-sm">
          {what}
          {pending && <LoaderCircle className="size-3.5 animate-spin" />}
        </span>
      </div>
      {!quote ? (
        <p className="text-muted-foreground rounded-lg border px-4 py-6 text-center text-sm">
          {pending ? "Asking Mixam…" : "Mixam didn't price this."}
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
