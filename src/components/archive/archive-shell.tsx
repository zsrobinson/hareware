import { QueryClientProvider } from "@tanstack/react-query";
import { type LucideIcon } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import type { Archive } from "~/lib/credits/archive";
import { type Filters, type Period } from "~/lib/credits/stats";
import { cn } from "~/lib/utils";
import { DenialMessage } from "~/components/gated";
import { PageActions } from "~/components/page-actions";
import { useIsPhone } from "~/components/panel";
import { couldNotRead, ReadFailed, Reading } from "~/components/read-state";
import { Refused } from "~/lib/gated";
import { Throttled } from "~/lib/services/wordpress/request";
import { queryClient } from "~/lib/query-client";
import { useHydrated } from "~/lib/use-hydrated";
import { useArchive, useReadProgress, type ArchiveState } from "./archive-data";
import {
  asCounted,
  clearedState,
  readState,
  toFilters,
  writeState,
  type FilterState,
  type Preset,
  type Searching,
} from "./filters";
import type { Trail } from "./open-row";
import { useInAddress } from "./page-state";
import { type Edits, FilterBar, PeopleFilter, SheetFilter } from "./filter-bar";
import { Freshness, type Reload } from "./freshness";
import { describeFilters, SEARCHES } from "./filter-words";

/* where a view puts its own controls: the end of the toolbar on a laptop
   (Columns, Customize), and its own group in the phone's Customize sheet */
type Slots = {
  toolbar: HTMLElement | null;
  sheet: HTMLElement | null;
  filters: HTMLElement | null;
  above: HTMLElement | null;
  row: HTMLElement | null;
};
const SlotsContext = createContext<Slots>({
  toolbar: null,
  sheet: null,
  filters: null,
  above: null,
  row: null,
});

const EditsContext = createContext<(edits: Edits | null) => void>(() => {});

/**
 * Says what differs from the saved view: `count` differences, which
 * `reset` takes back, all of them, filters and view alike (ADR 0015).
 */
export function useViewEdits(count: number, reset: () => void) {
  const set = useContext(EditsContext);
  const latest = useRef(reset);
  useLayoutEffect(() => {
    latest.current = reset;
  });
  useEffect(() => {
    set({ count, reset: () => latest.current() });
  }, [count, set]);
  useEffect(() => () => set(null), [set]);
}

const TrailContext = createContext<Trail>({
  state: clearedState("all"),
  searching: "articles",
});

/** the filters on screen, for a link to another archive page to take along */
export const useTrail = () => useContext(TrailContext);

/* how many views on screen count views, each adding itself while it does */
const ViewsShownContext = createContext<() => () => void>(() => () => {});

/**
 * Says that the view on screen counts views, so the page says how old they
 * are and when they could not be read; a page none of whose views counts
 * them (People's table, Problems) says nothing of a read it has no use for
 */
export function useShowsViews(shows: boolean) {
  const add = useContext(ViewsShownContext);
  useEffect(() => (shows ? add() : undefined), [shows, add]);
}

/** a view's controls at the end of the toolbar, after a divider (laptop) */
export function ToolbarEnd({ children }: { children: ReactNode }) {
  const { toolbar } = useContext(SlotsContext);
  return toolbar ? createPortal(children, toolbar) : null;
}

/** a page-wide action at the end of a phone's search row, beside Reload */
export function SearchRowEnd({ children }: { children: ReactNode }) {
  const { row } = useContext(SlotsContext);
  return row ? createPortal(children, row) : null;
}

/** what outranks the filters (Charts' views), over the toolbar */
export function AboveToolbar({ children }: { children: ReactNode }) {
  const { above } = useContext(SlotsContext);
  return above ? createPortal(children, above) : null;
}

/** a view's own filter (People's "All people"), among the shell's filters:
    before the divider on a laptop, in the sheet's Filter group on a phone,
    where a `label` gives it a row of its own like the shell's filters */
