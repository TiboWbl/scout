import type { Criteria, CvSummary } from "@/lib/domain/criteria";
import type { Family, Sector } from "./facts";
import { backedEstimate, wishedYears } from "@/lib/domain/signals";
import { deriveLevel, type Judgement } from "./judge";
import { core, namesRole } from "./relevance";

// Words of a role's precision that carry no meaning of their own ("orienté", "avec", "pour").
const QUALIFIER_STOP = new Set(["orient", "oriente", "orientee", "avec", "pour", "vers", "dans", "chez", "with", "towards", "plus", "type"]);

// Each person's sort, by fixed rules on the facts read once per offer (lib/scoring/facts): no model call
// per person. The verdict has the shape of the model's (Judgement), so the same guards apply after it
// (years gap, senior missions, starters, English): one sort, two ways to read an offer.

export type StoredFacts = { job: string | null; family: string | null; level: "junior" | "confirme" | "senior" | null; years: number | null; beginners: boolean; musts: { quote: string; kind: string }[]; sector: string | null };

const fold = (v: string) => v.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[’']/g, " ");

// The sectors people write, read as the fixed list the offers are filed under. A label may name two
// ("Sport-santé"); a label that names none matches nothing (never a guess).
const SECTOR_WORDS: [RegExp, Sector][] = [
  [/\b(sante|medic|health|pharma|hopita|clinique|soin|bien[- ]etre|e-?sante|healthtech|biotech|medtech)/, "sante"],
  [/\b(education|edtech|formation|enseignement|ecole|scolaire|universit|apprentissage)/, "education"],
  [/\b(mobilit|transport|automobile|auto\b|velo|ferroviaire|mobility)/, "mobilite"],
  [/\b(energie|environnement|climat|transition ecologique|greentech|cleantech|renouvelable|durable|impact)/, "energie_environnement"],
  [/\b(financ|banque|bancaire|assurance|fintech|insurtech|paiement)/, "finance_assurance"],
  [/\b(immobili|proptech|logement)/, "immobilier"],
  [/\b(retail|commerce|e-?commerce|distribution|grande consommation|marketplace)/, "commerce_ecommerce"],
  [/\b(luxe|mode|textile|beaute|cosmetique|fashion|pret[- ]a[- ]porter)/, "luxe_mode_beaute"],
  [/\b(alimentai|food|restauration|agroalimentaire|boisson)/, "alimentation"],
  [/\b(tourisme|hotel|voyage|travel)/, "tourisme_hotellerie"],
  [/\b(sport|fitness|outdoor)/, "sport"],
  [/\b(jeux? d argent|paris sportifs?|casino|betting|gambling|loterie)/, "jeux_argent"],
  [/\b(media|presse|edition|culture|musique|cinema|audiovisuel|jeux? video|gaming|divertissement)/, "media_culture_jeux_video"],
  [/\b(communication|marketing|publicite|evenementiel|evenement|agence)/, "communication_evenementiel"],
  [/\b(logiciel|saas|tech\b|numerique|digital|software|startup)/, "logiciel_saas"],
  [/\b(industri|manufactur|usine|chimie|automobile)/, "industrie"],
  [/\b(btp|construction|batiment|travaux publics)/, "btp"],
  [/\b(conseil|consulting|cabinet)/, "conseil"],
  [/\b(rh\b|ressources humaines|recrutement|emploi|interim)/, "rh_emploi"],
  [/\b(public|associati|ong\b|collectivit|administration|non lucratif)/, "public_associatif"],
  [/\b(telecom)/, "telecom"],
  [/\b(aeronautique|aerospatial|spatial|defense)/, "aeronautique_defense"],
  [/\b(logistique|supply chain)/, "logistique"],
  [/\b(agricult|agri|agtech)/, "agriculture"],
  [/\b(juridique|legal|droit|avocat)/, "juridique"],
];
export function sectorCodes(labels: string[]): Set<string> {
  const out = new Set<string>();
  for (const l of labels) for (const [re, code] of SECTOR_WORDS) if (re.test(fold(l))) out.add(code);
  return out;
}

// The family the person's role belongs to, learnt from the offers themselves: the most frequent family
// among offers whose real job names the role ("produit" for a Product Manager). Null below 3 offers.
export function roleFamily(facts: StoredFacts[], criteria: Criteria): Family | null {
  const count = new Map<string, number>();
  for (const f of facts) if (f.job && f.family && f.family !== "autre" && namesRole(f.job, "", criteria)) count.set(f.family, (count.get(f.family) ?? 0) + 1);
  const best = [...count.entries()].sort((a, b) => b[1] - a[1])[0];
  return best && best[1] >= 3 ? (best[0] as Family) : null;
}

// A must-have the CV does not show: a diploma, a certification or an experience in a field, whose
// distinctive words appear nowhere in the CV. Languages have their own gate; skills are not musts.
const COMMON = new Set(["experience", "experiences", "minimum", "annee", "annees", "diplome", "diplomee", "niveau", "obligatoire", "indispensable", "exige", "exigee", "requis", "requise", "imperatif", "imperative", "souhaite", "dans", "avec", "pour", "sans", "une", "des", "les", "votre", "vous", "etre", "avoir", "ayant", "domaine", "secteur", "similaire", "poste", "titulaire", "formation", "type", "bac", "ecole", "master", "licence", "superieur", "superieure", "equivalent", "reussie", "significative", "solide", "premiere", "professionnelle", "minimum"]);
const EQUIVALENT = /\b(ou|or) (equivalent|similaire|similar|comparable)|\bequivalent\b.*\b(accepte|bienvenu)/;
export function missingMust(musts: StoredFacts["musts"], cv: CvSummary | null): string | null {
  if (!cv) return null;
  const text = fold([...cv.education, ...cv.roles, ...cv.skills, ...cv.highlights].join(" "));
  for (const m of musts) {
    if (!["diplome", "certification", "experience"].includes(m.kind)) continue;
    // "École d'ingénieur ou équivalent": the posting itself accepts another path, nothing is missing.
    if (EQUIVALENT.test(fold(m.quote))) continue;
    const words = fold(m.quote).split(/[^a-z0-9+#]+/).filter((w) => w.length >= 4 && !COMMON.has(w) && !/^\d+$/.test(w));
    if (words.length === 0) continue;
    if (!words.some((w) => text.includes(w.replace(/s$/, "")))) return m.quote;
  }
  return null;
}

// A small model files a sweets maker under "commerce": what the company makes, written in its own line, wins.
const MAKES_FOOD = /^(fabri|produc|marque)[^.]*\b(confiserie|chewing|bonbon|chocolat|biscuit|boisson|produits? (alimentaire|laitier)|epicerie)/;
export const sectorOf = (f: Pick<StoredFacts, "sector">, product?: string | null) => (product && MAKES_FOOD.test(fold(product)) ? "alimentation" : (f.sector ?? "autre"));

// Setting an offer aside needs more than the small model's guess: it files a legal software, a payment
// app and a classifieds site under "commerce". When the company's own line is known, it must name the
// avoided sector too. A consultancy lists its clients' sectors: that is not its own.
const SELLS = /\b(magasins?|boutiques?|enseignes?|vente (de|d|en ligne)|vend|grands? magasins?)\b/;
const SOFTWARE = /^\W*(saas|logiciels?|plateforme saas|solution de paiement)\b/;
export function avoidedSector(code: string, product: string | null | undefined, avoided: Set<string>): boolean {
  if (!avoided.has(code)) return false;
  if (!product) return true;
  const said = sectorCodes([product]);
  if (/^\W*(cabinet|societe|agence)?\W*(de )?(conseil|consulting)\b|^\W*esn\b/.test(fold(product))) return code === "conseil";
  if (code === "commerce_ecommerce" && SELLS.test(fold(product)) && !SOFTWARE.test(fold(product))) return true;
  return [...said].some((c) => avoided.has(c));
}

export type RuleContext = { criteria: Criteria; cv: CvSummary | null; experienceYears: number | null; family: Family | null; priority: Set<string>; accepted: Set<string>; avoided: Set<string> };

export function ruleContext(criteria: Criteria, cv: CvSummary | null, experienceYears: number | null, family: Family | null): RuleContext {
  return { criteria, cv, experienceYears, family, priority: sectorCodes(criteria.sectorsPriority), accepted: sectorCodes(criteria.sectorsOk), avoided: sectorCodes(criteria.sectorsAvoid) };
}

// `description`: the posting's text, which may say the rest of a title named in part ("Monteur & créateur
// de contenus" in a posting about video editing).
export function ruleJudgement(offer: { title: string; experience_min_years: number | null; experience_level: string | null; experience_quote?: string | null; description?: string | null; product?: string | null }, f: StoredFacts, favorite: boolean, ctx: RuleContext): Judgement {
  const { criteria, experienceYears: years } = ctx;
  const bridges = { ...criteria, targetRoles: criteria.bridgeRoles, titleVariants: [] };
  const job = f.job ?? "";
  // A role written with a precision ("Business Analyst - Produits Tech") names that role only when the
  // posting says the precision too: a Business Analyst in a bank's back office is not one "Produits Tech".
  // Whole words, singular or plural: "produ" must not find "production", nor "tech" "technique".
  const stem = (w: string) => w.replace(/s$/, "");
  const said = new Set(fold(`${offer.title} ${job} ${offer.description ?? ""}`).split(/[^a-z0-9]+/).map(stem));
  const precise = (p: string) => {
    const extra = fold(p.slice(core(p).length)).split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !QUALIFIER_STOP.has(w));
    return extra.every((w) => said.has(stem(w)));
  };
  const one = (p: string, t: string, d: string) => namesRole(t, d, { ...criteria, targetRoles: [p], titleVariants: [] }) && precise(p);
  const roles = [...criteria.targetRoles, ...criteria.titleVariants];
  const titleNames = roles.some((p) => one(p, offer.title, offer.description ?? ""));
  const jobNames = Boolean(job) && roles.some((p) => one(p, job, ""));
  const bridge = namesRole(offer.title, offer.description ?? "", bridges) || (Boolean(job) && namesRole(job, "", bridges));
  // The title says the role, the missions describe another job: a trap ("Product Manager" doing sales).
  const otherFamily = Boolean(ctx.family && f.family && f.family !== "autre" && f.family !== ctx.family);
  // The model often only shortens the title ("Producer (Video Production)" read "Producer"): its words all
  // in the title is the same job, never a trap.
  const words = (t: string) => fold(t).split(/[^a-z0-9]+/).filter((w) => w.length >= 2);
  const shortened = Boolean(job) && words(job).every((w) => words(offer.title).includes(w));
  const match: "metier_vise" | "passerelle" | "autre" = jobNames || (titleNames && (!otherFamily || shortened)) ? "metier_vise" : bridge ? "passerelle" : "autre";
  const trap = titleNames && !jobNames && !shortened && otherFamily && job ? `L'intitulé ressemble à ton métier, mais les missions sont celles d'un autre métier : ${job}.` : null;

  const code = sectorOf(f, offer.product);
  const sector = avoidedSector(code, offer.product, ctx.avoided) ? "a_eviter" : ctx.priority.has(code) ? "prioritaire" : ctx.accepted.has(code) ? "accepte" : ctx.priority.size + ctx.accepted.size === 0 ? "accepte" : "autre";
  // A favourite company never makes another job a way in: the family read by a small model is not reliable
  // enough ("Médecin du travail" read as "produit"). The title or the real job must name the role or a bridge.

  // Chances: the years asked (written, or the missions' level as an estimate) against the person's.
  // Years the posting only wishes for never set it aside: the offer stays, worth a try.
  const wished = wishedYears(offer);
  const asked = offer.experience_min_years ?? (wished !== null ? null : f.years);
  const estimated = asked ?? wished ?? (f.level === "senior" ? 5 : f.level === "confirme" ? 3 : null);
  const gap = estimated !== null && years !== null ? estimated - years : 0;
  const must = missingMust(f.musts, ctx.cv);
  const chances = Math.max(10, (gap <= 0 ? 80 : gap <= 1 ? 60 : gap <= 2 ? 40 : 20) - (must ? 30 : 0));
  // "Strong experience" written in the text: never "ouvert aux débutants" beside it, whatever the title.
  const experienced = offer.experience_level === "experienced" && asked === null;
  const reach = !experienced && (f.beginners || f.level === "junior" || offer.experience_level === "junior" || (asked !== null && years !== null && asked <= years));

  const derived = deriveLevel({ match, sector, trap, dealBreaker: null, chances, favorite, reach }, criteria);
  let level = derived.level;
  const watch: string[] = [];
  // A must-have the profile does not show: worth trying at best, and said so.
  if (must && (level === "coeur" || level === "solide")) {
    level = "tremplin";
    watch.push(`Prérequis que ton profil ne montre pas : « ${must} »`);
  }

  if (wished !== null && years !== null && wished - years >= 2 && level !== "ecartee") {
    level = "tremplin";
    watch.push(`${wished} ans d'expérience souhaités, pas exigés : tente ta chance si tes missions s'en rapprochent.`);
  }

  const parts = [
    match === "metier_vise" ? "Ton métier" : match === "passerelle" ? "Une passerelle vers ton métier" : null,
    // Never "ouvert aux débutants" beside two years asked or missions read as confirmed: the card would
    // contradict itself.
    !reach ? null : asked !== null && asked >= 2 ? (years !== null && asked <= years ? "à ton niveau d'expérience" : null) : offer.experience_level === "junior" || f.level === "junior" || (f.beginners && f.level === null) ? "ouvert aux débutants" : f.beginners ? null : "à ton niveau d'expérience",
    sector === "prioritaire" ? "dans un secteur que tu vises" : null,
    favorite ? "chez une de tes entreprises favorites" : null,
  ].filter(Boolean);
  const why = parts.length ? `${parts.join(", ")}.` : "";
  const excluded = level === "ecartee" ? (derived.reason ?? (match === "autre" ? (job ? `Un autre métier : ${job}.` : "Ce n'est pas ton métier.") : null)) : null;

  return {
    level,
    missions: [],
    salary: null,
    experience_asked: null,
    experience_years: offer.experience_min_years === null ? asked : null,
    contract_found: null,
    company_product: null,
    skills: null,
    // Never set aside on a "senior" estimate alone (see backedEstimate).
    seniority: asked === null ? backedEstimate(offer.title, f.level) : f.level,
    score_interet: Math.min(100, (match === "metier_vise" ? 75 : 50) + (sector === "prioritaire" ? 15 : 0) + (favorite ? 10 : 0)),
    score_chances: chances,
    score_tremplin: match === "passerelle" ? 70 : 50,
    why,
    strengths: [],
    watch,
    cv_levers: [],
    excluded_reason: excluded,
  };
}
