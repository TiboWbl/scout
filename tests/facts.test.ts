import { describe, expect, it } from "vitest";
import { checkedFacts } from "@/lib/scoring/facts";

// A fictional posting; the model's answer is fixed: the test checks what Scout keeps of it.
const posting = `Nous recherchons un Product Owner pour notre application de téléconsultation.
Missions : animer les rituels Scrum, rédiger les user stories, prioriser le backlog avec les équipes tech.
Profil : 3 ans d'expérience minimum en tant que Product Owner. Anglais courant indispensable. Diplôme d'ingénieur ou école de commerce exigé.
Une expérience en santé serait un plus. Outils : Jira, Figma.`;

describe("lecture unique d'une offre", () => {
  it("garde ce que le texte prouve, jette le reste", () => {
    const f = checkedFacts(
      {
        metier: "Product Owner (H/F)",
        famille: "Produit",
        niveau: "confirmé",
        annees: 5,
        citation_annees: "3 ans d'expérience minimum en tant que Product Owner",
        debutant: true,
        prerequis: [
          { citation: "Anglais courant indispensable", type: "langue" },
          { citation: "Diplôme d'ingénieur ou école de commerce exigé", type: "diplome" },
          { citation: "Expérience en fintech obligatoire", type: "experience" },
        ],
        secteur: "santé",
        activite_entreprise: "Application de téléconsultation",
        competences: [{ nom: "Jira", type: "outil" }, { nom: "Kubernetes", type: "outil" }],
      },
      posting,
    );
    expect(f).not.toBeNull();
    expect(f!.job).toBe("Product Owner");
    expect(f!.family).toBe("produit");
    expect(f!.level).toBe("confirme");
    // The years come from the quoted sentence, not from the model's number.
    expect(f!.years).toBe(3);
    // "Débutant" is not written in the posting.
    expect(f!.beginners).toBe(false);
    // The invented must-have is dropped.
    expect(f!.musts.map((m) => m.kind)).toEqual(["langue", "diplome"]);
    expect(f!.sector).toBe("sante");
    expect(f!.skills.map((s) => s.name)).toEqual(["Jira"]);
  });

  it("sans métier lisible, rien n'est gardé", () => {
    expect(checkedFacts({ metier: null }, posting)).toBeNull();
    expect(checkedFacts("pas du JSON", posting)).toBeNull();
  });
});
