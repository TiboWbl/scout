import { NextResponse } from "next/server";
import { z } from "zod";
import { badRequest, requireUser } from "@/lib/api";
import { resolveCompany } from "@/lib/collect/resolve";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 60;

// Up to 8 entries per call: the client sends a long list in chunks and shows the progress.
const Entry = z.object({ name: z.string().trim().min(2).max(200).optional(), site: z.string().trim().min(4).max(300).optional() }).refine((e) => e.name || e.site);
const Body = z.object({ entries: z.array(z.union([z.string().trim().min(2).max(300), Entry])).min(1).max(8) });

export async function GET() {
  const auth = await requireUser();
  if (auth instanceof NextResponse) return auth;
  const { data } = await auth.supabase
    .from("favorite_companies")
    .select("input, created_at, company:companies(id, name, domain, brand, ats, careers_platform)")
    .order("created_at", { ascending: false });
  return NextResponse.json({ favorites: data ?? [] });
}

export async function POST(request: Request) {
  const auth = await requireUser();
  if (auth instanceof NextResponse) return auth;
  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) return badRequest("Liste invalide.");

  // The shared directory is written with the service role; the favourite itself stays the user's (RLS).
  const admin = createAdminClient();
  const results = await Promise.all(
    body.data.entries.map(async (input) => {
      try {
        // A slow site must not sink the whole batch: past 25 s the entry is reported as not found.
        const r = await Promise.race([resolveCompany(admin, input), new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 25_000))]);
        const typed = typeof input === "string" ? input : [input.name, input.site].filter(Boolean).join(" · ");
        const { error } = await auth.supabase.from("favorite_companies").upsert({ user_id: auth.user.id, company_id: r.companyId, input: typed });
        if (error) return { input: typed, error: true };
        // What the person needs to check it is the right company: its name, site and logo, and the offers
        // Scout has for it now.
        const [{ data: company }, { count }] = await Promise.all([
          admin.from("companies").select("name, domain, brand, ats").eq("id", r.companyId).single(),
          admin.from("offers").select("id", { count: "exact", head: true }).eq("company_id", r.companyId).is("archived_at", null),
        ]);
        return { input: typed, companyId: r.companyId, name: company?.name ?? r.name, domain: company?.domain ?? null, brand: company?.brand ?? null, read: Boolean(company?.ats), platform: r.platform, offers: Math.max(count ?? 0, r.offers) };
      } catch {
        return { input: typeof input === "string" ? input : (input.name ?? input.site), error: true };
      }
    }),
  );
  return NextResponse.json({ results });
}

export async function DELETE(request: Request) {
  const auth = await requireUser();
  if (auth instanceof NextResponse) return auth;
  const id = (await request.json().catch(() => null))?.companyId;
  if (typeof id !== "string") return badRequest("Entreprise manquante.");
  await auth.supabase.from("favorite_companies").delete().eq("company_id", id);
  return NextResponse.json({ ok: true });
}
