/*
  The archive pages' filters: a row of menus and chips over the page on a
  laptop, and the Customize sheet's Filter group on a phone.
*/

import {
  CalendarIcon,
  ChevronDownIcon,
  IdCardIcon,
  NewspaperIcon,
  SearchIcon,
  UserRoundIcon,
  UsersRoundIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "~/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { Input } from "~/components/ui/input";
import type { Archive } from "~/lib/credits/archive";
import { ROLE_NAMES, ROLES, type Role } from "~/lib/credits/labels";
import { cn } from "~/lib/utils";
import { FieldRow, FieldRows } from "~/components/field-row";
import { BottomSheet, PanelGroup, useIsPhone } from "~/components/panel";
import { ArchiveSearch } from "./archive-search";
import { Choice } from "./choice";
import { PRESETS, sameChoice, type FilterState } from "./filters";
import { counted } from "./chart-slice";
import { EDITED } from "./edited";
import { SectionDot } from "./section-name";
import { chosenArticles } from "./filter-words";

/* a page of views says how far what is on screen is from the view as
   saved, and how to go back to it: the one Reset, which the filters' own
   Clear gives way to, and the count on the phone's Customize */
export type Edits = { count: number; reset: () => void };

/* a filter's row in the phone's sheet: the control stays beside its label */
export function SheetFilter({
  icon,
  label,
  children,
}: {
  icon?: LucideIcon;
  label: string;
  children: ReactNode;
}) {
  return (
    <FieldRow
      icon={icon}
      /* the control is named for itself; this only shows it */
      label={<span aria-hidden>{label}</span>}
      inline
      width="panel"
    >
      {children}
    </FieldRow>
  );
}

/* a chip for one change: tinted where the saved view does not have it */
function Chip({
  edited,
  title,
  onRemove,
  children,
}: {
  edited: boolean;
  title: string;
  onRemove: () => void;
  children: ReactNode;
}) {
  return (
    <Button
      variant="secondary"
      size="sm"
      className={cn(
        "h-auto min-h-7 max-w-full min-w-0 text-left [overflow-wrap:anywhere] whitespace-normal",
        edited && EDITED,
        edited && "border",
      )}
      title={title}
      onClick={onRemove}
    >
      <span className="min-w-0 [overflow-wrap:anywhere] [&>svg]:mr-1.5 [&>svg]:inline [&>svg]:align-text-bottom">
        {children}
      </span>
      <XIcon className="shrink-0" aria-hidden />
      <span className="sr-only">, remove</span>
    </Button>
  );
}

/**
 * What a chart's mark sent with its name (`via`) is one chip, whose people
 * open out to a removable chip each.
 */
export function PeopleFilter({
  state,
  setState,
  opening,
}: {
  state: FilterState;
  setState: (state: FilterState) => void;
  /** the saved view's filters, whose own people are not a change */
  opening: FilterState;
}) {
  const [open, setOpen] = useState(false);
  /* a chip goes as it is pressed: focus takes the one in its place, or with
     none left, the filters */
  const group = useRef<HTMLDivElement>(null);
  const removed = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (removed.current === null) return;
    const left = [...(group.current?.querySelectorAll("button") ?? [])];
    const next =
      left[Math.min(removed.current, left.length - 1)] ??
      document.querySelector<HTMLElement>("[data-filters]");
    removed.current = null;
    next?.focus({ preventScroll: true });
  });
  const remove = (next: FilterState) => {
    const chips = [...(group.current?.querySelectorAll("button") ?? [])];
    /* a click in Safari focuses nothing, so there is nothing to move */
    const at = chips.findIndex((chip) => chip === document.activeElement);
    removed.current = at < 0 ? null : at;
    setState(next);
  };
  if (state.people.length === 0 && state.articles.length === 0) return null;
  const own = (name: string) => opening.people.includes(name);
  const arrived = state.people.filter((name) => !own(name));
  const grouped =
    Boolean(state.via) && (state.articles.length > 0 || arrived.length > 0);
  const person = (name: string) => (
    <Chip
      key={name}
      edited={!own(name)}
      title={`Count everyone, not only ${name}`}
      onRemove={() =>
        remove({
          ...state,
          people: state.people.filter((p) => p !== name),
        })
      }
    >
      <UserRoundIcon />
      {name}
    </Chip>
  );
  return (
    <div
      ref={group}
      role="group"
      aria-label="People"
      className="flex flex-wrap gap-2"
    >
      {grouped ? (
        <>
          <Chip
            edited
            title={`Count every article and everyone, not only what ${state.via} sent`}
            onRemove={() =>
              remove({
                ...state,
                articles: [],
                people: [...opening.people],
                via: undefined,
              })
            }
          >
            <NewspaperIcon />
            From {state.via}
            {state.articles.length > 0 &&
              ` · ${counted(state.articles.length, "article", "articles")}`}
          </Chip>
          {arrived.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="text-edited"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
            >
              <UsersRoundIcon />
              {counted(arrived.length, "person", "people")}
              <ChevronDownIcon
                className={cn("transition-transform", open && "rotate-180")}
                aria-hidden
              />
            </Button>
          )}
          {state.people.filter(own).map(person)}
          {open && arrived.map(person)}
        </>
      ) : (
        <>
          {state.articles.length > 0 && (
            <Chip
              edited
              title="Count every article, not only those a chart's mark picked"
              onRemove={() => remove({ ...state, articles: [] })}
            >
              <NewspaperIcon />
              {chosenArticles(state.articles)}
            </Chip>
          )}
          {state.people.map(person)}
        </>
      )}
    </div>
  );
}

