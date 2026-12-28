"use client";

/**
 * "Get support" (Phase 5 lane R2): local help from the checked directory.
 *
 * Calls /api/resources-search, which lane R3 made honest about place: each
 * result carries where it came from (sourceLabel), when we last checked it
 * (checkedLine) and how far our checked listings reach for the place given
 * (coverage.line). This view shows those lines as they come and never adds a
 * claim of its own. An older route without them still works: the lines are
 * simply not shown.
 */

import { useEffect, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import { useTranslations } from "next-intl";
import { readCoverageReceipt, type CoverageReceipt } from "@/lib/coverage-receipt";
import { deepLinkCategory, deepLinkSearchPlace } from "@/lib/support-deep-link";
import { parsePlace } from "@/lib/support-location";
import { resourceEvidenceLabel, resourcePhoneHref } from "@/lib/directory-labels";
import { useServerText } from "@/components/ServerTextProvider";
import { SavedResources } from "./SavedResources";

export const SUPPORT_CATEGORIES: { id: string; label: string }[] = [
  { id: "all", label: "Any kind of help" },
  { id: "transportation", label: "Getting to work" },
  { id: "housing", label: "A place to stay" },
  { id: "id_documents", label: "ID and documents" },
  { id: "legal", label: "Legal help with a record" },
  { id: "financial", label: "Money and benefits" },
  { id: "employment", label: "Job help" },
  { id: "education", label: "School and training" },
  { id: "mental_health", label: "Mental health" },
  { id: "substance", label: "Recovery" },
  { id: "health", label: "Health care" },
  // Opt-in, last on purpose (lib/support-search.ts OPT_IN_CATEGORIES).
  { id: "faith", label: "Faith and spiritual support" },
];

export interface SupportResultView {
  id: string;
  title: string;
  provider?: string;
  description?: string;
  phone?: string;
  textNumber?: string;
  address?: string;
  hours?: string;
  website?: string;
  area?: string;
  sourceLabel?: string;
  checkedLine?: string;
  mayBeOutOfDate?: boolean;
  eligibility?: string;
  fees?: string;
  whatToBring?: string;
  limits?: string;
  sourceUrl?: string;
}

export interface SupportCoverageView {
  line: string | null;
  place?: string | null;
}

/** Read the route's answer defensively: only the fields this view shows, only as strings. */
export function readSupportResponse(j: unknown): { results: SupportResultView[]; coverage: SupportCoverageView | null } {
  const o = (j ?? {}) as { resources?: unknown; coverage?: unknown };
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v : undefined);
  const results = (Array.isArray(o.resources) ? o.resources : [])
    .map((r) => {
      const x = (r ?? {}) as Record<string, unknown>;
      const title = str(x.title);
      if (!title) return null;
      return {
        id: str(x.id) ?? title,
        title,
        provider: str(x.provider),
        description: str(x.description),
        phone: str(x.phone),
        textNumber: str(x.textNumber),
        address: str(x.address),
        hours: str(x.hours),
        website: str(x.website) && /^https?:\/\//i.test(String(x.website)) ? String(x.website) : undefined,
        area: str(x.area),
        sourceLabel: str(x.sourceLabel),
        checkedLine: str(x.checkedLine),
        mayBeOutOfDate: x.mayBeOutOfDate === true,
        eligibility: str(x.eligibility),
        fees: str(x.fees),
        whatToBring: str(x.whatToBring),
        limits: str(x.limits),
        sourceUrl: str(x.sourceUrl) && /^https?:\/\//i.test(String(x.sourceUrl)) ? String(x.sourceUrl) : undefined,
      } as SupportResultView;
    })
    .filter((r): r is SupportResultView => r !== null);
  const c = o.coverage as { line?: unknown; place?: unknown } | null | undefined;
  const coverage = c && typeof c === "object" ? { line: str(c.line) ?? null, place: str(c.place) ?? null } : null;
  return { results, coverage };
}

