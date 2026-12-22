import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { detectExperienceYears, detectWishedYears } from "@/lib/domain/signals";
import type { LlmProvider } from "@/lib/llm";
import { checkedSkills, focusedExcerpt, isCompanyWide, type Skill } from "./judge";

// What an offer is, read once for everyone. The model answers questions about the posting only, never
// about a person: the same reading serves every search, and each person's sort is a set of rules on it.
// Every fact is checked in the text (a must-have is an exact quote, years come with their sentence);
// what cannot be checked is dropped, never guessed.

export const FAMILIES = ["produit", "data", "design", "developpement", "marketing", "communication", "vente", "service_client", "operations", "projet", "rh", "finance", "juridique", "ingenierie", "production", "sante", "education", "audiovisuel", "autre"] as const;
export const SECTORS = ["sante", "education", "mobilite", "energie_environnement", "finance_assurance", "immobilier", "commerce_ecommerce", "luxe_mode_beaute", "alimentation", "tourisme_hotellerie", "sport", "jeux_argent", "media_culture_jeux_video", "communication_evenementiel", "logiciel_saas", "industrie", "btp", "conseil", "rh_emploi", "public_associatif", "telecom", "aeronautique_defense", "logistique", "agriculture", "juridique", "autre"] as const;
export type Family = (typeof FAMILIES)[number];
export type Sector = (typeof SECTORS)[number];

export type OfferFacts = {
  job: string;
  family: Family;
  level: "junior" | "confirme" | "senior" | null;
  years: number | null;
  beginners: boolean;
  // Must-haves, each quoted word for word from the posting ("Diplôme d'infirmier d'État exigé").
  musts: { quote: string; kind: "diplome" | "experience" | "competence" | "langue" | "certification" | "autre" }[];
  sector: Sector;
  skills: Skill[];
  product: string | null;
};

const SYSTEM = `Tu lis une offre d'emploi et tu relèves des faits, uniquement ce que le texte dit. Tu ne juges pas si elle convient à quelqu'un.
Réponds uniquement avec ce JSON :
{
  "metier": "le métier réellement exercé, en 1 à 4 mots, comme un intitulé d'offre courant (ex. Product Manager, Business Developer, Monteur vidéo, Infirmier), d'après les missions et pas seulement le titre",
  "famille": "une valeur parmi : ${FAMILIES.join(", ")}",
  "niveau": "junior, confirme ou senior, d'après les missions (autonomie, encadrement, périmètre) ; null si rien ne permet de le dire",
  "annees": "nombre minimum d'années d'expérience demandé, ou null",
  "citation_annees": "la phrase exacte qui donne ce nombre, ou null",
  "debutant": "true seulement si le texte dit que les débutants, jeunes diplômés ou premières expériences sont acceptés",
  "prerequis": [{"citation": "phrase exacte du texte, moins de 120 caractères", "type": "diplome, experience, competence, langue, certification ou autre"}],
  "secteur": "une valeur parmi : ${SECTORS.join(", ")} (le secteur de l'entreprise)",
  "activite_entreprise": "une phrase : ce que fait l'entreprise, ou null",
  "competences": [{"nom": "outil ou méthode tel qu'écrit", "type": "outil, methode, savoir_etre ou langue"}]
}
Règles : "prerequis" ne contient que ce que l'offre exige (indispensable, obligatoire, requis, impératif, exigé, must have), au plus 4, jamais ce qui est "un plus" ou "apprécié". Au plus 6 compétences. Copie les citations mot pour mot.`;

const Text = z.string().nullish().transform((v) => (v && v.trim() && v.trim().toLowerCase() !== "null" ? v.trim() : null));
const pick = <T extends string>(values: readonly T[], fallback: T) => z.string().nullish().transform((v) => values.find((x) => fold(v ?? "") === x || fold(v ?? "").startsWith(x)) ?? fallback);
const Read = z.object({
  metier: Text,
  famille: pick(FAMILIES, "autre"),
  niveau: Text,
  annees: z.union([z.number(), z.string()]).nullish(),
  citation_annees: Text,
  debutant: z.union([z.boolean(), z.string()]).nullish(),
  prerequis: z.array(z.object({ citation: z.string().nullish(), type: z.string().nullish() }).passthrough()).nullish(),
  secteur: pick(SECTORS, "autre"),
  activite_entreprise: Text,
  competences: z.array(z.object({ nom: z.string(), type: z.string().nullish() }).passthrough()).nullish(),
});

