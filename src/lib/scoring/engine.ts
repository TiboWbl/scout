import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CONTRACT_LABELS, Criteria, CvSummary } from "@/lib/domain/criteria";
import type { Place, Remote } from "@/lib/domain/offer";
import { chancesCap, gapLimit, gapReason, prefilter, STARTER_YEARS, WORDED_REASON } from "./prefilter";
import { completeOffers, isExcerptOnly } from "@/lib/collect/complete";

// Starting out (2 years or less), a crush is first a company that looks for this profile: the offer opens
// to it (junior, beginner, 0 to 2 years, junior-level missions). Otherwise Solide at best; missions of a
// confirmed level with no figure opening them to a junior, Tremplin at best, and said so.
const JUNIOR_TITLE = /\b(junior|jr|associate|graduate|entry[- ]level|d[ée]butant|jeune dipl[oô]m|alternan|stagiaire|stage|intern)\b/i;
export function forStarter(row: Record<string, unknown>, o: { years: number | null; stated: number | null; juniorSignal: boolean; seniority: string | null | undefined }): Record<string, unknown> {
  if (o.years === null || o.years > STARTER_YEARS || row.level === "ecartee") return row;
  const open = o.juniorSignal || o.seniority === "junior" || (o.stated !== null && o.stated - o.years <= 1);
  if (open) return row;
  if (o.stated === null && o.seniority === "confirme" && (row.level === "coeur" || row.level === "solide")) {
    const watch = ["Niveau confirmé estimé d'après les missions : un recruteur attend sans doute 3 à 5 ans d'expérience.", ...((row.watch as string[] | undefined) ?? [])].slice(0, 2);
    return { ...row, level: "tremplin", watch };
  }
  return row.level === "coeur" ? { ...row, level: "solide" } : row;
}
// One offer sorted by rules on its facts (lib/scoring/rules), then through the same guards as a model's
// verdict: years gap, senior missions, English, starters. No model call.
export function rulesRow(
  base: { user_id: string; criteria_version: number },
  offer: { id: string; title: string; contract: string; experience_min_years: number | null; experience_level: string | null; experience_quote?: string | null; company_id: string | null; description?: string | null; product?: string | null },
  facts: StoredFacts,
  o: { favorite: boolean; ctx: RuleContext; outOfZone: boolean; gap: number; inEnglish: boolean },
): Record<string, unknown> {
  const judged = ruleJudgement(offer, facts, o.favorite, o.ctx);
  const years = o.ctx.experienceYears;
  const row = forStarter(withEnglish(scoreRow(base, offer.id, o.outOfZone, o.gap, judged, years, offer.experience_min_years, null, offer.contract, o.ctx.criteria.contracts, offer.company_id), o.inEnglish), {
    years,
    // Years written, even as a wish, say more than an estimate.
    stated: offer.experience_min_years ?? judged.experience_years ?? wishedYears(offer),
    juniorSignal: juniorSignal(offer.title, offer.experience_level),
    seniority: judged.seniority,
  });
  return { ...row, scored_by: "rules" };
}

// The level the card shows ("Niveau confirmé (estimé)") is the offer's estimate, kept from its first
// reading: the sort uses the same one, so a card never says "confirmé" on a crush a later reading
// thought junior.
export function sameEstimate(judged: Judgement, kept: string | null | undefined): Judgement {
  return kept === "junior" || kept === "confirme" || kept === "senior" ? { ...judged, seniority: kept } : judged;
}
export const juniorSignal = (title: string, experienceLevel: string | null | undefined) => experienceLevel === "junior" || JUNIOR_TITLE.test(title);

export const ENGLISH_REASON = "Annonce en anglais : le poste se passe sans doute en anglais, et tu préfères travailler en français.";
// A posting in English for someone who works in English only a little: never a crush, and said so.
export function withEnglish(row: Record<string, unknown>, english: boolean): Record<string, unknown> {
  if (!english || row.level === "ecartee") return row;
  const watch = ["Annonce en anglais : une partie du travail se fera sans doute en anglais.", ...((row.watch as string[] | undefined) ?? [])].slice(0, 2);
  return { ...row, level: row.level === "coeur" ? "solide" : row.level, watch };
}

export const languageReason = (l: { language: string; quote: string }) => `L'offre demande de parler ${l.language} : « ${l.quote} ». Si tu le parles, ajoute-le à ta recherche.`;
const TITLE_REASON = "L'intitulé ne correspond à aucun de tes métiers ni de tes passerelles.";
// When the title rule last changed: exclusions by title given before are read again.
const TITLE_RULES_AT = "2026-11-04T17:49:00Z";
// Same thing for the seniority read in a title or in the words of the text.
const SENIORITY_RULES_AT = "2026-12-22T17:03:00Z";
// When the sort's rules (lib/scoring/rules) last changed: verdicts given before are given again, rules
// being instant and free. Without it, a fixed rule only reached offers sorted after the fix ("Médecin du
// travail" kept as a way in at a favourite company). Move it forward with every change of the rules.
export const SORT_RULES_AT = "2026-12-22T17:13:00Z";
export const INVENTED_REASON = "L'intitulé ressemble à ton métier, mais l'offre décrit un autre métier.";
export const EXCERPT_REASON = "Annonce incomplète : Scout n'a pu en lire qu'un extrait, il ne juge pas une offre sans l'avoir lue en entier.";
import { precisePlaces } from "@/lib/domain/geo";
import { MIN_INTERVAL_MS } from "@/lib/llm";
import { detectContract, wishedYears } from "@/lib/domain/signals";
import { isEnglishPosting, missingLanguage, requiresNativeEnglish, speaksNativeEnglish } from "@/lib/domain/languages";
import { inventedRoleWords, isTraining, titleRelevance } from "./relevance";
import { roleFamily, ruleContext, ruleJudgement, type RuleContext, type StoredFacts } from "./rules";
import { judgeBatch, type Feedback, type JudgeInput, type Judgement } from "./judge";

