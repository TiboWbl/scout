import { Board } from "@/app/(app)/suivi/board";
import { demoContext } from "@/lib/demo-page";
import { loadBoard } from "@/lib/views/board";

export const metadata = { title: "Candidatures (démo)" };

export default async function DemoSuiviPage() {
  const { db, userId } = await demoContext();
  const [items, { data: profile }] = await Promise.all([loadBoard(db, userId), db.from("profiles").select("weekly_goal").eq("id", userId).single()]);
  return <Board items={items} goal={profile?.weekly_goal ?? null} demo base="/demo" />;
}
