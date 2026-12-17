import { LEVEL_LABELS, type Level } from "@/lib/domain/offer";
import { KIND_LABELS, type Kind } from "@/lib/domain/feed";

// One colour per level, the same everywhere: warm for a crush, calm for the rest.
const TONES: Record<Kind, string> = {
  coeur: "bg-peach-soft text-peach-ink",
  solide: "bg-violet-soft text-violet-ink",
  a_tenter: "bg-sky-soft text-sky-ink",
  tremplin: "bg-mint-soft text-mint-ink",
  plus: "bg-warn-soft text-warn",
  ecartee: "bg-pill-solid text-muted",
};

// `kind`: what an offer card says it is (see kindOf); without it, the stored level.
export function LevelBadge({ level, kind, prefix = "" }: { level: Level; kind?: Kind; prefix?: string }) {
  const k = kind ?? level;
  return <span className={`whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${TONES[k]}`}>{prefix + (kind ? KIND_LABELS[kind] : LEVEL_LABELS[level])}</span>;
}
