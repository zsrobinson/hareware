import { ExternalLinkIcon } from "lucide-react";
import { type Archive } from "~/lib/credits/archive";
import { ArchiveShell, type ViewProps } from "./archive-shell";
import { SavedViews } from "./settings-views";
import { PenNames } from "./settings-pen-names";
import { Labels } from "./settings-labels";
import { LIST, ROW, Section } from "./settings-section";

export function SettingsPage() {
  return (
    <ArchiveShell filters={false} reload="sheet">
      {(props) => <Settings {...props} />}
    </ArchiveShell>
  );
}

function Settings({ archive, reloadButton }: ViewProps) {
  return (
    <div className="max-w-2xl space-y-10">
      <PenNames archive={archive} reloadButton={reloadButton} />
      <Labels archive={archive} />
      <Section id="views" title="Views">
        <SavedViews list={LIST} row={ROW} />
      </Section>
      <SheetStatus archive={archive} />
    </div>
  );
}

function SheetStatus({ archive }: { archive: Archive }) {
  const { sheet } = archive;
  const status =
    sheet.status === "unconfigured"
      ? "Not connected yet."
      : sheet.status === "failed"
        ? `Couldn't be read: ${sheet.reason}`
        : sheet.missingTabs.length > 0
          ? `Connected. HareWare adds the ${sheet.missingTabs.join(", ")} ${sheet.missingTabs.length === 1 ? "tab" : "tabs"} the first time it saves there.`
          : "Connected.";

  return (
    <Section title="The Sheet">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span
          className={sheet.status === "failed" ? "text-destructive" : undefined}
          title={
            sheet.status === "unconfigured"
              ? `${sheet.missing.join(" and ")} unset`
              : undefined
          }
        >
          {status}
        </span>
        {sheet.status === "read" && sheet.url && (
          <a
            href={sheet.url}
            target="_blank"
            rel="noreferrer"
            className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 underline-offset-4 hover:underline"
          >
            Open in Google Sheets <ExternalLinkIcon className="size-3.5" />
          </a>
        )}
      </div>
      {archive.sheetProblems.length > 0 && (
        <div className="space-y-1 text-sm">
          <p className="font-medium">Rows HareWare couldn't use</p>
          <ul className="text-muted-foreground space-y-0.5">
            {archive.sheetProblems.map((problem, index) => (
              <li key={index}>
                {problem.tab}
                {problem.row > 0 && `, row ${problem.row}`}: {problem.message}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Section>
  );
}
