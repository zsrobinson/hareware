import {
  startTransition,
  useId,
  useMemo,
  useOptimistic,
  useRef,
  useState,
  type Ref,
} from "react";
import { Input } from "~/components/ui/input";
import type { Archive } from "~/lib/credits/archive";
import { peopleOf } from "~/lib/credits/person";
import { searchable } from "~/lib/credits/stats";
import type { FilterState } from "./filters";

/** An article search can become an exact person filter before it mixes in coauthors. */
export function ArchiveSearch({
  archive,
  state,
  setState,
  inputRef,
  placeholder,
  suggest,
  className,
  description,
}: {
  archive: Archive;
  state: FilterState;
  setState: (state: FilterState) => void;
  inputRef: Ref<HTMLInputElement>;
  placeholder: string;
  suggest: boolean;
  className?: string;
  description?: string;
}) {
  const [focused, setFocused] = useState(false);
  /* the letters show at once and the page behind them follows: drawing the
     table again takes longer than the gap between two keys. Once it has, the
     box shows the page's own search again */
  const [shown, show] = useOptimistic(state.search);
  const follow = (next: FilterState) =>
    startTransition(() => {
      show(next.search);
      setState(next);
    });
  const box = useRef<HTMLDivElement>(null);
  const suggestionsId = useId();
  const focusSearch = () =>
    box.current?.querySelector<HTMLInputElement>("input")?.focus();
  const typed = searchable(state.search.trim());
  const names = useMemo(
    () =>
      !suggest || typed.length < 2
        ? []
        : [...peopleOf(archive.articles).values()]
            .filter(
              (person) =>
                !state.people.includes(person.name) &&
                [person.name, ...person.penNames.map((p) => p.byline)].some(
                  (name) => searchable(name).includes(typed),
                ),
            )
            .sort(
              (a, b) =>
                Number(searchable(b.name) === typed) -
                  Number(searchable(a.name) === typed) ||
                a.name.localeCompare(b.name),
            )
            .slice(0, 5)
            .map((person) => person.name),
    [archive, typed, state.people, suggest],
  );
  const open = focused && names.length > 0;
  return (
    <div
      ref={box}
      className="relative"
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.preventDefault();
          event.stopPropagation();
          focusSearch();
          setFocused(false);
        }
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget))
          setFocused(false);
      }}
    >
      <Input
        ref={inputRef}
        type="search"
        aria-label="Search"
        aria-expanded={open}
        aria-controls={open ? suggestionsId : undefined}
        placeholder={placeholder}
        className={className ?? "bg-background pl-8"}
        aria-description={description}
        value={shown}
        onFocus={() => setFocused(true)}
        onChange={(event) => {
          setFocused(true);
          follow({ ...state, search: event.target.value });
        }}
        /* what is pressed next changes the filters as the page has them, so
           it must have every letter first */
        onBlur={() => {
          if (shown !== state.search) setState({ ...state, search: shown });
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && open) {
            event.preventDefault();
            box.current?.querySelector<HTMLButtonElement>("button")?.focus();
          }
        }}
      />
      {open && (
        <div
          id={suggestionsId}
          aria-label="People matching search"
          role="group"
          className="bg-popover text-popover-foreground absolute inset-x-0 top-full z-20 mt-1 rounded-md border p-1 shadow-md"
        >
          {names.map((name) => (
            <button
              key={name}
              type="button"
              className="hover:bg-accent focus-visible:bg-accent block w-full rounded-sm px-2 py-2 text-left text-sm outline-none"
              onClick={() => {
                follow({
                  ...state,
                  people: [...state.people, name],
                  search: "",
                });
                focusSearch();
                setFocused(false);
              }}
            >
              Only {name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
