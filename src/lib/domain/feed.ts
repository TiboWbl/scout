import type { Level, Place, Remote } from "./offer";
import { isStale } from "@/lib/format";

export type FeedOffer = {
  id: string;
  title: string;
  location_raw: string | null;
  places: Place[];
  remote: Remote;
  contract: string;
  experience_min_years: number | null;
  experience_max_years: number | null;
  experience_level: "junior" | "experienced" | null;
  // The posting's own sentence on experience, word for word.
  experience_quote?: string | null;
  salary_text: string | null;
  seniority_estimate: "junior" | "confirme" | "senior" | null;
  image_url: string | null;
  apply_url: string;
  published_at: string | null;
  first_seen_at: string;
  sources: string[];
  skills?: { name: string; kind: string }[] | null;
  repost_count?: number;
  reposted_at?: string | null;
  last_seen_at?: string;
  open_checked_at?: string | null;
  company: { id: string; name: string; domain: string | null; brand: string | null; accent_color: string | null; cover_url: string | null; product: string | null };
};

export type FeedItem = {
  offer: FeedOffer;
  // Kept from the person's previous search while the new one is being sorted.
  previous?: boolean;
  level: Level;
  out_of_zone: boolean;
  excluded_reason: string | null;
  missions: string[];
  salary: string | null;
  experience_asked: string | null;
  score_interet: number | null;
  score_chances: number | null;
  score_tremplin: number | null;
  why: string | null;
  watch: string[];
  scored_by: string;
  saved: boolean;
  dismissed: boolean;
  // Set aside only because it asks more experience than the person has, in their own job: shown when
  // they ask for "Postes plus expérimentés".
  stretch?: boolean;
};

const OFFER_FIELDS =
  "id, title, location_raw, places, remote, contract, experience_min_years, experience_max_years, experience_level, experience_quote, salary_text, seniority_estimate, image_url, apply_url, published_at, first_seen_at, sources, skills, repost_count, reposted_at, last_seen_at, open_checked_at, archived_at, company:companies(id, name, domain, brand, accent_color, cover_url, product)";

// One shape for every feed query, server-side for the selection and client-side for "Écartées".
export const SCORE_SELECT = `level, out_of_zone, excluded_reason, missions, salary, experience_asked, score_interet, score_chances, score_tremplin, why, watch, scored_by, offer:offers(${OFFER_FIELDS})`;

const ENGINES = new Set(["adzuna", "jooble", "careerjet", "france-travail"]);
// Read on the employer's own career page (its recruiting software), not relayed by a job site. Scraped
// pages ("site:") are left out: some of them are job sites or newspapers.
const CAREER_PAGE = /^(greenhouse|lever|ashby|smartrecruiters|workable|recruitee|teamtailor|personio|digitalrecruiters|welcomekit|workday|polymer):/;
export const fromCareerPage = (offer: Pick<FeedOffer, "sources">) => (offer.sources ?? []).some((s) => CAREER_PAGE.test(s));
// When Scout last saw the offer open: its employer's list for a career page, its own page for one relayed
// by a search engine (an engine's list keeps closed postings, so it proves nothing). Null when unknown.
export function seenOpenAt(offer: Pick<FeedOffer, "sources" | "last_seen_at" | "open_checked_at">): string | null {
  if (fromCareerPage(offer) || (offer.sources ?? []).some((s) => s.startsWith("site:"))) return offer.last_seen_at ?? null;
  return offer.open_checked_at ?? null;
}
// Beyond 60 days an offer is hidden by default, wherever it was read: a career page also keeps permanent
// postings (9 to 35 months old) with no position behind them. One click shows them. An offer the employer
// put online again counts from that day.
export function isStaleOffer(offer: Pick<FeedOffer, "published_at" | "first_seen_at" | "reposted_at">, now = Date.now()) {
  const dates = [offer.published_at ?? offer.first_seen_at, offer.reposted_at].filter((d): d is string => Boolean(d));
  return dates.every((d) => isStale(d, now));
}

