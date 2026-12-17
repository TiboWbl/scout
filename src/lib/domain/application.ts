export const STAGES = ["a_postuler", "postule", "entretien", "offre", "refuse", "archive"] as const;
export type Stage = (typeof STAGES)[number];

export const STAGE_LABELS: Record<Stage, string> = {
  a_postuler: "À postuler",
  postule: "Postulé",
  entretien: "Entretien",
  offre: "Offre",
  refuse: "Refusé",
  archive: "Archivé",
};

export type Application = {
  id: string;
  offer_id: string | null;
  title: string;
  company: string;
  url: string | null;
  stage: Stage;
  applied_at: string | null;
  notes: string;
  contact: string;
  interview_at: string | null;
  followed_up_at: string | null;
  origin: "scout" | "added";
  created_at: string;
  updated_at: string;
  stage_changed_at: string | null;
  refusal_reason: RefusalReason | null;
};

export const FOLLOW_UP_DAYS = 7;

// A follow-up is suggested a week after applying, then a week after the last one; never pushy.
export function followUpDue(a: Pick<Application, "stage" | "applied_at" | "followed_up_at">, now = Date.now()): boolean {
  if (a.stage !== "postule") return false;
  const since = a.followed_up_at ?? a.applied_at;
  return Boolean(since) && now - new Date(since!).getTime() >= FOLLOW_UP_DAYS * 86_400_000;
}

export function isUpcoming(iso: string | null, now = Date.now()): boolean {
  return Boolean(iso) && new Date(iso!).getTime() > now;
}

// ---- Suivi, refait le 17 décembre 2026: what to do now, the week, what got in the way. ----

export const REFUSAL_REASONS = ["experience", "profil", "pourvu", "sans_explication"] as const;
export type RefusalReason = (typeof REFUSAL_REASONS)[number];
export const REFUSAL_LABELS: Record<RefusalReason, string> = {
  experience: "L'expérience",
  profil: "Le profil ou les compétences",
  pourvu: "Poste pourvu",
  sans_explication: "Pas d'explication",
};

const DAY = 86_400_000;
const daysSince = (iso: string, now: number) => Math.floor((now - new Date(iso).getTime()) / DAY);

// Monday 00:00 in Paris, as an instant: the week the figures count.
export function weekStart(now = Date.now()): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", year: "numeric", month: "numeric", day: "numeric", weekday: "short", hour: "numeric", hourCycle: "h23" })
      .formatToParts(new Date(now))
      .map((p) => [p.type, p.value]),
  );
  const back = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(parts.weekday);
  // Paris is 1 or 2 hours ahead of UTC: the hour of Paris midnight in UTC is read on that very day.
  const day = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day) - back);
  const offsetHours = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", hour: "numeric", hourCycle: "h23" }).format(new Date(day + 12 * 3_600_000))) - 12;
  return day - offsetHours * 3_600_000;
}

type Tracked = Pick<Application, "stage" | "applied_at" | "interview_at" | "followed_up_at" | "created_at"> & { stage_changed_at?: string | null; refusal_reason?: RefusalReason | null };

export type WeekStats = { sent: number; sentBefore: number; replies: number; interviews: number };
// This week, from Monday: applications sent (and last week's, to compare), replies (an interview, an offer
// or a refusal), interviews held or planned.
export function weekStats(items: Tracked[], now = Date.now()): WeekStats {
  const start = weekStart(now);
  const before = start - 7 * DAY;
  const at = (iso: string | null | undefined) => (iso ? new Date(iso).getTime() : NaN);
  const replied = (i: Tracked) => ["entretien", "offre", "refuse"].includes(i.stage) && at(i.stage_changed_at) >= start;
  return {
    sent: items.filter((i) => at(i.applied_at) >= start).length,
    sentBefore: items.filter((i) => at(i.applied_at) >= before && at(i.applied_at) < start).length,
    replies: items.filter(replied).length,
    interviews: items.filter((i) => at(i.interview_at) >= start && at(i.interview_at) < start + 7 * DAY).length,
  };
}

