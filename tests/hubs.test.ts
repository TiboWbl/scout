import { describe, expect, it } from "vitest";
import { HUBS, hubLinks, hubOffer, isExpired } from "@/lib/collect/connectors/hubs";
import { isJobPath, nextPages, readsLikePosting } from "@/lib/collect/connectors/site";
import { acceptableBoard, atsFromText, teamtailorSite } from "@/lib/collect/resolve";
import { parseCompanies } from "@/lib/collect/wikidata";

const [taleez, makesense] = HUBS;
const NOW = Date.parse("2026-12-22");
const page = (job: Record<string, unknown>) => `<html><script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org/", "@type": "JobPosting", title: "Product Owner", description: "<p>Tu cadres les besoins.</p>", datePosted: "2026-12-01", hiringOrganization: { "@type": "Organization", name: "Acme", sameAs: "https://www.acme.fr/" }, jobLocation: { address: { addressLocality: "Paris", addressCountry: "France" } }, ...job })}</script></html>`;

describe("sites carrying many employers' offers", () => {
  it("opens only the addresses whose words answer a search", () => {
    const wanted = (t: string) => /product owner/i.test(t);
    const xml = ["taleez.com/apply/product-owner-paris-acme-cdi", "taleez.com/apply/carrossier-lyon-acme-cdi", "taleez.com/other/product-owner"].map((u) => `<url><loc>https://${u}</loc></url>`).join("");
    expect(hubLinks(taleez, xml, wanted)).toEqual(["https://taleez.com/apply/product-owner-paris-acme-cdi"]);
    expect(makesense.label("acme-product-owner-CRRyi8QWwXj04ZQFeZAl")).toBe("acme product owner");
  });
  it("reads the profile sought, written apart from the description", () => {
    const o = hubOffer(taleez, page({ qualifications: "<p>5 ans d'expérience minimum</p>" }), "https://taleez.com/apply/x", NOW)!;
    expect(o.experienceMinYears).toBe(5);
    expect(o.sourceKey).toBe("taleez");
    expect(o.company).toEqual({ name: "Acme", domain: "acme.fr" });
  });
  it("leaves out closed and forgotten offers", () => {
    expect(isExpired('{"validThrough":"2024-02-02"}', NOW)).toBe(true);
    expect(isExpired('{"validThrough":"2026-12-24"}', NOW)).toBe(false);
    expect(hubOffer(makesense, page({ validThrough: "2026-01-01" }), "https://x.fr", NOW)).toBeNull();
    expect(hubOffer(taleez, page({ datePosted: "2025-04-01" }), "https://x.fr", NOW)).toBeNull();
  });
});

describe("career pages found on a company's site", () => {
  it("refuses another company's board and a home page", () => {
    expect(acceptableBoard({ ats: "greenhouse", token: "habi" }, "8vc", "8vc.com")).toBe(false);
    expect(acceptableBoard({ ats: "greenhouse", token: "shifttechnology" }, "Shift Technology", "shift-technology.com")).toBe(true);
    expect(acceptableBoard({ ats: "site", token: "https://www.acme.fr/" }, "Acme", "acme.fr")).toBe(false);
    expect(acceptableBoard({ ats: "site", token: "https://careers.acme.fr/" }, "Acme", "acme.fr")).toBe(true);
    expect(acceptableBoard({ ats: "site", token: "https://jobs.jobvite.com/acme" }, "Acme", "acme.fr")).toBe(false);
  });
});

describe("recognising a company's recruiting software", () => {
  it("does not freeze on a heavy page", () => {
    const t = Date.now();
    expect(atsFromText("a1b2-".repeat(200_000))).toBeNull();
    expect(Date.now() - t).toBeLessThan(3000);
  });
  it("sees Teamtailor behind the company's own address", () => {
    const html = '<script src="https://assets-aws.teamtailor-cdn.com/assets/cookies.js"></script>';
    expect(teamtailorSite({ url: "https://carrieres.acme.fr/jobs", html })).toEqual({ ats: "teamtailor", token: "carrieres.acme.fr" });
    expect(teamtailorSite({ url: "https://acme.teamtailor.com/", html })).toBeNull();
  });
});

describe("the address of an offer", () => {
  it("is recognised under the usual French folders", () => {
    for (const p of ["/nos-offres/consultant-jobposting-3-7921", "/offres-emploi/product-owner-paris", "/offre-d-emploi/chef-de-projet", "/jobs/123456-product-manager"]) expect(isJobPath(p)).toBe(true);
    for (const p of ["/nos-offres", "/nos-talents/portrait-de-camille", "/articles/le-processus-de-recrutement"]) expect(isJobPath(p)).toBe(false);
  });
});

describe("a list on several pages", () => {
  const list = "https://talents.example.com/nos-offres";
  it("is read to its end, whether counted from 0 or from 1", () => {
    expect(nextPages('<a href="?page=0">1</a><a href="?page=1">2</a><a href="?page=2">3</a>', list)).toEqual([`${list}?page=1`, `${list}?page=2`]);
    expect(nextPages('<a href="?page=1">1</a><a href="?page=2">2</a><a href="?page=3">3</a>', list)).toEqual([`${list}?page=2`, `${list}?page=3`]);
    expect(nextPages('<a href="/blog?page=4">4</a>', list)).toEqual([]);
  });
});

describe("a page without the structured posting", () => {
  it("is an offer when it reads like one", () => {
    const text = "Tes missions : cadrer. Ton profil : curieux.";
    expect(readsLikePosting("CDI - PRODUCT MANAGER - POLE ACQUISITION", "")).toBe(true);
    expect(readsLikePosting("Technical Product Manager", text)).toBe(true);
    expect(readsLikePosting("Technical Product Manager", "Notre histoire.")).toBe(false);
    expect(readsLikePosting("Careers in Core Business Services", text)).toBe(false);
    expect(readsLikePosting("Jobs en Gestion de projet & Changement en France", text)).toBe(false);
    expect(readsLikePosting("Insertion : 61 % des apprentis du CAP au BTS en emploi", text)).toBe(false);
    expect(readsLikePosting("Cabinet de recrutement Product Manager", text)).toBe(false);
  });
});

describe("companies of Wikidata", () => {
  it("keeps one company per own site", () => {
    const row = (n: string, w: string) => ({ n: { value: n }, w: { value: w } });
    expect(parseCompanies([row("Acme", "https://www.acme.fr/fr/"), row("Acme SA", "http://acme.fr"), row("Page", "https://www.facebook.com/page"), row("Cassée", "pas une adresse")])).toEqual([{ name: "Acme", domain: "acme.fr" }]);
  });
});
