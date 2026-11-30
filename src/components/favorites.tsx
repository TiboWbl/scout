"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { AutoTextarea } from "@/components/auto-textarea";
import { CompanyLogo } from "@/components/company-logo";
import { CloseIcon } from "@/components/icons";
import { useConfirm } from "@/components/confirm";

type Favorite = { input: string; company: { id: string; name: string; domain: string | null; brand: string | null; ats: string | null; careers_platform: string | null } };

const CHUNK = 8;
const TEMPLATE = "entreprise,site\nAcme Sport,https://www.acme-sport.fr/carrieres\nExemple Santé,\n";

export type Entry = { name?: string; site?: string };

const looksLikeSite = (x: string) => /^https?:\/\//i.test(x) || /^[\w-]+(\.[\w-]+)+(\/|$)/.test(x);

// "Acme Sport" or a URL per line, "Acme, Exemple" on one line, or CSV rows "company,site" (site optional).
// A row keeps its name and its site together: the name finds boards, the site finds the careers page.
export function parseEntries(text: string): Entry[] {
  return text
    .split(/\r?\n/)
    .flatMap((line): Entry[] => {
      const parts = line.split(/[,;\t]/).map((x) => x.trim());
      if (parts.length === 2 && (parts[1] === "" || looksLikeSite(parts[1]))) return [{ name: parts[0] || undefined, site: parts[1] || undefined }];
      return parts.map((p) => (looksLikeSite(p) ? { site: p } : { name: p }));
    })
    .filter((e) => (e.name || e.site) && !/^(entreprise|company|nom|name|site)$/i.test(e.name ?? ""));
}

// What Scout found for each entry, shown so the person can check it is the company they meant.
export type Added = { input: string; error?: boolean; companyId?: string; name?: string; domain?: string | null; brand?: string | null; read?: boolean; platform?: string | null; offers?: number };

// Sends entries in chunks so a long list never hits the serverless time limit, reporting progress.
export async function addFavorites(entries: Entry[], onProgress: (done: number) => void): Promise<Added[]> {
  const out: Added[] = [];
  for (let i = 0; i < entries.length; i += CHUNK) {
    const chunk = entries.slice(i, i + CHUNK);
    const res = await fetch("/api/favorites", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ entries: chunk }) }).catch(() => null);
    const data = await res?.json().catch(() => null);
    out.push(...((data?.results as Added[] | undefined) ?? chunk.map((e) => ({ input: e.name ?? e.site ?? "", error: true }))));
    onProgress(Math.min(entries.length, i + CHUNK));
  }
  return out;
}

