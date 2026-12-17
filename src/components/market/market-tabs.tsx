import Link from "next/link";

// Mon marché's tabs: one per role sought, then "Explorer d'autres métiers" (the former Métiers tab, part
// of the market since 17 December 2026: finding a nearby job is reading the market).
// `current`: the role shown ("" for the first one) or "metiers".
export function MarketTabs({ roles, current, base = "" }: { roles: string[]; current: string; base?: string }) {
  const tab = (on: boolean) => `rounded-lg px-3 py-1.5 text-sm font-medium ${on ? "bg-button text-button-ink" : "text-muted hover:text-ink"}`;
  return (
    <nav aria-label="Mon marché" className="mb-4 inline-flex flex-wrap items-center gap-y-1 rounded-xl border border-line bg-surface p-1">
      {roles.map((r, i) => {
        const on = i === 0 ? current === "" : current === r;
        return (
          <Link key={r} href={i === 0 ? `${base}/marche` : `${base}/marche?metier=${encodeURIComponent(r)}`} aria-current={on ? "page" : undefined} className={tab(on)}>
            {r}
          </Link>
        );
      })}
      {roles.length > 0 && <span aria-hidden className="mx-1 h-5 w-px bg-line" />}
      <Link href={`${base}/metiers`} aria-current={current === "metiers" ? "page" : undefined} className={tab(current === "metiers")}>
        Explorer d&apos;autres métiers
      </Link>
    </nav>
  );
}
