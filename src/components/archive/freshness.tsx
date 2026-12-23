import { RefreshCwIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "~/components/ui/button";
import type { ViewsSummary } from "~/lib/credits/views";
import { cn } from "~/lib/utils";
import { formatDateTime } from "./dates";

export type Reload = "wordpress" | "sheet";

/** "just now", "12 min ago", "3 hr ago", or the date */
function ago(at: string, now: number): string {
  const minutes = Math.floor((now - Date.parse(at)) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} hr ago`;
  return formatDateTime(at);
}

/* re-renders once a minute, so "12 min ago" does not go stale on screen */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/* how old the articles on screen are, and whether a newer read is coming:
   the stored read is shown at once, so the page has to say when it is old
   and being checked, or a new article missing from it reads as a bug */
const SOURCES: Record<Reload, { name: string; checking: string }> = {
  wordpress: { name: "WordPress", checking: "Checking for new articles…" },
  sheet: { name: "the Sheet", checking: "Reading the Sheet…" },
};

/**
 * How old the views beside the articles are, read on their own and able to
 * fail on their own: being read, unreadable, being checked, not checked, or
 * their age. Reload reads them again with WordPress
 */
export function viewsStatus(
  views: { summary: ViewsSummary; checking: boolean; failed: boolean },
  now: number,
): { text: string; warn: boolean } {
  const { summary } = views;
  if (summary.status === "reading")
    return { text: "Reading views…", warn: false };
  /* asked again after they could not be read: being checked, not still
     unavailable, though they were */
  if (summary.status === "unavailable")
    return views.checking
      ? { text: "Checking views again…", warn: false }
      : { text: "Views unavailable", warn: true };
  if (views.checking) return { text: "Checking views…", warn: false };
  if (views.failed)
    return {
      text: `Couldn't check views. As of ${ago(summary.fetchedAt, now)}`,
      warn: true,
    };
  return { text: `Views ${ago(summary.fetchedAt, now)}`, warn: false };
}

export function Freshness({
  source,
  readAt,
  checking,
  checkFailed,
  onRefresh,
  compact,
  views,
}: {
  source: Reload;
  readAt: string;
  checking: boolean;
  checkFailed: boolean;
  onRefresh: () => void;
  /** the button alone, the age in its tooltip (a phone's search row) */
  compact: boolean;
  /** Jetpack's views, beside WordPress's articles */
  views?: { summary: ViewsSummary; checking: boolean; failed: boolean };
}) {
  const now = useNow();
  const { name, checking: checkingText } = SOURCES[source];
  const label = `Reload from ${name}`;
  const own = checking
    ? checkingText
    : checkFailed
      ? `Couldn't check ${name}. As of ${ago(readAt, now)}`
      : `Updated ${ago(readAt, now)}`;
  const read = views && viewsStatus(views, now);
  const status = read ? `${own} · ${read.text}` : own;
  /* each half warns for itself: views that failed leave the articles' age
     as it is */
  const amber = "text-amber-700 dark:text-amber-400";
  const warn = (checkFailed || read?.warn) && amber;

  return (
    /* the last thing in its row lines its icon up with the content's edge */
    <span className="flex items-center gap-1 last:-mr-2">
      <span
        className={cn(
          "text-muted-foreground text-xs leading-tight in-[#page-actions]:@max-[24rem]/title:sr-only",
          compact && "sr-only",
        )}
        role="status"
        title={`Read from ${name} ${formatDateTime(readAt)}`}
      >
        <span className={cn(checkFailed && amber)}>{own}</span>
        {read && (
          <span
            className={
              read.warn
                ? amber
                : "in-[#page-actions]:@max-[29rem]/title:sr-only"
            }
          >
            {" · "}
            {read.text}
          </span>
        )}
      </span>
      <Button
        variant="ghost"
        size="icon"
        className={cn(compact && warn)}
        onClick={onRefresh}
        disabled={checking}
        /* or focus is lost to the page while it reads */
        focusableWhenDisabled
        aria-label={label}
        title={compact ? `${status} · ${label}` : label}
      >
        <RefreshCwIcon className={cn(checking && "animate-spin")} />
      </Button>
    </span>
  );
}