// `list`: the chips of current favourites (the Entreprises page lists them itself, with their offers).
export function Favorites({ list = true }: { list?: boolean } = {}) {
  const router = useRouter();
  const [items, setItems] = useState<Favorite[] | null>(null);
  const [draft, setDraft] = useState("");
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [added, setAdded] = useState<Added[]>([]);
  const { confirm, dialog } = useConfirm();
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/favorites").catch(() => null);
    const data = await res?.json().catch(() => null);
    setItems((data?.favorites ?? []) as Favorite[]);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch of the user's list
    load();
  }, [load]);

  async function add(entries: Entry[]) {
    if (entries.length === 0) return;
    setProgress({ done: 0, total: entries.length });
    setAdded([]);
    const results = await addFavorites(entries, (done) => setProgress({ done, total: entries.length }));
    setProgress(null);
    setAdded(results);
    setDraft("");
    await load();
    router.refresh();
  }

  // "Ce n'est pas elle": removed at once, no question asked (the person has just added it).
  async function undo(a: Added) {
    if (!a.companyId) return;
    setAdded((list) => list.map((x) => (x === a ? { ...x, companyId: undefined, name: undefined, error: false, read: false, offers: -1 } : x)));
    setItems((list) => list?.filter((f) => f.company.id !== a.companyId) ?? null);
    await fetch("/api/favorites", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ companyId: a.companyId }) });
    router.refresh();
  }

  async function remove(id: string) {
    const name = items?.find((f) => f.company.id === id)?.company.name ?? "cette entreprise";
    if (!(await confirm({ title: `Retirer ${name} de tes favorites ?`, detail: "Ses offres restent dans Scout, sans la priorité des favorites.", action: "Retirer" }))) return;
    setItems((list) => list?.filter((f) => f.company.id !== id) ?? null);
    await fetch("/api/favorites", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ companyId: id }) });
    router.refresh();
  }

  return (
    <section className="rounded-[22px] border border-line bg-surface p-5 md:p-6">
      <h2 className="font-display text-xl font-bold tracking-tight">Mes entreprises favorites</h2>
      <p className="mt-1 text-sm text-muted">Scout lit leur page carrière à chaque collecte et met une étoile sur leurs offres.</p>

      <AutoTextarea
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        minRows={2}
        placeholder={"Une entreprise par ligne, ou l'adresse de sa page carrière\nEx. Acme Sport\nhttps://www.acme-sport.fr/carrieres"}
        aria-label="Entreprises à ajouter"
        className="mt-4 w-full resize-none rounded-2xl border border-line bg-pill-solid p-4 text-[15px] leading-relaxed placeholder:text-muted focus:border-ink focus:outline-none"
      />
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => add(parseEntries(draft))} disabled={!draft.trim() || progress !== null} className="rounded-xl bg-button px-5 py-2.5 text-sm font-semibold text-button-ink disabled:opacity-40">
          Ajouter
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".csv,text/csv,text/plain"
          className="hidden"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (file) await add(parseEntries(await file.text()));
            e.target.value = "";
          }}
        />
        <button type="button" onClick={() => fileRef.current?.click()} disabled={progress !== null} className="rounded-xl border border-line bg-pill px-4 py-2.5 text-sm font-medium hover:border-ink">
          Importer un CSV
        </button>
        <a href={`data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATE)}`} download="scout-entreprises.csv" className="btn-soft">
          Télécharger le modèle CSV
        </a>
      </div>

      {progress && (
        <div className="mt-4 rounded-2xl bg-brand-soft px-4 py-3 text-sm" role="status">
          <p className="font-semibold">
            Scout cherche leurs pages carrière : {progress.done} / {progress.total}
          </p>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-brand/15">
            <div className="h-full rounded-full bg-brand transition-[width] duration-500" style={{ width: `${Math.max(6, Math.round((100 * progress.done) / progress.total))}%` }} />
          </div>
        </div>
      )}

      {added.length > 0 && (
        <div className="mt-4 rounded-2xl bg-pill-solid p-4" role="status">
          <div className="flex items-baseline justify-between gap-3">
            <p className="text-sm font-semibold">Vérifie que ce sont les bonnes entreprises</p>
            <button type="button" onClick={() => setAdded([])} className="text-[13px] text-muted hover:text-ink">
              Fermer
            </button>
          </div>
          <ul className="mt-3 space-y-2">
            {added.map((a, i) => (
              <li key={`${a.input}-${i}`} className="flex flex-wrap items-center gap-3 rounded-xl bg-surface px-3 py-2.5">
                {a.companyId && a.name ? (
                  <>
                    <CompanyLogo name={a.name} domain={a.domain ?? null} brand={a.brand ?? null} size={32} />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold">
                        {a.name}
                        {a.domain && <span className="ml-2 font-normal text-muted">{a.domain}</span>}
                      </p>
                      <p className="text-[13px] text-muted">
                        {a.read
                          ? `Page carrière trouvée${a.offers ? ` : ${a.offers} offre${a.offers > 1 ? "s" : ""} en ligne` : ", aucune offre en ce moment"}`
                          : a.platform
                            ? `Offres publiées sur ${a.platform} : Scout les cherche sur les moteurs d'emploi`
                            : "Page carrière introuvable : Scout cherche ses offres sur les moteurs d'emploi"}
                      </p>
                    </div>
                    <button type="button" onClick={() => undo(a)} className="btn-soft py-1.5 text-[13px]">
                      Ce n&apos;est pas elle
                    </button>
                  </>
                ) : (
                  <p className="text-[13px] text-muted">
                    <span className="font-semibold text-ink">{a.input}</span>
                    {a.offers === -1 ? " retirée. Ajoute l'adresse de son site (ex. acme.fr) pour que Scout trouve la bonne." : " : Scout n'a pas pu l'ajouter. Réessaie, ou ajoute l'adresse de son site."}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {!list ? null : items === null ? (
        <p className="mt-4 text-sm text-muted">Chargement…</p>
      ) : items.length > 0 ? (
        <>
          {/* Compact: one chip per company; a dashed one means its own career page could not be read. */}
          <ul className="mt-5 flex flex-wrap gap-2">
            {items.map((f) => (
              <li
                key={f.company.id}
                title={f.company.ats ? "Page carrière lue à chaque collecte" : f.company.careers_platform ? `Offres sur ${f.company.careers_platform} : Scout la cherche sur les moteurs d'emploi` : "Page carrière introuvable : Scout la cherche sur les moteurs d'emploi"}
                className={`flex items-center gap-2 rounded-full border py-1 pl-1.5 pr-1 ${f.company.ats ? "border-transparent bg-surface shadow-sm" : "border-dashed border-ink/25"}`}
              >
                <CompanyLogo name={f.company.name} domain={f.company.domain} brand={f.company.brand} size={22} />
                <span className="max-w-[180px] truncate text-sm font-medium">{f.company.name}</span>
                <button type="button" onClick={() => remove(f.company.id)} aria-label={`Retirer ${f.company.name}`} className="grid h-6 w-6 place-items-center rounded-full text-muted hover:bg-pill-solid hover:text-ink">
                  <CloseIcon className="h-3 w-3" />
                </button>
              </li>
            ))}
          </ul>
          {items.some((f) => !f.company.ats) && (
            <p className="mt-3 text-[13px] text-muted">En pointillé : page carrière introuvable, Scout cherche leurs offres sur les moteurs d&apos;emploi.</p>
          )}
        </>
      ) : null}
      {dialog}
    </section>
  );
}
