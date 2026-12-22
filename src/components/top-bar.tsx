"use client";

import { Briefcase, ChartColumn, FileText, Search, type LucideIcon } from "lucide-react";
import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { AccountMenu } from "./account-menu";
import { sortingPercent, useSortingProgress } from "./sorting-progress";

// The four places of Scout, the same for the app and the demo. "Entreprises" and "Explorer d'autres
// métiers" are tabs of Marché.
const PAGES: { path: string; label: string; icon: LucideIcon; also?: string[] }[] = [
  { path: "/offres", label: "Offres", icon: Search },
  { path: "/suivi", label: "Candidatures", icon: Briefcase },
  { path: "/marche", label: "Marché", icon: ChartColumn, also: ["/metiers", "/entreprises"] },
  { path: "/cv", label: "Mon CV", icon: FileText },
];

// Shown inside a menu link from the click until the page arrives: a click never looks ignored.
function Pending({ className = "" }: { className?: string }) {
  const { pending } = useLinkStatus();
  return pending ? <span aria-hidden className={`h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-current/25 border-t-current ${className}`} /> : null;
}

const Badge = ({ n, className = "" }: { n: number; className?: string }) => (
  <span aria-label={`${n} à faire`} className={`grid h-5 min-w-5 place-items-center rounded-full bg-peach-soft px-1.5 text-[12px] font-semibold leading-none text-peach-ink ${className}`}>
    {n}
  </span>
);

// The menu: a bar at the top on a computer, a bar at the bottom of the screen on a phone, under the thumb.
// `todo`: what waits in Candidatures (a follow-up to send, an interview coming). `account` replaces the
// account menu (the public demo has none).
export function TopBar({ base = "", firstName, avatarUrl, isAdmin, todo = 0, account }: { base?: string; firstName: string | null; avatarUrl: string | null; isAdmin: boolean; todo?: number; account?: React.ReactNode }) {
  const pathname = usePathname();
  // The sort goes on while the person is elsewhere: where it stands, one click from Offres.
  const sorting = useSortingProgress();
  const percent = sorting ? sortingPercent(sorting) : null;
  const items = PAGES.map((p) => ({
    ...p,
    href: `${base}${p.path}`,
    badge: p.path === "/suivi" ? todo : 0,
    active: [p.path, ...(p.also ?? [])].some((h) => pathname === `${base}${h}` || pathname.startsWith(`${base}${h}/`)),
  }));

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-line bg-surface">
        <div className="mx-auto flex h-[60px] max-w-[1160px] items-center gap-7 px-4 md:h-[72px] md:px-6">
          <Link href={`${base}/offres`} className="font-display text-[26px] font-bold text-brand">
            Scout
          </Link>
          <nav aria-label="Pages" className="hidden gap-1 md:flex">
            {items.map((i) => (
              <Link
                key={i.href}
                href={i.href}
                // Each page is loaded in full in the background: the first click opens it at once too.
                // Any change made in the app refreshes these copies.
                prefetch
                aria-current={i.active ? "page" : undefined}
                className={`flex min-h-11 items-center gap-2 whitespace-nowrap rounded-xl px-4 text-base ${i.active ? "bg-brand-soft font-semibold text-violet-ink" : "font-medium text-muted hover:bg-pill hover:text-ink"}`}
              >
                {i.label}
                <Pending />
                {i.badge > 0 && <Badge n={i.badge} />}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3">
            {/* Paused (model unavailable): nothing spins in the menu, Offres says why. */}
            {sorting && !sorting.paused && !pathname.startsWith("/offres") && (
              <Link href="/offres" role="status" className="flex min-h-11 items-center gap-2 text-sm text-muted hover:text-ink">
                <span aria-hidden className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-brand/25 border-t-brand" />
                {percent !== null ? `Tri : ${percent} %` : "Tri en cours"}
              </Link>
            )}
            {account ?? <AccountMenu firstName={firstName} avatarUrl={avatarUrl} isAdmin={isAdmin} />}
          </div>
        </div>
      </header>
      <nav aria-label="Pages" className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-surface px-1 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-1.5 md:hidden">
        {items.map((i) => (
          <Link key={i.href} href={i.href} aria-current={i.active ? "page" : undefined} className={`relative flex min-h-12 flex-1 flex-col items-center justify-center gap-0.5 text-[13px] ${i.active ? "font-bold text-brand" : "font-medium text-muted"}`}>
            <i.icon aria-hidden className="h-6 w-6" strokeWidth={i.active ? 2.4 : 2} />
            {i.label}
            <Pending className="absolute right-3 top-1" />
            {i.badge > 0 && <Badge n={i.badge} className="absolute left-1/2 top-0 ml-2" />}
          </Link>
        ))}
      </nav>
    </>
  );
}

// Menu and content. The bottom padding leaves room for the phone's bar.
export function Shell({ bar, children }: { bar: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="min-h-screen">
      {bar}
      <main className="mx-auto max-w-[1160px] px-4 pb-24 pt-6 md:px-6 md:pb-10 md:pt-9">{children}</main>
    </div>
  );
}