function fold(v: string) {
  return v.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[\s-]+/g, "_").trim();
}
const squash = (v: string) => v.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[’']/g, "'").replace(/[«»"“”]/g, "").replace(/\s+/g, " ").trim();
const MUST_KINDS = ["diplome", "experience", "competence", "langue", "certification", "autre"] as const;

// The model's reading, kept only where the posting proves it.
export function checkedFacts(raw: unknown, description: string): OfferFacts | null {
  const r = Read.safeParse(raw);
  if (!r.success || !r.data.metier) return null;
  const f = r.data;
  const text = squash(description);
  const inText = (q: string | null) => Boolean(q && q.length >= 8 && text.includes(squash(q)));
  const level = (["junior", "confirme", "senior"] as const).find((l) => fold(f.niveau ?? "").startsWith(l.slice(0, 5))) ?? null;
  // Years only with their sentence, read again by the rules ("3 ans d'expérience minimum").
  // Years only wished for ("Preferred experience") are not asked.
  const cited = inText(f.citation_annees) ? detectExperienceYears(f.citation_annees!) : null;
  const years = cited !== null && cited === detectWishedYears(description) ? null : cited;
  const beginners = (f.debutant === true || f.debutant === "true") && /debutant|jeune diplome|premiere experience|sans experience|graduate|entry level|no experience|junior/.test(text);
  const musts = (f.prerequis ?? [])
    .map((p) => ({ quote: (p.citation ?? "").replace(/^[\s«"“]+|[\s»"”.]+$/g, ""), kind: MUST_KINDS.find((k) => fold(p.type ?? "").startsWith(k.slice(0, 5))) ?? "autre" }))
    .filter((p) => p.quote.length <= 160 && inText(p.quote))
    .slice(0, 4);
  return {
    job: (f.metier ?? "").replace(/\s*\(.*?\)\s*/g, " ").replace(/\s+/g, " ").trim().slice(0, 60),
    family: f.famille,
    level,
    years,
    beginners,
    musts,
    sector: f.secteur,
    skills: checkedSkills(f.competences ?? [], description),
    product: f.activite_entreprise && isCompanyWide(f.activite_entreprise) ? f.activite_entreprise.replace(/\*\*|`/g, "").slice(0, 200) : null,
  };
}

export async function readOffer(llm: LlmProvider, offer: { title: string; company: string; description: string }): Promise<OfferFacts | null> {
  // 2,400 characters, the requirements kept whole: enough to read the facts, quick on a small machine.
  const user = `Intitulé : ${offer.title}\nEntreprise : ${offer.company}\n\n${focusedExcerpt(offer.description, 2400)}`;
  return checkedFacts(await llm.json({ system: SYSTEM, user, tier: "fast" }), offer.description);
}

// Stored for everyone: the facts, and what other screens already read from the offer (its skills for
// Mon marché, the level estimate, the company's activity), each written once.
export async function saveFacts(db: SupabaseClient, offer: { id: string; company_id: string | null; experience_min_years: number | null }, f: OfferFacts, model: string) {
  const { error } = await db.from("offer_facts").upsert({ offer_id: offer.id, job: f.job, family: f.family, level: f.level, years: f.years, beginners: f.beginners, musts: f.musts, sector: f.sector, model, read_at: new Date().toISOString() });
  if (error) throw error;
  if (f.skills.length) await db.from("offers").update({ skills: f.skills }).eq("id", offer.id).is("skills", null);
  if (f.level) await db.from("offers").update({ seniority_estimate: f.level }).eq("id", offer.id).is("seniority_estimate", null);
  if (offer.experience_min_years === null && f.years !== null) await db.from("offers").update({ experience_min_years: f.years }).eq("id", offer.id).is("experience_min_years", null);
  if (offer.company_id && f.product) await db.from("companies").update({ product: f.product }).eq("id", offer.company_id).is("product", null);
}