export function ToolbarFilters({
  children,
  label,
  icon,
}: {
  children: ReactNode;
  /** the row's label in the phone's sheet ("People") */
  label?: string;
  icon?: LucideIcon;
}) {
  const { filters } = useContext(SlotsContext);
  const phone = useIsPhone();
  if (!filters) return null;
  return createPortal(
    phone && label ? (
      <SheetFilter icon={icon} label={label}>
        {children}
      </SheetFilter>
    ) : (
      children
    ),
    filters,
  );
}

/** a view's own group in the phone's Customize sheet, after Filter */
export function SheetGroup({ children }: { children: ReactNode }) {
  const { sheet } = useContext(SlotsContext);
  return sheet ? createPortal(children, sheet) : null;
}

export type ViewProps = {
  archive: Archive;
  filters: Filters;
  /** rereads WordPress now, for a page where someone just fixed an article */
  refresh: () => void;
  /** what the filters narrow to, for a caption ("Last 3 months · Sports");
      empty when nothing is set. A phone hides the filters in a sheet, so the
      caption is where the cut shows */
  filterNote: string;
  /** the filters as set, which choosing a chart view may change */
  filterState: FilterState;
  setFilterState: (state: FilterState) => void;
  /** a phone's Reload, on a page with no filter bar to end: the view puts it
      at the end of its first row. Null where the shell has placed it */
  reloadButton: ReactNode;
};

/** the archive, the filter bar, and whichever view is handed in */
export function ArchiveShell({
  children,
  peopleSearch = false,
  searching = "articles",
  filters = true,
  roleFilter = true,
  reload = "wordpress",
  /* without a filter bar there is no Time to see, so nothing is cut */
  defaultPreset = filters ? "3m" : "all",
  opening = clearedState(defaultPreset),
  period,
}: {
  children: (props: ViewProps) => ReactNode;
  searching?: Searching;
  peopleSearch?: boolean;
  /** false on a page about the Sheet rather than the archive */
  filters?: boolean;
  /** false where a role means nothing, as on Problems */
  roleFilter?: boolean;
  /** what the title row's Reload is named for: on Settings, the Sheet */
  reload?: Reload;
  /** the Time filter a page opens on and Clear goes back to */
  defaultPreset?: Preset;
  /** every filter the page opens on, which a link leaves out and Clear goes
      back to: a view's own (ADR 0014); its Time filter alone otherwise */
  opening?: FilterState;
  /** the period a chart's axis is cut into, which a rolling Time range is
      rounded to (see `roundedStart`) */
  period?: Period;
}) {
  return (
    <QueryClientProvider client={queryClient}>
      <Shell
        peopleSearch={peopleSearch}
        searching={searching}
        showFilters={filters}
        roleFilter={roleFilter}
        reload={reload}
        opening={opening}
        period={period}
      >
        {children}
      </Shell>
    </QueryClientProvider>
  );
}

function Shell({
  children,
  peopleSearch = false,
  searching,
  showFilters,
  roleFilter,
  reload,
  opening,
  period,
}: {
  children: (props: ViewProps) => ReactNode;
  searching: Searching;
  peopleSearch?: boolean;
  showFilters: boolean;
  roleFilter: boolean;
  reload: Reload;
  opening: FilterState;
  period?: Period;
}) {
  const state = useArchive();
  const hydrated = useHydrated();

  if (!hydrated || state.status === "access")
    return <Reading>Opening the archive…</Reading>;
  if (state.status === "reading") return <FirstRead />;
  if (state.status === "refused")
    return <DenialMessage refusal={state.refusal.body} />;
  if (state.status === "failed")
    return (
      <ReadFailed
        message={
          state.error instanceof Throttled
            ? couldNotRead(state.error, "the archive")
            : state.error.message
        }
        onRetry={state.retry}
        retrying={state.retrying}
      />
    );

  return (
    <Ready
      state={state}
      peopleSearch={peopleSearch}
      searching={searching}
      showFilters={showFilters}
      roleFilter={roleFilter}
      reload={reload}
      opening={opening}
      period={period}
    >
      {children}
    </Ready>
  );
}

