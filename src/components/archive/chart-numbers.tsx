import { ChevronRightIcon, DownloadIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { ACTION_LABEL } from "~/components/copy-button";
import { Button } from "~/components/ui/button";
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
import { amountOf, type Grouped } from "~/lib/credits/stats";
import { toCsv } from "~/lib/csv";
import { saveFile } from "~/lib/save-file";
import { cn } from "~/lib/utils";
import { GROUPINGS, type ChartConfig } from "./chart-config";
import { percentText, sliceKey, type Slice } from "./chart-slice";
import { signed, type Compared } from "./compare";
import { TooNew } from "./views-notes";
import { ShellTableControls } from "./table-controls";
import {
  difference,
  type Incomplete,
  type Plot,
  plotOf,
  totalName,
} from "./chart-plot";

/** a column of the numbers table, and of its CSV */
type NumberColumn = {
  label: string;
  /** what a count in the column opens: one series, or (null) the category */
  series: string | null;
  count: (category: string) => number;
  /** the share shown beside the count, when the chart is of shares */
  share?: (category: string) => number;
  /** a number that is no list, so opens nothing: two ranges' difference */
  text?: (category: string) => string;
};

/* every series, then the category's total or the pair's difference */
function numberColumns(plot: Plot): NumberColumn[] {
  const split = plot.all.length > 1;
  const totalLabel = totalName(
    plot.config,
    split ? null : plot.grouped.measure,
  );
  return [
    ...(split
      ? plot.all.map((s) => ({
          label: s.label,
          series: s.key,
          count: (category: string) => plot.count(category, s.key),
          share: plot.share
            ? (category: string) => plot.percent(category, s.key)
            : undefined,
        }))
      : []),
    plot.ranges
      ? {
          label: "Difference",
          series: null,
          count: (category: string) => difference(plot, category),
          text: (category: string) => signed(difference(plot, category)),
        }
      : {
          label: totalLabel,
          series: null,
          count: plot.total,
          share:
            plot.share && !split
              ? (category: string) => plot.percent(category, plot.all[0]!.key)
              : undefined,
        },
  ];
}

/**
 * The numbers table as rows of cells, for a CSV that stands on its own: a
 * per-article chart's headers say so, a count none of whose views could be
 * read is blank, never 0, and a column of views some of whose articles have
 * none read has their counts beside it, so a partial sum or average reads
 * as one. A chart of shares has each beside its count, to one decimal as a
 * pivot's are
 */
function numbersMatrix(plot: Plot): {
  header: string[];
  body: (string | number)[][];
} {
  const { grouped } = plot;
  const per = plot.config.values === "per-article" ? " per article" : "";
  const by = GROUPINGS.find((g) => g.id === plot.config.by)!.label;
  const header: string[] = [by];
  const cells: ((category: string) => string | number)[] = [];
  for (const column of numberColumns(plot)) {
    /* what two ranges differ by, a plain number to sum or sort by */
    if (column.text) {
      header.push(column.label);
      cells.push(column.count);
      continue;
    }
    header.push(`${column.label}${per}`);
    cells.push((category) =>
      plot.unread(category, column.series) ? "" : column.count(category),
    );
    const read = (category: string) =>
      amountOf(
        plot.members({ category, series: column.series }),
        grouped.measure,
      );
    if (plot.categories.some((c) => read(c.key).missing > 0)) {
      header.push(
        `${column.label}: articles counted`,
        `${column.label}: articles too new to count`,
      );
      cells.push(
        (category) => read(category).counted,
        (category) => read(category).missing,
      );
    }
    const { share } = column;
    if (share) {
      header.push(plot.all.length > 1 ? `${column.label}: share` : "Share");
      cells.push((category) =>
        plot.unread(category, column.series)
          ? ""
          : `${share(category).toFixed(1)}%`,
      );
    }
  }
  return {
    header,
    body: plot.categories.map((c) => [
      c.label,
      ...cells.map((cell) => cell(c.key)),
    ]),
  };
}

/** the CSV of a chart's numbers table, every series on */
export const chartMatrix = (
  grouped: Grouped,
  config: ChartConfig,
  ranges: Compared["ranges"] = null,
) => numbersMatrix(plotOf(grouped, config, [], new Map(), undefined, ranges));

export function NumbersTable({
  grouped,
  config,
  partial,
  section,
  ranges,
  selected,
  onOpen,
}: {
  grouped: Grouped;
  config: ChartConfig;
  partial: Map<string, Incomplete>;
  section: string | undefined;
  ranges: Compared["ranges"];
  /** the slice open beside the chart */
  selected: Slice | null;
  /** each count opens what it counts, as the chart's marks do */
  onOpen: (slice: Slice) => void;
}) {
  const [open, setOpen] = useState(false);
  /* the full record: every series, whatever the legend has off */
  const plot = useMemo(
    () => plotOf(grouped, config, [], partial, section, ranges),
    [grouped, config, partial, section, ranges],
  );
  const columns = numberColumns(plot);
  const by = GROUPINGS.find((g) => g.id === config.by)!.label;

  function download() {
    const day = new Date().toISOString().slice(0, 10);
    const { header, body } = numbersMatrix(plot);
    saveFile(
      /* the BOM makes excel read utf-8 */
      new Blob(["\uFEFF", toCsv(header, body)], {
        type: "text/csv;charset=utf-8",
      }),
      `chart-${day}.csv`,
      "text/csv",
    );
  }
  /* one bordered box: its top row opens it, and the table is inside */
  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className="overflow-hidden rounded-lg border"
    >
      {/* in the title row, as every view's is */}
      <ShellTableControls
        columns={null}
        download={
          <Button
            variant="outline"
            className="bg-background"
            title="Download CSV"
            onClick={download}
          >
            <DownloadIcon />
            <span className={ACTION_LABEL}>Download CSV</span>
          </Button>
        }
      />
      <CollapsibleTrigger className="group focus-visible:ring-ring/50 flex h-10 w-full items-center gap-2 px-3 text-left text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-inset">
        <ChevronRightIcon className="text-muted-foreground group-hover:text-foreground size-4 transition-transform group-data-[panel-open]:rotate-90" />
        {open ? "Hide table" : "Show as table"}
      </CollapsibleTrigger>
      <CollapsibleContent className="border-t">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="pl-3">{by}</TableHead>
              {columns.map((column) => (
                <TableHead
                  key={column.label}
                  className="pr-3 text-right last:pr-3"
                >
                  {column.label}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {plot.categories.map((category) => (
              <TableRow key={category.key}>
                <TableCell className="pl-3">
                  {category.label}
                  {partial.has(category.key) && (
                    <span className="text-muted-foreground">
                      {" "}
                      ({partial.get(category.key)})
                    </span>
                  )}
                </TableCell>
                {columns.map((column) => (
                  <TableCell
                    key={column.label}
                    className="pr-3 text-right tabular-nums"
                  >
                    {column.text ? (
                      column.text(category.key)
                    ) : (
                      <CountButton
                        plot={plot}
                        slice={{
                          category: category.key,
                          series: column.series,
                        }}
                        label={column.label}
                        n={column.count(category.key)}
                        selected={selected}
                        onOpen={onOpen}
                      />
                    )}
                    {column.share && (
                      <span className="text-muted-foreground ml-1.5 inline-block w-9">
                        {percentText(column.share(category.key))}
                      </span>
                    )}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** a count in the table, which lists what it counts */
function CountButton({
  plot,
  slice,
  label,
  n,
  selected,
  onOpen,
}: {
  plot: Plot;
  slice: Slice;
  label: string;
  n: number;
  selected: Slice | null;
  onOpen: (slice: Slice) => void;
}) {
  const members = plot.members(slice);
  if (members.length === 0)
    return <span className="text-muted-foreground">0</span>;
  /* articles none of whose views could be read: not a zero */
  const { counted, missing } = amountOf(members, plot.grouped.measure);
  const key = sliceKey(slice);
  const category = plot.categories.find((c) => c.key === slice.category)!;
  const open = selected !== null && sliceKey(selected) === key;
  return (
    <button
      type="button"
      data-slice={key}
      aria-label={`${slice.series === null ? category.label : `${label}, ${category.label}`}: see ${plot.unit(n)}`}
      aria-current={open ? "true" : undefined}
      className={cn(
        "focus-visible:ring-ring/50 -mx-1 rounded-sm px-1 tabular-nums underline-offset-4 outline-none hover:underline focus-visible:ring-3",
        open && "bg-muted font-medium",
      )}
      onClick={() => onOpen(slice)}
    >
      {counted === 0 && missing > 0 ? "–" : n.toLocaleString()}
      <TooNew members={members} measure={plot.grouped.measure} />
    </button>
  );
}
