import type { MetadataRoute } from "next";

const SITE = "https://scout-tibow.vercel.app";

// Search engines may read the public pages (home, demo, privacy); everything behind sign-in stays out.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/api/", "/auth/", "/setup", "/onboarding", "/invitation", "/desabonnement"] },
    sitemap: `${SITE}/sitemap.xml`,
  };
}
