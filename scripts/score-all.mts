// Scores what is new for every person, after each collection. Usage: npm run score:all
// Logs aggregated counts only: these logs are public in CI (no email, no profile, no per-person score).
import { config } from "dotenv";

config({ path: ".env.local", quiet: true });

const { createAdminClient } = await import("@/lib/supabase/admin");
const { capStandingPostings, runScoring } = await import("@/lib/scoring/engine");
const { LlmUnavailableError } = await import("@/lib/llm");
const { appendFileSync } = await import("node:fs");

const db = createAdminClient();
const started = Date.now();
const { data: profiles } = await db.from("profiles").select("id").not("onboarded_at", "is", null);

let judged = 0;
let unfinished = 0;
// The model refusing (down, or no longer served): the offers wait for the next pass; never a crash.
let llmDown = false;
for (const { id } of profiles ?? []) {
  // Same engine as the site, without the serverless time limit: calls until nothing is left.
  let failures = 0;
  for (let call = 0; call < 40; call++) {
    // A model hiccup (rate limit, network) waits and retries; it never stops the others.
    // Four minutes per pass: no serverless limit here, many batches in flight at the allowed pace.
    const progress = await runScoring(db, id, 240_000, db).catch((e) => {
      if (e instanceof LlmUnavailableError) llmDown = true;
      return null;
    });
    if (!progress) {
      // The model is down: no use waiting for the next profiles, they would wait the same.
      if (llmDown) {
        unfinished++;
        break;
      }
      if (++failures >= 3) {
        unfinished++;
        break;
      }
      await new Promise((r) => setTimeout(r, 20_000));
      continue;
    }
    judged += progress.scoredNow;
    if (progress.remaining === 0) break;
    // Only offers not read yet are left: they wait for the next reading, calling again changes nothing.
    if (progress.scoredNow === 0 && process.env.SORT_MODE !== "llm") {
      unfinished++;
      break;
    }
    if (call === 39) unfinished++;
  }
}
const standing = await capStandingPostings(db).catch(() => 0);
console.log(`Annonces permanentes retirées des coups de cœur : ${standing}`);
if (llmDown) console.log("IA indisponible : les offres restantes seront triées au prochain passage");
// Read by the alert step: one email when such an outage starts (see scripts/alert.mts).
if (llmDown && process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, "llm_down=true\n");
console.log(`${profiles?.length ?? 0} profil(s), ${judged} offre(s) triée(s), ${unfinished} profil(s) à terminer au prochain passage, ${Math.round((Date.now() - started) / 1000)} s`);