export function SupportSearch({ initialLocation = "", barriers = [] }: { initialLocation?: string; barriers?: string[] }) {
  const t = useTranslations("refineryJobs.supportSearch");
  const tc = useTranslations("common.actions");
  const ts = useServerText();
  const accountId = useSession().data?.user?.id;
  const coverageController = useRef<AbortController | null>(null);
  const [coveragePreview, setCoveragePreview] = useState<{state: string; place: string; category: string; reason: "low_coverage"} | null>(null);
  const [coverageReceipt, setCoverageReceipt] = useState<CoverageReceipt | null>(null);
  useEffect(() => {
    setCoveragePreview(null); setCoverageReceipt(null); setSaveStatus(""); setSaving(false);
    return () => { const controller = coverageController.current; coverageController.current = null; controller?.abort(); };
  }, [accountId]);
  const [location, setLocation] = useState(initialLocation);
  const [category, setCategory] = useState("all");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saveStatus,setSaveStatus] = useState("");
  const [savedRefresh,setSavedRefresh] = useState(0);
  const [saving,setSaving] = useState(false);
  const [answer, setAnswer] = useState<ReturnType<typeof readSupportResponse> | null>(null);
  // The place the person gave the Forge arrives after mount; fill it in once, never over their typing.
  useEffect(() => {
    if (initialLocation) setLocation((l) => l || initialLocation);
  }, [initialLocation]);

  // A deep link (What comes next) picks the kind of help: ?category=education.
  // Only the categories this search offers are taken; anything else is ignored.
  // With a saved place it searches once, so the card lands on answers.
  const [deepLinked, setDeepLinked] = useState(false);
  useEffect(() => {
    const wanted = deepLinkCategory(window.location.search, SUPPORT_CATEGORIES.map((c) => c.id));
    if (wanted) { setCategory(wanted); setDeepLinked(true); }
    // The hurdle planner may also pass the place the person named. It fills the
    // field only; a search still waits for the saved place or the Find button.
    const loc = new URL(window.location.href).searchParams.get("location");
    if (loc) setLocation(loc.slice(0, 120));
  }, []);
  useEffect(() => {
    // The saved place only: typing a place never fires a search by itself.
    const place = deepLinkSearchPlace(deepLinked, initialLocation);
    if (!place) return;
    setDeepLinked(false);
    void search(place);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deepLinked, initialLocation]);

  // Public directory handoff keeps the canonical service through sign-in.
  useEffect(()=>{const id=new URL(window.location.href).searchParams.get("resourceId");
    if(!id||!/^[0-9a-f-]{36}$/i.test(id))return;let live=true;
    fetch(`/api/directory/resources/${id}`,{cache:"no-store"}).then(async res=>{const body=await res.json();if(!live)return;
      if(!res.ok||!body.data){setError(res.status===404?t("listingGone"):t("listingCheckFailed"));return;}
      const r=body.data;const evidence=resourceEvidenceLabel(r.band,r.last_checked,r.band_reason);setAnswer(readSupportResponse({resources:[{id:`dir-${r.service_id}`,title:r.service_name||r.org_name,provider:r.org_name,description:r.description,eligibility:r.eligibility,fees:r.fees,whatToBring:r.what_to_bring,limits:r.limits,phone:r.phone,address:r.address,hours:r.hours,website:r.website,sourceUrl:r.source_url,sourceLabel:evidence.label,checkedLine:evidence.detail,mayBeOutOfDate:evidence.uncertain}]}));
    }).catch(()=>{if(live)setError(t("listingCheckRetry"));});return()=>{live=false;};
  },[]);

  async function search(placeOverride?: string) {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/resources-search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category: category === "all" ? undefined : category, location: (placeOverride ?? location).trim(), barriers }),
      });
      const j = await res.json().catch(() => null);
      if (!res.ok) {
        setError(typeof j?.message === "string" ? j.message : typeof j?.error === "string" ? j.error : t("searchFailed"));
        setAnswer(null);
      } else {
        setAnswer(readSupportResponse(j));
        if(j?.directoryRead === false) setError(j.warning || t("directoryUnread"));
      }
    } catch {
      setError(t("searchFailed"));
    } finally {
      setBusy(false);
    }
  }

  function previewCoverage() {
    const place = parsePlace(location);
    if (!place.state) { setSaveStatus(t("addStateOrZip")); return; }
    const areas: Record<string, string> = { all: "community", housing: "shelter", legal: "legal_aid", mental_health: "mental", substance: "recovery", employment: "jobs" };
    setCoverageReceipt(null); setSaveStatus("");
    setCoveragePreview({ state: place.state, place: place.cityKey || place.countyKey || place.zip || place.state, category: areas[category] || category, reason: "low_coverage" });
  }
  async function requestCoverage() {
    if (!coveragePreview || saving || coverageController.current) return;
    const controller = new AbortController(); coverageController.current = controller;
    const timeout = setTimeout(() => controller.abort(), 15000);
    setSaving(true); setSaveStatus("");
    try {
      const response = await fetch("/api/directory/coverage", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(coveragePreview), signal: controller.signal });
      const body = await response.json().catch(() => null);
      if (controller.signal.aborted) return;
      const receipt = readCoverageReceipt(body);
      if (!response.ok || !receipt) throw new Error(body?.error || t("receiptFailed"));
      setCoverageReceipt(receipt); setCoveragePreview(null);
      setSaveStatus(t("areaRequestSaved"));
    } catch (error) {
      if (coverageController.current === controller) setSaveStatus(error instanceof Error && error.name !== "AbortError" ? error.message : t("receiptRetry"));
    } finally {
      clearTimeout(timeout);
      if (coverageController.current === controller) { coverageController.current = null; setSaving(false); }
    }
  }

  async function save(id:string) {
    setSaving(true);setSaveStatus("");
    try {const res=await fetch("/api/resource-lists",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({serviceIds:[id.slice(4)]})});
      const body=await res.json();if(!res.ok)throw new Error(body.error || t("saveFailed"));
      setSaveStatus(t("choiceSaved"));setSavedRefresh(n=>n+1);
    }catch(e){setSaveStatus(e instanceof Error?e.message:t("saveFailed"));}finally{setSaving(false);}
  }

  return (
    <section id="support" aria-labelledby="support-heading" className="scroll-mt-24 border border-t-line bg-t-panel p-4 sm:p-5" data-testid="support-search">
      <h2 id="support-heading" className="text-xl font-bold text-t-white">
        {t("heading")}
      </h2>
      <p className="mt-1 text-sm text-t-phos-dim">{t("intro")}</p>
      <div id="refinery-tool-support-query" className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-end">
        <div>
          <label htmlFor="support-location" className="block text-sm font-medium text-t-white">
            {t("whereLabel")}
          </label>
          <input
            id="support-location"
            value={location}
            onChange={(e) => { setLocation(e.target.value); setCoveragePreview(null); }}
            placeholder={t("wherePlaceholder")}
            className="mt-1 w-full border border-t-line bg-t-bg px-3 py-2.5 text-base text-t-white focus:border-t-amber focus:outline-none"
            data-testid="support-location"
          />
        </div>
        <div>
          <label htmlFor="support-category" className="block text-sm font-medium text-t-white">
            {t("kindLabel")}
          </label>
          <select
            id="support-category"
            value={category}
            onChange={(e) => { setCategory(e.target.value); setCoveragePreview(null); }}
            className="mt-1 w-full min-h-touch border border-t-line bg-t-bg px-3 py-2.5 text-base text-t-white focus:border-t-amber focus:outline-none"
            data-testid="support-category"
          >
            {SUPPORT_CATEGORIES.map((c) => (
              <option key={c.id} value={c.id}>
                {t(`categories.${c.id}`)}
              </option>
            ))}
          </select>
        </div>
        <button
          type="button"
          onClick={() => void search()}
          disabled={busy}
          className="t-focus min-h-touch bg-t-amber px-5 py-2.5 text-base font-bold text-white hover:bg-t-amber-bright disabled:opacity-60"
          data-testid="support-go"
        >
          {busy ? t("looking") : t("findHelp")}
        </button>
      </div>

      {error && (
        <p role="status" className="mt-3 text-sm text-t-amber-bright" data-testid="support-error">
          {ts(error)}
        </p>
      )}

      {answer && <button type="button" disabled={saving} onClick={previewCoverage} className="mt-3 min-h-touch text-sm text-t-steel underline">{t("askCheck")}</button>}
      {coveragePreview && <section aria-label={t("reviewAria")} className="mt-3 border border-t-line p-3 text-sm">
        <p>{t("requestCheck",{place:coveragePreview.place,state:coveragePreview.state,area:t(`areas.${coveragePreview.category}`)})}</p>
        <p className="mt-2">{t("requestNote")}</p>
        <button type="button" disabled={saving} onClick={() => void requestCoverage()} className="t-focus mt-2 min-h-touch underline">{saving ? t("recording") : t("confirmRequest")}</button>
        <button type="button" disabled={saving} onClick={() => setCoveragePreview(null)} className="t-focus ml-4 min-h-touch underline">{tc("cancel")}</button>
      </section>}
      {coverageReceipt && <p className="mt-3 break-all text-xs">{t("queueReference",{id:coverageReceipt.requestId,status:coverageReceipt.status})}</p>}
      {saveStatus && <p role="status" className="mt-3 text-sm text-t-phos">{saveStatus}</p>}
      <SavedResources refresh={savedRefresh} />
      {answer && (
        <div className="mt-5" data-testid="support-results">
          {answer.coverage?.line && (
            <p role="note" className="mb-3 border-l-2 border-t-amber pl-3 text-sm text-t-phos" data-testid="support-coverage">
              {ts(answer.coverage.line)}
            </p>
          )}
          {answer.results.length === 0 ? (
            <p className="text-sm text-t-phos">{t("noResults")}</p>
          ) : (
            <ul className="space-y-3">
              {answer.results.map((r) => (
                <li key={r.id} className="border border-t-line bg-t-bg p-4" data-testid="support-result">
                  <p className="font-semibold text-t-white">{r.title}</p>
                  {r.provider && r.provider !== r.title && <p className="text-sm text-t-phos-dim">{ts(r.provider)}</p>}
                  {r.description && <p className="mt-1 text-sm text-t-phos">{ts(r.description)}</p>}
                  {r.eligibility && <p className="mt-2 text-sm text-t-phos">{t("whoCanUse",{text:r.eligibility})}</p>}
                  {r.fees && <p className="mt-1 text-sm text-t-phos">{t("fees",{text:r.fees})}</p>}
                  {r.whatToBring && <p className="mt-1 text-sm text-t-phos">{t("bring",{text:r.whatToBring})}</p>}
                  {r.limits && <p className="mt-1 text-sm text-t-phos">{t("limits",{text:r.limits})}</p>}
                  {r.sourceUrl && <a href={r.sourceUrl} target="_blank" rel="noopener noreferrer" className="text-sm text-t-steel underline">{t("checkSource")}</a>}
                  {r.id.startsWith("dir-") && <button type="button" disabled={saving} onClick={()=>void save(r.id)} className="ml-3 min-h-touch text-sm text-t-steel underline disabled:opacity-60">{t("saveChoice")}</button>}
                  <div className="mt-2 space-y-0.5 text-sm text-t-phos">
                    {r.phone && (
                      <p>
                        {t("callLabel")}{" "}
                        <a href={resourcePhoneHref(r.phone)} className="text-t-steel underline">
                          {r.phone}
                        </a>
                      </p>
                    )}
                    {r.textNumber && <p>{t("textNumber",{number:r.textNumber})}</p>}
                    {r.address && <p>{r.address}</p>}
                    {r.hours && <p>{r.hours}</p>}
                    {r.website && (
                      <p>
                        <a href={r.website} target="_blank" rel="noopener noreferrer" className="text-t-steel underline">
                          {t("website")}
                        </a>
                      </p>
                    )}
                    {r.area && <p className="text-t-phos-dim">{t("covers",{area:ts(r.area)})}</p>}
                  </div>
                  {(r.checkedLine || r.sourceLabel) && (
                    <p className={`mt-2 text-xs ${r.mayBeOutOfDate ? "text-t-amber-bright" : "text-t-phos-dim"}`} data-testid="support-checked">
                      {[r.checkedLine ? ts(r.checkedLine) : "", r.sourceLabel ? t("sourceLine",{label:ts(r.sourceLabel)}) : ""].filter(Boolean).join(" ")}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
