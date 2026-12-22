import { describe, expect, it } from "vitest";
import { pagePictures } from "@/lib/collect/cover";

describe("pictures of a company's page", () => {
  it("puts the team first, takes the largest version and leaves logos out", () => {
    const html = `<img src="/logo.png"><img src="/produit.jpg" alt="Notre produit"><img src="/p-400.jpg" srcset="/p-400.jpg 400w, /p-1600.jpg 1600w" alt="L'équipe"><img src="/petit.jpg" width="80"><img src="data:image/png;base64,xx">`;
    expect(pagePictures(html, "https://acme.fr/")).toEqual(["https://acme.fr/p-1600.jpg", "https://acme.fr/produit.jpg"]);
  });
});
