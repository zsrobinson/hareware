/*
  The magazine to price, in the order Mixam's own quote form asks for it:
  quantity and colour, orientation and size, paper type and weight, binding,
  pages, then the cover in a section of its own. Each list comes from Mixam
  (~/lib/services/mixam/catalog), so a paper Mixam adds is here without a
  change to HareWare.
*/

import {
  BookIcon,
  BookOpenIcon,
  FileStackIcon,
  HashIcon,
  LayersIcon,
  MinusIcon,
  PaletteIcon,
  PanelLeftOpenIcon,
  PlusIcon,
  RectangleVerticalIcon,
  RulerIcon,
  SparklesIcon,
  WeightIcon,
} from "lucide-react";
import { useState } from "react";
import { FieldNote, FieldRow, FieldRows } from "~/components/field-row";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Slider } from "~/components/ui/slider";
import { Switch } from "~/components/ui/switch";
import type { Catalog, Paper } from "~/lib/services/mixam/catalog";
import { pageRange, type Colours, type Spec } from "~/lib/services/mixam/quote";
import { Chips } from "./chips";
import { fit, startCover, type Choice } from "./print-state";

const COLOURS: { id: Colours; label: string }[] = [
  { id: "PROCESS", label: "Color" },
  { id: "GRAYSCALE", label: "Grayscale" },
];

/* base ui's slider may answer a tuple; this one has one thumb */
const toSingle = (value: number | readonly number[]) =>
  typeof value === "number" ? value : value[0]!;