// Six offers per request: shorter answers, finished in time, none skipped by the model.
const BATCH_SIZE = 6;
// A batch of 6 takes ~20 s on the free model; with 2.1 s between starts, ~10 start in one call.
const BATCH_DURATION_MS = 25_000;
// On the site (a serverless call of under a minute) at most 12 batches; the scheduled job, with a longer
// budget, keeps as many in flight as the rate limit allows.
const MAX_BATCHES_PER_CALL = 12;
// A role sought (even half named) or a full bridge: half a bridge ("FP&A Analyst" for "Product Analyst") is not enough.
const MIN_TITLE_RELEVANCE = 5;
// Offers of favourite companies skip the title pre-sort, judged after the closest titles.
const FAVORITE_RELEVANCE = 1;
// Leaves the serverless call before its 60 s limit; a longer budget (scheduled job) moves it.
const HARD_STOP_MARGIN_MS = 7_000;
const PAGE = 1000;

type LightOffer = {
  id: string;
  title: string;
  location_raw: string | null;
  places: Place[];
  remote: Remote;
  remote_scope: string[];
  contract: string;
  experience_min_years: number | null;
  experience_level: "junior" | "experienced" | null;
  company_id: string;
  has_description: boolean;
  company: { name: string } | null;
};

// Bumped whenever the prompt or the level rules change: older judgements are then redone.
const JUDGE_RULES = 10;

// Everything the model's judgement depends on. A profile change outside it (zone, openness, out-of-zone
// setting) keeps the judgements: only the gates run again, in a second.
export function judgeKeyOf(criteria: Criteria, cv: CvSummary | null, experienceYears: number | null, favorites: string[]) {
  const c = criteria;
  const basis = [JUDGE_RULES, c.targetRoles, c.titleVariants, c.bridgeRoles, c.sectorsPriority, c.sectorsOk, c.sectorsAvoid, c.otherSectors, c.contracts, c.languages, c.dealBreakers, experienceYears, [...favorites].sort(), cv];
  return createHash("sha1").update(JSON.stringify(basis)).digest("hex").slice(0, 16);
}

export type ScoringProgress = { scoredNow: number; remaining: number; total: number };

async function pages<T>(fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await fetchPage(from, from + PAGE - 1);
    if (error) throw error;
    out.push(...(data ?? []));
    if (!data || data.length < PAGE) return out;
  }
}

