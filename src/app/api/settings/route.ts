import { NextResponse } from "next/server";
import { z } from "zod";
import { badRequest, requireUser } from "@/lib/api";

// Each setting on its own: the digest (Paramètres), the weekly goal (Suivi, null to remove it).
const Body = z.object({ emailDigest: z.boolean().optional(), weeklyGoal: z.number().int().min(1).max(30).nullable().optional() });

// The person's own settings (RLS: only their row).
export async function PATCH(request: Request) {
  const auth = await requireUser();
  if (auth instanceof NextResponse) return auth;
  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) return badRequest("Réglage invalide");
  const update = {
    ...(body.data.emailDigest !== undefined ? { email_digest: body.data.emailDigest } : {}),
    ...(body.data.weeklyGoal !== undefined ? { weekly_goal: body.data.weeklyGoal } : {}),
  };
  if (Object.keys(update).length === 0) return badRequest("Réglage invalide");
  const { error } = await auth.supabase.from("profiles").update(update).eq("id", auth.user.id);
  if (error) return NextResponse.json({ error: "Enregistrement impossible" }, { status: 500 });
  return NextResponse.json({ ok: true });
}
