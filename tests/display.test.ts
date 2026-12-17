import { describe, expect, it } from "vitest";
import { isJuniorOffer, kindOf, stretchHint, watchHint, withoutEngineCopies } from "@/lib/domain/feed";
import { parseLocation, precisePlaces, zoneVerdict } from "@/lib/domain/geo";
import { backedEstimate } from "@/lib/domain/signals";
import { companyLabel, placeLabel } from "@/lib/format";
import { isIntermediary } from "@/lib/market/compute";
import { isSkill } from "@/lib/views/skills";

describe("ce que la personne lit", () => {
  it("une adresse complète se lit comme sa ville", () => {
    expect(placeLabel([], "12 rue Fictive, 59650 Villeneuve-d'Ascq, France")).toBe("Villeneuve-d'Ascq");
    expect(placeLabel([], "Marcq-en-Barœul, Hauts-de-France, France")).toBe("Marcq-en-Barœul");
    expect(placeLabel([], "Saint-Nazaire, Loire-Atlantique")).toBe("Saint-Nazaire, Loire-Atlantique");
    expect(placeLabel([{ city: "Paris" }], "Paris, France")).toBe("Paris");
    expect(placeLabel([], null)).toBe("Lieu non précisé");
  });

  it("l'adresse d'une page carrière n'est pas le nom de l'entreprise", () => {
    expect(companyLabel("decathlontechnology")).toBe("Decathlon Technology");
    expect(companyLabel("Entreprise Fictive")).toBe("Entreprise Fictive");
  });

  it("un niveau senior estimé sans intitulé senior se lit confirmé, comme dans le tri", () => {
    expect(backedEstimate("Product Manager", "senior")).toBe("confirme");
    expect(backedEstimate("Senior Product Manager", "senior")).toBe("senior");
    expect(backedEstimate("Product Manager", "junior")).toBe("junior");
    expect(backedEstimate("Junior Product Manager", "confirme")).toBe("junior");
    expect(backedEstimate("Junior Product Manager", null)).toBe(null);
  });

  it("les intermédiaires et les mots vides ne comptent pas dans le marché", () => {
    expect(isIntermediary("Jobgether")).toBe(true);
    expect(isSkill("nice to have")).toBe(false);
    expect(isSkill("roadmap")).toBe(true);
  });
});

describe("départements par leur nom", () => {
  const paris = { places: [{ label: "Paris", kind: "city" as const, country: "FR" }], remoteOk: false };
  const verdict = (raw: string) => {
    const p = parseLocation(raw);
    return zoneVerdict({ places: p.places, remote: p.remote, remote_scope: p.remoteScope }, paris);
  };
  it("une petite ville suivie de son département est située", () => {
    expect(parseLocation("Saint-Nazaire, Loire-Atlantique").places).toEqual([{ region: "PDL", country: "FR" }]);
    expect(verdict("Saint-Nazaire, Loire-Atlantique")).toBe("out");
    expect(precisePlaces([{ country: "FR" }], "Saint-Nazaire, Loire-Atlantique")).toEqual([{ region: "PDL", country: "FR" }]);
    expect(precisePlaces([{ city: "Paris", country: "FR" }], "Lyon")).toEqual([{ city: "Paris", country: "FR" }]);
    // Full remote refused: "Remote, France" has no office in the zone; a Paris office still counts.
    expect(verdict("Remote - France")).toBe("out");
    expect(verdict("Remote - Paris")).toBe("in");
    expect(verdict("France")).toBe("unknown");
  });
  it("un nom seul ne devient jamais un département", () => {
    expect(parseLocation("Vienne").places).toEqual([]);
  });
});

describe("une annonce réécrite par deux moteurs", () => {
  const item = (id: string, title: string, sources = ["jooble"], company = "c1") => ({ id, offer: { title, sources, company: { id: company, name: "Fictive" } } }) as never as { id: string; offer: never };
  const kept = (items: { id: string }[]) => withoutEngineCopies(items as never[]).map((i) => (i as { id: string }).id);
  it("garde l'intitulé le plus simple", () => {
    expect(kept([item("a", "Product Manager Junior (H/F)"), item("b", "Product Manager Junior, Discovery & Impact")])).toEqual(["a"]);
  });
  it("garde deux vrais postes, deux entreprises et les pages des employeurs", () => {
    expect(kept([item("a", "Product Manager"), item("b", "Product Manager Paiement")])).toEqual(["a", "b"]);
    expect(kept([item("a", "Product Manager Junior"), item("b", "Product Manager Junior Data", ["jooble"], "c2")])).toEqual(["a", "b"]);
    expect(kept([item("a", "Product Manager Junior", ["lever:x"]), item("b", "Product Manager Junior Data", ["lever:x"])])).toEqual(["a", "b"]);
  });
});