export function FilterBar({
  archive,
  state,
  setState,
  searchPlaceholder,
  suggestPeople,
  roleFilter,
  opening,
  reloadButton,
  edits,
  toolbarSlot,
  sheetSlot,
  filtersSlot,
  rowSlot,
}: {
  archive: Archive;
  state: FilterState;
  setState: (state: FilterState) => void;
  searchPlaceholder: string;
  suggestPeople: boolean;
  roleFilter: boolean;
  opening: FilterState;
  /** a phone's Reload, at the end of the search row */
  reloadButton: ReactNode;
  /** on a page of views, what differs from the saved view, which its one
      Reset takes back in place of Clear */
  edits: Edits | null;
  /** where the view's own controls go, after the divider */
  toolbarSlot: (element: HTMLElement | null) => void;
  /** where the view's own group goes in the phone's sheet */
  sheetSlot: (element: HTMLElement | null) => void;
  /** where a view's own filter goes, among these */
  filtersSlot: (element: HTMLElement | null) => void;
  /** where a phone's page-wide action goes, beside Reload */
  rowSlot: (element: HTMLElement | null) => void;
}) {
  const phone = useIsPhone();
  const [sheetOpen, setSheetOpen] = useState(false);
  const { ref: searchInput, placeholder } = useFittingPlaceholder(
    phone ? "Search" : searchPlaceholder,
    "Search",
  );
  const clear = opening;
  const changed = JSON.stringify(state) !== JSON.stringify(clear);
  const differs = (key: "preset" | "sections" | "roles") =>
    key === "preset"
      ? state.preset !== opening.preset || state.preset === "custom"
      : !sameChoice(state[key], opening[key]);
  /* on a phone, counted on the button that opens the sheet: every
     difference from the saved view, or where there are no views, the
     filters the sheet hides */
  const active =
    edits?.count ??
    [differs("preset"), differs("sections"), differs("roles")].filter(Boolean)
      .length;

  const search = (
    /* where only Customize would wrap, the search takes the first line
       instead, and the rest share the next */
    <div className="relative min-w-0 flex-1 sm:min-w-24 @min-[27.5rem]:@max-[38rem]:group-has-[[data-view-filters]:empty~[data-view-toolbar]:not(:empty)]/filters:basis-full @2xl:min-w-36">
      <SearchIcon className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 z-10 size-4 -translate-y-1/2" />
      <ArchiveSearch
        archive={archive}
        state={state}
        setState={setState}
        inputRef={searchInput}
        placeholder={placeholder}
        className={cn(
          "bg-background pl-8",
          state.search.trim() && EDITED,
          state.search.trim() && "placeholder:text-edited/70",
        )}
        description={
          [
            phone ? searchPlaceholder : undefined,
            state.search.trim() ? "changed from the saved view" : undefined,
          ]
            .filter(Boolean)
            .join(". ") || undefined
        }
        suggest={suggestPeople}
      />
    </div>
  );

  /* in the sheet each control fills its row's control column; on a laptop
     each is as wide as what it says, so the toolbar keeps to one line beside
     a side panel */
  const fill = phone ? "w-full justify-between" : undefined;
  const time = (
    <Choice
      label="Time"
      hideLabel
      width={fill ?? "w-fit"}
      edited={differs("preset")}
      value={state.preset}
      options={PRESETS}
      onChange={(preset) => setState({ ...state, preset })}
    />
  );
  const range = state.preset === "custom" && (
    <span className="flex items-center gap-1.5">
      <DateField
        label="From"
        value={state.from}
        onChange={(from) => setState({ ...state, from })}
      />
      <span className="text-muted-foreground text-sm">to</span>
      <DateField
        label="To"
        value={state.to}
        onChange={(to) => setState({ ...state, to })}
      />
    </span>
  );
  /* a link or a saved view may name a section WordPress has since renamed or
     dropped: still listed while it is chosen, so it can be seen and unticked */
  const gone = state.sections.filter((s) => !archive.sections.includes(s));
  const sections = (
    <MultiSelect
      label="Sections"
      all="All sections"
      className={fill}
      edited={differs("sections")}
      options={[...archive.sections, ...gone].map((section) => ({
        value: section,
        label: section,
        icon: <SectionDot section={section} />,
      }))}
      selected={state.sections}
      onChange={(sections) => setState({ ...state, sections })}
    />
  );
  const roles = roleFilter && (
    <MultiSelect
      label="Roles"
      all="All roles"
      className={fill}
      edited={differs("roles")}
      options={ROLES.map((role) => ({
        value: role,
        label: ROLE_NAMES[role],
      }))}
      selected={state.roles}
      onChange={(roles) => setState({ ...state, roles: roles as Role[] })}
    />
  );

  if (phone) {
    /* on a page of views, the one Reset, of everything; elsewhere the
       search, the people and the chosen articles are outside the sheet, so
       its Reset leaves them */
    const cleared = {
      ...clear,
      search: state.search,
      people: state.people,
      articles: state.articles,
    };
    const reset = edits ? edits.reset : () => setState(cleared);
    const resettable = edits
      ? edits.count > 0
      : JSON.stringify(state) !== JSON.stringify(cleared);

    return (
      <section
        aria-label="Filters"
        data-filters
        tabIndex={-1}
        className="flex items-center gap-2 outline-none"
      >
        {search}
        <Button
          variant="outline"
          aria-expanded={sheetOpen}
          className={cn(sheetOpen && "bg-muted")}
          onClick={() => setSheetOpen((open) => !open)}
        >
          Customize
          {active > 0 && (
            <span
              className={cn(
                "inline-flex size-4.5 items-center justify-center rounded-full text-[0.6875rem] tabular-nums",
                edits
                  ? "bg-edited-solid text-edited-solid-foreground"
                  : "bg-foreground text-background",
              )}
            >
              {active}
              <span className="sr-only">
                {edits
                  ? active === 1
                    ? " change from the saved view"
                    : " changes from the saved view"
                  : active === 1
                    ? " filter on"
                    : " filters on"}
              </span>
            </span>
          )}
        </Button>
        {/* before Reload, which lines up with the content's edge as the last */}
        <div ref={rowSlot} className="contents" />
        {reloadButton}
        {sheetOpen && (
          <BottomSheet
            title="Customize"
            onClose={() => setSheetOpen(false)}
            actions={
              <Button variant="ghost" onClick={reset} disabled={!resettable}>
                Reset
              </Button>
            }
          >
            <PanelGroup label="Filter">
              <FieldRows>
                <SheetFilter icon={CalendarIcon} label="Time">
                  {time}
                </SheetFilter>
                {range && (
                  <FieldRow label="Range" width="panel">
                    {range}
                  </FieldRow>
                )}
                <SheetFilter icon={NewspaperIcon} label="Sections">
                  {sections}
                </SheetFilter>
                {roles && (
                  <SheetFilter icon={IdCardIcon} label="Roles">
                    {roles}
                  </SheetFilter>
                )}
                <div ref={filtersSlot} className="contents" />
              </FieldRows>
            </PanelGroup>
            {/* the view's own group (Chart, Table) */}
            <div ref={sheetSlot} className="contents" />
          </BottomSheet>
        )}
      </section>
    );
  }

  return (
    /* a container, so its controls can shorten beside a side panel and the
     toolbar stays one line */
    <div className="@container">
      <section
        aria-label="Filters"
        data-filters
        tabIndex={-1}
        className="group/filters flex flex-wrap items-center gap-2 outline-none @max-2xl:gap-1"
      >
        {search}
        {time}
        {range}
        {sections}
        {roles}
        <div ref={filtersSlot} data-view-filters className="contents" />
        {/* last of the filters, since it clears them all; beside a panel,
            its icon alone, as Columns is. A page of views has its one
            Reset instead, by its tabs */}
        {changed && !edits && (
          <Button
            variant="ghost"
            className="@max-2xl:px-2"
            title="Clear filters"
            onClick={() => setState(clear)}
          >
            <XIcon />
            <span className="@max-2xl:sr-only">Clear</span>
          </Button>
        )}
        {/* the view's own controls, set apart from the filters */}
        <div
          ref={toolbarSlot}
          data-view-toolbar
          /* where the row wraps (a custom range's two dates, a tablet) it may
             start a line, with nothing to divide */
          className={cn(
            "flex items-center gap-2 empty:hidden",
            !range &&
              "border-l pl-2 @max-[46.5rem]:border-l-0 @max-[46.5rem]:pl-0",
          )}
        />
      </section>
    </div>
  );
}

