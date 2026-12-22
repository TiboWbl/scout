import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { isInvited } from "@/lib/access";
import { isSupabaseConfigured } from "@/lib/env";
import { getUser } from "@/lib/supabase/server";
import { Landing } from "@/components/landing";

export const dynamic = "force-dynamic";

// The only page that signs its title: it is the one search engines show, and a search for my name
// can only surface Scout if the name is there. Signed-in users are redirected and never see it.
export const metadata: Metadata = {
  title: { absolute: "Scout, ta recherche d'emploi dans un seul onglet, par Thibaut Weibel" },
};

// Visitors see the public home (one line, real offers, the demo). Every new user lands on onboarding;
// nobody gets a pre-filled feed.
export default async function Home({ searchParams }: { searchParams: Promise<{ erreur?: string; compte?: string }> }) {
  if (!isSupabaseConfigured()) redirect("/setup");
  const { supabase, user } = await getUser();
  if (!user) {
    const { erreur, compte } = await searchParams;
    return <Landing notice={compte === "supprime" ? "deleted" : erreur ? "error" : null} />;
  }
  if (!(await isInvited(user.email, user.id))) redirect("/invitation");
  const { data: profile } = await supabase.from("profiles").select("onboarded_at").eq("id", user.id).single();
  redirect(profile?.onboarded_at ? "/offres" : "/onboarding");
}