// Three weeks without a reply despite a follow-up: time to decide, not to wait.
export const SILENCE_DAYS = 21;

export type Todo<T> = { kind: "entretien" | "relance" | "silence" | "a_postuler" | "plus_en_ligne"; item: T; days: number };
// What to do now, the most pressing first: an interview within a week, a follow-up due, a silence to
// settle, an offer spotted a week ago (or no longer online) not applied to yet.
export function todos<T extends Tracked & { offer_archived?: boolean }>(items: T[], now = Date.now()): Todo<T>[] {
  const out: Todo<T>[] = [];
  for (const item of items) {
    if (item.stage === "entretien" && isUpcoming(item.interview_at, now) && new Date(item.interview_at!).getTime() - now < 7 * DAY)
      out.push({ kind: "entretien", item, days: Math.floor((new Date(item.interview_at!).getTime() - now) / DAY) });
    else if (item.stage === "postule" && item.applied_at && item.followed_up_at && daysSince(item.applied_at, now) >= SILENCE_DAYS && followUpDue(item, now))
      out.push({ kind: "silence", item, days: daysSince(item.applied_at, now) });
    else if (followUpDue(item, now)) out.push({ kind: "relance", item, days: daysSince(item.followed_up_at ?? item.applied_at!, now) });
    else if (item.stage === "a_postuler" && item.offer_archived) out.push({ kind: "plus_en_ligne", item, days: daysSince(item.created_at, now) });
    else if (item.stage === "a_postuler" && daysSince(item.created_at, now) >= 7) out.push({ kind: "a_postuler", item, days: daysSince(item.created_at, now) });
  }
  const order = { entretien: 0, relance: 1, silence: 2, plus_en_ligne: 3, a_postuler: 4 };
  return out.sort((a, b) => order[a.kind] - order[b.kind] || (a.kind === "entretien" ? a.days - b.days : b.days - a.days));
}

// A short follow-up, ready to copy: polite, specific, never pushy, and without a word whose ending
// depends on who writes it. The second one says it is the last.
export function followUpMessage(item: Pick<Application, "title" | "company" | "applied_at" | "followed_up_at">): string {
  const sent = item.applied_at ? ` le ${new Date(item.applied_at).toLocaleDateString("fr-FR", { day: "numeric", month: "long", timeZone: "Europe/Paris" })}` : "";
  return item.followed_up_at
    ? `Bonjour,\n\nJe reviens vers vous une dernière fois au sujet de ma candidature au poste de ${item.title}${sent}. Le poste et ${item.company} m'intéressent toujours beaucoup : si le recrutement avance, ce serait un plaisir d'en parler, et sinon un mot pour me le dire m'aiderait à avancer.\n\nBien cordialement,`
    : `Bonjour,\n\nJe me permets de revenir vers vous au sujet de ma candidature au poste de ${item.title}, envoyée${sent}. Le poste m'intéresse toujours beaucoup, et ce serait un plaisir d'échanger avec vous sur ce que je pourrais apporter à ${item.company}.\n\nJe reste disponible à votre convenance.\n\nBien cordialement,`;
}

// The list's order: the next step first (an interview, then what is waiting on the person), the oldest
// waiting first among applications sent; refusals and archives are shown apart.
export function urgency(i: Tracked, now = Date.now()): number {
  if (i.stage === "entretien" && isUpcoming(i.interview_at, now)) return new Date(i.interview_at!).getTime() - now;
  if (i.stage === "offre") return 1 * 365 * DAY;
  if (i.stage === "entretien") return 2 * 365 * DAY;
  if (followUpDue(i, now)) return 3 * 365 * DAY;
  if (i.stage === "a_postuler") return 4 * 365 * DAY - daysSince(i.created_at, now) * DAY;
  if (i.stage === "postule") return 5 * 365 * DAY - (i.applied_at ? daysSince(i.applied_at, now) : 0) * DAY;
  return 6 * 365 * DAY;
}
