const HOUR = 3_600_000;
const DAY = 24 * HOUR;

// "il y a 3 jours", to follow "Publiée".
export function freshness(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "";
  const diff = now - new Date(iso).getTime();
  if (diff < HOUR) return "à l'instant";
  if (diff < DAY) return `il y a ${Math.floor(diff / HOUR)} h`;
  if (diff < 2 * DAY) return "hier";
  if (diff < 31 * DAY) return `il y a ${Math.floor(diff / DAY)} jours`;
  const months = Math.floor(diff / (30 * DAY));
  if (months >= 24) return `il y a ${Math.floor(months / 12)} ans`;
  return months <= 1 ? "il y a 1 mois" : `il y a ${months} mois`;
}

// Career pages sometimes keep old postings online: beyond this age they are hidden by default.
export const STALE_DAYS = 60;
export function isStale(iso: string | null | undefined, now = Date.now()) {
  return Boolean(iso) && now - new Date(iso!).getTime() > STALE_DAYS * DAY;
}

// "Postuler tôt compte": offers under 48 h get a soft highlight, never an alarm.
export function isFresh(iso: string | null | undefined, now = Date.now()) {
  return Boolean(iso) && now - new Date(iso!).getTime() < 2 * DAY;
}

export function shortDate(iso: string | null | undefined) {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
}

export function placeLabel(places: { city?: string; region?: string; country?: string }[], raw: string | null): string {
  const cities = places.map((p) => p.city).filter(Boolean);
  if (cities.length) return cities.slice(0, 2).join(", ") + (cities.length > 2 ? ` +${cities.length - 2}` : "");
  const first = raw?.split(/[;|]/)[0]?.trim();
  if (!first) return "Lieu non précisé";
  // A full address reads as its town: "25 rue X, 59650 Villeneuve-d'Ascq, France" → "Villeneuve-d'Ascq",
  // "Marcq-en-Barœul, Hauts-de-France, France" → "Marcq-en-Barœul".
  const parts = first.split(",").map((p) => p.trim()).filter(Boolean);
  const town = parts.map((p) => /^\d{5}\s+(\D.*)$/.exec(p)?.[1]).find(Boolean);
  return town ?? (parts.length >= 3 && !/^\d/.test(parts[0]) ? parts[0] : first);
}

// A career page's address is not how a company writes its name ("decathlontechnology", "AccorCorpo").
// Only the name shown changes: the one stored still links the company to its page.
const COMPANY_LABELS: Record<string, string> = {
  accorcorpo: "Accor", decathlontechnology: "Decathlon Technology", "mistral.ai": "Mistral AI", mirakllabs: "Mirakl", loreal: "L'Oréal", foxelligroup: "Foxelli", lapeyre: "Lapeyre", it: "Entreprise non précisée", "swan.io": "Swan",
  parissaintgermain: "Paris Saint-Germain", canalplus: "Canal+", lequipe: "L'Équipe", vestiairecollective: "Vestiaire Collective", petitbambou: "Petit Bambou", openclassrooms: "OpenClassrooms", playplay: "PlayPlay", wewardapp: "WeWard", manomano: "ManoMano", payfit: "PayFit", sporteasy: "SportEasy",
};
export const companyLabel = (name: string) => COMPANY_LABELS[name.trim().toLowerCase()] ?? name;
