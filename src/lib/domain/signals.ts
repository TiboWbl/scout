import type { Contract } from "./criteria";

function norm(s: string) {
  return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
}

// Order matters: an internship mentioning "CDI possible à l'issue" is still an internship.
const CONTRACT_PATTERNS: [RegExp, Contract][] = [
  [/\b(stage|stagiaire|internship|intern)\b/, "stage"],
  [/\b(alternance|alternant|apprenti|apprentice|apprentissage|apprenticeship|work[- ]study|contrat pro)\b/, "alternance"],
  [/\b(freelance|independant|contractor|portage)\b/, "freelance"],
  [/\b(cdd|fixed[- ]term|temporary contract|contrat a duree determinee|interim)\b/, "cdd"],
  [/\b(cdi|permanent|contrat a duree indeterminee|full[- ]time)\b/, "cdi"],
];

// In prose, only explicit statements count: "première expérience (stage ou alternance acceptés)"
// describes the candidate, not the contract, and must not turn a CDI into an internship.
const DESCRIPTION_PATTERNS: [RegExp, Contract][] = [
  // "ton stage", "ce stage": the posting speaks of itself as an internship, before any CDI mention.
  [/\b(?:vous recherchez|tu recherches|tu cherches|vous cherchez) un cdi\b/, "cdi"],
  [/\b(ton|ce|votre|ton futur) stage\b|\bstage de fin d'etudes\b|\bdu stage\b[^]*\bstage\b|\bstage\b[^]*\bdu stage\b/, "stage"],
  [/\b(cdi|contrat a duree indeterminee)\b/, "cdi"],
  [/\b(cdd|contrat a duree determinee|fixed[- ]term contract)\b/, "cdd"],
  [/\b(offre de stage|stage de \d+ ?mois|stage d'une duree|stage de fin d'etudes de \d+|\d+[- ]month internship|internship of \d+)\b/, "stage"],
  [/\b(contrat d'alternance|alternance (de|sur) \d+|contrat d'apprentissage|contrat de professionnalisation)\b/, "alternance"],
  [/\b(mission freelance|contrat freelance|freelance mission)\b/, "freelance"],
];

// `explicit` is a structured field from the source (e.g. Lever "commitment"); it wins over prose.
// A V.I.E. (volontariat international en entreprise), as postings write it: "VIE" or "V.I.E" in capitals,
// never "Auxiliaire de vie" nor "AUXILIAIRE DE VIE SOCIALE".
export function isVie(title: string, description = ""): boolean {
  if (/volontariat international (en entreprise|vie)\b/i.test(`${title} ${description}`)) return true;
  return /(^|[^A-Za-z])(V\.I\.E\.?|VIE)(?![A-Za-z])/.test(title) && !/\b(DE|D'|DU|LA|EN) VIE\b|\bVIE (SOCIALE|SCOLAIRE|QUOTIDIENNE|ETUDIANTE|ÉTUDIANTE|SERIE|SÉRIE)\b/i.test(title);
}

// "Contractor" in a source's field often stands for "contract", permanent jobs included: it counts only when
// the posting itself speaks of independent work ("cabinet indépendant" says nothing of the contract).
const INDEPENDENT = /\b(freelances?|contractors?|portage|auto-?entrepreneur\w*|micro-?entrepreneur\w*|self-employed|agent commercial|agents commerciaux|mandataires?|tjm|en independant|(statut|travailleu\w+|consultant\w*|conseill\w+|agents?|negociat\w+|profession\w*|activite)[^.\n]{0,25}independant\w*)\b/;
// Estate agents paid by a network are independent, even when the posting leaves it unsaid.
const ESTATE_AGENT = /^(?!.*\b(digital\w*|numerique|data|it|si)\b).*\b(conseill\w*|agents?|negociat\w*|consultant\w*)\b.*\b(immobili\w*|transactions?|location)\b|\bagent commercial\b/;

export function detectContract(title: string, explicit?: string | null, description = ""): Contract | "unknown" {
  if (isVie(title, description)) return "vie";
  // A title saying "Intern" or "Alternance" beats a generic "Full-time" ATS field.
  const t = norm(title);
  for (const [re, contract] of CONTRACT_PATTERNS) if (contract !== "cdi" && re.test(t)) return contract;
  // One field listing several contracts ("Full-time job / Internship / Apprenticeship"): the permanent
  // job is on offer, the others are other ways in.
  const listed = norm(explicit ?? "").split(/\s*[/|,;]\s*/);
  if (listed.length > 1 && listed.some((p) => /^(cdi|permanent|full[- ]time job|contrat a duree indeterminee)$/.test(p))) return "cdi";
  const d = norm(description);
  const independent = INDEPENDENT.test(d) || ESTATE_AGENT.test(t);
  for (const text of [explicit ?? "", title]) {
    const n = norm(text);
    if (!n) continue;
    const found = CONTRACT_PATTERNS.find(([re, c]) => re.test(n) && (c !== "freelance" || independent))?.[1];
    if (found) return found;
  }
  // A stated contract, anywhere in the text: "Contrat : CDI", "type de contrat : stage", "… en stage".
  const full = norm(description);
  const stated = STATED_CONTRACT.map((re) => re.exec(full)?.[1]).find(Boolean);
  if (stated) return STATED_WORDS[stated.replace(/[- ]/g, "")] ?? "unknown";
  for (const [re, contract] of DESCRIPTION_PATTERNS) if (re.test(d)) return contract;
  return "unknown";
}

const STATED_CONTRACT = [
  /(?:type de )?contrat(?: de travail)?\s*(?:propose)?\s*:?\s*(?:en\s+)?(cdi|cdd|stage|alternance|apprentissage|freelance|interim)\b/,
  /\b(?:poste|offre|position|recrute\w*|cherche\w*|recherche\w*)\b[^.\n]{0,80}\ben (cdi|cdd|stage|alternance)\b/,
  /employment type\s*:?\s*(full[- ]?time|permanent|internship|fixed[- ]?term|temporary|contract)\b/,
];
const STATED_WORDS: Record<string, Contract> = {
  cdi: "cdi", cdd: "cdd", stage: "stage", alternance: "alternance", apprentissage: "alternance", freelance: "freelance", interim: "cdd",
  fulltime: "cdi", permanent: "cdi", internship: "stage", fixedterm: "cdd", temporary: "cdd", contract: "freelance",
};

// Remote work as the description puts it, when the location field said nothing: "télétravail jusqu'à
// 3 jours", "hybrid work, 2 days of remote", "full remote". Agile "rituels hybrides" are not remote work.
export function detectRemote(description: string): "remote" | "hybrid" | null {
  const n = norm(description).replace(/[\u00a0\u202f]/g, " ");
  if (/\b(full[- ]?remote|fully remote|100 ?% (remote|teletravail|en teletravail)|teletravail (complet|total|integral)|remote[- ]first)\b/.test(n)) return "remote";
  if (/\b(pas de|sans|aucun|no) (teletravail|remote|home office)\b|\bteletravail (non|impossible)\b|\bfully on[- ]?site\b|\b100 ?% (presentiel|sur site)\b/.test(n)) return null;
  if (
    /\bteletravail\b|\b(work|working) remotely\b|\bremote (work|working|days?|policy)\b|\bhome office\b|\b(\d|un|une|deux|trois|quatre)\s*(jours?|days?)\s*(de |of |en )?(teletravail|remote|tt|home office)\b|\b(teletravail|remote)\s*(jusqu'?a|up to|de)?\s*\d\s*(jours?|days?)|\bhybrid work|travail hybride|mode hybride|organisation hybride|modele hybride|politique de teletravail|teletravail (flexible|partiel|possible|occasionnel|autorise)|hybrid (model|working|policy|set ?up|schedule)|remote[- ]friendly|flexible remote/.test(
      n,
    )
  )
    return "hybrid";
  return null;
}

// The experience asked, read in the posting (the first requirement stated): every duration in years ("3 ans", "3+ years",
// "4 à 8 ans", "(> 5 ans)", "8–12 ans", "jusqu'à 2 ans", "au moins 5/6 ans") is kept when the words around it
// speak of experience, and dropped when they describe the company ("nos 50 ans d'expérience") or a
// contract ("CDD de 2 ans").
const NUM = String.raw`(\d{1,2}(?:[.,]5)?)`;
const DURATION = new RegExp(
  String.raw`(jusqu'? ?a|up to|moins de|less than|max(?:imum)?\.?|plus de|more than|over|au moins|at least|minimum|minimun|minium|min\.?|>=?|≥|entre|between|de|from|d|sur|of)?\s*` +
    String.raw`${NUM}\s*(\+|ou plus|or more|et plus|and more|or above)?\s*(?:(?:a|-|to|/|et|and|ou|or)\s*${NUM}\s*\+?\s*)?(?:ans?|annees?|years?|yrs?)\b`,
  "g",
);
const EXPERIENCE_WORDS = /experien|\bexp\b|years of|years in|years as|background|track record|seniorit|poste similaire|similar role|role similaire|in product|en product|en gestion|in management|au sein d|minimum|au moins|at least|profil/;
// Right before the duration: the company's history, a contract, an age, a past period.
const NOT_A_REQUIREMENT = /\b(depuis|since|founded|fondee?s?|creee?s?|il y a|ago|over the (past|last)|for the (past|last)|pendant|during|age|old|aged|garantie|guarantee|anniversaire|nos|our|fort de|forte de|pres de|nearly|almost|contrat|cdd|duree|duration|programme|program|mission|alternance|apprentissage|engagement|tous les|every|prime|talent pool|anciennete|a partir de|bac|degree|diplome|etudes|cursus|formation)\b[ ,:'+-]*(\w+[ ,'+-]+){0,2}$/;
const CEILING = /^(jusqu'? ?a|up to|moins de|less than|max(?:imum)?\.?)$/;

export type ExperienceRange = { min: number | null; max: number | null };

// The posting as it reads, entities and special spaces made plain; and the same text folded (no accents, no
// capitals), character for character, so what is found in one can be quoted from the other.
const plain = (description: string) => description.normalize("NFC").replace(/&#?[a-z0-9]+;/gi, " ").replace(/[\u00a0\u202f]/g, " ");
const folded = (text: string) =>
  text.replace(/[A-Z]|[^\x00-\x7f]/gu, (ch) => {
    const n = /[–—‑−]/.test(ch) ? "-" : /[’`]/.test(ch) ? "'" : norm(ch);
    return n.length === ch.length ? n : ch;
  });

// What the employer would like, not what it asks: under a "Preferred experience" or "Nice to have"
// heading, or said so in the sentence itself. "Au moins", "minimum" or "required" make it firm wherever it
// stands ("Les plus" often heads the perks: not a sign). A wish never sets an offer aside.
const WISH_HEADING = /(?:^|\n|•)[^a-z0-9\n]{0,6}(?:preferred (?:experience|qualifications?|skills)|nice[- ]to[- ]haves?|bonus points|would be a plus|ce serait un plus)\b(?=[^a-z0-9]|$)/g;
const FIRM_HEADING = /\b(requirements?|required|requis(?:es)?|must[- ]haves?|minimum qualifications|basic qualifications|prerequis|profil recherche|votre profil|ton profil)\b/;
const FIRM_WORDS = /\b(require[ds]?|requis(?:es?)?|minimum|minimun|minium|min|at least|au moins|exigee?s?|imperati\w+|obligatoire)\b/;
const WISH_AFTER = /^[^,;.(\n]{0,80}\b(?:serai(?:t|ent)|est|is|would be)\s+(?:un |a )?(?:vrai |gros |reel |big )?(?:plus|atout|preferred)\b|^[^,;.(\n]{0,60}\bexperience,? \(?(?:is )?(?:preferred|nice to have)\b|^[^a-z0-9\n]{0,3}(?:preferred|nice to have)\b/;
function isWish(n: string, at: number, end: number): boolean {
  if (FIRM_WORDS.test(n.slice(Math.max(0, at - 60), end + 60))) return false;
  const before = n.slice(Math.max(0, at - 500), at);
  const heading = [...before.matchAll(WISH_HEADING)].at(-1);
  if (heading && !FIRM_HEADING.test(before.slice(heading.index + heading[0].length))) return true;
  return /\bideal(?:ement|ly),?(?:\s+[a-z']+){0,2}\s*$/.test(before) || WISH_AFTER.test(n.slice(end, end + 100));
}

type Found = ExperienceRange & { at: number; end: number };

// The first requirement stated, and the first duration only wished for.
function durations(n: string): { firm: Found | null; wish: Found | null } {
  let wish: Found | null = null;
  for (const m of n.matchAll(DURATION)) {
    const at = m.index ?? 0;
    const end = at + m[0].length;
    const before = n.slice(Math.max(0, at - 110), at);
    const around = `${before}${m[0]}${n.slice(end, end + 70)}`;
    if (!EXPERIENCE_WORDS.test(around)) continue;
    if (NOT_A_REQUIREMENT.test(n.slice(Math.max(0, at - 30), at + (m[1] ? m[1].length + 1 : 0)))) continue;
    const prefix = (m[1] ?? "").trim();
    const a = Math.floor(Number(m[2].replace(",", ".")));
    const b = m[4] !== undefined ? Math.floor(Number(m[4].replace(",", "."))) : null;
    let min: number;
    let max: number | null;
    if (CEILING.test(prefix)) [min, max] = [0, a];
    else [min, max] = [a, b !== null && b >= a && b <= 20 ? b : null];
    if (!Number.isFinite(min) || min > 15) continue;
    if (isWish(n, at, end)) {
      wish ??= { min, max, at, end };
      continue;
    }
    // The first requirement stated is the main one ("8–12 years, including 3–5 managing teams").
    return { firm: { min, max, at, end }, wish };
  }
  return { firm: null, wish };
}

export function detectExperience(description: string): ExperienceRange {
  const { firm } = durations(folded(plain(description)));
  return { min: firm?.min ?? null, max: firm?.max ?? null };
}

// Years the posting wishes for without asking them, when it asks no others.
export function detectWishedYears(description: string): number | null {
  const { firm, wish } = durations(folded(plain(description)));
  return firm ? null : (wish?.min ?? null);
}

// Without a number, the words still say a lot: "profil junior" or "première expérience" is within a
// beginner's reach, "expérience significative" is not. Junior wins when both appear ("junior ou confirmé").
export type ExperienceLevel = "junior" | "experienced";
const JUNIOR_TEXT =
  /\b(profils? junior|junior accepte|postes? junior|peu experimente|premiere experience|1ere experience|jeune diplome|debutant|sortie? d['’ ]ecole|fraichement diplome|entry[- ]level|new grad|graduate program|recent graduate|no (prior )?experience (is )?required|early[- ]career)/;
const EXPERIENCED_TEXT =
  /\b(experience (professionnelle )?(significative|solide|confirmee|averee|reussie|consequente|importante|approfondie|probante)|experiences? (de|en|comme) [a-z' -]{2,40} (confirmee|significative|solide|reussie)|(solide|forte|riche|longue|vraie) experience|profils? (confirme|experimente|senior)|vous etes experimente|tu es experimente|plusieurs annees d['’ ]experience|significant experience|extensive experience|proven (track record|experience)|strong (track record|experience)|seasoned|several years of experience|experienced (product|professional|pm))/;

// "Première expérience en fintech" asks for experience of a field, not a beginner: it opens the post to
// a junior only when no experienced profile is asked beside it.
const FIELD_FIRST = /\b(premiere|1ere) experience (en|dans|chez|sur|d['’ ]une?|au sein)\b/;

// "Work with experienced PMs" describes the team, not the person sought.
const COLLEAGUES = /\b(with|alongside|from|by|of|other|our|avec|and)\s+(a |an |some |very |highly )?$/;

// "Encadrant des profils juniors": the people led, not the person sought.
const MANAGES = /\b(encadr\w*|coach\w*|mentor\w*|manag\w*|pilot\w*)\b[^.\n]{0,30}$/;

function levelFound(n: string): { level: ExperienceLevel; at: number; end: number } | null {
  let experienced: { at: number; end: number } | null = null;
  for (const m of n.matchAll(new RegExp(EXPERIENCED_TEXT, "g"))) {
    const at = m.index ?? 0;
    const end = at + m[0].length;
    if (/^experienced /.test(m[0]) && COLLEAGUES.test(n.slice(Math.max(0, at - 30), at))) continue;
    if (isWish(n, at, end)) continue;
    experienced = { at, end };
    break;
  }
  // Junior wins when both appear ("junior ou confirmé"), unless its only sign is a field's first experience.
  const own = [...n.replace(FIELD_FIRST, (m) => " ".repeat(m.length)).matchAll(new RegExp(JUNIOR_TEXT, "g"))].find((m) => !(/^(profil|poste)/.test(m[0]) && MANAGES.test(n.slice(Math.max(0, m.index - 50), m.index))));
  const junior = own ?? (experienced ? null : FIELD_FIRST.exec(n));
  if (junior) return { level: "junior", at: junior.index, end: junior.index + junior[0].length };
  return experienced ? { level: "experienced", ...experienced } : null;
}

export function detectExperienceLevel(description: string): ExperienceLevel | null {
  return levelFound(folded(plain(description)))?.level ?? null;
}

// The sentence that says the experience asked, word for word: the proof shown beside the verdict. Years
// first, then the words, then a wish; null when the posting says nothing.
const QUOTE_MAX = 170;
export function experienceQuote(description: string): string | null {
  const text = plain(description);
  const n = folded(text);
  const { firm, wish } = durations(n);
  const found = firm ?? levelFound(n) ?? wish;
  if (!found) return null;
  const BREAK = /[\n•●▪◦■;]|[.!?…]\s+(?=[A-ZÀ-Ý])/g;
  let start = 0;
  let stop = text.length;
  for (const m of text.matchAll(BREAK)) {
    const at = m.index ?? 0;
    if (at + m[0].length <= found.at) start = at + m[0].length;
    else if (at >= found.end - 1) {
      stop = at;
      break;
    }
  }
  // Too long to read at a glance: the part around what was found, cut between words and shown as cut.
  let cutStart = false;
  let cutEnd = false;
  if (stop - start > QUOTE_MAX) {
    if (found.at - start > 60) {
      const from = text.indexOf(" ", found.at - 60) + 1;
      if (from > start && from <= found.at) [start, cutStart] = [from, true];
    }
    if (stop - start > QUOTE_MAX) {
      const to = text.lastIndexOf(" ", start + QUOTE_MAX);
      if (to >= found.end) [stop, cutEnd] = [to, true];
    }
  }
  const quote = text.slice(start, stop).replace(/\s+/g, " ").replace(/^[^\p{L}\p{N}(>≥+]+/u, "").replace(/[\s,:;.\-–]+$/, "");
  return quote.length < 6 ? null : `${cutStart ? "… " : ""}${quote}${cutEnd ? " …" : ""}`;
}

// Years an "experienced" profile implies, used only for the gap (never shown as a number).
export const EXPERIENCED_YEARS = 4;

// Lowest number of years the offer asks for, or null when it doesn't say.
export function detectExperienceYears(description: string): number | null {
  return detectExperience(description).min;
}

// "0 à 2 ans", "3 à 6 ans", "3 ans et plus", "Débutant accepté": how a range reads on a card.
export function experienceLabel(min: number | null, max: number | null): string | null {
  if (min === null) return null;
  if (max !== null && max > min) return `${min} à ${max} ans`;
  if (min === 0) return "Débutant accepté";
  return `${min} an${min > 1 ? "s" : ""} et plus`;
}

// Years an offer only wishes for, read back from its own sentence: nothing asked, yet a number quoted.
type Asked = { experience_min_years: number | null; experience_max_years?: number | null; experience_level?: string | null; experience_quote?: string | null };
export function wishedYears(o: Asked): number | null {
  if (o.experience_min_years !== null || o.experience_level || !o.experience_quote) return null;
  const { firm, wish } = durations(folded(o.experience_quote));
  return (firm ?? wish)?.min ?? null;
}

// The card's reading: the years when the posting gives them, otherwise its own words.
// `estimate`: the level the missions describe when nothing is written, said as an estimate.
export function experienceText(min: number | null, max: number | null, level: ExperienceLevel | null | undefined, estimate?: string | null): string | null {
  return (
    experienceLabel(min, max) ??
    (level === "junior" ? "Profil junior accepté" : level === "experienced" ? "Expérience significative demandée" : null) ??
    (estimate === "junior" ? "Non précisée · missions de niveau junior (estimé)" : estimate === "confirme" ? "Non précisée · missions de niveau confirmé (estimé)" : estimate === "senior" ? "Non précisée · missions de niveau senior (estimé)" : null)
  );
}

// A small model reads "senior" too readily: without a senior title to back it, the missions count as
// confirmed, in the sort as on screen.
const SENIOR_TITLE = /\b(senior|sr|lead|head|principal|staff|director|directeur|directrice|chief|vp|manager of)\b/i;
// And a title that says "junior" wins over any estimate: a card never says "confirmé" under a junior title.
const JUNIOR_WORD = /\b(junior|jr)\b/i;
export const backedEstimate = <T extends string | null | undefined>(title: string, estimate: T): T | "confirme" | "junior" => (estimate && JUNIOR_WORD.test(title) ? "junior" : estimate === "senior" && !SENIOR_TITLE.test(title) ? "confirme" : estimate);

const JUNIOR_TITLE = /\b(junior|jr|jeunes? diplomee?s?|debutante?s?)\b/;
export const isJuniorTitle = (title: string) => JUNIOR_TITLE.test(norm(title));

// Minimum experience an intitulé implies, used only as a coarse, safe gate.
export function titleSeniorityYears(title: string): number {
  // "V.I.E" is a contract, not the level V ("Engineer V").
  const n = norm(title.replace(/V\.I\.E\.?|\bVIE\b/g, " "));
  // A title that says "junior" is junior, whatever else it names: "Consultant·e Junior - CTO Advisory" is
  // the practice it belongs to, not the post of a CTO.
  if (JUNIOR_TITLE.test(n)) return 0;
  if (/\b(vp|vice[- ]president|chief|cpo|cto|director|directeur|directrice|head of|head)\b/.test(n)) return 8;
  if (/\b(principal|staff|group product manager)\b/.test(n)) return 7;
  // People-management roles need experience whatever the field.
  if (/\b(engineering manager|manager, engineering|manager i+, engineering|people manager|team lead|tech lead)\b/.test(n)) return 5;
  if (/\b(senior|sr\.?|lead|expert)\b/.test(n)) return 5;
  // Levelled titles (e.g. "Architect 3", "Engineer III").
  if (/\b(iii|iv|v)\b|\s[3-5]\s*$|\s[3-5]\s*[-–(]/.test(n)) return 5;
  if (/\b(confirme|confirmee|confirmed|experimente|experimentee|experienced|ii)\b|\s2\s*$|\s2\s*[-–(,]/.test(n)) return 3;
  return 0;
}

// The salary as the posting writes it ("45-55 k€ brut annuel", "50 000 € à 60 000 €", "€60,000 – €75,000"),
// only next to words about pay, and only for plausible annual or monthly amounts. Never estimated.
// A whole number: grouped thousands (50 000, 60,000) or plain digits (2133), with optional cents.
const MONEY = String.raw`(?:\d{1,3}(?:[ .,]\d{3})+|\d+)(?:[.,]\d{1,2})?(?![\d])`;
const AMOUNT = String.raw`(${MONEY})\s*(k|K|000)?\s*(?:€|eur(?:os?)?|k€)?`;
const SALARY = new RegExp(String.raw`(?<![\d.,])(?:€\s*)?${AMOUNT}\s*(?:-|a|à|to|et|and)\s*(?:€\s*)?${AMOUNT}|(?<![\d.,])(?:€\s*)?(${MONEY})\s*(k€|k|K€|000\s*€|\s?€)`, "g");
const PAY_WORDS = /salaire|remuneration|package|salary|compensation|pay range|brut|gross|fixe|base|annuel|annual|par an|per year|\/an|k€/;
const NOT_PAY = /levee|leve|raised|funding|financement|chiffre d.affaires|revenue|ca de|turnover|budget|capital|valoris|ticket|panier|jour travaille|par jour|\/jour|cheques?|projets?|inferieur|superieur|montant|achats?|economies|commandes?|marches?|portefeuille|encours|actifs/;

function annualThousands(raw: string, unit: string | undefined): number | null {
  const digits = raw.replace(/[ .,](?=\d{3}(?!\d))/g, "").replace(",", ".");
  let v = Number(digits);
  if (!Number.isFinite(v)) return null;
  if (unit && /k/i.test(unit)) return v;
  if (unit === "000") return v;
  if (v >= 1000) v = v / 1000;
  return v;
}

export function detectSalary(description: string): string | null {
  const n = norm(description).replace(/[  ]/g, " ").replace(/[–—‑−]/g, "-");
  for (const m of n.matchAll(SALARY)) {
    const at = m.index ?? 0;
    // Pay words right before the amount (or just after it), never a budget or a deal size.
    const around = n.slice(Math.max(0, at - 45), at + m[0].length + 30);
    if (!PAY_WORDS.test(around) || NOT_PAY.test(n.slice(Math.max(0, at - 50), at + m[0].length))) continue;
    const low = m[1] !== undefined ? annualThousands(m[1], m[2] ?? m[4]) : annualThousands(m[5], m[6]);
    const high = m[3] !== undefined ? annualThousands(m[3], m[4] ?? m[2]) : null;
    if (low === null) continue;
    // "1 867 € à 2 134 €" without "k": a monthly pay, even when the posting does not say so.
    const plainEuros = (m[2] ?? m[4] ?? m[6]) === undefined || /€/.test(m[6] ?? "") ? Number((m[1] ?? m[5]).replace(/[ .,](?=\d{3}\b)/g, "").replace(",", ".")) : 0;
    const monthly = /par mois|mensuel|\/mois|per month|monthly/.test(around) || (plainEuros >= 1000 && plainEuros < 15000 && !/annuel|par an|\/an|per year|annual/.test(around));
    const ok = (v: number) => (monthly ? v >= 1.2 && v <= 15 : v >= 18 && v <= 250);
    if (!ok(low) || (high !== null && (!ok(high) || high < low))) continue;
    const fmt = (v: number) => (monthly ? `${Math.round(v * 1000).toLocaleString("fr-FR").replace(/\s/g, " ")} €` : `${Math.round(v)} k€`);
    const value = high !== null && high !== low ? (monthly ? `${fmt(low)} à ${fmt(high)}` : `${Math.round(low)} à ${Math.round(high)} k€`) : fmt(low);
    const gross = /brut|gross/.test(around) ? " brut" : /net\b/.test(around) ? " net" : "";
    return `${value}${gross} ${monthly ? "par mois" : "par an"}`;
  }
  return null;
}

// What an offer asks, in a few words, wishes included ("3 ans souhaités, pas exigés").
export function askedText(o: Asked & { title: string; experience_max_years: number | null; experience_level: ExperienceLevel | null; seniority_estimate?: string | null }): string | null {
  const wished = wishedYears(o);
  if (wished) return `${wished} an${wished > 1 ? "s" : ""} souhaité${wished > 1 ? "s" : ""}, pas exigé${wished > 1 ? "s" : ""}`;
  return experienceText(o.experience_min_years, o.experience_max_years, o.experience_level, backedEstimate(o.title, o.seniority_estimate));
}
