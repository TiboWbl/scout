import Link from "next/link";

// Marché's tabs: one per role sought, then "Explorer d'autres métiers" and "Entreprises" (who recruits in
// that market). `current`: the role shown ("" for the first one), "metiers" or "entreprises".
export function MarketTabs({ roles, current, base = "" }: { roles: string[]; current: string; base?: string }) {
  const tab = (on: boolean) => `flex min-h-11 items-center rounded-xl px-4 text-[15px] ${on ? "bg-brand-soft font-semibold text-violet-ink" : "font-medium text-muted hover:text-ink"}`;
  return (
    <nav aria-label="Marché" className="mb-7 flex flex-wrap items-center gap-1 rounded-2xl bg-surface p-1.5 shadow-card sm:inline-flex">
      {roles.map((r, i) => {
        const on = i === 0 ? current === "" : current === r;
        return (
          <Link key={r} href={i === 0 ? `${base}/marche` : `${base}/marche?metier=${encodeURIComponent(r)}`} aria-current={on ? "page" : undefined} className={tab(on)}>
            {r}
          </Link>
        );
      })}
      {roles.length > 0 && <span aria-hidden className="mx-1 hidden h-5 w-px bg-line sm:block" />}
      <Link href={`${base}/metiers`} aria-current={current === "metiers" ? "page" : undefined} className={tab(current === "metiers")}>
        Explorer d&apos;autres métiers
      </Link>
      <Link href={`${base}/entreprises`} aria-current={current === "entreprises" ? "page" : undefined} className={tab(current === "entreprises")}>
        Entreprises
      </Link>
    </nav>
  );
}
