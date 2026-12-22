"use client";

import { ArrowLeft, CircleCheck, ExternalLink, Heart, Info } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { OfferDecoder } from "./offer-decoder";
import { ApplicationKit } from "./application-kit";
import { ReportError } from "./report-error";
import { CONTRACT_LABELS } from "@/lib/domain/criteria";
import { fromCareerPage, seenOpenAt, chanceLine, kindOf, whyPoints, type FeedItem } from "@/lib/domain/feed";
import { REMOTE_LABELS } from "@/lib/domain/offer";
import { tintStyle } from "@/lib/design/color";
import { freshness, placeLabel } from "@/lib/format";
import { askedText } from "@/lib/domain/signals";
import { companyIntro, structureDescription } from "@/lib/format-description";
import { createClient } from "@/lib/supabase/browser";
import { CompanyLogo } from "@/components/company-logo";
import { LevelBadge } from "@/components/level-badge";
import { NopeMenu } from "./nope-menu";
import { ChanceText } from "./offer-card";
import { SceneArt } from "./scene-art";
import { sceneFor } from "@/lib/design/scene";

type Props = {
  item: FeedItem;
  years: number | null;
  onClose: () => void;
  onSave: () => void;
  onNope: (reason: string) => void;
  onApply: () => void;
  // The public demo reads descriptions through a read-only API instead of the signed-in client.
  loadDescription?: (id: string) => Promise<string>;
};

// French punctuation never starts a line.
const glue = (t: string) => t.replace(/ ([:;!?»])/g, "\u00a0$1").replace(/« /g, "«\u00a0");

type Block = { kind: "heading" | "paragraph"; text: string } | { kind: "list"; items: string[] };

// Rebuilds headings, paragraphs and bullet lists from the normalised plain text.
function toBlocks(text: string): Block[] {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const blocks: Block[] = [];
  lines.forEach((line, i) => {
    if (line.startsWith("•")) {
      const last = blocks[blocks.length - 1];
      const entry = line.replace(/^•\s*/, "");
      if (last?.kind === "list") last.items.push(entry);
      else blocks.push({ kind: "list", items: [entry] });
      return;
    }
    const next = lines[i + 1] ?? "";
    const looksLikeHeading = line.length < 70 && !/[.;,!?]$/.test(line) && (line.endsWith(":") || next.startsWith("•"));
    blocks.push({ kind: looksLikeHeading ? "heading" : "paragraph", text: line.replace(/:$/, "") });
  });
  return blocks;
}

