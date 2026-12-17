import { NextResponse } from "next/server";
import { getDemoUserId } from "@/lib/demo";
import { createAdminClient } from "@/lib/supabase/admin";
import { getUser } from "@/lib/supabase/server";
import { loadStretch } from "@/lib/views/stretch";

// "Postes plus expérimentés" for the person signed in, or for the demo persona (read-only) with ?demo=1.
export async function GET(request: Request) {
  if (new URL(request.url).searchParams.get("demo") === "1") {
    const db = createAdminClient();
    const userId = await getDemoUserId(db);
    return NextResponse.json({ data: userId ? await loadStretch(db, userId) : [] });
  }
  const { supabase, user } = await getUser();
  if (!user) return NextResponse.json({ data: [] }, { status: 401 });
  return NextResponse.json({ data: await loadStretch(supabase, user.id) });
}