export function PrintOptions({
  catalog,
  choice,
  onChange,
}: {
  catalog: Catalog;
  choice: Choice;
  onChange: (choice: Choice) => void;
}) {
  const { spec } = choice;
  const set = (next: Partial<Choice>) =>
    onChange(fit({ ...choice, ...next }, catalog));
  const setSpec = (next: Partial<Spec>) => set({ spec: { ...spec, ...next } });
  const setCover = (next: Partial<NonNullable<Spec["cover"]>>) =>
    spec.cover && setSpec({ cover: { ...spec.cover, ...next } });

  const range = pageRange(spec, catalog)!;
  const binding = catalog.bindings.find((b) => b.id === spec.binding)!;
  const coverPaper = spec.cover
    ? catalog.coverPapers.find((p) => p.id === spec.cover!.paper)!
    : null;

  return (
    <div className="flex flex-col gap-6">
      <section className="space-y-4">
        <h2 className="text-base font-semibold">Magazine</h2>
        <FieldRows>
          <FieldRow
            icon={HashIcon}
            label="Quantity"
            htmlFor="copies"
            width="panel"
            inline
          >
            <Quantity
              value={choice.copies}
              min={catalog.copies.min}
              max={catalog.copies.max}
              onChange={(copies) => set({ copies })}
            />
          </FieldRow>
          <FieldRow icon={PaletteIcon} label="Printing" width="panel">
            <Chips
              label="Printing"
              value={spec.colours}
              options={COLOURS}
              onChange={(colours) => setSpec({ colours })}
            />
          </FieldRow>
          <FieldRow
            icon={RectangleVerticalIcon}
            label="Orientation"
            width="panel"
          >
            <Chips
              label="Orientation"
              value={spec.orientation}
              options={[
                { id: "PORTRAIT", label: "Portrait" },
                { id: "LANDSCAPE", label: "Landscape" },
              ]}
              onChange={(orientation) => setSpec({ orientation })}
            />
          </FieldRow>
          <FieldRow icon={RulerIcon} label="Size" width="panel">
            <Select
              value={spec.size}
              items={catalog.sizes.map((s) => ({
                value: s.id,
                label: s.label,
              }))}
              onValueChange={(size) =>
                typeof size === "string" && setSpec({ size })
              }
            >
              <SelectTrigger className="w-full" aria-label="Size">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {catalog.sizes.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldRow>
          <FieldRow icon={LayersIcon} label="Paper" width="panel" top="chips">
            <PaperType
              label="Paper"
              papers={catalog.papers}
              paper={spec.paper}
              onChange={(paper) => setSpec({ paper })}
            />
          </FieldRow>
          <FieldRow icon={WeightIcon} label="Weight" width="panel">
            <Chips
              label="Paper weight"
              value={spec.weight}
              options={weightsOf(catalog.papers, spec.paper)}
              onChange={(weight) => setSpec({ weight })}
            />
          </FieldRow>
          <FieldRow icon={BookIcon} label="Binding" width="panel" top>
            <Chips
              label="Binding"
              cards
              value={spec.binding}
              options={catalog.bindings.map((b) => {
                const takes = pageRange({ ...spec, binding: b.id }, catalog);
                return {
                  id: b.id,
                  label: b.label,
                  note: takes
                    ? `${takes.min}–${takes.max} pages`
                    : "Not on this paper",
                  disabled: !takes,
                };
              })}
              onChange={(binding) => setSpec({ binding })}
            />
          </FieldRow>
          <FieldRow icon={FileStackIcon} label="Pages" width="panel">
            <Pages
              value={choice.pages}
              min={range.min}
              max={range.max}
              step={range.step}
              onChange={(pages) => set({ pages })}
            />
          </FieldRow>
          <FieldNote width="panel">
            {binding.label} takes {range.min} to {range.max} pages of this
            paper, in {range.step === 4 ? "fours" : `steps of ${range.step}`}.
          </FieldNote>
        </FieldRows>
      </section>

      <hr />

      <section className="space-y-4">
        <h2 className="text-base font-semibold">Cover</h2>
        <FieldRows>
          <FieldRow
            icon={BookOpenIcon}
            label="Add cover"
            htmlFor="cover"
            width="panel"
            inline
          >
            <div className="flex max-sm:justify-end">
              <Switch
                id="cover"
                checked={spec.cover !== null}
                disabled={binding.coverRequired}
                onCheckedChange={(on) =>
                  setSpec({ cover: on ? startCover(catalog, spec) : null })
                }
              />
            </div>
          </FieldRow>
          <FieldNote width="panel">
            {binding.coverRequired
              ? `${binding.label} binding always has a cover.`
              : "A separate cover, 4 more printed pages."}
          </FieldNote>
          {spec.cover && coverPaper && (
            <>
              <FieldRow
                icon={LayersIcon}
                label="Paper"
                width="panel"
                top="chips"
              >
                <PaperType
                  label="Cover paper"
                  papers={catalog.coverPapers}
                  paper={spec.cover.paper}
                  onChange={(paper) => setCover({ paper })}
                />
              </FieldRow>
              <FieldRow icon={WeightIcon} label="Weight" width="panel">
                <Chips
                  label="Cover paper weight"
                  value={spec.cover.weight}
                  options={weightsOf(catalog.coverPapers, spec.cover.paper)}
                  onChange={(weight) => setCover({ weight })}
                />
              </FieldRow>
              <FieldRow icon={PaletteIcon} label="Printing" width="panel">
                <Chips
                  label="Cover printing"
                  value={spec.cover.colours}
                  options={COLOURS}
                  onChange={(colours) => setCover({ colours })}
                />
              </FieldRow>
              <FieldRow icon={PanelLeftOpenIcon} label="Inside" width="panel">
                <Chips
                  label="Inside cover printing"
                  value={spec.cover.inside ? "yes" : "no"}
                  options={[
                    { id: "yes", label: "Printed" },
                    { id: "no", label: "Blank" },
                  ]}
                  onChange={(inside) => setCover({ inside: inside === "yes" })}
                />
              </FieldRow>
              <FieldRow
                icon={SparklesIcon}
                label="Finish"
                width="panel"
                top="chips"
              >
                <Chips
                  label="Cover finish"
                  value={spec.cover.finish}
                  options={catalog.finishes}
                  disabled={
                    !coverPaper.weights.find((w) => w.id === spec.cover!.weight)
                      ?.laminates
                  }
                  onChange={(finish) => setCover({ finish })}
                />
              </FieldRow>
              {!coverPaper.weights.find((w) => w.id === spec.cover!.weight)
                ?.laminates && (
                <FieldNote width="panel">
                  Mixam doesn't laminate {coverPaper.label.toLowerCase()}{" "}
                  covers.
                </FieldNote>
              )}
            </>
          )}
        </FieldRows>
      </section>
    </div>
  );
}

const weightsOf = (papers: Paper[], id: number) =>
  papers
    .find((p) => p.id === id)!
    .weights.map((w) => ({ id: w.id, label: w.label }));

/* Mixam's two steps: coated or not, then which of those */
function PaperType({
  label,
  papers,
  paper,
  onChange,
}: {
  label: string;
  papers: Paper[];
  paper: number;
  onChange: (paper: number) => void;
}) {
  const coated = papers.find((p) => p.id === paper)!.coated;
  const groups = [true, false].filter((c) =>
    papers.some((p) => p.coated === c),
  );
  return (
    <div className="flex flex-col gap-2">
      {groups.length > 1 && (
        <Chips
          label={`${label} type`}
          value={coated ? "coated" : "uncoated"}
          options={[
            { id: "coated", label: "Coated" },
            { id: "uncoated", label: "Uncoated" },
          ]}
          onChange={(group) =>
            onChange(papers.find((p) => p.coated === (group === "coated"))!.id)
          }
        />
      )}
      <Chips
        label={label}
        value={paper}
        options={papers
          .filter((p) => p.coated === coated)
          .map((p) => ({ id: p.id, label: p.label }))}
        onChange={onChange}
      />
    </div>
  );
}

/* typed freely, taken when it is a number Mixam prints, and as the most it
   prints when it is more: else 200000 would be priced as the 20000 passed on
   the way there */
function Quantity({
  value,
  min,
  max,
  onChange,
}: {
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  /* what is typed, while it is being typed; otherwise the quantity itself,
     which a click on the curve also sets */
  const [draft, setDraft] = useState<string | null>(null);
  const take = (raw: string) => {
    const n = Math.min(Number(raw), max);
    if (Number.isInteger(n) && n >= min && n !== value) onChange(n);
  };
  return (
    <Input
      id="copies"
      type="number"
      inputMode="numeric"
      min={min}
      max={max}
      value={draft ?? String(value)}
      className="tabular-nums"
      onChange={(e) => {
        setDraft(e.target.value);
        take(e.target.value);
      }}
      onBlur={() => setDraft(null)}
    />
  );
}

function Pages({
  value,
  min,
  max,
  step,
  onChange,
}: {
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
}) {
  return (
    <div className="flex items-center gap-2" role="group" aria-label="Pages">
      <Button
        variant="outline"
        size="icon-sm"
        aria-label="Fewer pages"
        disabled={value <= min}
        onClick={() => onChange(value - step)}
      >
        <MinusIcon />
      </Button>
      <Slider
        aria-label="Pages"
        className="flex-1"
        value={value}
        min={min}
        max={max}
        step={step}
        onValueChange={(next) => onChange(toSingle(next))}
      />
      <Button
        variant="outline"
        size="icon-sm"
        aria-label="More pages"
        disabled={value >= max}
        onClick={() => onChange(value + step)}
      >
        <PlusIcon />
      </Button>
      <output
        aria-live="polite"
        className="min-w-8 text-right text-sm tabular-nums"
      >
        {value}
      </output>
    </div>
  );
}
