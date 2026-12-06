// Measures the rule-based sort against the verdicts the model already gave, before any switch: for each
// level the model gave, how many offers the rules put at the same level, and where the others go.
// Usage: npm run compare. Aggregated counts only (no offer, no profile).
import { config } from "dotenv";

config({ path: ".env.local", quiet: true });

const { createAdminClient } = await import("@/lib/supabase/admin");
const { Criteria, CvSummary } = await import("@/lib/domain/criteria");
const { prefilter } = await import("@/lib/scoring/prefilter");
const { rulesRow } = await import("@/lib/scoring/engine");
const { roleFamily, ruleContext } = await import("@/lib/scoring/rules");
const { isEnglishPosting } = await import("@/lib/domain/languages");

const db = createAdminClient();
const facts = new Map<string, Record<string, unknown>>();
for (let f = 0; ; f += 1000) {
  const { data } = await db.from("offer_facts").select("offer_id, job, family, level, years, beginners, musts, sector").range(f, f + 999);
  for (const r of data ?? []) facts.set(r.offer_id as string, r);
  if (!data || data.length < 1000) break;
}
console.log(`Offres lues une fois : ${facts.size}`);
const LEVELS = ["coeur", "solide", "tremplin", "ecartee"] as const;
let shown = 0;
let sampled = 0;
const profileMatrices: Record<string, Record<string, number>>[] = [];
const matrix: Record<string, Record<string, number>> = Object.fromEntries(LEVELS.map((l) => [l, Object.fromEntries(LEVELS.map((m) => [m, 0]))]));
const { data: profiles } = await db.from("profiles").select("id, criteria, criteria_version, cv_summary").not("onboarded_at", "is", null);
let index = 0;
for (const p of profiles ?? []) {
  const before = JSON.stringify(matrix);
  index++;
  const criteria = Criteria.parse(p.criteria ?? {});
  const cv = p.cv_summary ? (CvSummary.safeParse(p.cv_summary).data ?? null) : null;
  const years = criteria.experienceYears ?? cv?.experienceYears ?? null;
  const { data: favs } = await db.from("favorite_companies").select("company_id").eq("user_id", p.id);
  const favorite = new Set((favs ?? []).map((f) => f.company_id as string));
  const mine: Record<string, Record<string, number>> = Object.fromEntries(LEVELS.map((l) => [l, Object.fromEntries(LEVELS.map((m) => [m, 0]))]));
  profileMatrices.push(mine);
  void before;
  const ctx = ruleContext(criteria, cv, years, roleFamily([...facts.values()] as never, criteria));
  const ids = [...facts.keys()];
  for (let i = 0; i < ids.length; i += 200) {
    const { data: rows } = await db
      .from("offer_scores")
      .select("level, offer:offers!inner(id, title, location_raw, places, remote, remote_scope, contract, experience_min_years, experience_level, company_id, has_description, description, company:companies(name))")
      .eq("user_id", p.id)
      .eq("criteria_version", p.criteria_version)
      .eq("scored_by", "llm")
      .in("offer_id", ids.slice(i, i + 200));
    type Offer = Parameters<typeof prefilter>[0] & { id: string; title: string; contract: string; experience_min_years: number | null; experience_level: string | null; company_id: string; description: string | null; company: { name: string } | null };
    for (const r of (rows ?? []) as unknown as { level: string; offer: Offer }[]) {
      const o = r.offer;
      const gate = prefilter({ ...o, companyName: o.company?.name ?? "" }, criteria, years);
      if (!gate.pass) continue;
      const row = rulesRow({ user_id: p.id, criteria_version: p.criteria_version }, o, facts.get(o.id) as never, { favorite: favorite.has(o.company_id), ctx, outOfZone: gate.outOfZone, gap: gate.experienceGap, inEnglish: criteria.englishWork === "un_peu" && isEnglishPosting(o.description ?? "") });
      matrix[r.level][row.level as string]++;
      mine[r.level][row.level as string]++;
      const pair = `${r.level}>${row.level}`;
      // A random sample of disagreements, to read by hand (SAMPLE=40).
      if (process.env.SAMPLE && r.level !== row.level && Math.random() < 0.25 && sampled < Number(process.env.SAMPLE)) {
        sampled++;
        const f = facts.get(o.id) as Record<string, unknown>;
        const { data: ai } = await db.from("offer_scores").select("excluded_reason, why").eq("user_id", p.id).eq("criteria_version", p.criteria_version).eq("offer_id", o.id).maybeSingle();
        console.log(`\n#${sampled} [IA ${r.level} / règles ${row.level}] profil ${index} (${criteria.targetRoles.slice(0, 2).join(", ")} ; passerelles ${criteria.bridgeRoles.slice(0, 3).join(", ")}) ${years ?? "?"} an(s)\n  ${o.title} — ${o.company?.name} | contrat ${o.contract} | ans ${o.experience_min_years ?? "-"}\n  faits: ${f.job} / ${f.family} / ${f.level} / débutants ${f.beginners} / ${f.sector}\n  IA: ${(ai?.excluded_reason ?? ai?.why ?? "").slice(0, 160)}\n  règles: ${row.excluded_reason ?? row.why}\n  texte: ${(o.description ?? "").replace(/\s+/g, " ").slice(0, 420)}`);
      }
      if (process.env.SHOW && (process.env.SHOW === "diff" ? r.level !== row.level && (["coeur", "solide"].includes(r.level) || ["coeur", "solide"].includes(row.level as string)) : pair === process.env.SHOW) && (!process.env.PROFILE || Number(process.env.PROFILE) === index) && shown++ < 30) {
        const f = facts.get(o.id) as Record<string, unknown>;
        const { data: ai } = await db.from("offer_scores").select("excluded_reason, why").eq("user_id", p.id).eq("criteria_version", p.criteria_version).eq("offer_id", o.id).single();
        console.log(`- [${pair}] ${String(o.title).slice(0, 50)} | job:${f.job} fam:${f.family} niv:${f.level} sect:${f.sector} | règles: ${row.excluded_reason ?? row.why ?? ""} | IA: ${(ai?.excluded_reason ?? ai?.why ?? "").slice(0, 110)}`);
      }
    }
  }
}
let same = 0;
let total = 0;
console.log("Verdict de l'IA → verdict des règles (coeur / solide / tremplin / écartée)");
for (const l of LEVELS) {
  const n = LEVELS.reduce((a, m) => a + matrix[l][m], 0);
  same += matrix[l][l];
  total += n;
  console.log(`${l.padEnd(9)} ${String(n).padStart(5)} → ${LEVELS.map((m) => String(matrix[l][m]).padStart(4)).join(" ")}`);
}
const kept = (m: Record<string, number>) => m.coeur + m.solide + m.tremplin;
const agreeKeep = LEVELS.reduce((a, l) => a + (l === "ecartee" ? matrix[l].ecartee : kept(matrix[l])), 0);
profileMatrices.forEach((m, i) => {
  const n = LEVELS.reduce((a, l) => a + LEVELS.reduce((b, k) => b + m[l][k], 0), 0);
  const eq = LEVELS.reduce((a, l) => a + m[l][l], 0);
  const keep = LEVELS.reduce((a, l) => a + (l === "ecartee" ? m[l].ecartee : m[l].coeur + m[l].solide + m[l].tremplin), 0);
  const kept = (lv: string) => m[lv].coeur + m[lv].solide;
  console.log(`Profil ${i + 1} : ${n} offres, même niveau ${n ? Math.round((100 * eq) / n) : 0} %, garder/écarter ${n ? Math.round((100 * keep) / n) : 0} %, coups de cœur et solides de l'IA gardés en coeur/solide par les règles : ${kept("coeur") + kept("solide")}/${LEVELS.slice(0, 2).reduce((a, l) => a + LEVELS.reduce((b, k) => b + m[l][k], 0), 0)}`);
});
console.log(`Même niveau : ${total ? Math.round((100 * same) / total) : 0} % de ${total}`);
console.log(`Même décision garder / écarter : ${total ? Math.round((100 * agreeKeep) / total) : 0} %`);
