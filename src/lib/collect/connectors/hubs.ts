import type { NormalizedOffer } from "@/lib/domain/offer";
import { fromJsonLd } from "../jsonld";
import type { Keep, Wanted } from "./ats-more";

// Hubs: one public site carrying the offers of thousands of employers. Each lists its offers in a site map
// declared in its robots.txt, and every offer page holds the schema.org JobPosting search engines read.
// Taleez is the recruiting software of many French small companies; Makesense gathers jobs with a social
// or environmental purpose. Checked on 22 December 2026: neither robots.txt nor terms forbid the reading.

export type Hub = { key: string; sitemap: string; page: RegExp; label: (path: string) => string; paced?: boolean };
const words = (s: string) => s.replace(/[-_]+/g, " ").trim();
export const HUBS: Hub[] = [
  // Limits the pace (an error 429 beyond about a page a second): one page a second, each opened only once.
  // Its map is in order of publication, the latest last.
  { key: "taleez", sitemap: "https://taleez.com/sitemap-job.xml", page: /^https:\/\/taleez\.com\/apply\/([^/?#]+)$/, label: words, paced: true },
  // Reads all its postings each time (seconds): a closed one stays listed, only its closing date tells.
  // The address ends with the posting's identifier.
  { key: "makesense", sitemap: "https://jobs.makesense.org/sitemap-jobs.xml", page: /^https:\/\/jobs\.makesense\.org\/fr\/jobs\/([^/?#]+)$/, label: (p) => words(p.replace(/-[A-Za-z0-9]{20}$/, "")) },
];

const HEADERS = { "User-Agent": "Mozilla/5.0 (compatible; Scout job aggregator)", "Accept-Language": "fr-FR,fr;q=0.9" };
const TIMEOUT_MS = 20_000;
const PARALLEL = 5;
const MAX_PAGES = 600;
const PACE_MS = 1000;
const MAX_PACED_PAGES = 400;
// This many forgotten offers in a row, going back in time: the rest are older still.
const STOP_AFTER_OLD = 15;
// Many small companies forget to close their offers: some are online since 2022. Beyond four months, not kept.
const MAX_AGE_DAYS = 120;
const NOT_OWN_SITE = /(linkedin|facebook|instagram|twitter|youtube|welcometothejungle|taleez|makesense|notion|google|linktr)\./i;

async function read(url: string): Promise<{ status: number; body: string }> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => null);
    if (res && (res.ok || res.status === 404 || res.status === 410)) return { status: res.status, body: res.ok ? await res.text().catch(() => "") : "" };
    if (attempt >= 1) return { status: res?.status ?? 0, body: "" };
    await new Promise((r) => setTimeout(r, 1500));
  }
}

// The addresses whose own words answer a search: the others are never opened.
export function hubLinks(hub: Hub, xml: string, wanted: Wanted): string[] {
  const out = new Set<string>();
  for (const [, loc] of xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)) {
    const path = hub.page.exec(loc)?.[1];
    if (path && wanted(hub.label(path))) out.add(loc);
  }
  return [...out];
}

// A posting past its closing date stays in the site map: it is not an open offer.
export function isExpired(html: string, now = Date.now()): boolean {
  const until = /"validThrough"\s*:\s*"([^"]+)"/.exec(html)?.[1];
  const time = until ? Date.parse(until) : NaN;
  return Number.isFinite(time) && time + 86_400_000 < now;
}

export function hubOffer(hub: Hub, html: string, url: string, now = Date.now()): NormalizedOffer | null {
  if (isExpired(html, now)) return null;
  const offer = fromJsonLd(html, url);
  if (!offer) return null;
  const posted = offer.publishedAt ? Date.parse(offer.publishedAt) : NaN;
  if (Number.isFinite(posted) && now - posted > MAX_AGE_DAYS * 86_400_000) return null;
  const site = /"hiringOrganization"\s*:\s*\{[^{}]*"sameAs"\s*:\s*"(https?:[^"]+)"/.exec(html)?.[1]?.replace(/\\\//g, "/");
  const host = site && URL.canParse(site) ? new URL(site).hostname.replace(/^www\./, "") : undefined;
  return { ...offer, sourceKey: hub.key, company: { name: offer.company.name, domain: host && !NOT_OWN_SITE.test(host) ? host : undefined } };
}

// `listed`: every address that answers a search and is still online. `opened`: those read now.
export type HubReading = { offers: NormalizedOffer[]; listed: string[]; opened: string[] };

export async function fetchHub(hub: Hub, keep: Keep, wanted: Wanted, known: ReadonlySet<string> = new Set()): Promise<HubReading> {
  const map = await read(hub.sitemap);
  if (!map.body) throw new Error(`site map unreadable (HTTP ${map.status})`);
  const listed = hubLinks(hub, map.body, wanted);
  if (listed.length === 0) throw new Error("no offer listed");
  const offers: NormalizedOffer[] = [];
  const opened: string[] = [];
  // The address also holds the company and the town: the title itself decides.
  const add = (o: NormalizedOffer | null) => void (o && wanted(o.title) && keep(o.places, o.remote, o.title) && offers.push(o));

  if (hub.paced) {
    let old = 0;
    for (const url of listed.filter((u) => !known.has(u)).reverse().slice(0, MAX_PACED_PAGES)) {
      const startedAt = Date.now();
      const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => null);
      // Too fast for the site: it is left alone until the next collection.
      if (res?.status === 429) break;
      if (res?.ok) {
        const html = await res.text().catch(() => "");
        const offer = hubOffer(hub, html, url);
        opened.push(url);
        old = offer || !fromJsonLd(html, url) ? 0 : old + 1;
        add(offer);
      }
      if (old >= STOP_AFTER_OLD) break;
      await new Promise((r) => setTimeout(r, Math.max(0, PACE_MS - (Date.now() - startedAt))));
    }
    return { offers, listed, opened };
  }

  const links = listed.slice(0, MAX_PAGES);
  let next = 0;
  let unread = 0;
  await Promise.all(
    Array.from({ length: PARALLEL }, async () => {
      while (next < links.length) {
        const url = links[next++];
        const page = await read(url);
        if (page.status !== 200) {
          if (page.status !== 404 && page.status !== 410) unread++;
          continue;
        }
        opened.push(url);
        add(hubOffer(hub, page.body, url));
      }
    }),
  );
  // Refused or down halfway: an error, so that the offers not read are not taken for closed ones.
  if (unread > 5 && unread > links.length / 5) throw new Error(`${unread} pages unread`);
  return { offers, listed, opened };
}
