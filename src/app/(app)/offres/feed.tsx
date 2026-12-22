"use client";

import Link from "next/link";
import { ArrowLeft, Heart, MapPin, Search } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isExceptional, isJuniorOffer as isJunior, isStaleOffer, KIND_ORDER, kindOf, salaryTop, type FeedItem, type Kind } from "@/lib/domain/feed";
import { createClient } from "@/lib/supabase/browser";
import { rank } from "@/lib/scoring/judge";
import { placeLabel, STALE_DAYS } from "@/lib/format";
import { OfferCard } from "@/components/offers/offer-card";
import { ALREADY_APPLIED } from "@/components/offers/nope-menu";
import { OfferPanel } from "@/components/offers/offer-panel";
import { CompanyLogo } from "@/components/company-logo";
import { EditSearchButton, SearchPanel } from "@/components/search-panel";
import { SortingBanner, useSortingProgress } from "@/components/sorting-progress";
import { EXCLUDED_PAGE, loadExcludedPage } from "@/lib/views/excluded";
import { haystack, matchesSearch, placeText } from "@/lib/search";
import { CONTRACT_LABELS } from "@/lib/domain/criteria";

// The selection, the offers kept with the heart, or those set aside (each with its reason).
type View = "all" | "saved" | "ecartees";

// The selection reads from the best fit down, one section per kind of offer.
const SECTIONS: { kind: Exclude<Kind, "ecartee">; title: string; help: string }[] = [
  { kind: "coeur", title: "Tes coups de cœur", help: "Ton métier, à ta portée : commence par celles-ci." },
  { kind: "solide", title: "Bonnes pistes", help: "Ton métier aussi, avec un point à vérifier ou dans un autre secteur." },
  { kind: "a_tenter", title: "À tenter", help: "Elles demandent un peu plus que ton profil. Postule si l'entreprise te plaît." },
  { kind: "tremplin", title: "Tremplins", help: "Des postes proches, qui peuvent te mener au métier que tu vises." },
  { kind: "plus", title: "Plus expérimentés", help: "Ton métier, mais l'offre demande jusqu'à 3 ans de plus que les tiens." },
];

// Each section opens on a few lines, then more on request: the next one is never far.
const FIRST = 9;
const STEP = 24;

const GRID = "grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3";

function Filter({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={`select-soft ${value ? "border-brand! bg-brand-soft! text-violet-ink!" : ""}`}>
      <option value="">{label}</option>
      {options.map(([v, l]) => (
        <option key={v} value={v}>
          {l}
        </option>
      ))}
    </select>
  );
}

function Field({ icon: Icon, label, value, onChange, placeholder }: { icon: typeof Search; label: string; value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <label className="flex min-h-[54px] flex-1 items-center gap-3 rounded-[14px] px-3.5 focus-within:outline-2 focus-within:outline-brand">
      <Icon aria-hidden className="h-[22px] w-[22px] shrink-0 text-muted" />
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-semibold text-muted">{label}</span>
        <input type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="w-full bg-transparent text-[17px] font-medium placeholder:font-normal placeholder:text-muted/80 focus:outline-none" />
      </span>
    </label>
  );
}

type Props = { starter?: boolean; items: FeedItem[]; openness: number; pending: number; total: number; excludedCount: number; favoriteCompanyIds: string[]; firstName: string | null; years: number | null;
  // Public demo: everything works in the session, nothing is saved, no sorting is started.
  demo?: boolean;
  base?: string; criteriaVersion: number; hasOffers: boolean; isAdmin: boolean;
  // A fresh collection runs for a search the person just changed.
  collecting?: boolean;
  // When the collection for a changed search was asked: says when its new offers should arrive.
  collectingSince?: string | null;
  initialQuery?: string;
  // "Ma recherche", opened over the page by "Modifier ma recherche".
  searchEditor?: React.ReactNode };

const hour = (iso: string) => new Date(iso).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" });

