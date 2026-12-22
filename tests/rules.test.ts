import { describe, expect, it } from "vitest";
import { Criteria, CvSummary } from "@/lib/domain/criteria";
import { DEMO_CRITERIA } from "@/lib/demo";
import { isStaleOffer } from "@/lib/domain/feed";
import { avoidedSector, roleFamily, ruleContext, ruleJudgement, sectorCodes, sectorOf, type StoredFacts } from "@/lib/scoring/rules";

// Fictional profiles and offers: the traps the model used to catch, caught now by rules on read facts.
const pm = Criteria.parse({ targetRoles: ["Product Manager"], bridgeRoles: ["Product Owner"], sectorsPriority: ["Santé"], sectorsAvoid: ["Paris sportifs"], experienceYears: 1 });
const cv = CvSummary.parse({ experienceYears: 1, roles: ["Product Owner en stage"], education: ["Diplôme d'ingénieur"], skills: ["SQL", "Discovery"] });
const facts = (f: Partial<StoredFacts>): StoredFacts => ({ job: "Product Manager", family: "produit", level: "junior", years: null, beginners: false, musts: [], sector: "logiciel_saas", ...f });
const offer = (title: string) => ({ title, experience_min_years: null, experience_level: null });
const ctx = ruleContext(pm, cv, 1, "produit");