function Ready({
  state: {
    archive,
    sheetReadAt,
    checking,
    checkFailed,
    viewsChecking,
    viewsCheckFailed,
    refresh: reread,
  },
  children,
  peopleSearch = false,
  searching,
  showFilters,
  roleFilter,
  reload,
  opening,
  period,
}: {
  state: Extract<ArchiveState, { status: "ready" }>;
  children: (props: ViewProps) => ReactNode;
  searching: Searching;
  peopleSearch?: boolean;
  showFilters: boolean;
  roleFilter: boolean;
  reload: Reload;
  opening: FilterState;
  period?: Period;
}) {
  /* asked for by a person, as against a read behind the page: only this one
     dims the page, since only here are they waiting on it */
  const [refreshing, setRefreshing] = useState(false);
  /* a page without the Roles filter counts every role, so a role in its
     link is dropped, from the address too, rather than named in a caption
     it does not cut */
  const supported = useCallback(
    (next: FilterState) => (roleFilter ? next : { ...next, roles: [] }),
    [roleFilter],
  );
  const [state, setRawState] = useInAddress<FilterState>(
    (search) => supported(readState(search, opening)),
    (value, params) => writeState(value, params, opening),
  );
  const setState = useCallback(
    (next: FilterState) => setRawState(supported(next)),
    [supported, setRawState],
  );

  const filters = useMemo(() => toFilters(state, period), [state, period]);
  /* a link takes the range as counted here, which another page would not round */
  const trail = useMemo(
    () => ({ state: asCounted(state, period), searching }),
    [state, period, searching],
  );

  /* stable, so a view that listens for something to refresh on (Problems,
     on coming back from WordPress) is not re-subscribed on every render */
  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await reread();
    } catch (error) {
      if (error instanceof Refused) return;
      console.error(error);
      /* what was on screen stays; this says it is not fresher */
      toast.error(
        error instanceof Throttled
          ? "Couldn't refresh: WordPress is busy. Try again in a minute."
          : `Couldn't refresh: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      setRefreshing(false);
    }
  }, [reread]);
  const refreshNow = useCallback(() => void refresh(), [refresh]);

  const [slots, setSlots] = useState<Slots>({
    toolbar: null,
    sheet: null,
    filters: null,
    above: null,
    row: null,
  });
  const setRow = useCallback(
    (row: HTMLElement | null) => setSlots((s) => ({ ...s, row })),
    [],
  );
  const setAbove = useCallback(
    (above: HTMLElement | null) => setSlots((s) => ({ ...s, above })),
    [],
  );
  const setToolbar = useCallback(
    (toolbar: HTMLElement | null) => setSlots((s) => ({ ...s, toolbar })),
    [],
  );
  const setFilters = useCallback(
    (filters: HTMLElement | null) => setSlots((s) => ({ ...s, filters })),
    [],
  );
  const setSheet = useCallback(
    (sheet: HTMLElement | null) => setSlots((s) => ({ ...s, sheet })),
    [],
  );

  const [edits, setEdits] = useState<Edits | null>(null);

  const [viewsShown, setViewsShown] = useState(0);
  const showViews = useCallback(() => {
    setViewsShown((n) => n + 1);
    return () => setViewsShown((n) => n - 1);
  }, []);

  const freshness = (compact: boolean) =>
    reload === "sheet" ? (
      /* Reload rereads WordPress with the Sheet, but the Sheet is what
         Settings shows, so its read is the one dated */
      <Freshness
        source="sheet"
        readAt={sheetReadAt}
        checking={refreshing}
        checkFailed={false}
        onRefresh={refreshNow}
        compact={compact}
      />
    ) : (
      <Freshness
        source="wordpress"
        readAt={archive.fetchedAt}
        checking={checking}
        checkFailed={!refreshing && checkFailed !== null}
        onRefresh={refreshNow}
        compact={compact}
        views={
          viewsShown > 0
            ? {
                summary: archive.views,
                checking: viewsChecking,
                failed: viewsCheckFailed !== null,
              }
            : undefined
        }
      />
    );
  /* a phone keeps the title row for the h1 alone, so the reload sits at the
     end of the search row, where there is one */
  const phone = useIsPhone();
  const inToolbar = phone && showFilters;
  const inView = phone && !showFilters;

  return (
    <SlotsContext.Provider value={slots}>
      <EditsContext.Provider value={setEdits}>
        <ViewsShownContext.Provider value={showViews}>
          <TrailContext.Provider value={trail}>
            {/* page-wide, so in the title row beside the h1 */}
            {!phone && <PageActions>{freshness(false)}</PageActions>}
            <div className="space-y-6">
              <div ref={setAbove} className="empty:hidden" />
              {showFilters && (
                <FilterBar
                  archive={archive}
                  state={state}
                  setState={setState}
                  searchPlaceholder={
                    peopleSearch
                      ? "Search people and articles"
                      : SEARCHES[searching].placeholder
                  }
                  suggestPeople={searching === "articles"}
                  roleFilter={roleFilter}
                  opening={opening}
                  reloadButton={inToolbar && freshness(true)}
                  edits={edits}
                  toolbarSlot={setToolbar}
                  sheetSlot={setSheet}
                  filtersSlot={setFilters}
                  rowSlot={setRow}
                />
              )}
              {showFilters && (
                <PeopleFilter
                  state={state}
                  setState={setState}
                  opening={opening}
                />
              )}
              {showFilters && <SheetNotice archive={archive} />}
              {showFilters && viewsShown > 0 && (
                <ViewsNotice archive={archive} />
              )}
              <div
                className={cn("transition-opacity", refreshing && "opacity-60")}
              >
                {children({
                  archive,
                  filters,
                  refresh: refreshNow,
                  filterNote: describeFilters(state, period, searching),
                  filterState: state,
                  setFilterState: setState,
                  reloadButton: inView ? freshness(true) : null,
                })}
              </div>
            </div>
          </TrailContext.Provider>
        </ViewsShownContext.Provider>
      </EditsContext.Provider>
    </SlotsContext.Provider>
  );
}

/* the one slow load: a browser that has never read the archive, or not for a
   day. Saying how far it has got, and that it is only this once, keeps a few
   seconds from reading as a hang */
function FirstRead() {
  const { read, total } = useReadProgress();
  return (
    <div className="max-w-sm space-y-2">
      <Reading>
        Reading every published article from WordPress…
        {total > 1 && (
          <span className="tabular-nums">
            {" "}
            {read} of {total}
          </span>
        )}
      </Reading>
      <div className="bg-muted h-1 overflow-hidden rounded-full">
        <div
          className="bg-foreground/60 h-full rounded-full transition-[width] duration-500"
          style={{ width: `${total ? Math.max(8, (read / total) * 100) : 8}%` }}
        />
      </div>
      <p className="text-muted-foreground text-xs">
        This takes a few seconds the first time. After that the archive opens at
        once and checks for new articles in the background.
      </p>
    </div>
  );
}

/* views that could not be read are not zero, and say why once, under the
   filters; a stored count that could not be checked says so in Freshness */
function ViewsNotice({ archive }: { archive: Archive }) {
  if (archive.views.status !== "unavailable") return null;
  return (
    <p className="text-muted-foreground border-l-2 border-amber-500/60 pl-3 text-sm">
      Views couldn't be read from WordPress just now. Try reloading in a minute.
      {/* what WordPress or HareWare said, for whoever looks into it */}
      <span className="block text-xs">{archive.views.reason}</span>
    </p>
  );
}

/** in place of what edits the Sheet, while it could not be read: an edit made
    from what the page shows then would be made from nothing */
export const CannotEdit = ({ what }: { what: string }) => (
  <p className="text-muted-foreground text-sm">
    {what} can't be changed until the Sheet can be read.
  </p>
);

function SheetNotice({ archive }: { archive: Archive }) {
  const { sheet } = archive;
  const message =
    sheet.status === "unconfigured"
      ? "The Sheet isn't connected, so pen names count as their own people."
      : sheet.status === "failed"
        ? `The Sheet couldn't be read, so pen names count as their own people. ${sheet.reason}`
        : archive.sheetProblems.length > 0
          ? `${archive.sheetProblems.length} ${archive.sheetProblems.length === 1 ? "row" : "rows"} in the Sheet couldn't be used. Settings lists them.`
          : null;
  if (!message) return null;

  return (
    <p className="text-muted-foreground border-l-2 border-amber-500/60 pl-3 text-sm">
      {message}
    </p>
  );
}