// Runs as the signed-in user: reads shared offers, writes only this user's scores (RLS).
// `service` (service role) lets the engine complete search-engine excerpts before judging them.
export async function runScoring(db: SupabaseClient, userId: string, budgetMs = 45_000, service: SupabaseClient | null = null): Promise<ScoringProgress> {
  const startedAt = Date.now();
  const { data: profile, error } = await db.from("profiles").select("criteria, criteria_version, cv_summary").eq("id", userId).single();
  if (error || !profile) throw error ?? new Error("profile not found");
  const criteria = Criteria.parse(profile.criteria);
  const cvParsed = profile.cv_summary ? CvSummary.safeParse(profile.cv_summary) : null;
  const cv = cvParsed?.success ? cvParsed.data : null;
  const version: number = profile.criteria_version;
  const experienceYears = criteria.experienceYears ?? cv?.experienceYears ?? null;

  // Two versions at most: the current one and the one before, whose judgements a new version reuses. The
  // older ones go now, not only once a sort is finished: an unfinished sort kept them, version after
  // version, until the search for what is left to sort ran out of time.
  if (version > 1) await db.from("offer_scores").delete().eq("user_id", userId).lt("criteria_version", version - 1);
  // Only what is left to sort travels: reading the whole stock at each call cost gigabytes a month.
  type Unsorted = Omit<LightOffer, "company"> & { company_name: string | null };
  const light = (o: Unsorted): LightOffer => ({ ...o, places: precisePlaces(o.places, o.location_raw), company: { name: o.company_name ?? "" } });
  const unscored = (await pages<Unsorted>((f, t) => db.rpc("unscored_offers", { p_user: userId, p_version: version }).range(f, t) as unknown as PromiseLike<{ data: Unsorted[] | null; error: unknown }>)).map(light);
  // V.I.E. judged under earlier rules (read as "level V", a title far from the role, another job judged
  // without the person's education) are read again for someone who seeks one.
  if (criteria.contracts.includes("vie")) {
    const { data: stale } = await db
      .from("offer_scores")
      .select("offer_id, offer:offers!inner(contract)")
      .eq("user_id", userId)
      .eq("criteria_version", version)
      .eq("offer.contract", "vie")
      // Verdicts given before the fix only: a V.I.E. judged again keeps its new verdict.
      .lt("created_at", "2026-10-30T09:44:00Z");
    const ids = (stale ?? []).map((r) => r.offer_id as string);
    if (ids.length) {
      const { data } = await db.from("offers").select("id, title, location_raw, places, remote, remote_scope, contract, experience_min_years, experience_level, company_id, has_description, company:companies(name)").is("archived_at", null).in("id", ids);
      unscored.push(...((data ?? []) as unknown as LightOffer[]));
    }
  }
  // Offers set aside by the title under an earlier rule (a title qualified by hand, "Customer Success
  // Manager - Produits SaaS", named nothing) are gated again: deterministic, so cheap.
  {
    const { data: stale } = await db
      .from("offer_scores")
      .select("offer_id")
      .eq("user_id", userId)
      .eq("criteria_version", version)
      .eq("scored_by", "prefilter")
      .or(`and(excluded_reason.eq."${TITLE_REASON}",created_at.lt.${TITLE_RULES_AT}),and(excluded_reason.like."Intitulé trop senior*",created_at.lt.${SENIORITY_RULES_AT}),and(excluded_reason.eq."${WORDED_REASON}",created_at.lt.${SENIORITY_RULES_AT})`)
      .limit(3000);
    // Set aside for its contract, which a later collection read better: the contract is now one sought.
    const { data: corrected } =
      criteria.contracts.length > 0
        ? await db
            .from("offer_scores")
            .select("offer_id, offer:offers!inner(contract)")
            .eq("user_id", userId)
            .eq("criteria_version", version)
            .eq("scored_by", "prefilter")
            .like("excluded_reason", "%un type de contrat que tu n'as pas retenu.")
            .in("offer.contract", criteria.contracts)
            .limit(1000)
        : { data: [] };
    const queued = new Set(unscored.map((o) => o.id));
    const ids = [...(stale ?? []), ...(corrected ?? [])].map((r) => r.offer_id as string).filter((id) => !queued.has(id));
    for (let i = 0; i < ids.length; i += 300) {
      const { data } = await db.from("offers").select("id, title, location_raw, places, remote, remote_scope, contract, experience_min_years, experience_level, company_id, has_description, company:companies(name)").is("archived_at", null).in("id", ids.slice(i, i + 300));
      unscored.push(...((data ?? []) as unknown as LightOffer[]));
    }
  }
  // Verdicts given by rules older than the current ones are given again (rules mode only: a model's
  // verdict costs a call). Each pass dates its rows, so this runs once per change of the rules.
  if (process.env.SORT_MODE !== "llm") {
    const { data: stale } = await db
      .from("offer_scores")
      .select("offer_id")
      .eq("user_id", userId)
      .eq("criteria_version", version)
      .eq("scored_by", "rules")
      .lt("created_at", SORT_RULES_AT)
      .limit(3000);
    const queued = new Set(unscored.map((o) => o.id));
    const ids = (stale ?? []).map((r) => r.offer_id as string).filter((id) => !queued.has(id));
    for (let i = 0; i < ids.length; i += 300) {
      const { data } = await db.from("offers").select("id, title, location_raw, places, remote, remote_scope, contract, experience_min_years, experience_level, company_id, has_description, company:companies(name)").is("archived_at", null).in("id", ids.slice(i, i + 300));
      unscored.push(...((data ?? []) as unknown as LightOffer[]));
    }
  }
  // Starting out: crushes and solid offers already sorted follow the offer's kept estimate too (a later
  // reading may have thought the missions junior). Rules only, no model call.
  if (experienceYears !== null && experienceYears <= STARTER_YEARS) {
    const { data: top } = await db
      .from("offer_scores")
      .select("offer_id, level, watch, offer:offers!inner(title, experience_min_years, experience_level, experience_quote, seniority_estimate)")
      .eq("user_id", userId)
      .eq("criteria_version", version)
      .in("level", ["coeur", "solide"]);
    for (const r of top ?? []) {
      const o = r.offer as unknown as { title: string; experience_min_years: number | null; experience_level: string | null; experience_quote: string | null; seniority_estimate: string | null };
      const next = forStarter({ level: r.level, watch: r.watch }, { years: experienceYears, stated: o.experience_min_years ?? wishedYears(o), juniorSignal: juniorSignal(o.title, o.experience_level), seniority: o.seniority_estimate });
      if (next.level !== r.level) await db.from("offer_scores").update({ level: next.level, watch: next.watch }).eq("user_id", userId).eq("criteria_version", version).eq("offer_id", r.offer_id);
    }
  }
  const { count: stock } = await db.from("offers").select("id", { count: "estimated", head: true }).is("archived_at", null);
  const total = stock ?? unscored.length;
  // All sorted: the rows of older versions are no longer needed.
  if (unscored.length === 0) {
    await db.from("offer_scores").delete().eq("user_id", userId).lt("criteria_version", version);
    return { scoredNow: 0, remaining: 0, total };
  }

  // When a verdict is given (an upsert keeps the first date otherwise).
  const now = new Date().toISOString();
  const base = { user_id: userId, criteria_version: version, created_at: now };
  const gateRows: Record<string, unknown>[] = [];
  const { data: favoriteRows } = await db.from("favorite_companies").select("company_id, company:companies(name)").eq("user_id", userId);
  const favoriteIds = new Set((favoriteRows ?? []).map((f) => f.company_id as string));
  const favoriteNames = (favoriteRows ?? []).map((f) => (f.company as unknown as { name: string } | null)?.name).filter((n): n is string => Boolean(n));
  const judgeKey = judgeKeyOf(criteria, cv, experienceYears, favoriteNames);
  const passed: { offer: LightOffer; outOfZone: boolean; gap: number }[] = [];
  for (const offer of unscored) {
    const gate = prefilter({ ...offer, companyName: offer.company?.name ?? "" }, criteria, experienceYears);
    if (gate.pass) passed.push({ offer, outOfZone: gate.outOfZone, gap: gate.experienceGap });
    else gateRows.push({ ...base, offer_id: offer.id, level: "ecartee", excluded_reason: gate.reason, scored_by: "prefilter" });
  }

  // Only offers whose title is close to a role sought or a bridge reach the LLM; the others are
  // set aside with that reason, still visible under "Écartées".
  const candidates: { offer: LightOffer; outOfZone: boolean; gap: number; rel: number; titleMatch: boolean }[] = [];
  for (const p of passed) {
    const rel = titleRelevance(p.offer.title, criteria);
    // A favourite company's offers are always read: a good role there may carry an unexpected title.
    // A V.I.E. sought is read whatever its title: they are few, and a nearby role (Project Manager for a
    // Product Manager) is often the way in.
    const vieSought = p.offer.contract === "vie" && criteria.contracts.includes("vie");
    if (rel >= MIN_TITLE_RELEVANCE || vieSought || (favoriteIds.has(p.offer.company_id) && p.offer.has_description)) candidates.push({ ...p, rel: Math.max(rel, FAVORITE_RELEVANCE), titleMatch: rel >= MIN_TITLE_RELEVANCE });
    else
      gateRows.push({
        ...base,
        offer_id: p.offer.id,
        level: "ecartee",
        excluded_reason: TITLE_REASON,
        scored_by: "prefilter",
      });
  }
  // The sort is rules on facts read once per offer (SORT_MODE=llm brings back the per-person model reading).
  const rulesMode = process.env.SORT_MODE !== "llm";
  // Judgements made under the same key (an earlier version differing only by zone or openness) are reused.
  const reused: Record<string, unknown>[] = [];
  // (Rules are instant: never a copy of an earlier model verdict.)
  for (let i = 0; !rulesMode && i < candidates.length; i += 200) {
    const chunk = candidates.slice(i, i + 200);
    const { data: previous } = await db
      .from("offer_scores")
      .select("*")
      .eq("user_id", userId)
      .eq("judge_key", judgeKey)
      .lt("criteria_version", version)
      .in("offer_id", chunk.map((c) => c.offer.id));
    const latest = new Map<string, Record<string, unknown>>();
    for (const row of previous ?? []) if (!latest.has(row.offer_id) || (latest.get(row.offer_id)!.criteria_version as number) < row.criteria_version) latest.set(row.offer_id, row);
    for (const c of chunk) {
      const row = latest.get(c.offer.id);
      if (!row) continue;
      const { created_at: _created, ...rest } = row;
      void _created;
      reused.push({ ...rest, criteria_version: version, out_of_zone: c.outOfZone });
    }
  }
  if (reused.length > 0) {
    const ids = new Set(reused.map((r) => r.offer_id));
    for (let i = candidates.length - 1; i >= 0; i--) if (ids.has(candidates[i].offer.id)) candidates.splice(i, 1);
  }
  // Written apart: rows of one write must share their columns, or the missing ones become null.
  for (const rows of [gateRows, reused]) {
    for (let i = 0; i < rows.length; i += 500) {
      const { error: e } = await db.from("offer_scores").upsert(rows.slice(i, i + 500));
      if (e) throw e;
    }
  }
  const quickRows = gateRows.length + reused.length;
  // The gates take a second: report them at once so progress moves before the slower LLM part.
  if (quickRows > 0) return { scoredNow: quickRows, remaining: candidates.length, total };

  candidates.sort((a, b) => b.rel - a.rel);
  const feedback = await loadFeedback(db, userId);
  const descriptions = new Map<string, string>();
  const maxBatches = budgetMs > 60_000 ? Math.floor((budgetMs - BATCH_DURATION_MS) / MIN_INTERVAL_MS) : MAX_BATCHES_PER_CALL;
  const toLoad = (rulesMode ? candidates : candidates.slice(0, maxBatches * BATCH_SIZE)).map((c) => c.offer.id);
  // Read the full posting behind search-engine excerpts first: judging 500 characters misleads. (In rules
  // mode, the reading of facts did it already.)
  if (service && !rulesMode) await completeOffers(service, toLoad);
  const fresh = new Map<string, { description: string | null; experience_min_years: number | null; experience_level: LightOffer["experience_level"]; experience_quote: string | null; contract: string; archived_at: string | null; sources: string[]; seniority_estimate: string | null; company: { product: string | null } | null }>();
  for (let i = 0; i < toLoad.length; i += 100) {
    const { data } = await db.from("offers").select("id, description, experience_min_years, experience_level, experience_quote, contract, archived_at, sources, seniority_estimate, company:companies(product)").in("id", toLoad.slice(i, i + 100));
    for (const d of data ?? []) fresh.set(d.id, d as unknown as NonNullable<ReturnType<typeof fresh.get>>);
  }
  const spoken = [...criteria.languages, ...(cv?.languages ?? [])];
  const inEnglish = new Set<string>();
  // Completed offers may now ask for more experience, or be gone: the gates are applied again.
  const regated: Record<string, unknown>[] = [];
  for (let i = candidates.length - 1; i >= 0; i--) {
    const c = candidates[i];
    const f = fresh.get(c.offer.id);
    if (!f) continue;
    if (f.archived_at) {
      candidates.splice(i, 1);
      continue;
    }
    c.offer = { ...c.offer, experience_min_years: f.experience_min_years, experience_level: f.experience_level, contract: f.contract };
    const gate = prefilter({ ...c.offer, companyName: c.offer.company?.name ?? "" }, criteria, experienceYears);
    if (!gate.pass) {
      regated.push({ ...base, offer_id: c.offer.id, level: "ecartee", excluded_reason: gate.reason, scored_by: "prefilter" });
      candidates.splice(i, 1);
      continue;
    }
    // Only an excerpt could be read (the engine's link is blocked or gone): Scout never judges an offer
    // it has not read in full. It stays visible under "Écartées", with that reason.
    if (isExcerptOnly({ description: f.description, sources: f.sources })) {
      regated.push({ ...base, offer_id: c.offer.id, level: "ecartee", excluded_reason: EXCERPT_REASON, scored_by: "prefilter" });
      candidates.splice(i, 1);
      continue;
    }
    // The contract the source did not give, read in the posting ("Mission freelance de 6 mois").
    if (c.offer.contract === "unknown" && criteria.contracts.length > 0) {
      const found = detectContract(c.offer.title, null, f.description ?? "");
      if (found !== "unknown" && !criteria.contracts.includes(found)) {
        regated.push({ ...base, offer_id: c.offer.id, level: "ecartee", excluded_reason: `${CONTRACT_LABELS[found as keyof typeof CONTRACT_LABELS] ?? found}, un type de contrat que tu n'as pas retenu.`, scored_by: "prefilter" });
        candidates.splice(i, 1);
        continue;
      }
    }
    // A training course or school programme is not a job offer.
    if (isTraining(c.offer.title)) {
      regated.push({ ...base, offer_id: c.offer.id, level: "ecartee", excluded_reason: "Une formation, pas une offre d'emploi.", scored_by: "prefilter" });
      candidates.splice(i, 1);
      continue;
    }
    // A language the offer requires and the person does not speak (from their search or CV), with the
    // offer's own sentence as proof. French and English are never set aside this way.
    const text = `${c.offer.title}\n${f.description ?? ""}`;
    // English at a native level, or a posting in English for someone who would rather not work in it.
    if (requiresNativeEnglish(text) && !speaksNativeEnglish(spoken)) {
      regated.push({ ...base, offer_id: c.offer.id, level: "ecartee", excluded_reason: "L'offre demande un anglais natif ou bilingue, au-delà du niveau de ton profil.", scored_by: "prefilter" });
      candidates.splice(i, 1);
      continue;
    }
    if (criteria.englishWork === "non" && isEnglishPosting(f.description ?? "")) {
      regated.push({ ...base, offer_id: c.offer.id, level: "ecartee", excluded_reason: ENGLISH_REASON, scored_by: "prefilter" });
      candidates.splice(i, 1);
      continue;
    }
    if (criteria.englishWork === "un_peu" && isEnglishPosting(f.description ?? "")) inEnglish.add(c.offer.id);
    const language = missingLanguage(text, spoken);
    if (language) {
      regated.push({ ...base, offer_id: c.offer.id, level: "ecartee", excluded_reason: languageReason(language), scored_by: "prefilter" });
      candidates.splice(i, 1);
      continue;
    }
    c.gap = gate.experienceGap;
    descriptions.set(c.offer.id, f.description ?? "");
  }
  if (regated.length > 0) {
    const { error: e } = await db.from("offer_scores").upsert(regated);
    if (e) throw e;
  }

  if (rulesMode) {
    // Each offer was read once for everyone (lib/scoring/facts): the person's sort is rules on those facts.
    // An offer not read yet (posted within the hour) waits for the next reading.
    const factsById = new Map<string, StoredFacts>();
    const ids = candidates.map((c) => c.offer.id);
    for (let i = 0; i < ids.length; i += 300) {
      const { data } = await db.from("offer_facts").select("offer_id, job, family, level, years, beginners, musts, sector").in("offer_id", ids.slice(i, i + 300));
      for (const r of data ?? []) factsById.set(r.offer_id as string, r as unknown as StoredFacts);
    }
    const unread = candidates.filter((c) => !factsById.has(c.offer.id)).length;
    for (let i = candidates.length - 1; i >= 0; i--) if (!factsById.has(candidates[i].offer.id)) candidates.splice(i, 1);
    const ctx = ruleContext(criteria, cv, experienceYears, roleFamily([...factsById.values()], criteria));
    const rows = candidates.map((c) => rulesRow(base, { ...c.offer, description: descriptions.get(c.offer.id) ?? null, experience_quote: fresh.get(c.offer.id)?.experience_quote ?? null, product: fresh.get(c.offer.id)?.company?.product ?? null }, factsById.get(c.offer.id)!, { favorite: favoriteIds.has(c.offer.company_id), ctx, outOfZone: c.outOfZone, gap: c.gap, inEnglish: inEnglish.has(c.offer.id) }));
    for (let i = 0; i < rows.length; i += 500) {
      const { error: e } = await db.from("offer_scores").upsert(rows.slice(i, i + 500));
      if (e) throw e;
    }
    // All that can be sorted is: older versions go, so no earlier selection lingers on screen.
    await db.from("offer_scores").delete().eq("user_id", userId).lt("criteria_version", version);
    return { scoredNow: quickRows + regated.length + rows.length, remaining: unread, total };
  }

  // Batches start every ~2 s (rate limit) and run side by side; none starts too late to finish
  // within the serverless time limit.
  let scoredNow = 0;
  let missed = 0;
  let finished = 0;
  const running: Promise<void>[] = [];
  while (candidates.length > 0 && running.length < maxBatches && Date.now() - startedAt < budgetMs - BATCH_DURATION_MS) {
    const batch = candidates.splice(0, BATCH_SIZE);
    const batchTitle = new Map(batch.map((c) => [c.offer.id, c.titleMatch]));
    const inputs: JudgeInput[] = batch.map(({ offer }) => ({
      id: offer.id,
      title: offer.title,
      company: offer.company?.name ?? "",
      location: offer.location_raw ?? "",
      contract: offer.contract,
      experienceRequired: offer.experience_min_years,
      experienceLevel: offer.experience_level,
      description: descriptions.get(offer.id) ?? "",
      favorite: favoriteIds.has(offer.company_id),
      titleMatch: batchTitle.get(offer.id),
    }));
    const job =
      judgeBatch(inputs, criteria, cv, experienceYears, favoriteNames, feedback).then(async (results) => {
        const rows = batch
          .filter(({ offer }) => results.has(offer.id))
          .map(({ offer, outOfZone, gap }) => {
            const judged = sameEstimate(results.get(offer.id)!, fresh.get(offer.id)?.seniority_estimate);
            const row = forStarter(withEnglish(scoreRow({ ...base, judge_key: judgeKey }, offer.id, outOfZone, gap, judged, experienceYears, offer.experience_min_years, service, offer.contract, criteria.contracts, offer.company_id), inEnglish.has(offer.id)), {
              years: experienceYears,
              stated: offer.experience_min_years ?? judged.experience_years,
              juniorSignal: juniorSignal(offer.title, offer.experience_level),
              seniority: judged.seniority,
            });
            // A reason built on a role word the offer never uses ("vidéo" for a bike mechanic) is an invention.
            const why = typeof row.why === "string" ? row.why : "";
            return row.level !== "ecartee" && inventedRoleWords(why, offer.title, descriptions.get(offer.id) ?? "", criteria).length > 0
              ? { ...row, level: "ecartee", excluded_reason: INVENTED_REASON }
              : row;
          });
        if (rows.length > 0) {
          const { error: e } = await db.from("offer_scores").upsert(rows);
          if (e) throw e;
        }
        scoredNow += rows.length;
        // Offers the model skipped stay unscored and are picked up again by the next call.
        missed += batch.length - rows.length;
      }).finally(() => finished++);
    // Handled at once: a batch refused while the next ones start (the model unavailable) would otherwise
    // be an unhandled rejection, and stop the whole process instead of being sorted again next call.
    job.catch(() => undefined);
    running.push(job);
    // Launch at the queue's pace, so the time check above reflects when the batch really starts.
    await new Promise((r) => setTimeout(r, MIN_INTERVAL_MS));
  }
  // Hard stop before the platform limit: unfinished batches are simply scored again next call.
  const all = Promise.allSettled(running);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const settled = await Promise.race([all, new Promise<null>((r) => (timer = setTimeout(() => r(null), Math.max(0, startedAt + Math.max(52_000, budgetMs + HARD_STOP_MARGIN_MS) - Date.now()))))]);
  // A pending timer would keep the scheduled job alive minutes after the work is done.
  clearTimeout(timer);
  const failures = settled ? settled.filter((r): r is PromiseRejectedResult => r.status === "rejected") : [];
  if (failures.length > 0 && scoredNow === 0) throw failures[0].reason;
  const unfinished = running.length - finished + failures.length;

  return { scoredNow, remaining: candidates.length + missed + unfinished * BATCH_SIZE, total };
}

