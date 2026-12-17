import { describe, expect, it } from "vitest";
import { followUpMessage, todos, urgency, weekStart, weekStats } from "@/lib/domain/application";

const DAY = 86_400_000;
// Thursday 17 December 2026, 15:00 in Paris (14:00 UTC).
const NOW = Date.UTC(2026, 11, 17, 14);
const ago = (d: number) => new Date(NOW - d * DAY).toISOString();
const base = { stage: "postule" as const, applied_at: null, interview_at: null, followed_up_at: null, created_at: ago(30), stage_changed_at: null };

describe("Suivi : la semaine", () => {
  it("commence le lundi à minuit, heure de Paris", () => {
    expect(new Date(weekStart(NOW)).toISOString()).toBe("2026-12-13T23:00:00.000Z");
    // In summer Paris is UTC+2.
    expect(new Date(weekStart(Date.UTC(2026, 6, 15, 10))).toISOString()).toBe("2026-07-12T22:00:00.000Z");
  });
  it("compte les candidatures, les réponses et les entretiens de la semaine", () => {
    const s = weekStats(
      [
        { ...base, applied_at: ago(1) },
        { ...base, applied_at: ago(2) },
        { ...base, applied_at: ago(6) },
        { ...base, stage: "entretien", applied_at: ago(12), stage_changed_at: ago(1), interview_at: new Date(NOW + 1 * DAY).toISOString() },
        { ...base, stage: "refuse", applied_at: ago(20), stage_changed_at: ago(9) },
      ],
      NOW,
    );
    expect(s).toEqual({ sent: 2, sentBefore: 1, replies: 1, interviews: 1 });
  });
});

describe("Suivi : à faire maintenant", () => {
  it("l'entretien proche d'abord, puis la relance, le silence et l'offre qui attend", () => {
    const list = todos(
      [
        { ...base, stage: "a_postuler" as const, created_at: ago(9) },
        { ...base, applied_at: ago(25), followed_up_at: ago(10) },
        { ...base, applied_at: ago(8) },
        { ...base, stage: "entretien" as const, interview_at: new Date(NOW + 2 * DAY).toISOString() },
        { ...base, stage: "a_postuler" as const, created_at: ago(2) },
        { ...base, applied_at: ago(3) },
      ],
      NOW,
    );
    expect(list.map((t) => t.kind)).toEqual(["entretien", "relance", "silence", "a_postuler"]);
  });
  it("une offre à postuler qui n'est plus en ligne est signalée tout de suite", () => {
    expect(todos([{ ...base, stage: "a_postuler" as const, created_at: ago(1), offer_archived: true }], NOW).map((t) => t.kind)).toEqual(["plus_en_ligne"]);
  });
  it("trie la liste par prochaine étape", () => {
    const interview = { ...base, stage: "entretien" as const, interview_at: new Date(NOW + DAY).toISOString() };
    const waiting = { ...base, applied_at: ago(3) };
    const refused = { ...base, stage: "refuse" as const };
    expect([refused, waiting, interview].sort((a, b) => urgency(a, NOW) - urgency(b, NOW))).toEqual([interview, waiting, refused]);
  });
  it("une relance prête à copier, la seconde dit qu'elle est la dernière", () => {
    const first = followUpMessage({ title: "Product Owner", company: "Acme", applied_at: "2026-12-08T09:00:00Z", followed_up_at: null });
    expect(first).toContain("Product Owner, envoyée le 8 décembre");
    expect(first).toContain("Acme");
    expect(followUpMessage({ title: "Product Owner", company: "Acme", applied_at: "2026-12-08T09:00:00Z", followed_up_at: "2026-12-15T09:00:00Z" })).toContain("une dernière fois");
  });
});
