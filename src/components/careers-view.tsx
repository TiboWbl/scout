import type { SupabaseClient } from "@supabase/supabase-js";
import type { CareerIdea } from "@/lib/careers";
import { Criteria } from "@/lib/domain/criteria";
import { CareersPage } from "@/components/careers-page";
import { MarketTabs } from "@/components/market/market-tabs";
import { job, otherRoles } from "@/lib/market/store";

// "Explorer d'autres métiers", a tab of Mon marché: find the job that suits you. The last exploration is shown again, with the date of its counts.
export async function CareersView({ db, userId, demo = false }: { db: SupabaseClient; userId: string; demo?: boolean }) {
  const base = demo ? "/demo" : "";
  const { data: profile } = await db.from("profiles").select("criteria, career_text, career_ideas, career_at").eq("id", userId).single();
  const criteria = Criteria.parse(profile?.criteria ?? {});
  // Three named, then how many more: a cut list never reads as the whole search. Only the roles: the
  // title variants ("PO", "Junior Product Manager") are other spellings of them, not other jobs.
  const all = [...new Set(criteria.targetRoles)];
  const sought = all.slice(0, 3);
  const more = all.length - sought.length;
  const named = more > 0 ? sought.join(", ") : sought.length > 1 ? `${sought.slice(0, -1).join(", ")} et ${sought[sought.length - 1]}` : sought.join("");
  return (
    <div className="px-1 pb-16 pt-3 md:px-2">
      <MarketTabs roles={criteria.targetRoles.length > 0 ? [job(criteria.targetRoles[0]), ...otherRoles(criteria)].filter(Boolean) : []} current="metiers" base={base} />
      <h1 className="font-display text-4xl font-extrabold tracking-tight md:text-5xl">Trouver ton métier</h1>
      <p className="mt-2 text-[15px] text-muted">
        {sought.length > 0 ? `Tu cherches aujourd'hui ${named}${more > 0 ? ` et ${more} autre${more > 1 ? "s" : ""} métier${more > 1 ? "s" : ""}` : ""}. ` : ""}
        Un métier voisin peut te correspondre autant, recruter plus de débutants et mener au même endroit. Scout te les propose à partir de ce que tu aimes, et compte leurs offres en ce moment.
      </p>
      <div className="mt-6">
        <CareersPage criteria={criteria} demo={demo} initialText={profile?.career_text ?? ""} initialIdeas={(profile?.career_ideas as CareerIdea[] | null) ?? null} countedAt={profile?.career_at ?? null} />
      </div>
    </div>
  );
}