/**
 * The placeholder while all of it shows, else the short one, else none (the
 * icon and the field's name still say what it is): an input cuts its
 * placeholder off wherever the box ends, mid-word.
 */
function useFittingPlaceholder(full: string, short: string) {
  const ref = useRef<HTMLInputElement>(null);
  const [placeholder, setPlaceholder] = useState(full);
  useLayoutEffect(() => {
    const input = ref.current;
    if (!input) return;
    let context: CanvasRenderingContext2D | null = null;
    const check = () => {
      /* nothing laid out (a test's document) has nothing to measure */
      if (!input.offsetWidth) return;
      context ??= document.createElement("canvas").getContext("2d");
      if (!context) return;
      const style = getComputedStyle(input);
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      /* less its border, and the room a search field keeps for its clear
         button. Not from `clientWidth`, which Chromium gives without the
         padding for a search field */
      const room =
        input.offsetWidth -
        2 -
        parseFloat(style.paddingLeft) -
        parseFloat(style.paddingRight) -
        20;
      const measure = context;
      setPlaceholder(
        [full, short].find((text) => measure.measureText(text).width <= room) ??
          "",
      );
    };
    check();
    /* measured in the fallback font, it would fit text the real one does not */
    void document.fonts?.ready.then(check);
    const observer = new ResizeObserver(check);
    observer.observe(input);
    return () => observer.disconnect();
  }, [full, short]);
  return { ref, placeholder };
}

