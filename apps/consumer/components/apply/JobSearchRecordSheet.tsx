"use client";

/**
 * <JobSearchRecordSheet> -- the sheet that prints: a person's own list of the
 * jobs they applied to, for the days they picked.
 *
 * It draws only what lib/job-search-record.ts hands it: day applied, employer,
 * job title, location when the tracker has one, and the current stage with the
 * day it last changed. It has no other field to draw. The one sentence under
 * the table says whose record this is and where it was entered, and nothing
 * more: nobody checked it, and the sheet does not say anybody did.
 *
 * Styles: ./job-search-record.css, loaded by <JobSearchRecordPanel>.
 */
import { useId } from "react";
import { useTranslations } from "next-intl";
import { formatDay, type RecordRow } from "@/lib/job-search-record";

export interface JobSearchRecordSheetProps {
  rows: readonly RecordRow[];
  /** The account's name, or null to print a blank line to write on. */
  name: string | null;
  fromDay: string | null;
  toDay: string;
  /** The person's own calendar day when this was drawn. */
  printedDay: string;
  /** "en" or "es": the language the dates are written in. */
  locale: string;
}

export function JobSearchRecordSheet({ rows, name, fromDay, toDay, printedDay, locale }: JobSearchRecordSheetProps) {
  const t = useTranslations("refineryResume.jobSearchRecord");
  const captionId = useId();
  const to = formatDay(toDay, locale);
  const rangeWords = !fromDay
    ? t("rangeThrough", { to })
    : fromDay === toDay
      ? to
      : t("rangeBetween", { from: formatDay(fromDay, locale), to });
  const showLocation = rows.some((r) => r.location);

  return (
    <article className="job-search-record" data-testid="job-search-record">
      <header>
        <h3 className="jsr-title">{t("title")}</h3>
        <dl className="jsr-meta">
          <div>
            <dt>{t("name")}</dt>
            <dd data-testid="job-search-record-name">{name ?? <span className="jsr-blank" />}</dd>
          </div>
          <div>
            <dt>{t("dates")}</dt>
            <dd>{rangeWords}</dd>
          </div>
          <div>
            <dt>{t("total")}</dt>
            <dd>{rows.length}</dd>
          </div>
          <div>
            <dt>{t("printed")}</dt>
            <dd>{formatDay(printedDay, locale)}</dd>
          </div>
        </dl>
      </header>

      <div className="jsr-table-wrap" tabIndex={0} role="region" aria-labelledby={captionId}>
        <table className="jsr-table">
          <caption id={captionId}>{t("caption")}</caption>
          <thead>
            <tr>
              <th scope="col">{t("col.applied")}</th>
              <th scope="col">{t("col.employer")}</th>
              <th scope="col">{t("col.title")}</th>
              {showLocation && <th scope="col">{t("col.location")}</th>}
              <th scope="col">{t("col.stage")}</th>
              <th scope="col">{t("col.stageDate")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="jsr-date">{formatDay(r.appliedDay, locale, "medium")}</td>
                <td className="jsr-typed">{r.employer}</td>
                <td className="jsr-typed">{r.jobTitle}</td>
                {showLocation && <td>{r.location}</td>}
                <td>{t(`stage.${r.stage}`)}</td>
                <td className="jsr-date">{r.stageDay ? formatDay(r.stageDay, locale, "medium") : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="jsr-foot">
        <p className="jsr-own">{t("ownRecord")}</p>
        <p className="jsr-own" data-testid="job-search-record-date-meaning">{t("dateMeaning")}</p>
        <div className="jsr-sign">
          <div>{t("signature")}</div>
          <div className="jsr-sign-date">{t("signDate")}</div>
        </div>
      </div>
    </article>
  );
}