describe("le filtre Junior (2 ans max) ne contredit jamais la carte", () => {
  const item = (min: number | null, max: number | null, title = "Product Owner H/F", level: "junior" | "experienced" | null = null) =>
    ({ offer: { title, experience_min_years: min, experience_max_years: max, experience_level: level }, experience_asked: null }) as unknown as Parameters<typeof isJuniorOffer>[0];
  it("garde 0 à 2 ans, 1 à 2 ans et débutant accepté", () => {
    expect(isJuniorOffer(item(0, 2))).toBe(true);
    expect(isJuniorOffer(item(1, 2))).toBe(true);
    expect(isJuniorOffer(item(0, null))).toBe(true);
  });
  it("écarte « 2 ans et plus » et « 2 à 4 ans », même sous un intitulé junior", () => {
    expect(isJuniorOffer(item(2, null))).toBe(false);
    expect(isJuniorOffer(item(2, 4))).toBe(false);
    expect(isJuniorOffer(item(3, null, "Product Manager Junior"))).toBe(false);
  });
  it("sans années écrites, se fie à l'intitulé ou au niveau annoncé", () => {
    expect(isJuniorOffer(item(null, null, "Product Manager Junior"))).toBe(true);
    expect(isJuniorOffer(item(null, null, "Product Manager", "junior"))).toBe(true);
    expect(isJuniorOffer(item(null, null, "Product Manager"))).toBe(false);
  });
});

describe("une annonce relayée sous deux noms du même employeur", () => {
  const item = (id: string, title: string, company: string, name: string) => ({ id, offer: { title, sources: ["adzuna"], company: { id: company, name } } }) as never as { id: string };
  const kept = (items: { id: string }[]) => withoutEngineCopies(items as never[]).map((i) => (i as { id: string }).id);
  it("ne garde qu'une fois le même intitulé chez Renault Group et Oyak-Renault", () => {
    expect(kept([item("a", "VIE Autriche : Product Manager LCV H/F", "c1", "Renault Group"), item("b", "VIE Autriche : Product Manager LCV H/F", "c2", "Oyak-Renault - TR")])).toEqual(["a"]);
  });
  it("garde deux employeurs différents, même sous un intitulé commun", () => {
    expect(kept([item("a", "Product Manager", "c1", "Alpha Group"), item("b", "Product Manager", "c2", "Beta Group")])).toEqual(["a", "b"]);
  });
});

describe("watchHint: why an offer of one's own job is not a Coup de cœur, on the card", () => {
  it("names the reason in a few words", () => {
    expect(watchHint({ level: "tremplin", why: "Ton métier.", watch: ["Niveau confirmé estimé d'après les missions : un recruteur attend sans doute 3 à 5 ans d'expérience."] })).toBe("missions de niveau confirmé");
    expect(watchHint({ level: "tremplin", why: "Ton métier.", watch: ["Prérequis que ton profil ne montre pas : « Bac +5 en informatique »"] })).toBe("un prérequis que ton profil ne montre pas");
    expect(watchHint({ level: "solide", why: "Ton métier.", watch: ["Demande 3 ans, toi 1 : à tenter si tes missions s'en rapprochent."] })).toBe("3 ans d'expérience demandés");
    expect(watchHint({ level: "solide", why: "Ton métier.", watch: ["Annonce en anglais : une partie du travail se fera sans doute en anglais."] })).toBe("une partie du travail en anglais");
  });
  it("says nothing for a Coup de cœur or an unknown note", () => {
    expect(watchHint({ level: "coeur", why: "Ton métier.", watch: ["Annonce en anglais : une partie du travail se fera sans doute en anglais."] })).toBeNull();
    expect(watchHint({ level: "tremplin", why: "Ton métier.", watch: ["Autre chose"] })).toBeNull();
    expect(watchHint({ level: "tremplin", why: "Ton métier.", watch: [] })).toBeNull();
  });
});

describe("kindOf et stretchHint : ce que dit la carte", () => {
  it("une offre de son métier rangée plus bas est « À tenter », une passerelle reste un Tremplin", () => {
    expect(kindOf({ level: "tremplin", why: "Ton métier." })).toBe("a_tenter");
    expect(kindOf({ level: "tremplin", why: "Une passerelle vers ton métier." })).toBe("tremplin");
    expect(kindOf({ level: "coeur", why: "Ton métier, ouvert aux débutants." })).toBe("coeur");
    expect(kindOf({ level: "ecartee", why: "Ton métier.", stretch: true })).toBe("plus");
  });
  it("les postes plus expérimentés : 3 ans d'écart au plus, jamais un intitulé senior", () => {
    expect(stretchHint("3 ans d'expérience demandés, 1 de ton côté : un écart que les recruteurs comblent rarement.", 1)).toBe("3 ans d'expérience demandés");
    expect(stretchHint("4 ans d'expérience demandés, 1 de ton côté : un écart que les recruteurs comblent rarement.", 1)).toBe("4 ans d'expérience demandés");
    expect(stretchHint("5 ans d'expérience demandés, 1 de ton côté : un écart que les recruteurs comblent rarement.", 1)).toBeNull();
    expect(stretchHint("L'offre demande une expérience significative : un recruteur la réserve à un profil confirmé, pas à un début de carrière.", 1)).toBe("une expérience significative demandée");
    expect(stretchHint("Intitulé trop senior pour ton expérience (1 an).", 1)).toBeNull();
    expect(stretchHint("Stage, un type de contrat que tu n'as pas retenu.", 1)).toBeNull();
  });
});
