"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  followUpDue,
  followUpMessage,
  isUpcoming,
  REFUSAL_LABELS,
  REFUSAL_REASONS,
  STAGE_LABELS,
  STAGES,
  todos as todosOf,
  urgency,
  weekStats,
  type Application,
  type Stage,
  type Todo,
} from "@/lib/domain/application";
import { tintStyle } from "@/lib/design/color";
import { shortDate } from "@/lib/format";
import { AddOffer } from "@/components/add-offer";
import { CompanyLogo } from "@/components/company-logo";
import { ArrowIcon } from "@/components/icons";
import { useConfirm } from "@/components/confirm";
import { InterviewPrep } from "./interview-prep";

import type { BoardItem } from "@/lib/views/board";
type Patch = Partial<Pick<Application, "stage" | "notes" | "contact" | "applied_at" | "interview_at" | "followed_up_at" | "refusal_reason">>;

// Refused and archived share the last column: presented soberly, never front and centre.
const COLUMNS: { title: string; stages: Stage[] }[] = [
  { title: "À postuler", stages: ["a_postuler"] },
  { title: "Postulé", stages: ["postule"] },
  { title: "Entretien", stages: ["entretien"] },
  { title: "Offre", stages: ["offre"] },
  { title: "Refusé ou archivé", stages: ["refuse", "archive"] },
];
const CLOSED: Stage[] = ["refuse", "archive"];