export function OfferPanel({ item, years, onClose, onSave, onNope, onApply, loadDescription }: Props) {
  const { offer } = item;
  const [description, setDescription] = useState<string | null>(null);
  // Stable across renders: the parent passes a new function each time.
  const loader = useRef(loadDescription);
  const [nopeOpen, setNopeOpen] = useState(false);
  const back = useRef<HTMLButtonElement>(null);
  const style = useMemo(() => tintStyle(offer.company.accent_color), [offer.company.accent_color]);

  useEffect(() => {
    let cancelled = false;
    const done = (text: string) => !cancelled && setDescription(text);
    if (loader.current) {
      loader.current(offer.id).then(done, () => done(""));
      return () => {
        cancelled = true;
      };
    }
    try {
      createClient()
        .from("offers")
        .select("description")
        .eq("id", offer.id)
        .single()
        .then(({ data }) => done(data?.description ?? ""), () => done(""));
    } catch {
      // Falls back to the link to the original posting.
      queueMicrotask(() => done(""));
    }
    return () => {
      cancelled = true;
    };
  }, [offer.id]);

  // The page behind must not scroll while the offer fills the screen.
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // The keyboard goes into the offer, then back to the card it came from.
    const from = document.activeElement as HTMLElement | null;
    back.current?.focus({ preventScroll: true });
    return () => {
      document.body.style.overflow = previous;
      from?.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const blocks = description ? toBlocks(structureDescription(description)) : [];
  // What the company makes or sells (read from its postings), otherwise the posting's own introduction.
  const about = offer.company.product ?? (description ? companyIntro(description) : null);
  const seenAt = offer.published_at ?? offer.first_seen_at;
  // Read on the employer's own page: applying there goes straight to its recruiters.
  const direct = fromCareerPage(offer);
  const openAt = seenOpenAt(offer);
  const salary = offer.salary_text ?? item.salary;
  const experience = askedText(offer) ?? item.experience_asked;
  const facts = [
    placeLabel(offer.places, offer.location_raw),
    offer.contract === "unknown" ? null : CONTRACT_LABELS[offer.contract as keyof typeof CONTRACT_LABELS],
    offer.remote === "unknown" ? null : REMOTE_LABELS[offer.remote],
    experience && !/^Non précisée/.test(experience) ? experience : null,
  ].filter(Boolean);
  const demo = Boolean(loadDescription);
  const aside = item.level === "ecartee" && !item.stretch;
  // The missions already sum the posting up: its full text waits behind a button.
  const [full, setFull] = useState(false);
  const folded = item.missions.length > 0 && !full && blocks.length > 0;
  const h3 = "font-display text-[22px] font-semibold leading-tight";
  const line = "flex min-h-[50px] flex-1 items-center justify-center gap-2 rounded-[14px] border-[1.5px] border-line px-3 text-base font-semibold hover:border-ink";

  const fit = (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h3 className={h3}>{aside ? "Pourquoi Scout l'a écartée" : "Pourquoi elle te va"}</h3>
        <LevelBadge level={item.level} kind={kindOf(item)} />
      </div>
      <ul className="space-y-3.5 text-base leading-normal">
        {aside && item.excluded_reason && (
          <li className="flex gap-3">
            <Info aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-warn" />
            {glue(item.excluded_reason)}
          </li>
        )}
        {!aside &&
          whyPoints(item.why).map((w) => (
            <li key={w} className="flex gap-3">
              <CircleCheck aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-success" />
              {w}
            </li>
          ))}
        {item.watch.map((w) => (
          <li key={w} className="flex gap-3">
            <Info aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-warn" />
            {glue(w.replace(/^À vérifier : /, "").replace(/^./, (c) => c.toUpperCase()))}
          </li>
        ))}
        {!aside && item.watch.length === 0 && (
          <li>
            <ChanceText chance={chanceLine(item, years)} />
          </li>
        )}
      </ul>
    </>
  );
  const heart = (label: boolean) => (
    <button type="button" onClick={onSave} aria-pressed={item.saved} aria-label={label ? undefined : "Enregistrer l'offre"} className={label ? line : `${line} max-w-[56px] shrink-0`}>
      <Heart aria-hidden className={`h-5 w-5 ${item.saved ? "text-heart" : ""}`} fill={item.saved ? "currentColor" : "none"} />
      {label && (item.saved ? "Enregistrée" : "Enregistrer")}
    </button>
  );
  const apply = (
    <button type="button" onClick={onApply} className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-[14px] bg-button px-4 text-base font-semibold text-button-ink hover:opacity-90">
      {direct ? "Postuler sur leur site" : "Postuler sur l'annonce"}
      <ExternalLink aria-hidden className="h-[18px] w-[18px]" />
    </button>
  );

  // Over the list, under the menu: closing gives the list back exactly where it was.
  return (
    <div role="dialog" aria-label={`Offre ${offer.title}, ${offer.company.name}`} style={style} className="tinted-vars fixed inset-0 z-40 overflow-y-auto overscroll-contain bg-page md:top-[73px] md:z-20">
      <div className="mx-auto max-w-[1160px] pb-28 md:px-6 md:pb-14 md:pt-4">
        <button ref={back} type="button" onClick={onClose} aria-label="Toutes les offres" className="fixed left-3 top-3 z-10 flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-full bg-surface text-base font-medium shadow-card outline-none hover:text-brand focus-visible:outline-2 focus-visible:outline-brand md:static md:mb-3 md:rounded-lg md:bg-transparent md:shadow-none">
          <ArrowLeft aria-hidden className="h-5 w-5" />
          <span className="hidden md:inline">Toutes les offres</span>
        </button>
        <div className="grid items-start gap-7 lg:grid-cols-[minmax(0,1fr)_350px]">
          <article className="min-w-0 overflow-hidden bg-surface md:rounded-3xl md:shadow-card">
            <SceneArt scene={sceneFor(offer.company.product, offer.title)} className="h-[170px] md:h-[210px]" />
            <div className="px-5 pb-8 md:px-10 md:pb-11">
              <div className="relative -mt-9 w-fit" style={{ "--halo": "var(--surface)" } as React.CSSProperties}>
                <CompanyLogo name={offer.company.name} domain={offer.company.domain} brand={offer.company.brand} size={72} />
              </div>
              <h2 className="mt-4 text-balance font-display text-[28px] font-bold leading-[1.15] md:text-4xl">{offer.title}</h2>
              <p className="mt-1.5 text-[17px] text-muted">
                {offer.company.name}
                {offer.company.brand && ` · ${offer.company.brand}`}
              </p>
              <div className="mt-4 flex flex-wrap gap-2 text-[15px]">
                {salary && <span className="rounded-lg bg-pill px-3 py-1.5 font-semibold">{salary}</span>}
                {facts.map((f) => (
                  <span key={f} className="rounded-lg bg-pill px-3 py-1.5 font-medium">{f}</span>
                ))}
              </div>

              <div className="mt-6 space-y-8 text-[17px] leading-relaxed">
                <section className="rounded-[18px] bg-page p-5 lg:hidden">{fit}</section>
                {about && (
                  <section>
                    <h3 className={`mb-2 ${h3}`}>L&apos;entreprise</h3>
                    <p className="max-w-[66ch]">{about}</p>
                  </section>
                )}
                {item.missions.length > 0 && (
                  <section>
                    <h3 className={`mb-2 ${h3}`}>Ce que tu feras</h3>
                    <ul className="max-w-[66ch] list-disc space-y-1.5 pl-5">{item.missions.map((m) => <li key={m}>{m}</li>)}</ul>
                  </section>
                )}
                {offer.experience_quote && (
                  <section>
                    <h3 className={`mb-2 ${h3}`}>L&apos;expérience, dans leurs mots</h3>
                    <p className="max-w-[66ch]">« {offer.experience_quote} »</p>
                  </section>
                )}
                <OfferDecoder offer={offer} description={description} />
                <section>
                  {!folded && <h3 className={`mb-2 ${h3}`}>L&apos;annonce</h3>}
                  {description === null && <p className="text-muted">Chargement de l&apos;annonce…</p>}
                  {description === "" && <p className="text-muted">La description complète est sur le site de l&apos;offre.</p>}
                  {folded ? (
                    <button type="button" onClick={() => setFull(true)} className="btn-soft min-h-[50px] px-6 text-base">
                      Lire l&apos;annonce complète
                    </button>
                  ) : (
                    <div className="max-w-[66ch] space-y-3">
                      {blocks.length > 0 && description!.length < 1200 && <p className="rounded-xl bg-pill px-4 py-3 text-[15px]">Scout n&apos;a pu lire qu&apos;un extrait de cette offre. Lis-la en entier sur son site avant de te décider.</p>}
                      {blocks.map((b, i) =>
                        b.kind === "heading" ? (
                          <h4 key={i} className="pt-3 font-display text-lg font-semibold">{b.text}</h4>
                        ) : b.kind === "list" ? (
                          <ul key={i} className="list-disc space-y-1.5 pl-5">{b.items.map((t, j) => <li key={j}>{t}</li>)}</ul>
                        ) : (
                          <p key={i}>{b.text}</p>
                        ),
                      )}
                    </div>
                  )}
                </section>
                {!aside && <ApplicationKit offerId={offer.id} demo={demo} />}
                <ReportError key={offer.id} offerId={offer.id} demo={demo} />
              </div>
            </div>
          </article>

          <aside className="space-y-5 px-4 md:px-0 lg:sticky lg:top-4">
            <section className="space-y-3 rounded-3xl bg-surface p-6 shadow-card">
              <div className="hidden md:block">{apply}</div>
              {!demo && (
                // Not in the demo (no account, no CV): adapt the CV to this offer before applying.
                <Link href={`/cv?offre=${offer.id}`} className="flex min-h-[50px] items-center justify-center rounded-[14px] bg-brand-soft px-4 text-base font-semibold text-violet-ink hover:opacity-85">
                  Adapter mon CV
                </Link>
              )}
              <div className="flex gap-2.5">
                {heart(true)}
                <button type="button" onClick={() => setNopeOpen((v) => !v)} aria-expanded={nopeOpen} className={line}>
                  Pas pour moi
                </button>
              </div>
              {nopeOpen && <NopeMenu onPick={(r) => { setNopeOpen(false); onNope(r); }} onCancel={() => setNopeOpen(false)} />}
              <p className="text-sm leading-normal text-muted">
                Publiée {freshness(seenAt)}{direct ? `, lue sur la page carrière de ${offer.company.name}` : ""}.{openAt && ` Toujours en ligne, vérifiée ${freshness(openAt)}.`}
              </p>
            </section>
            <section className="hidden rounded-3xl bg-surface p-6 shadow-card lg:block">{fit}</section>
          </aside>
        </div>
      </div>
      <div className="fixed inset-x-0 bottom-0 flex gap-2.5 border-t border-line bg-surface px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 md:hidden">
        {heart(false)}
        <div className="flex-1">{apply}</div>
      </div>
    </div>
  );
}
