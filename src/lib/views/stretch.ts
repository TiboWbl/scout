import type { SupabaseClient } from "@supabase/supabase-js";
import { Criteria, CvSummary } from "@/lib/domain/criteria";
import { companyLabel } from "@/lib/format";
import { isStaleOffer, SCORE_SELECT, stretchHint, withoutEngineCopies, type FeedItem } from "@/lib/domain/feed";
import { isEnglishPosting, missingLanguage } from "@/lib/domain/languages";
import { gapReason, WORDED_REASON } from "@/lib/scoring/prefilter";
import { namesRole } from "@/lib/scoring/relevance";
import { roleFamily, ruleContext, ruleJudgement, type StoredFacts } from "@/lib/scoring/rules";

// At most this many offers behind "Postes plus expérimentés", newest first.
const STRETCH_MAX = 150;

// "Postes plus expérimentés": offers whose title names a role the person seeks, set aside for experience
// alone (3 years more at most, experience described, missions read as senior). Loaded only when asked:
// thousands of offers are looked through, which Offres must not wait for. The same loader serves a
// signed-in person (their own client, RLS) and the demo (service role, the persona's id).
// Each one goes again through the sort's rules with experience left out: the rest of the search still
// holds (the precise role sought, sectors and companies avoided, prerequisites, languages).
export async function loadStretch(db: SupabaseClient, userId: string): Promise<FeedItem[]> {
  const { data: profile } = await db.from("profiles").select("criteria, criteria_version, cv_summary").eq("id", userId).single();
  const criteria = Criteria.parse(profile?.criteria ?? {});
  const version: number = profile?.criteria_version ?? 0;
  const years = criteria.experienceYears ?? null;
  if (years === null) return [];
  const cvParsed = profile?.cv_summary ? CvSummary.safeParse(profile.cv_summary) : null;
  const cv = cvParsed?.success ? cvParsed.data : null;
  const fold = (v: string) => v.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
  const gaps = [1, 2, 3].map((n) => gapReason(years + n, years));

  // First the titles only (light), then the full rows of those kept.
  const light = () => db.from("offer_scores").select("offer_id, excluded_reason, offer:offers!inner(title, archived_at, company_id)").eq("user_id", userId).eq("criteria_version", version).eq("level", "ecartee").eq("out_of_zone", false);
  const [byGap, bySenior, actions, appliedRows] = await Promise.all([
    light().in("excluded_reason", [...gaps, WORDED_REASON]).limit(5000),
    light().like("excluded_reason", "Missions de niveau senior%").limit(2000),
    db.from("user_offers").select("offer_id, dismissed").eq("user_id", userId).eq("dismissed", true),
    db.from("applications").select("offer_id").eq("user_id", userId).not("offer_id", "is", null),
  ]);
  const skip = new Set([...(actions.data ?? []), ...(appliedRows.data ?? [])].map((a) => a.offer_id as string));
  type Light = { offer_id: string; excluded_reason: string | null; offer: { title: string; archived_at: string | null; company_id: string | null } | null };
  const named = ([...(byGap.data ?? []), ...(bySenior.data ?? [])] as unknown as Light[]).filter(
    (r) => r.offer && !r.offer.archived_at && !skip.has(r.offer_id) && stretchHint(r.excluded_reason, years) && namesRole(r.offer.title, "", criteria),
  );
  if (named.length === 0) return [];

  // The rules, experience left out: only the offers they keep.
  const facts = new Map<string, StoredFacts>();
  const texts = new Map<string, string>();
  for (let i = 0; i < named.length; i += 100) {
    const slice = named.slice(i, i + 100).map((r) => r.offer_id);
    const [f, d] = await Promise.all([
      db.from("offer_facts").select("offer_id, job, family, level, years, beginners, musts, sector").in("offer_id", slice),
      db.from("offers").select("id, description").in("id", slice),
    ]);
    for (const r of f.data ?? []) facts.set(r.offer_id as string, r as unknown as StoredFacts);
    for (const r of d.data ?? []) texts.set(r.id as string, (r.description as string | null) ?? "");
  }
  // Most of these offers were never read (set aside before the reading): the company's sector comes from
  // another of its offers that was, so a sector avoided stays avoided. Unknown, it counts as "autre", as
  // in the sort itself.
  const unreadCompanies = [...new Set(named.filter((r) => !facts.has(r.offer_id)).map((r) => r.offer!.company_id).filter((c): c is string => Boolean(c)))];
  const sectorOfCompany = new Map<string, string>();
  for (let i = 0; i < unreadCompanies.length; i += 100) {
    const { data } = await db.from("offers").select("company_id, offer_facts!inner(sector)").in("company_id", unreadCompanies.slice(i, i + 100)).not("offer_facts.sector", "is", null).limit(1000);
    for (const r of (data ?? []) as unknown as { company_id: string; offer_facts: { sector: string } | { sector: string }[] }[]) {
      const sector = Array.isArray(r.offer_facts) ? r.offer_facts[0]?.sector : r.offer_facts?.sector;
      if (sector && !sectorOfCompany.has(r.company_id)) sectorOfCompany.set(r.company_id, sector);
    }
  }
  const factsOf = (r: Light): StoredFacts =>
    facts.get(r.offer_id) ?? ({ job: r.offer!.title, family: null, level: null, years: null, beginners: false, musts: [], sector: sectorOfCompany.get(r.offer!.company_id ?? "") ?? null });
  const spoken = [...criteria.languages, ...(cv?.languages ?? [])];
  const ctx = ruleContext(criteria, cv, null, roleFamily([...facts.values()], criteria));
  const ids = named
    .filter((r) => {
      const f = factsOf(r);
      const description = texts.get(r.offer_id) ?? "";
      if (missingLanguage(`${r.offer!.title}\n${description}`, spoken)) return false;
      if (criteria.englishWork === "non" && isEnglishPosting(description)) return false;
      return ruleJudgement({ title: r.offer!.title, experience_min_years: null, experience_level: null, description }, f, false, ctx).level !== "ecartee";
    })
    .map((r) => r.offer_id);
  if (ids.length === 0) return [];

  type Row = Omit<FeedItem, "offer" | "saved" | "dismissed"> & { offer: (FeedItem["offer"] & { archived_at: string | null }) | null };
  const rows: Row[] = [];
  // A few hundred ids at most per request, so the address stays short.
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await db.from("offer_scores").select(SCORE_SELECT).eq("user_id", userId).eq("criteria_version", version).in("offer_id", ids.slice(i, i + 200));
    rows.push(...((data ?? []) as unknown as Row[]));
  }
  const when = (r: Row) => r.offer!.published_at ?? r.offer!.first_seen_at;
  return withoutEngineCopies(
    rows
      .filter((r) => r.offer && !isStaleOffer(r.offer) && !criteria.companiesAvoid.some((c) => fold(c) && fold(r.offer!.company.name).includes(fold(c))))
      .sort((a, b) => when(b).localeCompare(when(a)))
      .slice(0, STRETCH_MAX)
      .map((r) => ({
        ...r,
        offer: { ...r.offer!, company: { ...r.offer!.company, name: companyLabel(r.offer!.company.name) } },
        why: "Ton métier.",
        watch: [stretchHint(r.excluded_reason, years)!],
        stretch: true,
        saved: false,
        dismissed: false,
      })),
  );
}