// The same posting seen on a search engine and on the company's own page, under a slightly different
// title ("Product Manager H/F" and "Product Manager"): only the company's version is shown.
const titleWords = (title: string, company: string) => {
  const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const noise = new Set(["cdi", "cdd", "stage", "alternance", "paris", "france", "remote", "hybride", ...fold(company).split(/[^a-z0-9]+/)]);
  return new Set(fold(title).replace(/\((?:h|f|x|m|n|w|d)(?:\/(?:h|f|x|m|n|w|d))+\)|\b(?:h|f|x|m|n|w|d)(?:\/(?:h|f|x|m|n|w|d))+\b/g, " ").split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !noise.has(w)));
};
const foldName = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const sameTitle = (a: string, b: string) => foldName(a).replace(/\s+/g, " ").trim() === foldName(b).replace(/\s+/g, " ").trim();
const GENERIC_NAME = new Set(["group", "groupe", "france", "company", "services", "solutions", "consulting", "international", "holding", "technologies", "technology"]);
const nameWords = (s: string) => foldName(s).split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !GENERIC_NAME.has(w));
const shareName = (a: string, b: string) => nameWords(a).some((w) => nameWords(b).includes(w));
export function withoutEngineCopies<T extends { offer: Pick<FeedOffer, "title" | "sources" | "company"> }>(all: T[]): T[] {
  // Two engines may each rewrite the title of one posting ("Product Manager Junior", "Product Manager Junior,
  // Discovery & Impact"): the plainest is kept. Three shared words at least, so two real posts stay two.
  const engine = all.filter((i) => (i.offer.sources ?? []).every((s) => ENGINES.has(s))).map((i) => ({ i, words: titleWords(i.offer.title, i.offer.company.name) }));
  const doubles = new Set(engine.filter((b) => engine.some((a) => a.i !== b.i && a.i.offer.company.id === b.i.offer.company.id && a.words.size >= 3 && a.words.size < b.words.size && [...a.words].every((w) => b.words.has(w)))).map((b) => b.i));
  // One posting relayed twice under two spellings of one employer ("Renault Group", "Oyak-Renault - TR"):
  // the same title, word for word, and a shared name word, then it is one offer.
  for (const b of engine) if (engine.some((a) => a.i !== b.i && !doubles.has(a.i) && engine.indexOf(a) < engine.indexOf(b) && a.i.offer.company.id !== b.i.offer.company.id && sameTitle(a.i.offer.title, b.i.offer.title) && shareName(a.i.offer.company.name, b.i.offer.company.name))) doubles.add(b.i);
  const items = all.filter((i) => !doubles.has(i));
  const own = items.filter((i) => !(i.offer.sources ?? []).every((s) => ENGINES.has(s)));
  return items.filter((i) => {
    if (!(i.offer.sources ?? []).every((s) => ENGINES.has(s))) return true;
    const mine = titleWords(i.offer.title, i.offer.company.name);
    if (mine.size < 2) return true;
    return !own.some((o) => {
      if (o.offer.company.id !== i.offer.company.id) return false;
      const theirs = titleWords(o.offer.title, o.offer.company.name);
      const [small, big] = mine.size <= theirs.size ? [mine, theirs] : [theirs, mine];
      return small.size >= 2 && [...small].every((w) => big.has(w));
    });
  });
}

// "Nouveau": published (or, without a date, first seen) in the last 48 hours. One rule everywhere.
export function isNewOffer(offer: Pick<FeedOffer, "published_at" | "first_seen_at">, now = Date.now()) {
  return now - new Date(offer.published_at ?? offer.first_seen_at).getTime() < 48 * 3_600_000;
}

// The "Nouveau" pill, shared by the cards and Aujourd'hui.
export const NEW_PILL = "rounded-full bg-brand px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-button-ink";

export const LEVEL_ORDER: Record<Level, number> = { coeur: 0, solide: 1, tremplin: 2, ecartee: 3 };

