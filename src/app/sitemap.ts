import type { MetadataRoute } from "next";

const SITE = "https://scout-tibow.vercel.app";

// Only the pages a visitor can open without an account.
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: `${SITE}/`, priority: 1 },
    { url: `${SITE}/demo`, priority: 0.8 },
    { url: `${SITE}/confidentialite`, priority: 0.3 },
  ];
}
