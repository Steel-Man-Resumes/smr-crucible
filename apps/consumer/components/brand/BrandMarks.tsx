import Link from "next/link";
import { useTranslations } from "next-intl";
import { OrgMark } from "@/components/org/OrgMark";

export type ProductName = "forge" | "refinery";

const PRODUCT = {
  forge: {
    label: "The Forge",
    icon: "/brand/forge-icon.png",
    lockup: "/brand/forge-lockup.png",
  },
  refinery: {
    label: "The Refinery",
    icon: "/brand/refinery-icon.png",
    lockup: "/brand/refinery-lockup.png",
  },
} as const;

interface BrandProps {
  visibleName?: boolean;
  compact?: boolean;
  inverse?: boolean;
  href?: string;
  className?: string;
}

/** `tagline` null hides the small line (staff screens are not a career report). */
export function SteelManBrand({ visibleName, compact = false, inverse = false, href = "/", className = "", tagline }: BrandProps & { tagline?: string | null }) {
  const t = useTranslations("refineryShell.brand");
  const line = tagline === undefined ? t("tagline") : tagline;
  const content = (
    <span className={`inline-flex items-center gap-2.5 ${inverse ? "text-[#ece7d9]" : "text-t-white"} ${className}`}>
      <img
        src={inverse ? "/brand/steel-man-mark-light.svg" : "/brand/steel-man-mark-dark.svg"}
        alt=""
        className="h-9 w-14 object-contain"
      />
      {!compact && (
        <span className="leading-none">
          <strong className="block text-sm font-semibold">Steel Man Resumes</strong>
          {line ? (
            <span className={`mt-1 block font-term text-[9px] uppercase ${inverse ? "text-[#b9bdb6]" : "text-t-bone-dim"}`}>
              {line}
            </span>
          ) : null}
        </span>
      )}
    </span>
  );

  return href ? <Link href={href} aria-label={visibleName && !compact ? undefined : "Steel Man Resumes"}>{content}</Link> : content;
}

export function ProductBrand({ product, compact = false, href, className = "" }: BrandProps & { product: ProductName }) {
  const t = useTranslations("refineryShell.brand");
  const item = PRODUCT[product];
  const content = (
    <span className={`inline-flex min-w-0 items-center ${className}`}>
      <img
        src={compact ? item.icon : item.lockup}
        alt={compact ? item.label : t("lockupAlt", { name: item.label })}
        className={compact ? "h-10 w-10 flex-none object-contain" : "h-12 w-auto max-w-[120px] object-contain sm:max-w-[132px]"}
      />
    </span>
  );
  return href ? <Link href={href} aria-label={item.label}>{content}</Link> : content;
}

export function ProductFamilyBrand({ visibleName, product, productHref, className = "", tagline }: { visibleName?: boolean; product: ProductName; productHref?: string; className?: string; tagline?: string | null }) {
  return (
    <div className={`flex min-w-0 items-center gap-3 ${className}`}>
      <span className="sm:hidden"><SteelManBrand compact /></span>
      <span className="hidden sm:inline-flex"><SteelManBrand visibleName={visibleName} tagline={tagline} /></span>
      <span className="h-9 w-px bg-t-line" aria-hidden="true" />
      <ProductBrand product={product} href={productHref} />
    </div>
  );
}

/**
 * The participant's co-brand chip: the organization they joined, beside the
 * Refinery lockup. Rendered only when the role payload carries a co-brand
 * organization, which happens only for a member of an organization on the
 * co-brand or full tier (getParticipantCoBrand). A solo participant, the
 * public and the sign-in page get nothing: no placeholder box, no stand-in
 * name. The old env-driven partner lockup is gone for that reason.
 */
export function MemberCoBrandChip({ orgId, name, hasLogo, className = "" }: { orgId: string; name: string; hasLogo: boolean; className?: string }) {
  const t = useTranslations("refineryShell.brand");
  const tip = t("seatTip", { name });
  return (
    <Link
      href="/dashboard/settings"
      title={tip}
      aria-label={t("withAria", { name, tip })}
      className={`t-focus min-h-touch items-center gap-2 rounded-[4px] px-2 text-xs text-t-bone-dim transition-colors hover:bg-t-panel-2 hover:text-t-white ${className}`}
      data-cobrand-chip
    >
      <OrgMark orgId={orgId} name={name} hasLogo={hasLogo} size={28} />
      <span className="max-w-[160px] truncate">{t("with", { name })}</span>
    </Link>
  );
}
