import { describe, expect, it } from "vitest";
import { suspiciousDrop } from "@/lib/collect/run";
import { seenOpenAt } from "@/lib/domain/feed";

describe("ne jamais retirer une offre encore ouverte", () => {
  it("une page carrière qui perd plus de la moitié de ses offres d'un coup a sans doute été lue en partie", () => {
    expect(suspiciousDrop(40, 30)).toBe(true);
    expect(suspiciousDrop(40, 12)).toBe(false);
    // Small pages do empty themselves.
    expect(suspiciousDrop(6, 6)).toBe(false);
  });
  it("« vérifiée en ligne » ne se dit que sur une preuve", () => {
    const seen = "2026-12-22T12:00:00Z";
    expect(seenOpenAt({ sources: ["lever:fictive"], last_seen_at: seen, open_checked_at: null })).toBe(seen);
    // An engine's list keeps closed postings: only the page itself counts.
    expect(seenOpenAt({ sources: ["adzuna"], last_seen_at: seen, open_checked_at: null })).toBeNull();
    expect(seenOpenAt({ sources: ["adzuna"], last_seen_at: seen, open_checked_at: seen })).toBe(seen);
  });
});
