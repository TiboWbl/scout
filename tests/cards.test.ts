// What a card says: one line on the person's chances, never a tick on a gap; the drawing of its sector.
import { describe, expect, it } from "vitest";
import { artTones, contrast } from "@/lib/design/color";
import { sceneFor } from "@/lib/design/scene";
import { chanceLine, salaryTop, whyPoints, type FeedItem } from "@/lib/domain/feed";
import { matchesSearch, placeText } from "@/lib/search";

type Over = Partial<Omit<FeedItem, "offer">> & { offer?: Partial<FeedItem["offer"]> };
const item = ({ offer, ...rest }: Over) =>
  ({ level: "solide", why: "Ton métier.", watch: [], experience_asked: null, ...rest, offer: { title: "Chargé de projet", experience_min_years: null, experience_max_years: null, experience_level: null, experience_quote: null, seniority_estimate: null, ...offer } }) as FeedItem;

describe("la ligne sur les chances", () => {
  it("compare ce que l'offre demande à ce que la personne a", () => {
    expect(chanceLine(item({ offer: { experience_min_years: 2 } }), 1)).toEqual({ tone: "info", text: "2 ans demandés, tu en as 1" });
    expect(chanceLine(item({ level: "coeur", offer: { experience_min_years: 1, experience_max_years: 2 } }), 1)).toEqual({ tone: "ok", text: "1 à 2 ans demandés, tu en as 1" });
    expect(chanceLine(item({ level: "coeur", offer: { experience_min_years: 1 } }), 3)).toEqual({ tone: "ok", text: "1 an demandé, tu en as 3" });
    expect(chanceLine(item({ offer: { experience_min_years: 2 } }), 0).text).toBe("2 ans demandés, tu débutes");
  });
  it("prévient pour une offre à tenter", () => {
    expect(chanceLine(item({ level: "tremplin", offer: { experience_min_years: 3 } }), 1).tone).toBe("warn");
    expect(chanceLine(item({ level: "tremplin", watch: ["Prérequis que ton profil ne montre pas : « Permis C »"] }), 1)).toEqual({ tone: "warn", text: "Un prérequis que ton profil ne montre pas" });
  });
  it("coche un souhait, jamais un écart ni une expérience inconnue", () => {
    expect(chanceLine(item({ level: "tremplin", watch: ["3 ans d'expérience souhaités, pas exigés : tente ta chance."] }), 1)).toEqual({ tone: "ok", text: "3 ans souhaités, pas exigés" });
    expect(chanceLine(item({ why: "Ton métier, ouvert aux débutants." }), 0)).toEqual({ tone: "ok", text: "Ouvert aux débutants" });
    expect(chanceLine(item({}), 1)).toEqual({ tone: "info", text: "Expérience non précisée" });
    expect(chanceLine(item({ offer: { experience_level: "experienced" } }), 1).tone).not.toBe("ok");
  });
});

describe("pourquoi elle te va", () => {
  it("met en points la liste des règles, garde entière la phrase du modèle", () => {
    expect(whyPoints("Ton métier, à ton niveau d'expérience, dans un secteur que tu vises.")).toEqual(["Ton métier", "À ton niveau d'expérience", "Dans un secteur que tu vises"]);
    expect(whyPoints("Tes projets, menés en équipe, correspondent aux missions.")).toEqual(["Tes projets, menés en équipe, correspondent aux missions."]);
    expect(whyPoints(null)).toEqual([]);
  });
});

describe("filtres", () => {
  it("lit le plus haut salaire annuel, en milliers d'euros", () => {
    expect(salaryTop("45 à 50 k€ par an")).toBe(50);
    expect(salaryTop("50 000 € à 60 000 €")).toBe(60);
    expect(salaryTop("1 867 € à 2 100 € brut par mois")).toBeCloseTo(25.2);
    expect(salaryTop("Selon profil")).toBeNull();
    expect(salaryTop(null)).toBeNull();
  });
  it("cherche un lieu par ville ou région, sans accents", () => {
    const text = placeText({ places: [{ city: "Villeurbanne", region: "Auvergne-Rhône-Alpes", country: "France" }], location_raw: null });
    expect(matchesSearch(text, "rhone")).toBe(true);
    expect(matchesSearch(text, "Paris")).toBe(false);
  });
});

describe("le dessin d'une offre", () => {
  it("suit l'activité de l'entreprise, puis l'intitulé, pour tous les métiers", () => {
    expect(sceneFor("Signature électronique pour les PME", "Product Manager")).toBe("sign");
    expect(sceneFor("Assurance santé pour entreprises", "Comptable")).toBe("health");
    expect(sceneFor("Cabinet de conseil pour les banques", "Consultant")).toBe("team");
    expect(sceneFor(null, "Infirmier de nuit")).toBe("health");
    expect(sceneFor(null, "Commis de cuisine")).toBe("food");
    expect(sceneFor(null, "Vendeuse en prêt-à-porter")).toBe("shop");
    expect(sceneFor(null, "Conducteur de travaux")).toBe("home");
    expect(sceneFor("Outils de machine learning", "Ingénieur")).not.toBe("learn");
    expect(sceneFor(null, "Office Manager")).toBe("idea");
  });
  it("se lit en mode sombre même quand la marque est noire ou bleu nuit", () => {
    for (const c of ["#000000", "#0a1530", "#1d1d1b", null]) expect(contrast(artTones(c, "dark").b, artTones(c, "dark").bg)).toBeGreaterThan(3);
  });
});