function DateField({
  label,
  value,
  onChange,
}: {
  label: string;
  value?: string;
  onChange: (value: string) => void;
}) {
  return (
    <Input
      type="date"
      aria-label={label}
      className="bg-background w-auto"
      value={value ?? ""}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

/** a dropdown of checkboxes; none checked means all */
function MultiSelect({
  label,
  all,
  options,
  selected,
  onChange,
  className,
  edited,
}: {
  label: string;
  all: string;
  options: { value: string; label: string; icon?: ReactNode }[];
  selected: string[];
  onChange: (selected: string[]) => void;
  className?: string;
  /** differs from the saved view, which its tint says */
  edited: boolean;
}) {
  const summary =
    selected.length === 0
      ? all
      : selected.length === 1
        ? options.find((o) => o.value === selected[0])?.label
        : `${selected.length} selected`;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`${label}: ${summary}`}
        aria-description={edited ? "changed from the saved view" : undefined}
        render={
          <Button
            variant="outline"
            className={cn(
              "bg-background font-normal",
              edited && EDITED,
              className,
            )}
          />
        }
      >
        {summary}
        <ChevronDownIcon
          className={edited ? "text-edited/70" : "text-muted-foreground"}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        {options.map((option) => (
          <DropdownMenuCheckboxItem
            key={option.value}
            checked={selected.includes(option.value)}
            onCheckedChange={(on) =>
              onChange(
                on
                  ? [...selected, option.value]
                  : selected.filter((v) => v !== option.value),
              )
            }
          >
            {option.icon}
            {option.label}
          </DropdownMenuCheckboxItem>
        ))}
        {selected.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => onChange([])}>
              {all}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