// <input type="date|datetime-local"> speaks local time without zone; the API stores ISO instants.
const toInput = (iso: string | null, withTime: boolean) => {
  if (!iso) return "";
  const d = new Date(iso);
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString();
  return withTime ? local.slice(0, 16) : local.slice(0, 10);
};
const fromInput = (value: string) => (value ? new Date(value).toISOString() : null);
const when = (iso: string) => new Date(iso).toLocaleString("fr-FR", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" });
const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? "s" : ""}`;
const daysAgo = (iso: string) => {
  const d = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  return d <= 0 ? "aujourd'hui" : d === 1 ? "hier" : `il y a ${d} jours`;
};

// Where an application stands, in a few words.
function statusLine(i: BoardItem): string {
  if (i.stage === "entretien") return isUpcoming(i.interview_at) ? `Entretien ${when(i.interview_at!)}` : "En entretien";
  if (i.stage === "offre") return "Offre reçue";
  if (i.stage === "refuse") return `Refus reçu${i.stage_changed_at ? ` le ${shortDate(i.stage_changed_at)}` : ""}`;
  if (i.stage === "archive") return "Archivée";
  if (i.stage === "postule") return `Postulé ${i.applied_at ? daysAgo(i.applied_at) : ""}${i.followed_up_at ? `, relancé le ${shortDate(i.followed_up_at)}` : ""}`;
  return `${i.origin === "added" ? "Ajoutée" : "Repérée par Scout"} ${daysAgo(i.created_at)}`;
}

// The list or the columns: the person's choice, remembered on this device.
type View = "liste" | "colonnes";
const VIEW_KEY = "scout.suivi.vue";
const viewListeners = new Set<() => void>();
const viewStore = {
  subscribe: (fn: () => void) => {
    viewListeners.add(fn);
    return () => {
      viewListeners.delete(fn);
    };
  },
  get: (): View => (localStorage.getItem(VIEW_KEY) === "colonnes" ? "colonnes" : "liste"),
  set: (v: View) => {
    localStorage.setItem(VIEW_KEY, v);
    viewListeners.forEach((fn) => fn());
  },
};

// Suivi tells what to do now, where the week stands, then every application, the next step first.
// demo: everything works during the visit, nothing is saved; adding an offer is explained instead.
export function Board({ items: initial, goal: initialGoal = null, demo = false, base = "", addUrl = null }: { items: BoardItem[]; goal?: number | null; demo?: boolean; base?: string; addUrl?: string | null }) {
  const router = useRouter();
  const [items, setItems] = useState(initial);
  const [goal, setGoal] = useState<number | null>(initialGoal);
  const { confirm, dialog } = useConfirm();
  const [adding, setAdding] = useState(addUrl !== null && !demo);
  const [demoNote, setDemoNote] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const view = useSyncExternalStore(viewStore.subscribe, viewStore.get, (): View => "liste");
  // Drag and drop between columns (the stage menu on each card does the same on touch and keyboard).
  const [dragged, setDragged] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(t);
  }, [toast]);

  function drop(col: (typeof COLUMNS)[number]) {
    const card = items.find((i) => i.id === dragged);
    setDragged(null);
    setOver(null);
    if (!card || col.stages.includes(card.stage)) return;
    patch(card.id, { stage: col.stages[0] });
  }

  async function patch(id: string, body: Patch) {
    const now = new Date().toISOString();
    setItems((prev) =>
      prev.map((i) => {
        if (i.id !== id) return i;
        const moved = Boolean(body.stage && body.stage !== i.stage);
        // Moved past "À postuler" without a date: today is the date (the server does the same).
        return { ...i, ...body, ...(moved ? { stage_changed_at: now } : {}), ...(moved && body.stage !== "a_postuler" && !i.applied_at ? { applied_at: now } : {}) };
      }),
    );
    if (demo) return;
    await fetch(`/api/applications/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    // The menu's count of things to do must see the change.
    router.refresh();
  }

  async function remove(id: string) {
    const item = items.find((i) => i.id === id);
    if (!(await confirm({ title: "Retirer du suivi ?", detail: item ? `« ${item.title} » chez ${item.company} disparaît de ton suivi, avec tes notes.` : undefined, action: "Retirer" }))) return;
    setItems((prev) => prev.filter((i) => i.id !== id));
    if (demo) return;
    await fetch(`/api/applications/${id}`, { method: "DELETE" });
    router.refresh();
  }

  async function saveGoal(value: number | null) {
    setGoal(value);
    if (demo) return;
    await fetch("/api/settings", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ weeklyGoal: value }) });
  }

  async function copyFollowUp(item: BoardItem) {
    await navigator.clipboard.writeText(followUpMessage(item)).catch(() => undefined);
    setToast("Relance copiée : colle-la en réponse à ta candidature, puis clique sur « J'ai relancé ».");
  }

  const todos = useMemo(() => todosOf(items), [items]);
  const sent = items.filter((i) => i.applied_at).length;
  const replies = items.filter((i) => ["entretien", "offre", "refuse"].includes(i.stage)).length;
  const interviews = items.filter((i) => i.stage === "entretien" || i.stage === "offre").length;
  const open = items.filter((i) => !CLOSED.includes(i.stage)).sort((a, b) => urgency(a) - urgency(b));
  const closed = items.filter((i) => CLOSED.includes(i.stage)).sort((a, b) => (b.stage_changed_at ?? "").localeCompare(a.stage_changed_at ?? ""));
  const row = (item: BoardItem) => (
    <li key={item.id}>
      <Row item={item} onPatch={(b) => patch(item.id, b)} onRemove={() => remove(item.id)} demo={demo} base={base} />
    </li>
  );

  return (
    <div className="px-1 pb-16 pt-3 md:px-2">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl font-extrabold tracking-tight md:text-5xl">Suivi</h1>
          <p className="mt-2 text-[15px] text-muted">
            {items.length === 0
              ? "Tes candidatures vivent ici, celles de Scout comme celles trouvées ailleurs."
              : `${plural(sent, "candidature")} envoyée${sent > 1 ? "s" : ""}${sent > 0 ? `, ${plural(replies, "réponse")}${sent >= 5 ? ` (${Math.round((replies / sent) * 100)} %)` : ""}` : ""}${interviews ? `, ${plural(interviews, "entretien")} obtenu${interviews > 1 ? "s" : ""}` : ""}.`}
          </p>
        </div>
        <button type="button" onClick={() => (demo ? setDemoNote(true) : setAdding(true))} className="rounded-xl bg-button px-4 py-2.5 text-sm font-semibold text-button-ink">
          Ajouter une offre trouvée ailleurs
        </button>
      </div>
      {demoNote && (
        <p role="status" className="mt-4 rounded-2xl bg-violet-soft px-4 py-3 text-sm text-violet-ink">
          Désactivé en démo. Dans ton compte, tu colles l&apos;adresse d&apos;une offre vue sur WTTJ ou LinkedIn : Scout la lit, te dit s&apos;il la connaissait déjà, la juge pour ton profil et l&apos;ajoute ici.
        </p>
      )}

      {items.length === 0 ? (
        <div className="mt-8 rounded-[22px] border border-line bg-surface p-6">
          <p className="font-display text-xl font-bold">Ton suivi commence à ta première candidature</p>
          <p className="mt-1.5 text-[15px] text-muted">
            Quand tu postules depuis Offres, Scout l&apos;ajoute ici. Il te dit ensuite quand relancer, te prépare le message de relance et tes entretiens, et compte ta semaine.
          </p>
          <Link href={`${base}/offres`} className="btn-soft mt-4 inline-flex">
            Voir mes offres
          </Link>
        </div>
      ) : (
        <>
          <div className="mt-6 grid gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
            <NowPanel todos={todos} demo={demo} base={base} onPatch={patch} onCopy={copyFollowUp} />
            <WeekPanel items={items} goal={goal} onGoal={saveGoal} base={base} />
          </div>

          <section className="mt-10">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-display text-2xl font-bold">
                Tes candidatures <span className="text-base font-medium text-muted">{open.length}</span>
              </h2>
              <div role="radiogroup" aria-label="Affichage" className="inline-flex rounded-xl border border-line bg-surface p-1">
                {(["liste", "colonnes"] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    role="radio"
                    aria-checked={view === v}
                    onClick={() => viewStore.set(v)}
                    className={`rounded-lg px-3 py-1.5 text-sm font-medium ${view === v ? "bg-button text-button-ink" : "text-muted hover:text-ink"}`}
                  >
                    {v === "liste" ? "Liste" : "Colonnes"}
                  </button>
                ))}
              </div>
            </div>

            {view === "liste" ? (
              <>
                {open.length === 0 && <p className="rounded-2xl bg-surface p-5 text-[15px] text-muted">Aucune candidature en cours.</p>}
                <ul className="space-y-2.5">{open.map(row)}</ul>
                {closed.length > 0 && (
                  <details className="group mt-6">
                    <summary className="cursor-pointer list-none text-[15px] font-medium text-muted hover:text-ink">
                      <span aria-hidden className="mr-1 inline-block transition-transform group-open:rotate-90">›</span>
                      Refusées et archivées · {closed.length}
                    </summary>
                    <ul className="mt-3 space-y-2.5">{closed.map(row)}</ul>
                  </details>
                )}
              </>
            ) : (
              <div className="grid grid-cols-1 gap-4 overflow-x-auto pb-2 md:grid-cols-[repeat(5,minmax(13.5rem,1fr))]">
                {COLUMNS.map((col) => {
                  const cards = items.filter((i) => col.stages.includes(i.stage)).sort((a, b) => urgency(a) - urgency(b));
                  return (
                    <section
                      key={col.title}
                      onDragOver={(e) => {
                        if (!dragged) return;
                        e.preventDefault();
                        setOver(col.title);
                      }}
                      onDragLeave={() => setOver((o) => (o === col.title ? null : o))}
                      onDrop={(e) => {
                        e.preventDefault();
                        drop(col);
                      }}
                      className={`min-w-[230px] rounded-[22px] p-1.5 transition-colors ${over === col.title ? "bg-brand-soft" : ""}`}
                    >
                      <h3 className="mb-3 flex items-baseline gap-2 font-display text-lg font-bold">
                        {col.title}
                        <span className="text-sm font-medium text-muted">{cards.length}</span>
                      </h3>
                      <div className="space-y-3">
                        {cards.map((card) => (
                          <div
                            key={card.id}
                            draggable
                            onDragStart={(e) => {
                              e.dataTransfer.effectAllowed = "move";
                              setDragged(card.id);
                            }}
                            onDragEnd={() => {
                              setDragged(null);
                              setOver(null);
                            }}
                            className={`cursor-grab active:cursor-grabbing ${dragged === card.id ? "opacity-50" : ""}`}
                          >
                            <Card item={card} onPatch={(b) => patch(card.id, b)} onRemove={() => remove(card.id)} demo={demo} base={base} />
                          </div>
                        ))}
                        {cards.length === 0 && dragged && <div className="h-20 rounded-[20px] border-2 border-dashed border-line" />}
                      </div>
                    </section>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}

      {adding && (
        <AddOffer
          initialUrl={addUrl ?? ""}
          onClose={() => {
            setAdding(false);
            // The server list includes what was just added (without "?ajouter", which would reopen the form).
            window.location.replace(window.location.pathname);
          }}
        />
      )}
      {toast && (
        <div className="fixed bottom-6 left-1/2 z-50 w-[min(92vw,520px)] -translate-x-1/2 animate-rise rounded-2xl bg-button px-5 py-3 text-center text-sm font-medium text-button-ink shadow-xl" role="status">
          {toast}
        </div>
      )}
      {dialog}
    </div>
  );
}

// "À faire maintenant": each line says what to do and offers the action itself.
function NowPanel({ todos, demo, base, onPatch, onCopy }: { todos: Todo<BoardItem>[]; demo: boolean; base: string; onPatch: (id: string, b: Patch) => void; onCopy: (i: BoardItem) => void }) {
  const small = "rounded-xl px-3.5 py-2 text-[13px] font-semibold";
  return (
    <section className="rounded-[22px] border border-line bg-surface p-5 md:p-6">
      <h2 className="font-display text-xl font-bold">À faire maintenant</h2>
      {todos.length === 0 ? (
        <p className="mt-3 flex items-center gap-2.5 text-[15px] text-muted">
          <span aria-hidden className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-mint-soft text-[13px] text-mint-ink">
            ✓
          </span>
          Rien d&apos;urgent : tout est à jour. Les prochaines offres t&apos;attendent dans Offres.
        </p>
      ) : (
        <ul className="mt-2 divide-y divide-line">
          {todos.map(({ kind, item, days }) => (
            <li key={item.id} className="flex flex-wrap items-center gap-3 py-3.5 last:pb-0">
              <CompanyLogo name={item.company} domain={item.domain} brand={item.brand} size={36} />
              <div className="min-w-[12rem] flex-1">
                <p className="text-[15px] font-semibold leading-snug">
                  {kind === "entretien" && `Entretien chez ${item.company}, ${days === 0 ? "très bientôt" : `dans ${plural(days, "jour")}`}`}
                  {kind === "relance" && `Relancer ${item.company}`}
                  {kind === "silence" && `${item.company} ne répond pas`}
                  {kind === "plus_en_ligne" && `L'offre de ${item.company} n'est plus en ligne`}
                  {kind === "a_postuler" && `Postuler chez ${item.company}`}
                </p>
                <p className="text-[13.5px] text-muted">
                  {kind === "entretien" && `${item.title}, ${when(item.interview_at!)}`}
                  {kind === "relance" && `${item.followed_up_at ? "Dernière relance" : "Candidature envoyée"} il y a ${days} jours, sans réponse. Une relance courte montre ta motivation.`}
                  {kind === "silence" && `${days} jours depuis ta candidature, malgré ta relance. Une dernière relance, ou tu passes à la suite.`}
                  {kind === "plus_en_ligne" && `${item.title} : le poste a sans doute été pourvu.`}
                  {kind === "a_postuler" && `Repérée il y a ${days} jours : les premières candidatures sont souvent lues en premier.`}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {kind === "entretien" && <InterviewPrep applicationId={item.id} demo={demo} compact />}
                {(kind === "relance" || kind === "silence") && (
                  <>
                    <button type="button" onClick={() => onCopy(item)} className={`${small} bg-button text-button-ink`}>
                      Copier {kind === "silence" ? "une dernière relance" : "la relance"}
                    </button>
                    <button type="button" onClick={() => onPatch(item.id, { followed_up_at: new Date().toISOString() })} className={`${small} border border-line`}>
                      J&apos;ai relancé
                    </button>
                  </>
                )}
                {kind === "a_postuler" &&
                  (item.offer_id ? (
                    <Link href={`${base}/offres?offre=${item.offer_id}`} className={`${small} bg-button text-button-ink`}>
                      Préparer ma candidature
                    </Link>
                  ) : item.url ? (
                    <a href={item.url} target="_blank" rel="noopener noreferrer" className={`${small} bg-button text-button-ink`}>
                      Voir l&apos;offre
                    </a>
                  ) : null)}
                {(kind === "silence" || kind === "a_postuler" || kind === "plus_en_ligne") && (
                  <button type="button" onClick={() => onPatch(item.id, { stage: "archive" })} className={`${small} border border-line text-muted`}>
                    {kind === "a_postuler" ? "Ça ne m'intéresse plus" : "Archiver"}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const GOALS = [3, 5, 10];

// "Ta semaine": what was done since Monday, against the person's own goal, and what the refusals say.
function WeekPanel({ items, goal, onGoal, base }: { items: BoardItem[]; goal: number | null; onGoal: (g: number | null) => void; base: string }) {
  const week = weekStats(items);
  const [editing, setEditing] = useState(false);
  const refused = (r: string) => items.filter((i) => i.stage === "refuse" && i.refusal_reason === r).length;
  const experience = refused("experience");
  const profile = refused("profil");
  const tiles: [number, string, string | null][] = [
    [week.sent, `candidature${week.sent > 1 ? "s" : ""} envoyée${week.sent > 1 ? "s" : ""}`, `${week.sentBefore} la semaine dernière`],
    [week.replies, `réponse${week.replies > 1 ? "s" : ""} reçue${week.replies > 1 ? "s" : ""}`, null],
    [week.interviews, `entretien${week.interviews > 1 ? "s" : ""}`, null],
  ];
  const pick = (g: number | null) => {
    onGoal(g);
    setEditing(false);
  };
  return (
    <section className="rounded-[22px] border border-line bg-surface p-5 md:p-6">
      <h2 className="font-display text-xl font-bold">
        Ta semaine <span className="text-sm font-medium text-muted">depuis lundi</span>
      </h2>
      <div className="mt-3 grid grid-cols-3 gap-2">
        {tiles.map(([n, label, sub]) => (
          <div key={label} className="rounded-2xl bg-pill-solid px-3 py-3">
            <p className="font-display text-3xl font-extrabold tabular-nums">{n}</p>
            <p className="text-[13px] leading-tight">{label}</p>
            {sub && <p className="mt-0.5 text-[12px] text-muted">{sub}</p>}
          </div>
        ))}
      </div>

      <div className="mt-4">
        {goal && !editing ? (
          <>
            <div className="flex items-baseline justify-between gap-2 text-[14px]">
              <span>
                <span className="font-semibold">
                  {Math.min(week.sent, goal)} sur {goal}
                </span>{" "}
                {week.sent >= goal ? "candidatures : objectif atteint, bravo." : "candidatures visées cette semaine"}
              </span>
              <button type="button" onClick={() => setEditing(true)} className="text-[13px] font-medium text-muted hover:text-ink">
                Modifier
              </button>
            </div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-pill-solid" role="progressbar" aria-valuemin={0} aria-valuemax={goal} aria-valuenow={Math.min(week.sent, goal)} aria-label="Objectif de la semaine">
              <div className="h-full rounded-full bg-brand transition-[width]" style={{ width: `${Math.min(100, (week.sent / goal) * 100)}%` }} />
            </div>
          </>
        ) : (
          <div className="flex flex-wrap items-center gap-2 text-[14px]">
            <span className="text-muted">{goal ? "Ton objectif par semaine :" : "Te fixer un objectif par semaine ?"}</span>
            {GOALS.map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => pick(g)}
                className={`rounded-full border px-3 py-1 text-[13px] font-medium ${goal === g ? "border-transparent bg-button text-button-ink" : "border-line hover:border-ink"}`}
              >
                {g}
              </button>
            ))}
            {goal && (
              <button type="button" onClick={() => pick(null)} className="text-[13px] font-medium text-muted hover:text-ink">
                Sans objectif
              </button>
            )}
          </div>
        )}
      </div>

      {(experience >= 2 || profile >= 2) && (
        <p className="mt-4 rounded-xl bg-violet-soft px-3.5 py-2.5 text-[13.5px] text-violet-ink">
          {experience >= 2 ? (
            <>
              {experience} refus pour l&apos;expérience : vise d&apos;abord les offres ouvertes aux débutants, avec le filtre Junior dans{" "}
              <Link href={`${base}/offres`} className="font-semibold underline underline-offset-2">
                Offres
              </Link>
              .
            </>
          ) : (
            <>
              {profile} refus sur le profil : regarde dans{" "}
              <Link href={`${base}/cv`} className="font-semibold underline underline-offset-2">
                Mon CV
              </Link>{" "}
              les compétences que ton marché demande et que ton CV ne montre pas encore.
            </>
          )}
        </p>
      )}
    </section>
  );
}

// After a refusal: what got in the way, in one click, optional. It feeds the advice of "Ta semaine".
function RefusalPrompt({ item, onPatch }: { item: BoardItem; onPatch: (b: Patch) => void }) {
  if (item.refusal_reason)
    return (
      <p className="text-[13px] text-muted">
        Ce qui a coincé : <span className="font-medium text-ink">{REFUSAL_LABELS[item.refusal_reason].toLowerCase()}</span>{" "}
        <button type="button" onClick={() => onPatch({ refusal_reason: null })} className="underline underline-offset-2 hover:text-ink">
          changer
        </button>
      </p>
    );
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-[13px]">
      <span className="text-muted">Qu&apos;est-ce qui a coincé ?</span>
      {REFUSAL_REASONS.map((r) => (
        <button key={r} type="button" onClick={() => onPatch({ refusal_reason: r })} className="rounded-full border border-line px-2.5 py-1 font-medium hover:border-ink">
          {REFUSAL_LABELS[r]}
        </button>
      ))}
    </div>
  );
}

// Contact, dates and notes, the offer's link: opened on demand, the same in the list and the columns.
function Details({ item, onPatch, onRemove }: { item: BoardItem; onPatch: (b: Patch) => void; onRemove: () => void }) {
  const [notes, setNotes] = useState(item.notes);
  const [contact, setContact] = useState(item.contact);
  return (
    <div className="space-y-2.5 text-[13px]">
      <label className="block">
        <span className="text-muted">Contact</span>
        <input
          value={contact}
          onChange={(e) => setContact(e.target.value)}
          onBlur={() => contact !== item.contact && onPatch({ contact })}
          placeholder="Nom, rôle, email…"
          className="mt-1 w-full rounded-xl border border-line bg-pill px-2.5 py-2 text-sm placeholder:text-muted"
        />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className="text-muted">Candidature</span>
          <input type="date" value={toInput(item.applied_at, false)} onChange={(e) => onPatch({ applied_at: fromInput(e.target.value) })} className="mt-1 w-full rounded-xl border border-line bg-pill px-2 py-2 text-sm" />
        </label>
        <label className="block">
          <span className="text-muted">Entretien</span>
          <input type="datetime-local" value={toInput(item.interview_at, true)} onChange={(e) => onPatch({ interview_at: fromInput(e.target.value) })} className="mt-1 w-full rounded-xl border border-line bg-pill px-2 py-2 text-sm" />
        </label>
      </div>
      <label className="block">
        <span className="text-muted">Notes</span>
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          onBlur={() => notes !== item.notes && onPatch({ notes })}
          rows={3}
          placeholder="Prochaine étape, impressions…"
          className="mt-1 w-full rounded-xl border border-line bg-pill p-2.5 text-sm placeholder:text-muted"
        />
      </label>
      <div className="flex items-center justify-between">
        {item.url ? (
          <a href={item.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 font-medium">
            Voir l&apos;offre <ArrowIcon className="h-3.5 w-3.5" />
          </a>
        ) : (
          <span />
        )}
        <button type="button" onClick={onRemove} className="btn-soft">
          Retirer du suivi
        </button>
      </div>
    </div>
  );
}

function StageSelect({ item, onPatch, className }: { item: BoardItem; onPatch: (b: Patch) => void; className: string }) {
  return (
    <select value={item.stage} onChange={(e) => onPatch({ stage: e.target.value as Stage })} aria-label={`Étape de la candidature chez ${item.company}`} className={className}>
      {STAGES.map((s) => (
        <option key={s} value={s}>
          {STAGE_LABELS[s]}
        </option>
      ))}
    </select>
  );
}

// One application in the list: who, what, where it stands, and its step; the rest one click away.
function Row({ item, onPatch, onRemove, demo, base }: { item: BoardItem; onPatch: (b: Patch) => void; onRemove: () => void; demo: boolean; base: string }) {
  const [open, setOpen] = useState(false);
  const closed = CLOSED.includes(item.stage);
  const due = followUpDue(item);
  const soon = item.stage === "entretien" && isUpcoming(item.interview_at);
  return (
    <article className={`rounded-[20px] border border-line bg-surface p-4 ${closed ? "opacity-80" : ""}`}>
      <div className="flex flex-wrap items-center gap-3">
        <CompanyLogo name={item.company} domain={item.domain} brand={item.brand} size={38} />
        <div className="min-w-[12rem] flex-1">
          <p className="font-semibold leading-snug">{item.title}</p>
          <p className="text-[13.5px] text-muted">
            {item.company} · <span className={soon ? "font-medium text-ink" : ""}>{statusLine(item)}</span>
            {due && <span className="ml-1.5 whitespace-nowrap rounded-full bg-peach-soft px-2 py-0.5 text-[12px] font-semibold text-peach-ink">À relancer</span>}
          </p>
        </div>
        <StageSelect item={item} onPatch={onPatch} className="rounded-xl border border-line bg-pill px-3 py-2 text-sm font-medium" />
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="rounded-xl px-2.5 py-2 text-[13px] font-medium text-muted hover:text-ink">
          {open ? "Fermer" : "Détails"}
        </button>
      </div>
      {item.stage === "refuse" && (
        <div className="mt-3">
          <RefusalPrompt item={item} onPatch={onPatch} />
        </div>
      )}
      {open && (
        <div className="mt-4 grid gap-4 border-t border-line pt-4 md:grid-cols-[minmax(0,1fr)_16rem]">
          <Details item={item} onPatch={onPatch} onRemove={onRemove} />
          <div className="space-y-2">
            {item.stage === "entretien" && <InterviewPrep applicationId={item.id} demo={demo} />}
            {item.stage === "a_postuler" && item.offer_id && (
              <Link href={`${base}/offres?offre=${item.offer_id}`} className="block rounded-xl bg-pill-solid px-3 py-2 text-[13px] font-semibold">
                Préparer ma candidature →
              </Link>
            )}
          </div>
        </div>
      )}
    </article>
  );
}

// One application in the columns view, tinted with its company's colour.
function Card({ item, onPatch, onRemove, demo = false, base = "" }: { item: BoardItem; onPatch: (b: Patch) => void; onRemove: () => void; demo?: boolean; base?: string }) {
  const style = useMemo(() => tintStyle(item.accent), [item.accent]);
  const [open, setOpen] = useState(false);
  const due = followUpDue(item);

  return (
    <article style={style} className="tinted rounded-[20px] border border-line p-4">
      <div className="flex items-center gap-3">
        <CompanyLogo name={item.company} domain={item.domain} brand={item.brand} size={34} />
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{item.company}</p>
          <p className="text-[12.5px] text-muted">{statusLine(item)}</p>
        </div>
      </div>
      <h4 className="mt-3 font-display text-base font-bold leading-tight">{item.title}</h4>

      {due && (
        <div className="mt-2 flex items-center justify-between gap-2 rounded-xl bg-surface/80 px-3 py-2 text-[13px]">
          <span>Une relance peut aider.</span>
          <button type="button" onClick={() => onPatch({ followed_up_at: new Date().toISOString() })} className="font-semibold text-[var(--accent)]">
            J&apos;ai relancé
          </button>
        </div>
      )}

      {/* The help that fits the step: preparing the application before it, the interview once obtained. */}
      {item.stage === "entretien" && <InterviewPrep applicationId={item.id} demo={demo} />}
      {item.stage === "a_postuler" && item.offer_id && (
        <Link href={`${base}/offres?offre=${item.offer_id}`} className="mt-2 block rounded-xl bg-surface/80 px-3 py-2 text-[13px] font-semibold text-[var(--accent)] hover:bg-surface">
          Préparer ma candidature →
        </Link>
      )}
      {item.stage === "refuse" && (
        <div className="mt-2">
          <RefusalPrompt item={item} onPatch={onPatch} />
        </div>
      )}

      <StageSelect item={item} onPatch={onPatch} className="mt-3 w-full rounded-xl border border-line bg-pill px-3 py-2 text-sm" />

      {open ? (
        <div className="mt-3">
          <Details item={item} onPatch={onPatch} onRemove={onRemove} />
        </div>
      ) : (
        <button type="button" onClick={() => setOpen(true)} className="mt-2 text-[13px] font-medium text-muted hover:text-ink">
          {item.notes || item.contact ? "Détails, contact et notes" : "Ajouter contact, dates, notes"}
        </button>
      )}
    </article>
  );
}