describe("tri par règles", () => {
  it("ce que fabrique l'entreprise l'emporte sur un secteur mal lu", () => {
    expect(sectorOf({ sector: "commerce_ecommerce" }, "Fabrication et distribution de confiserie grand public")).toBe("alimentation");
    expect(sectorOf({ sector: "logiciel_saas" }, "Logiciel de caisse pour les boutiques de chocolat")).toBe("logiciel_saas");
  });
  it("le métier visé, ouvert aux débutants, dans un secteur prioritaire : coup de cœur", () => {
    const j = ruleJudgement(offer("Product Manager H/F"), facts({ sector: "sante" }), false, ctx);
    expect(j.level).toBe("coeur");
    expect(j.why).toMatch(/Ton métier.*débutants.*secteur/);
  });
  it("ouvert aux débutants, même hors des secteurs prioritaires : coup de cœur", () => {
    expect(ruleJudgement(offer("Product Manager"), facts({}), false, ctx).level).toBe("coeur");
  });
  it("des missions de niveau confirmé, sans ouverture aux débutants : solide au mieux", () => {
    expect(ruleJudgement(offer("Product Manager"), facts({ level: "confirme" }), false, ctx).level).toBe("solide");
  });
  it("un intitulé trompeur (missions de vente) est écarté", () => {
    const j = ruleJudgement(offer("Product Manager Grands Comptes"), facts({ job: "Business Developer", family: "vente" }), false, ctx);
    expect(j.level).toBe("ecartee");
    expect(j.excluded_reason).toMatch(/Business Developer/);
  });
  it("des années souhaitées, pas exigées : l'offre reste, à tenter, et le dit", () => {
    const wish = { ...offer("Product Manager"), experience_quote: "You have 3+ years of experience in product management" };
    const j = ruleJudgement(wish, facts({ level: "confirme", years: 3 }), false, ctx);
    expect(j.level).toBe("tremplin");
    expect(j.experience_years).toBeNull();
    expect(j.watch[0]).toMatch(/^3 ans d'expérience souhaités, pas exigés/);
  });
  it("« solide expérience » écrite : jamais « ouvert aux débutants » à côté", () => {
    const j = ruleJudgement({ ...offer("Junior Product Manager"), experience_level: "experienced" }, facts({ beginners: true }), false, ctx);
    expect(j.why).not.toMatch(/débutants/);
    expect(j.level).toBe("solide");
  });
  it("une passerelle est un tremplin", () => {
    expect(ruleJudgement(offer("Product Owner"), facts({ job: "Product Owner" }), false, ctx).level).toBe("tremplin");
  });
  it("un secteur évité écarte l'offre", () => {
    expect(ruleJudgement(offer("Product Manager"), facts({ sector: "jeux_argent" }), false, ctx).level).toBe("ecartee");
  });
  it("un secteur évité doit être confirmé par ce que fait l'entreprise, quand on le sait", () => {
    const avoid = sectorCodes(["Retail"]);
    expect(avoidedSector("commerce_ecommerce", "SaaS de gestion juridique pour entrepreneurs", avoid)).toBe(false);
    expect(avoidedSector("commerce_ecommerce", "Site e-commerce d'équipement de la maison", avoid)).toBe(true);
    expect(avoidedSector("commerce_ecommerce", "Cabinet de conseil digital pour le luxe et le retail", avoid)).toBe(false);
    expect(avoidedSector("commerce_ecommerce", "Conception et vente d'articles de sport, en magasin et en ligne", avoid)).toBe(true);
    expect(avoidedSector("commerce_ecommerce", "Plateforme de vente entre particuliers", avoid)).toBe(false);
    expect(avoidedSector("commerce_ecommerce", null, avoid)).toBe(true);
    expect(avoidedSector("logiciel_saas", "Logiciel de caisse pour le commerce", avoid)).toBe(false);
  });
  it("un diplôme exigé que le CV ne montre pas : tremplin au mieux, et dit", () => {
    const j = ruleJudgement(offer("Product Manager"), facts({ sector: "sante", musts: [{ quote: "Diplôme d'infirmier d'État exigé", kind: "diplome" }] }), false, ctx);
    expect(j.level).toBe("tremplin");
    expect(j.watch[0]).toMatch(/infirmier/);
  });
  it("un diplôme « ou équivalent » ne bloque rien : l'offre accepte un autre parcours", () => {
    const j = ruleJudgement(offer("Product Manager"), facts({ sector: "sante", musts: [{ quote: "Tu es diplômé d'une école de commerce ou équivalent", kind: "diplome" }] }), false, ctx);
    expect(j.level).toBe("coeur");
    expect(j.watch).toEqual([]);
    expect(ruleJudgement(offer("Product Manager"), facts({ sector: "sante", musts: [{ quote: "Master's degree in Business or equivalent experience", kind: "diplome" }] }), false, ctx).level).toBe("coeur");
  });
  it("un diplôme que le CV montre ne bloque rien", () => {
    expect(ruleJudgement(offer("Product Manager"), facts({ sector: "sante", musts: [{ quote: "Diplôme d'ingénieur exigé", kind: "diplome" }] }), false, ctx).level).toBe("coeur");
  });
  it("monteur vélo n'est pas monteur vidéo", () => {
    const video = Criteria.parse({ targetRoles: ["Monteur vidéo"], experienceYears: 2 });
    const c = ruleContext(video, null, 2, "audiovisuel");
    expect(ruleJudgement(offer("Monteur vélo"), facts({ job: "Mécanicien cycles", family: "production", level: null }), false, c).level).toBe("ecartee");
    expect(ruleJudgement(offer("Monteur vidéo"), facts({ job: "Monteur vidéo", family: "audiovisuel", level: null }), false, c).level).not.toBe("ecartee");
  });
  it("les secteurs écrits par les gens sont lus comme la liste fixe", () => {
    expect([...sectorCodes(["Sport-santé"])].sort()).toEqual(["sante", "sport"]);
    expect([...sectorCodes(["Paris sportifs"])]).toContain("jeux_argent");
    expect([...sectorCodes(["Agences de communication"])]).toContain("communication_evenementiel");
  });
  it("la famille du métier vient des offres elles-mêmes", () => {
    const list = [facts({}), facts({}), facts({}), facts({ job: "Business Developer", family: "vente" })];
    expect(roleFamily(list, pm)).toBe("produit");
    expect(roleFamily(list.slice(0, 2), pm)).toBeNull();
  });
});

describe("un métier écrit avec une précision", () => {
  it("« Business Analyst - Produits Tech » ne nomme pas un Business Analyst de back-office bancaire", () => {
    const ba = Criteria.parse({ targetRoles: ["Product Manager"], titleVariants: ["Business Analyst - Produits Tech"], experienceYears: 1 });
    const c = ruleContext(ba, null, 1, null);
    const bank = { title: "Business Analyst ALM Treasury", experience_min_years: null, experience_level: null, description: "Au sein du back office d'une banque d'investissement, vous rédigez les expressions de besoins sur les dérivés." };
    const tech = { title: "Business Analyst (H/F)", experience_min_years: null, experience_level: null, description: "Dans le cadre du développement de produits Data, vous collaborez avec les équipes Tech et Produit." };
    expect(ruleJudgement(bank, facts({ job: "Business Analyst", family: "finance" }), false, c).level).toBe("ecartee");
    expect(ruleJudgement(tech, facts({ job: "Business Analyst", family: "data" }), false, c).level).not.toBe("ecartee");
  });
  it("chez une favorite, un autre métier n'est jamais une passerelle, même mal lu", () => {
    expect(ruleJudgement(offer("Corporate Paralegal"), facts({ job: "Juriste", family: "juridique", sector: "sante" }), true, ctx).level).toBe("ecartee");
    expect(ruleJudgement(offer("Business Development Representative"), facts({ job: "Commercial", family: "vente", sector: "sante" }), true, ctx).level).toBe("ecartee");
    expect(ruleJudgement(offer("Médecin du travail"), facts({ job: "Médecin du travail", family: "produit", sector: "sante" }), true, ctx).level).toBe("ecartee");
  });
  it("deux ans demandés : jamais « ouvert aux débutants »", () => {
    expect(ruleJudgement({ ...offer("Product Manager"), experience_min_years: 2 }, facts({}), false, ctx).why).not.toMatch(/débutants/);
    expect(ruleJudgement({ ...offer("Product Manager"), experience_min_years: 1 }, facts({}), false, ctx).why).toMatch(/débutants/);
  });
  it("la démo ne garde pas un Product Manager de l'agroalimentaire", () => {
    expect([...sectorCodes(DEMO_CRITERIA.sectorsAvoid)].sort()).toEqual(["alimentation", "jeux_argent", "luxe_mode_beaute"]);
  });
  it("plus de 60 jours : masquée par défaut, sauf si l'employeur l'a remise en ligne", () => {
    const now = Date.parse("2026-12-07T12:00:00Z");
    const old = { published_at: "2026-03-01T00:00:00Z", first_seen_at: "2026-10-06T00:00:00Z", reposted_at: null };
    expect(isStaleOffer(old, now)).toBe(true);
    expect(isStaleOffer({ ...old, reposted_at: "2026-12-01T00:00:00Z" }, now)).toBe(false);
    expect(isStaleOffer({ ...old, published_at: "2026-11-20T00:00:00Z" }, now)).toBe(false);
  });
});