export function Feed({ starter = false, collectingSince = null, items: initial, openness, total, excludedCount, favoriteCompanyIds, firstName, years, demo = false, criteriaVersion, hasOffers, isAdmin, collecting = false, initialQuery = "", searchEditor = null }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  // Optimistic local changes (save, pas pour moi) layered over server data.
  const [overrides, setOverrides] = useState<Record<string, Partial<FeedItem>>>({});
  // "Postes plus expérimentés": offers of the person's own job set aside for experience alone, loaded on
  // the first click (thousands of set-aside offers are looked through).
  const [stretchItems, setStretchItems] = useState<FeedItem[] | null>(null);
  // "Écartées" can hold thousands of offers: loaded 100 at a time, only when that view is opened.
  const [excluded, setExcluded] = useState<{ items: FeedItem[]; loading: boolean; done: boolean }>({ items: [], loading: false, done: false });
  // With a search, the server looks through all of them (a company has hundreds), not only those loaded.
  const loadExcluded = useCallback(async (from: number, search: string) => {
    setExcluded((e) => ({ items: from === 0 ? [] : e.items, loading: true, done: false }));
    const data = demo
      ? ((await fetch(`/api/demo/excluded?from=${from}&q=${encodeURIComponent(search)}`).then((r) => r.json()).catch(() => ({ data: [] }))) as { data: unknown[] }).data
      : await loadExcludedPage(createClient(), { version: criteriaVersion, from, search });
    const rows = ((data ?? []) as unknown as (Omit<FeedItem, "saved" | "dismissed">)[]).filter((r) => r.offer).map((r) => ({ ...r, saved: false, dismissed: false }));
    setExcluded((e) => ({ items: from === 0 ? rows : [...e.items, ...rows], loading: false, done: rows.length < EXCLUDED_PAGE }));
  }, [criteriaVersion, demo]);
  const items = useMemo(
    () => [...initial, ...(stretchItems ?? []), ...excluded.items.filter((e) => !stretchItems?.some((x) => x.offer.id === e.offer.id))].map((i) => (overrides[i.offer.id] ? { ...i, ...overrides[i.offer.id] } : i)),
    [initial, stretchItems, excluded.items, overrides],
  );
  const [view, setView] = useState<View>("all");
  const [contract, setContract] = useState("");
  const [remote, setRemote] = useState("");
  const [level, setLevel] = useState("");
  const [salary, setSalary] = useState("");
  const [age, setAge] = useState("");
  const showStale = age === "all";
  const showMore = level === "plus";
  const chooseLevel = (v: string) => {
    setLevel(v);
    if (v !== "plus" || stretchItems) return;
    fetch(`/api/stretch${demo ? "?demo=1" : ""}`)
      .then((r) => r.json())
      .then((d: { data?: FeedItem[] }) => setStretchItems(d.data ?? []))
      .catch(() => setStretchItems([]));
  };
  const [query, setQuery] = useState(initialQuery);
  const [place, setPlace] = useState("");
  // How many cards each section shows; a new filter or search starts again from the top.
  const [limits, setLimits] = useState<Record<string, number>>({});
  const listKey = [view, query, place, contract, remote, level, salary, age].join("|");
  const [lastKey, setLastKey] = useState(listKey);
  if (lastKey !== listKey) {
    setLastKey(listKey);
    setLimits({});
  }
  const results = useRef<HTMLDivElement>(null);
  // The open offer lives in the address (?offre=…): the browser's back button closes it, a link opens it.
  // Only the address changes, no trip to the server, so it opens at once.
  const openId = useSearchParams().get("offre");
  const openOffer = (id: string) => window.history.pushState({ fromList: true }, "", `${pathname}?offre=${id}`);
  // Opened from the list: closing goes back to it, so the history never piles up. Opened by a link: the
  // list takes its place.
  const closeOffer = useCallback(() => {
    if (window.history.state?.fromList) window.history.back();
    else window.history.pushState(null, "", pathname);
  }, [pathname]);
  const favoriteIds = useMemo(() => new Set(favoriteCompanyIds), [favoriteCompanyIds]);
  const [applying, setApplying] = useState<FeedItem | null>(null);
  const [askApplied, setAskApplied] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  // Offers just added to the tracking: hidden at once, before the page reloads without them.
  const [applied, setApplied] = useState<Set<string>>(new Set());
  // The sort runs across the whole app (see SortingProvider); the demo has none.
  const progress = useSortingProgress();

  // Back on the tab after opening an offer: ask, once, whether the person applied.
  useEffect(() => {
    if (!applying) return;
    const onReturn = () => {
      if (document.visibilityState === "visible") setAskApplied(true);
    };
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [applying]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const { main, more, outOfZone, elsewhere, set_aside, waiting, kept } = useMemo(() => {
    // Within a level, the newest first (applying early matters); fit breaks ties.
    const day = (i: FeedItem) => Math.floor(new Date(i.offer.published_at ?? i.offer.first_seen_at).getTime() / 86_400_000);
    // For someone starting out, offers open to a beginner (junior, 2 years at most).
    const open = (i: FeedItem) => (starter && isJunior(i) ? 0 : 1);
    // By level, then the most recent first, as the page says; on the same day, the offers open to a starter first.
    const byRank = (a: FeedItem, b: FeedItem) => KIND_ORDER[kindOf(a)] - KIND_ORDER[kindOf(b)] || day(b) - day(a) || open(a) - open(b) || rank(b, openness) - rank(a, openness);
    // The previous search's selection, while the new one is sorted: shown apart, never counted, so the
    // counts only grow as new verdicts land.
    const live = items.filter((i) => !applied.has(i.offer.id));
    const visible = live.filter((i) => !i.dismissed && !i.previous);
    return {
      // Kept with the heart: all of them, wherever they are and however old.
      kept: live.filter((i) => i.saved && !i.dismissed).sort((a, b) => day(b) - day(a)),
      waiting: live.filter((i) => i.previous && !i.dismissed && i.level !== "ecartee").sort(byRank),
      main: visible.filter((i) => i.level !== "ecartee" && !i.out_of_zone).sort(byRank),
      more: visible.filter((i) => i.stretch).sort(byRank),
      outOfZone: visible.filter((i) => i.level !== "ecartee" && i.out_of_zone && isExceptional(i)).sort(byRank),
      // A search looks everywhere: an offer outside the zone is still the one the person may be looking for.
      elsewhere: visible.filter((i) => i.level !== "ecartee" && i.out_of_zone).sort(byRank),
      set_aside: live.filter((i) => !i.previous && !(i.stretch && !i.dismissed) && (i.dismissed || i.level === "ecartee" || (i.out_of_zone && !isExceptional(i)))),
    };
  }, [items, openness, starter, applied]);

  // Model-set-aside offers are counted server-side; dismissed and out-of-zone ones are already here.

  const published = (i: FeedItem) => i.offer.published_at ?? i.offer.first_seen_at;
  const stale = (i: FeedItem) => isStaleOffer(i.offer);
  const staleCount = main.filter(stale).length;
  // By company, title or contract in the first field, by place in the second; accents and case ignored.
  const q = query.trim() || place.trim();
  const asked = [query.trim(), place.trim()].filter(Boolean).join(", ");
  const matches = (i: FeedItem) => (!query.trim() || matchesSearch(haystack(i.offer), query)) && (!place.trim() || matchesSearch(placeText(i.offer), place));
  // eslint-disable-next-line react-hooks/purity -- the age is read at each render, to the day
  const now = Date.now();
  const refined = (i: FeedItem) =>
    matches(i) &&
    (!contract || i.offer.contract === contract) &&
    (!remote || i.offer.remote === remote || (remote === "hybrid" && i.offer.remote === "remote")) &&
    (level !== "junior" || isJunior(i)) &&
    (!salary || (salaryTop(i.offer.salary_text ?? i.salary) ?? 0) >= Number(salary)) &&
    (age === "" || age === "all" || now - Date.parse(published(i)) < Number(age) * 86_400_000);
  // "Postes plus expérimentés", asked for: after the selection.
  const shown = [...main, ...(showMore ? more : [])].filter(refined).filter((i) => showStale || !stale(i));
  const filtering = Boolean(contract || remote || level || salary || age || q);
  const clear = () => {
    setContract("");
    setRemote("");
    setLevel("");
    setSalary("");
    setAge("");
    setQuery("");
    setPlace("");
  };
  const contracts = [...new Set([...main, ...more].map((i) => i.offer.contract))].filter((c) => c !== "unknown");
  const shownElsewhere = (q ? elsewhere : outOfZone).filter(refined);
  const searched = useRef(q);
  const openExcluded = () => {
    setView("ecartees");
    searched.current = q;
    loadExcluded(0, q);
  };
  // A search also shows, below its results, the set-aside offers it matches (read on the server), so a
  // company never looks absent when Scout did find its offers.
  const [searchAside, setSearchAside] = useState<{ q: string; items: FeedItem[] }>({ q: "", items: [] });
  useEffect(() => {
    const term = q;
    if (term.length < 2 || view === "ecartees") return;
    const t = setTimeout(async () => {
      const data = demo
        ? ((await fetch(`/api/demo/excluded?from=0&q=${encodeURIComponent(term)}`).then((r) => r.json()).catch(() => ({ data: [] }))) as { data: unknown[] }).data
        : await loadExcludedPage(createClient(), { version: criteriaVersion, from: 0, search: term });
      const rows = ((data ?? []) as unknown as Omit<FeedItem, "saved" | "dismissed">[]).filter((r) => r.offer).map((r) => ({ ...r, saved: false, dismissed: false }));
      setSearchAside({ q: term, items: rows });
    }, 200);
    return () => clearTimeout(t);
  }, [q, view, demo, criteriaVersion]);
  // The set-aside offers are still being looked up: said on screen, so an empty result never looks final.
  const asideLoading = q.length >= 2 && view !== "ecartees" && searchAside.q !== q;
  const asideForQuery = searchAside.q === q && q.length >= 2 ? [...set_aside.filter((i) => i.level !== "ecartee" && matches(i)), ...searchAside.items.filter(matches)] : [];

  // In "Écartées", a new search reloads from the server once typing pauses.
  useEffect(() => {
    if (view !== "ecartees" || searched.current === q) return;
    const t = setTimeout(() => {
      searched.current = q;
      loadExcluded(0, q);
    }, 350);
    return () => clearTimeout(t);
  }, [view, q, loadExcluded]);
  const open = items.find((i) => i.offer.id === openId) ?? searchAside.items.find((i) => i.offer.id === openId) ?? null;

  const act = useCallback(async (id: string, body: Record<string, unknown>, patch: Partial<FeedItem>) => {
    setOverrides((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
    if (demo) return;
    await fetch(`/api/offers/${id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    // Candidatures, kept in the browser cache, must see the change.
    router.refresh();
  }, [demo, router]);

  const handlers = (item: FeedItem) => ({
    onOpen: () => openOffer(item.offer.id),
    onSave: () => act(item.offer.id, { saved: !item.saved }, { saved: !item.saved }),
    onNope: (reason: string) => {
      if (reason === ALREADY_APPLIED) {
        if (openId === item.offer.id) closeOffer();
        void addToTracking(item);
        return;
      }
      act(item.offer.id, { dismissed: true, reason }, { dismissed: true });
      if (openId === item.offer.id) closeOffer();
      setToast("C'est noté, Scout en tiendra compte.");
    },
    onApply: () => {
      window.open(item.offer.apply_url, "_blank", "noopener,noreferrer");
      setApplying(item);
      setAskApplied(false);
    },
  });

  async function confirmApplied() {
    if (!applying) return;
    const item = applying;
    setAskApplied(false);
    setApplying(null);
    await addToTracking(item);
  }

  // Applied (here or elsewhere): the offer goes to the tracking and leaves Offres at once.
  async function addToTracking(item: FeedItem) {
    const { offer } = item;
    if (demo) return setToast("En démo, rien n'est enregistré : dans ton compte, l'offre irait dans tes candidatures.");
    setApplied((s) => new Set(s).add(offer.id));
    const res = await fetch("/api/applications", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ offerId: offer.id, title: offer.title, company: offer.company.name, url: offer.apply_url, stage: "postule" }),
    });
    if (!res.ok)
      setApplied((s) => {
        const next = new Set(s);
        next.delete(offer.id);
        return next;
      });
    setToast(res.ok ? "Ajoutée à tes candidatures. Bonne chance !" : "L'ajout à tes candidatures n'a pas marché, réessaie depuis l'offre.");
    if (res.ok) router.refresh();
  }

  const count = main.length - staleCount;
  const card = (item: FeedItem, wide = false, alone = false) => {
    const { onOpen, onSave } = handlers(item);
    return <OfferCard key={item.offer.id} item={item} years={years} wide={wide} alone={alone} favorite={favoriteIds.has(item.offer.company.id)} onOpen={onOpen} onSave={onSave} />;
  };
  const title =
    view === "saved" ? "Tes offres enregistrées" : view === "ecartees" ? "Offres écartées" : count > 0 && !progress ? `${firstName ? `Bonjour ${firstName}, ` : ""}${count} offre${count > 1 ? "s te correspondent" : " te correspond"}` : firstName ? `Bonjour ${firstName}` : "Tes offres";

  return (
    <div className="pb-8">
      {view !== "all" && (
        <button type="button" onClick={() => setView("all")} className="mb-2 flex min-h-11 items-center gap-1.5 text-base font-medium hover:text-brand">
          <ArrowLeft aria-hidden className="h-5 w-5" /> Toutes les offres
        </button>
      )}
      <h1 className="max-w-[24ch] text-balance font-display text-[32px] font-bold leading-[1.12] md:max-w-none md:text-[42px]">{title}</h1>
      {/* Said only when it helps: while sorting (the count is not final), or when nothing is there yet. */}
      {view === "all" && progress && (
        <p className="mt-2 text-base text-muted">
          {`Tri en cours : ${main.length} offre${main.length > 1 ? "s" : ""} déjà retenue${main.length > 1 ? "s" : ""} pour ta recherche, et d'autres arrivent.${waiting.length ? " En attendant, ta sélection précédente reste plus bas." : ""}`}
        </p>
      )}
      {view === "all" && !progress && count === 0 && hasOffers && <p className="mt-2 text-base text-muted">Ta sélection apparaît ici dès que des offres correspondent à ta recherche.</p>}
      {view === "ecartees" && <p className="mt-2 max-w-[65ch] text-base text-muted">Chaque offre affiche sa raison. Si une raison te semble fausse, c&apos;est un réglage de ta recherche à revoir.</p>}

      {collecting && (
        <p className="mt-5 rounded-2xl bg-brand-soft px-5 py-4 text-[15px]" role="status">
          <span className="font-semibold">Ta recherche a changé : Scout va chercher de nouvelles offres sur toutes ses sources</span>
          {collectingSince ? `, depuis ${hour(collectingSince)}. Elles arriveront vers ${hour(new Date(Date.parse(collectingSince) + 25 * 60_000).toISOString())}` : ""}.{" "}
          En attendant, les offres qu&apos;il connaît déjà sont triées pour ta nouvelle recherche et s&apos;affichent ci-dessous au fur et à mesure : tu peux les parcourir.
        </p>
      )}

      {progress && <SortingBanner progress={progress} total={total} excluded={excludedCount} shown={initial.length} />}

      {view !== "saved" && (
        <form
          role="search"
          // The list follows each letter typed; the button puts the results in view (and closes a phone's keyboard).
          onSubmit={(e) => {
            e.preventDefault();
            (document.activeElement as HTMLElement | null)?.blur();
            results.current?.scrollIntoView({ block: "start", behavior: "smooth" });
          }}
          className="mt-6 flex flex-col gap-1 rounded-[20px] bg-surface p-2 shadow-card md:flex-row md:items-center"
        >
          <Field icon={Search} label="Métier ou entreprise" value={query} onChange={setQuery} placeholder="Intitulé, entreprise, contrat" />
          <span aria-hidden className="mx-3 h-px bg-line md:mx-0 md:h-9 md:w-px" />
          <Field icon={MapPin} label="Lieu" value={place} onChange={setPlace} placeholder="Ville ou région" />
          <button type="submit" className="min-h-[54px] rounded-[14px] bg-button px-7 text-[17px] font-semibold text-button-ink hover:opacity-90">
            Rechercher
          </button>
        </form>
      )}

      {view === "all" && (
        <div className="mt-4 flex flex-col gap-x-2 gap-y-1 md:flex-row md:flex-wrap md:items-center">
          {/* One line that slides under the thumb on a phone. */}
          <div className="-mx-4 flex items-center gap-2 overflow-x-auto px-4 py-1 [scrollbar-width:none] md:mx-0 md:flex-wrap md:overflow-visible md:px-0 [&>*]:shrink-0">
          {contracts.length > 1 && <Filter label="Contrat" value={contract} onChange={setContract} options={contracts.map((c) => [c, CONTRACT_LABELS[c as keyof typeof CONTRACT_LABELS] ?? c])} />}
          <Filter label="Télétravail" value={remote} onChange={setRemote} options={[["hybrid", "Hybride ou complet"], ["remote", "Télétravail complet"], ["onsite", "Sur site"]]} />
          <Filter label="Expérience" value={level} onChange={chooseLevel} options={[["junior", "Junior (2 ans max)"], ["plus", "Avec les postes plus expérimentés"]]} />
          <Filter label="Salaire" value={salary} onChange={setSalary} options={[["1", "Salaire affiché"], ...["25", "35", "45", "60"].map((k): [string, string] => [k, `${k} k€ ou plus`])]} />
          <Filter label="Date" value={age} onChange={setAge} options={[["2", "Moins de 48 h"], ["7", "Moins d'une semaine"], ["30", "Moins d'un mois"], ...(staleCount > 0 ? [["all", `Même après ${STALE_DAYS} jours`] as [string, string]] : [])]} />
          {filtering && (
            <button type="button" onClick={clear} className="min-h-11 px-2 text-[15px] font-medium text-muted underline underline-offset-4 hover:text-ink">
              Tout effacer
            </button>
          )}
          </div>
          <span className="flex flex-wrap items-center gap-x-5 md:ml-auto">
            {kept.length > 0 && (
              <button type="button" onClick={() => setView("saved")} className="flex min-h-11 items-center gap-2 text-[15px] font-semibold hover:text-brand">
                <Heart aria-hidden className="h-5 w-5" /> Enregistrées ({kept.length})
              </button>
            )}
            <EditSearchButton className="min-h-11" />
          </span>
        </div>
      )}
      {view === "all" && showMore && (
        <p role="status" className="mt-3 text-[15px] text-muted">
          {!stretchItems
            ? "Scout cherche les offres de ton métier écartées seulement pour l'expérience…"
            : more.length > 0
              ? `${more.length} poste${more.length > 1 ? "s" : ""} plus expérimenté${more.length > 1 ? "s" : ""}, à la suite de ta sélection.`
              : "Aucune offre de ton métier n'est écartée seulement pour l'expérience en ce moment."}
        </p>
      )}
      <div ref={results} className="mb-9 scroll-mt-28" />

      {!hasOffers && (
        <div className="rounded-3xl bg-surface p-8 shadow-card">
          <p className="font-display text-2xl font-bold">Les offres arrivent bientôt</p>
          <p className="mt-2 text-muted">La première collecte n&apos;a pas encore eu lieu.</p>
          {isAdmin && (
            <Link href="/admin" className="mt-5 inline-block rounded-xl bg-button px-4 py-2.5 text-sm font-semibold text-button-ink">
              Lancer la première collecte
            </Link>
          )}
        </div>
      )}

      {view === "ecartees" ? (
        <SetAside
          items={set_aside.filter(matches)}
          searching={Boolean(q)}
          loading={excluded.loading}
          more={!excluded.done && excluded.items.length > 0}
          onMore={() => loadExcluded(excluded.items.length, q)}
          onOpen={openOffer}
        />
      ) : view === "saved" ? (
        <div className={GRID}>{kept.map((i) => card(i))}</div>
      ) : (
        <>
          <div className="space-y-12">
            {SECTIONS.map((section) => {
              const list = shown.filter((i) => kindOf(i) === section.kind);
              if (list.length === 0) return null;
              const wide = section.kind === "coeur";
              const limit = limits[section.kind] ?? (wide ? 6 : FIRST);
              const left = list.length - limit;
              return (
                <section key={section.kind}>
                  <h2 className="font-display text-[27px] font-bold leading-tight">
                    {section.title} <span className="font-medium text-muted">({list.length})</span>
                  </h2>
                  <p className="mt-1 text-base text-muted">{section.help}</p>
                  <div className={`mt-[18px] ${wide ? "grid grid-cols-1 gap-5 sm:grid-cols-2" : GRID}`}>{list.slice(0, limit).map((i) => card(i, wide, wide && list.length === 1))}</div>
                  {left > 0 && (
                    <button type="button" onClick={() => setLimits((l) => ({ ...l, [section.kind]: limit + STEP }))} className="btn-soft mt-5 min-h-[50px] px-6 text-base">
                      {left > STEP ? `En voir ${STEP} de plus` : left > 1 ? `Voir les ${left} autres` : "Voir la dernière"}
                    </button>
                  )}
                </section>
              );
            })}
          </div>
          {progress && waiting.filter(matches).length > 0 && (
            <section className="mt-12">
              <h2 className="font-display text-[27px] font-bold leading-tight">En attendant : ta sélection précédente ({waiting.filter(matches).length})</h2>
              <p className="mb-[18px] mt-1 text-base text-muted">Ces offres correspondaient à ta recherche d&apos;avant. Chacune quitte cette liste dès que Scout l&apos;a relue pour ta nouvelle recherche.</p>
              <div className={GRID}>{waiting.filter(matches).slice(0, 60).map((i) => card(i))}</div>
            </section>
          )}
          {hasOffers && shown.length === 0 && !progress && (
            <div className="rounded-[20px] bg-surface p-7 shadow-card">
              <p className="font-display text-xl font-semibold">{q ? `Rien dans ta sélection pour « ${asked} »` : filtering ? "Aucune offre avec ces filtres" : "Rien ici pour l'instant"}</p>
              {q && asideLoading && <p className="mt-1 text-muted">Scout regarde aussi parmi les offres écartées…</p>}
              <div className="mt-4 flex flex-wrap gap-2">
                {filtering && (
                  <button type="button" onClick={clear} className="btn-soft">
                    Tout effacer
                  </button>
                )}
                {!q && <EditSearchButton label="Élargir ma recherche" />}
              </div>
            </div>
          )}
          {shownElsewhere.length > 0 && (
            <section className="mt-12">
              <h2 className="font-display text-[27px] font-bold leading-tight">Hors de ta zone</h2>
              <p className="mt-1 text-base text-muted">{q ? "Elles correspondent à ta recherche, mais ailleurs que là où tu cherches." : "Gardées à part parce que tout le reste correspond très bien."}</p>
              <div className={`mt-[18px] ${GRID}`}>{shownElsewhere.map((i) => card(i))}</div>
            </section>
          )}
          {hasOffers && !filtering && !progress && (
            <section className="mt-12 rounded-[20px] bg-brand-soft p-7 md:p-8">
              <h2 className="font-display text-2xl font-semibold text-violet-ink">Envie d&apos;en voir plus ?</h2>
              <p className="mt-2 max-w-[60ch] text-base text-violet-ink">Scout a mis de côté les postes de ton métier qui demandent plus d&apos;expérience{staleCount > 0 ? `, et ${staleCount} annonce${staleCount > 1 ? "s" : ""} de plus de ${STALE_DAYS} jours` : ""}.</p>
              <div className="mt-5 flex flex-wrap gap-2.5">
                <button type="button" onClick={() => { chooseLevel("plus"); if (staleCount > 0) setAge("all"); results.current?.scrollIntoView({ block: "start" }); }} className="min-h-[50px] rounded-[14px] bg-button px-6 text-base font-semibold text-button-ink hover:opacity-90">
                  Les ajouter à ma liste
                </button>
                <button type="button" onClick={() => { openExcluded(); window.scrollTo({ top: 0 }); }} className="btn-soft min-h-[50px] px-6 text-base">
                  Voir les offres écartées
                </button>
              </div>
            </section>
          )}
          {asideLoading && (
            <p role="status" className="mt-8 flex items-center gap-2.5 text-sm text-muted">
              <span aria-hidden className="h-4 w-4 animate-spin rounded-full border-2 border-line border-t-brand" />
              Recherche parmi les offres écartées…
            </p>
          )}
          {!asideLoading && asideForQuery.length > 0 && (
            <section className="mt-12">
              <h2 className="font-display text-[27px] font-bold leading-tight">Écartées pour toi ({asideForQuery.length})</h2>
              <div className="mt-4">
                <SetAside items={asideForQuery} loading={false} more={false} searching onMore={() => undefined} onOpen={openOffer} />
              </div>
            </section>
          )}
        </>
      )}

      {searchEditor && <SearchPanel>{searchEditor}</SearchPanel>}

      {open && <OfferPanel
          key={open.offer.id}
          item={open}
          years={years}
          onClose={closeOffer}
          loadDescription={demo ? (id) => fetch(`/api/demo/description?id=${id}`).then((r) => r.json()).then((d: { description?: string }) => d.description ?? "") : undefined}
          {...handlers(open)}
        />}

      {askApplied && applying && (
        <div className="fixed bottom-24 left-1/2 md:bottom-6 z-50 w-[min(92vw,460px)] -translate-x-1/2 animate-rise rounded-2xl border border-line bg-surface p-5 shadow-2xl" role="dialog" aria-label="As-tu postulé ?">
          <p className="font-display text-lg font-bold">Tu as postulé chez {applying.offer.company.name} ?</p>
          <p className="mt-1 text-sm text-muted">{applying.offer.title}</p>
          <div className="mt-4 flex gap-2">
            <button type="button" onClick={confirmApplied} className="flex-1 rounded-xl bg-button px-4 py-2.5 text-sm font-semibold text-button-ink">
              Oui, je le note
            </button>
            <button type="button" onClick={() => { setAskApplied(false); setApplying(null); }} className="rounded-xl border border-line px-4 py-2.5 text-sm font-medium text-muted">
              Pas encore
            </button>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-24 left-1/2 md:bottom-6 z-50 -translate-x-1/2 animate-rise rounded-2xl bg-button px-5 py-3 text-[15px] font-medium text-button-ink shadow-xl" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}

// Why an offer is out of the selection, as a short label the person recognises at a glance.
const ASIDE_KINDS: [RegExp, string, string][] = [
  [/annonce incompl/i, "Annonce illisible", "border border-dashed border-line text-muted"],
  [/type de contrat|stage ou alternance/i, "Contrat", "bg-peach-soft text-peach-ink"],
  [/exp[ée]rience|trop senior/i, "Expérience", "bg-violet-soft text-violet-ink"],
  [/zone|lieu/i, "Lieu", "bg-sky-soft text-sky-ink"],
  [/intitul[ée] ne correspond|ressemble à ton métier/i, "Métier éloigné", "bg-pill-solid text-ink"],
  [/une formation, pas une offre/i, "Formation", "bg-pill-solid text-ink"],
  [/secteur|entreprises que tu [ée]vites/i, "Secteur", "bg-mint-soft text-mint-ink"],
];
function asideKind(i: FeedItem): { label: string; tone: string; reason: string } {
  if (i.dismissed) return { label: "Ton choix", tone: "bg-pill-solid text-ink", reason: "Tu l'as marquée « Pas pour moi »." };
  if (i.level !== "ecartee") return { label: "Lieu", tone: "bg-sky-soft text-sky-ink", reason: "Hors de ta zone, et pas assez exceptionnelle pour être montrée à part." };
  const reason = i.excluded_reason ?? "Ne correspond pas à ta recherche.";
  const kind = ASIDE_KINDS.find(([re]) => re.test(reason));
  return kind ? { label: kind[1], tone: kind[2], reason } : { label: "Contenu du poste", tone: "bg-warn-soft text-warn", reason };
}

function SetAside({ items, loading, more, searching, onMore, onOpen }: { items: FeedItem[]; loading: boolean; more: boolean; searching: boolean; onMore: () => void; onOpen: (id: string) => void }) {
  if (items.length === 0)
    return (
      <p className="rounded-2xl border border-line bg-surface p-6 text-muted">
        {loading ? "Chargement des offres écartées…" : searching ? "Aucune offre écartée ne correspond à ta recherche." : "Aucune offre écartée pour l'instant."}
      </p>
    );
  return (
    <div>
      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((i) => {
          const kind = asideKind(i);
          const place = placeLabel(i.offer.places, i.offer.location_raw);
          return (
            <li key={i.offer.id}>
              <button type="button" onClick={() => onOpen(i.offer.id)} className="flex h-full w-full flex-col gap-3 rounded-[20px] bg-surface p-5 text-left shadow-card hover:outline-2 hover:outline-brand">
                <span className="flex items-center gap-3">
                  <CompanyLogo name={i.offer.company.name} domain={i.offer.company.domain} brand={i.offer.company.brand} size={36} />
                  <span className="min-w-0">
                    <span className="block truncate text-[15px] font-semibold">{i.offer.title}</span>
                    <span className="block truncate text-[13px] text-muted">
                      {i.offer.company.name}
                      {place ? ` · ${place}` : ""}
                    </span>
                  </span>
                </span>
                <span className="flex items-start gap-2 text-[13.5px] leading-snug">
                  <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${kind.tone}`}>{kind.label}</span>
                  <span className="line-clamp-2 text-muted">{kind.reason}</span>
                </span>
                {/* Set aside for experience: the sentence that says so, to judge for oneself. */}
                {kind.label === "Expérience" && i.offer.experience_quote && <span className="line-clamp-2 text-[13.5px] leading-snug">« {i.offer.experience_quote} »</span>}
              </button>
            </li>
          );
        })}
      </ul>
      {more && (
        <button type="button" onClick={onMore} disabled={loading} className="btn-soft mt-4 disabled:opacity-50">
          {loading ? "Chargement…" : "Afficher plus"}
        </button>
      )}
    </div>
  );
}
