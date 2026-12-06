// Reads each offer once, for everyone: the facts each person's sort is built on (see lib/scoring/facts).
// Only offers that some search could keep (they pass its gates, with a title close to its roles, or
// come from a favourite company), newest first, within a time budget; the rest wait for the next pass.
// Usage: npm run facts -- [--minutes 20]. Logs aggregated counts only (CI logs are public).
import { config } from "dotenv";

config({ path: ".env.local", quiet: true });

const { createAdminClient } = await import("@/lib/supabase/admin");
const { getLlm, LlmUnavailableError } = await import("@/lib/llm");
const { Criteria } = await import("@/lib/domain/criteria");
const { prefilter } = await import("@/lib/scoring/prefilter");
const { titleRelevance } = await import("@/lib/scoring/relevance");
const { readOffer, saveFacts } = await import("@/lib/scoring/facts");
const { completeOffers, isExcerptOnly } = await import("@/lib/collect/complete");
const { appendFileSync } = await import("node:fs");

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const budgetMs = Number(arg("minutes") ?? 20) * 60_000;
// Several machines side by side (--shard 3 --shards 8): each reads its own share of the offers, by id.
const shards = Math.max(1, Number(arg("shards") ?? 1));
const shard = Number(arg("shard") ?? 0) % shards;
const mine = (id: string) => shards === 1 || parseInt(id.replace(/-/g, "").slice(-6), 16) % shards === shard;
const started = Date.now();
const db = createAdminClient();

const { data: ps } = await db.from("profiles").select("criteria, cv_summary").not("onboarded_at", "is", null);
const searches = (ps ?? []).map((p) => {
  const c = Criteria.parse(p.criteria ?? {});
  return { c, years: c.experienceYears ?? (p.cv_summary as { experienceYears?: number } | null)?.experienceYears ?? null };
});
const { data: favs } = await db.from("favorite_companies").select("company_id");
const favorite = new Set((favs ?? []).map((f) => f.company_id as string));

// Offers not read yet: online, with a text, and not in offer_facts.
type Row = { id: string; title: string; location_raw: string | null; places: unknown; remote: string; remote_scope: string[] | null; contract: string; experience_min_years: number | null; experience_level: string | null; company_id: string | null; has_description: boolean; first_seen_at: string; company: { name: string } | null };
const read = new Set<string>();
for (let f = 0; ; f += 1000) {
  const { data } = await db.from("offer_facts").select("offer_id").range(f, f + 999);
  for (const r of data ?? []) read.add(r.offer_id as string);
  if (!data || data.length < 1000) break;
}
const rows: Row[] = [];
for (let f = 0; ; f += 1000) {
  const { data } = await db.from("offers").select("id, title, location_raw, places, remote, remote_scope, contract, experience_min_years, experience_level, company_id, has_description, first_seen_at, company:companies(name)").is("archived_at", null).eq("has_description", true).order("first_seen_at", { ascending: false }).range(f, f + 999);
  rows.push(...((data ?? []) as unknown as Row[]).filter((r) => !read.has(r.id)));
  if (!data || data.length < 1000) break;
}
const wanted = rows.filter(
  (o) =>
    mine(o.id) &&
    ((o.company_id && favorite.has(o.company_id)) ||
      // A V.I.E. is sorted whatever its title for whoever seeks one.
      (o.contract === "vie" && searches.some(({ c }) => c.contracts.includes("vie"))) || searches.some(({ c, years }) => titleRelevance(o.title, c) >= 3 && prefilter({ ...o, companyName: o.company?.name ?? "" } as never, c, years).pass)),
);

const llm = (() => {
  try {
    return getLlm();
  } catch {
    return null;
  }
})();
let done = 0;
let unreadable = 0;
let llmDown = !llm;
if (llm) {
  // Engine excerpts are completed with the full posting first: a 500-character excerpt is never read.
  await completeOffers(db, wanted.slice(0, 200).map((o) => o.id)).catch(() => null);
  const queue = [...wanted];
  const worker = async () => {
    while (queue.length && Date.now() - started < budgetMs && !llmDown) {
      const o = queue.shift()!;
      const { data: full } = await db.from("offers").select("description, sources").eq("id", o.id).single();
      if (!full?.description || isExcerptOnly({ description: full.description, sources: full.sources })) continue;
      try {
        const facts = await readOffer(llm, { title: o.title, company: o.company?.name ?? "", description: full.description });
        if (!facts) {
          // Read, but nothing usable: recorded as such, so the sort goes on with its title alone.
          await db.from("offer_facts").upsert({ offer_id: o.id, model: llm.name, read_at: new Date().toISOString() });
          unreadable++;
          continue;
        }
        await saveFacts(db, o, facts, llm.name);
        done++;
      } catch (error) {
        if (error instanceof LlmUnavailableError) llmDown = true;
        else unreadable++;
      }
    }
  };
  await Promise.all(Array.from({ length: Number(process.env.FACTS_CONCURRENCY) || 3 }, worker));
}
console.log(`Offres lues une fois pour tous : ${done} (${unreadable} illisibles), ${Math.max(0, wanted.length - done - unreadable)} en attente, ${Math.round((Date.now() - started) / 1000)} s`);
if (llmDown) console.log("IA indisponible : les offres restantes seront lues au prochain passage");
if (llmDown && process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, "llm_down=true\n");