// The person's own signals, newest first: kept or applied to (liked), set aside with a reason (disliked).
async function loadFeedback(db: SupabaseClient, userId: string): Promise<Feedback> {
  const [actions, applied] = await Promise.all([
    db.from("user_offers").select("saved, dismissed, dismiss_reason, offer:offers(title, company:companies(name))").eq("user_id", userId).order("updated_at", { ascending: false }).limit(40),
    db.from("applications").select("title, company").eq("user_id", userId).order("updated_at", { ascending: false }).limit(10),
  ]);
  type Row = { saved: boolean; dismissed: boolean; dismiss_reason: string | null; offer: { title: string; company: { name: string } | null } | null };
  const rows = (actions.data ?? []) as unknown as Row[];
  const label = (r: Row) => `${r.offer?.title} (${r.offer?.company?.name ?? "?"})`;
  return {
    liked: [...(applied.data ?? []).map((a) => `${a.title} (${a.company})`), ...rows.filter((r) => r.saved && r.offer).map(label)].slice(0, 10),
    disliked: rows.filter((r) => r.dismissed && r.offer).map((r) => `${label(r)} : ${r.dismiss_reason ?? "sans raison"}`).slice(0, 12),
  };
}

// The experience gate keeps its word whatever the model thought of the chances. When the model found
// the years asked (with a verified quote) and the detector had not, the gate applies with them, and the
// shared offer learns them for everyone.
export function scoreRow(
  base: { user_id: string; criteria_version: number; judge_key?: string },
  offerId: string,
  outOfZone: boolean,
  gap: number,
  judged: Judgement,
  experienceYears: number | null,
  knownYears: number | null,
  service: SupabaseClient | null,
  knownContract = "unknown",
  wanted: string[] = [],
  companyId: string | null = null,
): Record<string, unknown> {
  const { experience_years: found, contract_found: contract, company_product: product, skills, seniority, ...rest } = judged;
  // The level the missions describe, kept on the offer as an estimate (shown as such).
  if (service && seniority) service.from("offers").update({ seniority_estimate: seniority }).eq("id", offerId).is("seniority_estimate", null).then(() => undefined);
  // The posting's skills, read once for everyone.
  if (service && skills && skills.length) service.from("offers").update({ skills }).eq("id", offerId).is("skills", null).then(() => undefined);
  // The company learns what it does, once, for every offer and everyone.
  if (service && companyId && product) service.from("companies").update({ product }).eq("id", companyId).is("product", null).then(() => undefined);
  // Same for the contract: an internship found in the text never reaches a CDI-only search.
  if (knownContract === "unknown" && contract) {
    // Query builders only run when awaited or then-ed: started here, without delaying the score.
    if (service) service.from("offers").update({ contract }).eq("id", offerId).eq("contract", "unknown").then(() => undefined);
    if (wanted.length > 0 && !wanted.includes(contract))
      return { ...base, offer_id: offerId, out_of_zone: outOfZone, ...rest, level: "ecartee", excluded_reason: `${CONTRACT_LABELS[contract as keyof typeof CONTRACT_LABELS] ?? contract}, un type de contrat que tu n'as pas retenu.`, scored_by: "llm" };
  }
  let effectiveGap = gap;
  if (knownYears === null && found !== null) {
    if (service) service.from("offers").update({ experience_min_years: found }).eq("id", offerId).is("experience_min_years", null).then(() => undefined);
    if (experienceYears !== null) {
      effectiveGap = Math.max(gap, found - experienceYears);
      if (found - experienceYears >= gapLimit(experienceYears)) return { ...base, offer_id: offerId, out_of_zone: outOfZone, ...rest, level: "ecartee", excluded_reason: gapReason(found, experienceYears), scored_by: "llm" };
    }
  }
  // No years anywhere: the missions' level weighs as an estimate (confirmé ≈ 3 years, senior ≈ 5).
  if (knownYears === null && found === null && seniority && experienceYears !== null) effectiveGap = Math.max(effectiveGap, (seniority === "senior" ? 5 : seniority === "confirme" ? 3 : 0) - experienceYears);
  // Missions of a senior level (read by the model) are out of reach for someone starting out. Years written
  // within reach win over that estimate: "2 ans d'expérience" is what the employer asks, "senior" is a guess
  // that set aside dozens of good offers. The offer stays, Solide at best, and says so.
  const written = knownYears ?? found;
  const autonomous = seniority === "senior" && experienceYears !== null && experienceYears <= STARTER_YEARS;
  const withinReach = written !== null && experienceYears !== null && written - experienceYears < gapLimit(experienceYears);
  if (autonomous && !withinReach)
    return { ...base, offer_id: offerId, out_of_zone: outOfZone, ...rest, level: "ecartee", excluded_reason: "Missions de niveau senior (autonomie, encadrement, périmètre) : un recruteur les confie à un profil expérimenté.", scored_by: "llm" };
  // A crush is a match within reach: 2 years or more above the person's experience is Solide at best.
  let level = rest.level === "coeur" && (effectiveGap >= 2 || autonomous) ? "solide" : rest.level;
  // Two years more written in the offer: a stretch, worth a try, not a solid match.
  const statedYears = knownYears ?? found;
  let watch = autonomous && level !== "ecartee" ? ["Missions assez autonomes : mets en avant un projet que tu as mené de bout en bout.", ...rest.watch].slice(0, 2) : rest.watch;
  if (statedYears !== null && experienceYears !== null && statedYears - experienceYears >= 2) {
    if (level === "coeur" || level === "solide") level = "tremplin";
    watch = [`Demande ${statedYears} ans, toi ${experienceYears} : à tenter si tes missions s'en rapprochent.`, ...watch.filter((w) => !/ans d'expérience|expérience demandée/i.test(w))].slice(0, 2);
  }
  return { ...base, offer_id: offerId, out_of_zone: outOfZone, ...rest, watch, level, score_chances: Math.min(rest.score_chances, chancesCap(effectiveGap)), scored_by: "llm" };
}

// An offer the person added themselves: same gates and judgement, no title pre-sort, right away.
export async function scoreOffersNow(db: SupabaseClient, userId: string, offerIds: string[]) {
  const { data: profile, error } = await db.from("profiles").select("criteria, criteria_version, cv_summary").eq("id", userId).single();
  if (error || !profile) throw error ?? new Error("profile not found");
  const criteria = Criteria.parse(profile.criteria);
  const cvParsed = profile.cv_summary ? CvSummary.safeParse(profile.cv_summary) : null;
  const cv = cvParsed?.success ? cvParsed.data : null;
  const experienceYears = criteria.experienceYears ?? cv?.experienceYears ?? null;
  const base = { user_id: userId, criteria_version: profile.criteria_version as number };

  const { data: offers } = await db
    .from("offers")
    .select("id, title, location_raw, places, remote, remote_scope, contract, experience_min_years, experience_level, description, seniority_estimate, company_id, company:companies(name)")
    .in("id", offerIds);
  const rows: Record<string, unknown>[] = [];
  const toJudge: { offer: LightOffer & { description: string | null }; outOfZone: boolean; gap: number }[] = [];
  for (const offer of (offers ?? []) as unknown as (LightOffer & { description: string | null })[]) {
    const gate = prefilter({ ...offer, companyName: offer.company?.name ?? "" }, criteria, experienceYears);
    const spokenHere = [...criteria.languages, ...(cv?.languages ?? [])];
    const textHere = `${offer.title}\n${offer.description ?? ""}`;
    const language = gate.pass ? missingLanguage(textHere, spokenHere) : null;
    if (gate.pass && requiresNativeEnglish(textHere) && !speaksNativeEnglish(spokenHere)) rows.push({ ...base, offer_id: offer.id, level: "ecartee", excluded_reason: "L'offre demande un anglais natif ou bilingue, au-delà du niveau de ton profil.", scored_by: "prefilter" });
    else if (gate.pass && criteria.englishWork === "non" && isEnglishPosting(offer.description ?? "")) rows.push({ ...base, offer_id: offer.id, level: "ecartee", excluded_reason: ENGLISH_REASON, scored_by: "prefilter" });
    else if (language) rows.push({ ...base, offer_id: offer.id, level: "ecartee", excluded_reason: languageReason(language), scored_by: "prefilter" });
    else if (gate.pass) toJudge.push({ offer, outOfZone: gate.outOfZone, gap: gate.experienceGap });
    else rows.push({ ...base, offer_id: offer.id, level: "ecartee", excluded_reason: gate.reason, scored_by: "prefilter" });
  }
  if (toJudge.length > 0) {
    const { data: favs } = await db.from("favorite_companies").select("company_id, company:companies(name)").eq("user_id", userId);
    const favoriteNames = (favs ?? []).map((f) => (f.company as unknown as { name: string } | null)?.name).filter((n): n is string => Boolean(n));
    const favoriteIds = new Set((favs ?? []).map((f) => f.company_id as string));
    const results = await judgeBatch(
      toJudge.map(({ offer }) => ({
        id: offer.id,
        title: offer.title,
        company: offer.company?.name ?? "",
        location: offer.location_raw ?? "",
        contract: offer.contract,
        experienceRequired: offer.experience_min_years,
        experienceLevel: offer.experience_level,
        description: offer.description ?? "",
        favorite: favoriteIds.has(offer.company_id),
      })),
      criteria,
      cv,
      experienceYears,
      favoriteNames,
      await loadFeedback(db, userId),
    );
    for (const { offer, outOfZone, gap } of toJudge) {
      const read = results.get(offer.id);
      const judged = read && sameEstimate(read, (offer as { seniority_estimate?: string | null }).seniority_estimate);
      if (judged)
        rows.push(
          forStarter(withEnglish(scoreRow(base, offer.id, outOfZone, gap, judged, experienceYears, offer.experience_min_years, null, offer.contract, criteria.contracts), criteria.englishWork === "un_peu" && isEnglishPosting(offer.description ?? "")), {
            years: experienceYears,
            stated: offer.experience_min_years ?? judged.experience_years,
            juniorSignal: juniorSignal(offer.title, offer.experience_level),
            seniority: judged.seniority,
          }),
        );
    }
  }
  if (rows.length > 0) {
    const { error: e } = await db.from("offer_scores").upsert(rows);
    if (e) throw e;
  }
  return rows;
}

// A posting online for more than six months on the company's own page is almost always a standing
// listing (a pool of candidates), not a post to fill now: never a crush, and said so. Run after each
// sort, for every person. Needs the service role.
export const PERMANENT_DAYS = 180;
export async function capStandingPostings(db: SupabaseClient): Promise<number> {
  const before = new Date(Date.now() - PERMANENT_DAYS * 86_400_000).toISOString();
  const { data } = await db
    .from("offer_scores")
    .select("user_id, offer_id, criteria_version, watch, offer:offers!inner(published_at, archived_at)")
    .eq("level", "coeur")
    .is("offer.archived_at", null)
    .lt("offer.published_at", before)
    .limit(2000);
  let n = 0;
  for (const r of (data ?? []) as unknown as { user_id: string; offer_id: string; criteria_version: number; watch: string[] | null; offer: { published_at: string } }[]) {
    const months = Math.round((Date.now() - Date.parse(r.offer.published_at)) / (30 * 86_400_000));
    const note = `En ligne depuis ${months} mois : sans doute une annonce permanente. Postule si l'entreprise te plaît, sans trop compter dessus.`;
    const watch = [note, ...(r.watch ?? []).filter((w) => !/annonce permanente/.test(w))].slice(0, 2);
    await db.from("offer_scores").update({ level: "solide", watch }).eq("user_id", r.user_id).eq("offer_id", r.offer_id).eq("criteria_version", r.criteria_version);
    n++;
  }
  return n;
}
