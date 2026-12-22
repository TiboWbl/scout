// Reads again the experience asked in every offer online, after a change in how it is read
// (lib/domain/signals). Offers whose experience changed go back to the sort: run score:all after it.
// Usage: npm run reread [-- --dry]. Logs aggregated counts only.
import { config } from "dotenv";
import pg from "pg";

config({ path: ".env.local", quiet: true });

const { detectExperience, detectExperienceLevel, detectWishedYears, experienceQuote } = await import("@/lib/domain/signals");
const url = process.env.SUPABASE_DB_URL;
if (!url) {
  console.error("SUPABASE_DB_URL is missing from .env.local");
  process.exit(1);
}
const dry = process.argv.includes("--dry");
const db = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await db.connect();

type Row = { id: string; description: string; experience_min_years: number | null; experience_max_years: number | null; experience_level: string | null; experience_quote: string | null };
const tally = { lues: 0, citations: 0, "expérience modifiée": 0, écrites: 0 };
let last = "00000000-0000-0000-0000-000000000000";
for (;;) {
  const { rows } = await db.query<Row>(
    "select id, description, experience_min_years::float8 as experience_min_years, experience_max_years, experience_level, experience_quote from public.offers where archived_at is null and description is not null and description <> '' and id > $1 order by id limit 400",
    [last],
  );
  if (rows.length === 0) break;
  last = rows[rows.length - 1].id;
  const changed: string[] = [];
  const out = rows.flatMap((o) => {
    const range = detectExperience(o.description);
    const level = detectExperienceLevel(o.description);
    const quote = experienceQuote(o.description);
    tally.lues++;
    if (quote) tally.citations++;
    // Years given by the source itself (a structured field), or by the model with its sentence, stay when
    // the text names none, unless the text only wishes for them.
    const kept = range.min === null && o.experience_min_years !== null && detectWishedYears(o.description) !== o.experience_min_years;
    const min = kept ? o.experience_min_years : range.min;
    const max = kept ? o.experience_max_years : range.max;
    const moved = min !== o.experience_min_years || max !== o.experience_max_years || level !== o.experience_level;
    if (moved) changed.push(o.id);
    return moved || quote !== o.experience_quote ? [{ id: o.id, min, max, level, quote }] : [];
  });
  tally["expérience modifiée"] += changed.length;
  tally.écrites += out.length;
  if (dry || out.length === 0) continue;
  await db.query("begin");
  await db.query(
    `update public.offers o set experience_min_years = x.min, experience_max_years = x.max, experience_level = x.level, experience_quote = x.quote
     from jsonb_to_recordset($1::jsonb) as x(id uuid, min numeric, max int, level text, quote text) where o.id = x.id`,
    [JSON.stringify(out)],
  );
  // Their verdicts rest on what changed: given again at the next sort.
  if (changed.length) await db.query("delete from public.offer_scores where offer_id = any($1::uuid[]) and scored_by in ('prefilter', 'rules')", [changed]);
  await db.query("commit");
}
await db.end();
console.log(`${dry ? "(essai, rien d'écrit) " : ""}${Object.entries(tally).map(([k, v]) => `${v} ${k}`).join(", ")}`);
