// Tells the person who runs Scout that the scheduled job failed, by email (the Gmail account that sends
// the digests writes to itself), once per outage: while the same problem lasts, no new email. A pass that
// runs clean closes it (npm run alert -- --clear). Usage: npm run alert -- [--llm | --clear].
// Logs nothing personal (CI logs are public).
import { config } from "dotenv";
import nodemailer from "nodemailer";

config({ path: ".env.local", quiet: true });

const { createAdminClient } = await import("@/lib/supabase/admin");
const db = createAdminClient();

if (process.argv.includes("--clear")) {
  await db.from("ops_alerts").delete().neq("kind", "");
  console.log("aucune panne en cours");
  process.exit(0);
}

const kind = process.argv.includes("--llm") ? "llm" : "job";
const run = process.env.GITHUB_SERVER_URL && process.env.GITHUB_RUN_ID ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : null;
const { data: open } = await db.from("ops_alerts").select("kind").eq("kind", kind).maybeSingle();
if (open) {
  await db.from("ops_alerts").update({ last_run: run }).eq("kind", kind);
  console.log("panne déjà signalée : pas de nouvel email");
  process.exit(0);
}

const user = process.env.GMAIL_USER;
const pass = process.env.GMAIL_APP_PASSWORD;
if (!user || !pass) {
  console.log("alerte non envoyée : email non configuré");
  process.exit(0);
}
const text =
  kind === "llm"
    ? "L'IA de Scout ne répond plus : les nouvelles offres attendent d'être triées. La collecte, le marché et le reste continuent.\n\nScout réessaie à chaque passage. Tu ne recevras pas d'autre email pour cette panne."
    : "Le passage planifié de Scout s'est arrêté sur une erreur. Les offres de ce passage ne sont peut-être pas à jour.\n\nLe passage suivant réessaiera de lui-même. Tu ne recevras pas d'autre email tant que le problème dure.";
await nodemailer.createTransport({ service: "gmail", auth: { user, pass } }).sendMail({
  from: `Scout <${user}>`,
  to: user,
  subject: kind === "llm" ? "Scout : l'IA ne répond plus" : "Scout : la collecte ou le tri a échoué",
  text: `${text}${run ? `\n\nLe détail : ${run}` : ""}`,
});
await db.from("ops_alerts").upsert({ kind, opened_at: new Date().toISOString(), last_run: run });
console.log("alerte envoyée");
