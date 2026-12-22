import { getUser } from "@/lib/supabase/server";
import { loadBoard } from "@/lib/views/board";
import { Board } from "./board";

export const metadata = { title: "Candidatures" };

// ?ajouter=1 opens the "add an offer" form; ?ajouter=<url> fills it (from the ⌘K search).
export default async function SuiviPage({ searchParams }: { searchParams: Promise<{ ajouter?: string }> }) {
  const { ajouter } = await searchParams;
  const { supabase, user } = await getUser();
  const [items, { data: profile }] = await Promise.all([loadBoard(supabase, user!.id), supabase.from("profiles").select("weekly_goal").eq("id", user!.id).single()]);
  return <Board items={items} goal={profile?.weekly_goal ?? null} addUrl={ajouter ? (/^https?:\/\//.test(ajouter) ? ajouter : "") : null} />;
}
