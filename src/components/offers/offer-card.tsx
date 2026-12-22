"use client";

import { CircleCheck, Heart, Info, Star } from "lucide-react";
import { useMemo } from "react";
import { CONTRACT_LABELS } from "@/lib/domain/criteria";
import { chanceLine, isNewOffer, type Chance, type FeedItem } from "@/lib/domain/feed";
import { REMOTE_LABELS } from "@/lib/domain/offer";
import { tintStyle } from "@/lib/design/color";
import { sceneFor } from "@/lib/design/scene";
import { freshness, placeLabel } from "@/lib/format";
import { CompanyLogo } from "@/components/company-logo";
import { SceneArt } from "./scene-art";

type Props = {
  item: FeedItem;
  // The person's years of experience, compared with what the offer asks.
  years: number | null;
  favorite?: boolean;
  // Two to a line instead of three: a taller drawing.
  wide?: boolean;
  // The only one of its section: drawing and text side by side, across the page.
  alone?: boolean;
  onOpen: () => void;
  onSave: () => void;
};

const TONES: Record<Chance["tone"], string> = { ok: "text-violet-ink", info: "text-ink", warn: "text-warn" };

export function ChanceText({ chance }: { chance: Chance }) {
  const Icon = chance.tone === "ok" ? CircleCheck : Info;
  return (
    <span className={`flex items-start gap-2 text-[15px] font-medium leading-snug ${TONES[chance.tone]}`}>
      <Icon aria-hidden className="mt-px h-[19px] w-[19px] shrink-0" />
      {chance.text}
    </span>
  );
}

// What decides whether to open the offer, and nothing else: applying, "Pas pour moi" and the reasons are in
// the detail, one click away.
export function OfferCard({ item, years, favorite = false, wide = false, alone = false, onOpen, onSave }: Props) {
  const { offer } = item;
  const { company } = offer;
  const style = useMemo(() => tintStyle(company.accent_color), [company.accent_color]);
  const salary = offer.salary_text ?? item.salary;
  const chips = [
    offer.contract !== "unknown" ? CONTRACT_LABELS[offer.contract as keyof typeof CONTRACT_LABELS] : null,
    offer.remote !== "unknown" ? REMOTE_LABELS[offer.remote] : null,
  ].filter(Boolean);
  const fresh = isNewOffer(offer);

  return (
    <article style={style} className={`tinted-vars group relative flex flex-col ${alone ? "sm:col-span-2 sm:flex-row" : ""} overflow-hidden rounded-[20px] bg-surface shadow-card transition-shadow focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand hover:shadow-[0_18px_36px_-18px_rgba(28,43,38,0.4)]`}>
      <SceneArt scene={sceneFor(company.product, offer.title)} className={alone ? "h-[132px] sm:h-auto sm:min-h-[230px] sm:w-[42%] sm:shrink-0" : wide ? "h-[132px] sm:h-[150px]" : "h-[124px]"} />
      {item.previous && <span className="absolute left-3 top-3 rounded-lg bg-surface px-2.5 py-1 text-[13px] font-semibold">Recherche précédente</span>}
      {/* Above the title's link, which covers the whole card. */}
      <button
        type="button"
        onClick={onSave}
        aria-pressed={item.saved}
        aria-label={`Enregistrer l'offre ${offer.title}`}
        className={`absolute right-3 top-3 z-10 grid h-11 w-11 place-items-center rounded-full bg-surface ${item.saved ? "text-heart" : "text-ink hover:text-heart"}`}
      >
        <Heart aria-hidden className="h-[22px] w-[22px]" fill={item.saved ? "currentColor" : "none"} />
      </button>
      <div className={`flex flex-1 flex-col gap-3 px-5 pb-5 ${alone ? "sm:p-7" : ""}`}>
        <div className={`relative -mt-[26px] w-fit ${alone ? "sm:mt-0" : ""}`} style={{ "--halo": "var(--surface)" } as React.CSSProperties}>
          <CompanyLogo name={company.name} domain={company.domain} brand={company.brand} size={52} />
        </div>
        <div>
          <h3 className="font-display text-xl font-semibold leading-tight">
            <button type="button" onClick={onOpen} className="text-left outline-none after:absolute after:inset-0 group-hover:underline group-hover:decoration-1 group-hover:underline-offset-4">
              {offer.title}
            </button>
          </h3>
          <p className="mt-1 text-[15px] leading-normal text-muted">
            {company.name}
            {favorite && <Star aria-label="Entreprise favorite" className="mx-1 inline h-4 w-4 -translate-y-px fill-[#e9a23b] text-[#e9a23b]" />} · {placeLabel(offer.places, offer.location_raw)}
          </p>
        </div>
        {(salary || chips.length > 0) && (
          <div className="flex flex-wrap gap-1.5 text-sm">
            {salary && <span className="rounded-lg bg-pill px-2.5 py-1.5 font-semibold leading-tight">{salary}</span>}
            {chips.map((c) => (
              <span key={c} className="rounded-lg bg-pill px-2.5 py-1.5 font-medium leading-tight">{c}</span>
            ))}
          </div>
        )}
        <div className="mt-auto flex flex-col gap-2 pt-1">
          <ChanceText chance={chanceLine(item, years)} />
          {/* Published in the last 48 hours: applying early matters. */}
          <span className="text-sm text-muted">
            {fresh && <span className="font-semibold text-brand">Nouvelle · </span>}
            {freshness(offer.published_at ?? offer.first_seen_at).replace(/^./, (c) => c.toUpperCase())}
          </span>
        </div>
      </div>
    </article>
  );
}
