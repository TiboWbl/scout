// French companies with an official site, from Wikidata (CC0: free of rights, open to automated queries).

const ENDPOINT = "https://query.wikidata.org/sparql";
// Business, company, enterprise, listed company, software, technology, start-up, bank, brand. The first is
// by far the largest: asked in parts, by the number of articles, or the service gives up after a minute.
const PARTS: { type: string; articles?: [number, number] }[] = [
  { type: "Q4830453", articles: [0, 1] },
  { type: "Q4830453", articles: [1, 2] },
  { type: "Q4830453", articles: [2, 1000] },
  ...["Q783794", "Q6881511", "Q891723", "Q1058914", "Q18388277", "Q129238", "Q22687", "Q431289"].map((type) => ({ type })),
];
// A page on a shared site says nothing of the company's own.
const SHARED = /(facebook|instagram|linkedin|twitter|youtube|wikipedia|blogspot|wordpress|google|free|orange|x)\.(com|fr|org)$/;

export type WikidataCompany = { name: string; domain: string };

export function parseCompanies(rows: { n?: { value: string }; w?: { value: string } }[]): WikidataCompany[] {
  const out = new Map<string, WikidataCompany>();
  for (const r of rows) {
    if (!r.n || !r.w || !URL.canParse(r.w.value)) continue;
    const domain = new URL(r.w.value).hostname.toLowerCase().replace(/^www\./, "");
    if (!SHARED.test(domain) && !out.has(domain)) out.set(domain, { name: r.n.value, domain });
  }
  return [...out.values()];
}

export async function wikidataCompanies(): Promise<WikidataCompany[]> {
  const all: { n?: { value: string }; w?: { value: string } }[] = [];
  let next = 0;
  let answered = 0;
  await Promise.all(
    Array.from({ length: 3 }, async () => {
      while (next < PARTS.length) {
        const { type, articles } = PARTS[next++];
        const query = `SELECT ?n ?w WHERE { hint:Query hint:optimizer "None". ?c wdt:P31 wd:${type}. ?c wdt:P17 wd:Q142. ${articles ? `?c wikibase:sitelinks ?k. FILTER(?k >= ${articles[0]} && ?k < ${articles[1]})` : ""} ?c wdt:P856 ?w. ?c rdfs:label ?n. FILTER(lang(?n) = "fr") FILTER NOT EXISTS { ?c wdt:P576 ?end } }`;
        const res = await fetch(`${ENDPOINT}?format=json&query=${encodeURIComponent(query)}`, { headers: { "User-Agent": "Scout job aggregator" }, signal: AbortSignal.timeout(65_000) }).catch(() => null);
        const body = res?.ok ? ((await res.json().catch(() => null)) as { results: { bindings: typeof all } } | null) : null;
        if (!body) continue;
        answered++;
        all.push(...body.results.bindings);
      }
    }),
  );
  if (answered === 0) throw new Error("Wikidata unreachable");
  return parseCompanies(all);
}
