"use client";

/**
 * <JobSearchRecordPanel> -- "Print my job search" on the application tracker.
 *
 * Some people have to show somebody which jobs they applied to in a week or a
 * month. This opens a small panel: pick the days, see on screen exactly what
 * will print (and what is left out, and why), then print it with the browser.
 * Nothing is sent anywhere and nothing new is stored: the sheet is drawn from
 * the tracker rows the page already loaded.
 *
 * The rules (which days, which rows, what order) live in
 * lib/job-search-record.ts and are tested there. The sheet itself is
 * <JobSearchRecordSheet>. While the panel is closed, or the days picked have
 * no applications, there is no sheet on the page and nothing here changes how
 * the page prints.
 */
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { flushSync } from "react-dom";
import { useLocale, useTranslations } from "next-intl";
import {
  buildJobSearchRecord,
  dayKeyOf,
  DEFAULT_RECORD_PRESET,
  recordName,
  RECORD_PRESETS,
  resolveRange,
  type RecordPreset,
  type RecordSourceRow,
} from "@/lib/job-search-record";
import { JobSearchRecordSheet } from "./JobSearchRecordSheet";
import "./job-search-record.css";

/** The person's own time zone, as their browser reports it. */
function browserTimeZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

const todayIn = (timeZone: string | null) => dayKeyOf(new Date(), timeZone) ?? "";

export function JobSearchRecordPanel({ applications, accountName }: {
  /** The tracker rows the page already loaded. */
  applications: readonly RecordSourceRow[];
  /** The name on the account. Missing or blank prints a line to write on. */
  accountName: string | null | undefined;
}) {
  const t = useTranslations("refineryResume.jobSearchRecord");
  const locale = useLocale();
  const panelId = useId();
  const titleId = useId();
  const fromId = useId();
  const toId = useId();
  const groupName = useId();

  const [open, setOpen] = useState(false);
  const [preset, setPreset] = useState<RecordPreset>(DEFAULT_RECORD_PRESET);
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const timeZone = useMemo(browserTimeZone, []);
  const [today, setToday] = useState(() => todayIn(timeZone));

  const range = useMemo(
    () => resolveRange(preset, { from: customFrom, to: customTo }, today),
    [preset, customFrom, customTo, today]
  );
  const record = useMemo(
    () => buildJobSearchRecord(applications, range, timeZone),
    [applications, range, timeZone]
  );
  const name = recordName(accountName);
  // Two kinds of job have no date: ones still saved (marking them applied
  // gives them one) and ones moved on without that step (nothing can). The
  // second kind is named, so the person knows which jobs to write in.
  const leftOutSaved = record.leftOutNoDate - record.leftOutPastSaved.length;
  const leftOutLaterNames = record.leftOutPastSaved
    .map((j) => (j.employer && j.jobTitle ? `${j.employer} (${j.jobTitle})` : j.employer || j.jobTitle))
    .filter(Boolean)
    .join("; ");

  // A panel left open past midnight still prints today's date and today's
  // range: the day is read again right before the browser lays out the page.
  const refreshToday = useCallback(() => {
    const now = todayIn(timeZone);
    flushSync(() => setToday(now));
  }, [timeZone]);
  useEffect(() => {
    if (!open) return;
    window.addEventListener("beforeprint", refreshToday);
    return () => window.removeEventListener("beforeprint", refreshToday);
  }, [open, refreshToday]);

  function choose(next: RecordPreset) {
    // Start "my own dates" from the days already on screen, not from empty boxes.
    if (next === "custom" && !customFrom && !customTo) {
      setCustomFrom(range.fromDay ?? "");
      setCustomTo(range.toDay);
    }
    setPreset(next);
  }

  function print() {
    refreshToday();
    window.print();
  }

  const field = "plain-field t-focus min-h-touch w-full border border-t-line bg-t-panel-2 px-3 py-2 text-sm text-t-phos";

  return (
    <div className="mb-6" data-testid="job-search-record-panel">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => { setToday(todayIn(timeZone)); setOpen((v) => !v); }}
        className="t-focus inline-flex min-h-touch w-full items-center justify-center border border-t-amber px-4 py-2 text-sm font-semibold text-t-amber-bright hover:bg-t-panel-2 sm:w-auto"
      >
        {t("open")}
      </button>

      {open && (
        <section id={panelId} aria-labelledby={titleId} className="mt-3 border border-t-line bg-t-panel p-4">
          <h2 id={titleId} className="text-lg font-semibold text-t-white">{t("panelTitle")}</h2>
          <p className="mt-1 text-sm text-t-phos-dim">{t("panelIntro")}</p>

          <fieldset className="mt-4">
            <legend className="text-sm font-semibold text-t-white">{t("rangeLegend")}</legend>
            <div className="mt-1 grid grid-cols-1 gap-x-6 sm:grid-cols-2 md:grid-cols-3">
              {RECORD_PRESETS.map((p) => (
                <label key={p} className="flex min-h-touch items-center gap-2 text-sm text-t-phos">
                  <input type="radio" name={groupName} value={p} checked={preset === p} onChange={() => choose(p)} className="t-focus" />
                  {t(`preset.${p}`)}
                </label>
              ))}
            </div>
          </fieldset>

          {preset === "custom" && (
            <div className="mt-2 flex flex-col gap-3 sm:flex-row">
              <div className="sm:w-48">
                <label htmlFor={fromId} className="mb-1 block text-xs text-t-phos-dim">{t("customFrom")}</label>
                <input id={fromId} type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} className={field} />
              </div>
              <div className="sm:w-48">
                <label htmlFor={toId} className="mb-1 block text-xs text-t-phos-dim">{t("customTo")}</label>
                <input id={toId} type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} className={field} />
              </div>
            </div>
          )}

          <div role="status" className="mt-4 space-y-2 text-sm text-t-phos">
            {range.swapped && <p data-testid="job-search-record-swapped">{t("swapped")}</p>}
            <p>{name ? t("nameShown", { name }) : t("nameMissing")}</p>
            {leftOutSaved > 0 && (
              <p data-testid="job-search-record-left-out">{t("leftOut", { count: leftOutSaved })}</p>
            )}
            {record.leftOutPastSaved.length > 0 && (
              <p data-testid="job-search-record-left-out-later">
                {t("leftOutLater", { count: record.leftOutPastSaved.length, jobs: leftOutLaterNames })}
              </p>
            )}
            {record.rows.length === 0 ? (
              <p data-testid="job-search-record-empty" className="font-semibold text-t-white">{t("emptyRange")}</p>
            ) : (
              <p data-testid="job-search-record-count">{t("listed", { count: record.rows.length })}</p>
            )}
          </div>
          <p className="mt-2 text-xs text-t-phos-dim">{t("dateNote")}</p>

          {record.rows.length > 0 && (
            <>
              <button
                type="button"
                onClick={print}
                className="t-focus mt-4 inline-flex min-h-touch w-full items-center justify-center bg-t-amber px-5 py-3 text-sm font-bold text-white hover:bg-t-amber-bright sm:w-auto"
              >
                {t("print")}
              </button>
              <p className="mb-2 mt-5 text-xs text-t-phos-dim">{t("previewLabel")}</p>
              <JobSearchRecordSheet
                rows={record.rows}
                name={name}
                fromDay={range.fromDay}
                toDay={range.toDay}
                printedDay={today}
                locale={locale}
              />
            </>
          )}
        </section>
      )}
    </div>
  );
}