// What a card says it is. A Tremplin is a way in from a nearby job; an offer of the person's own job kept
// lower because it asks more (confirmed missions, a prerequisite) is "À tenter", never a "Tremplin": for a
// junior, a confirmed position is not a springboard (retour du 17 décembre 2026). "Plus expérimenté":
// asked for on purpose, see `stretch`.
export type Kind = "coeur" | "solide" | "a_tenter" | "tremplin" | "plus" | "ecartee";
export const KIND_ORDER: Record<Kind, number> = { coeur: 0, solide: 1, a_tenter: 2, tremplin: 3, plus: 4, ecartee: 5 };
export const KIND_LABELS: Record<Kind, string> = { coeur: "Coup de cœur", solide: "Solide", a_tenter: "À tenter", tremplin: "Tremplin", plus: "Plus expérimenté", ecartee: "Écartée" };
export function kindOf(i: Pick<FeedItem, "level" | "why" | "stretch">): Kind {
  if (i.stretch) return "plus";
  if (i.level === "tremplin" && /^Ton métier/.test(i.why ?? "")) return "a_tenter";
  return i.level;
}

// An offer of one's own job set aside for experience alone, near enough to be worth showing on request:
// a gap of 3 years at most, experience only described, or missions read as senior. Its few words for the
// card, or null. Senior titles stay out ("Lead", "Head of": another stage of a career).
export function stretchHint(reason: string | null, years: number | null): string | null {
  if (!reason) return null;
  const gap = reason.match(/^(\d+) ans? d'expérience demandés?, (\d+) de ton côté/);
  if (gap) return Number(gap[1]) - (years ?? Number(gap[2])) <= 3 ? `${gap[1]} ans d'expérience demandés` : null;
  if (/^L'offre demande une expérience significative/.test(reason)) return "une expérience significative demandée";
  if (/^Missions de niveau senior/.test(reason)) return "missions de niveau senior";
  return null;
}

// "Seulement si exceptionnelle": an out-of-zone offer only surfaces when everything else is excellent.
export function isExceptional(item: Pick<FeedItem, "level" | "score_interet" | "score_chances">) {
  return item.level === "coeur" && (item.score_interet ?? 0) >= 85 && (item.score_chances ?? 0) >= 70;
}

const JUNIOR_WORDS = /\b(junior|jr|associate|graduate|entry[- ]level|d[ée]butant|premi[eè]re exp[ée]rience|jeune dipl[oô]m)/i;
// "Junior (2 ans max)": an offer that asks 2 years at most. "2 ans et plus" or "2 à 4 ans" asks more than
// that, whatever its title says: the card's own experience line must never contradict the filter.
const asksUpToTwo = (min: number | null, max: number | null) => min !== null && (min < 2 || (max !== null && max <= 2));
export function isJuniorOffer(i: Pick<FeedItem, "offer" | "experience_asked">) {
  const { experience_min_years: min, experience_max_years: max } = i.offer;
  if (min !== null) return asksUpToTwo(min, max);
  return i.offer.experience_level === "junior" || JUNIOR_WORDS.test(i.offer.title) || (i.offer.experience_level !== "experienced" && JUNIOR_WORDS.test(i.experience_asked ?? ""));
}


// Why an offer of the person's own job is only a Solide or a Tremplin, in a few words for the card: the
// detail gives the whole note. Nothing for a Coup de cœur, nor for a note it does not know.
const HINTS: [RegExp, (m: RegExpMatchArray) => string][] = [
  [/^Niveau confirmé estimé/, () => "missions de niveau confirmé"],
  [/^Prérequis que ton profil ne montre pas/, () => "un prérequis que ton profil ne montre pas"],
  [/^(\d+) ans d'expérience souhaités/, (m) => `${m[1]} ans souhaités, pas exigés`],
  [/^Demande (\d+) ans, toi (\d+)/, (m) => `${m[1]} ans d'expérience demandés`],
  [/^Annonce en anglais/, () => "une partie du travail en anglais"],
  [/annonce permanente/, () => "sans doute une annonce permanente"],
];
export function watchHint(item: Pick<FeedItem, "level" | "why" | "stretch" | "watch">): string | null {
  const { level, watch } = item;
  // Its hint was written when it was picked (see stretchHint).
  if (item.stretch) return watch[0] ?? null;
  if (level !== "solide" && level !== "tremplin") return null;
  for (const w of watch)
    for (const [re, say] of HINTS) {
      const m = w.match(re);
      if (m) return say(m);
    }
  return null;
}
