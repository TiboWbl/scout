import { Shell, TopBar } from "@/components/top-bar";
import { isAdminEmail } from "@/lib/env";
import type { SessionUser } from "@/lib/supabase/server";

// Menu + content, shared by the app and by public pages viewed while signed in.
export function AppShell({ user, firstName, todo = 0, children }: { user: SessionUser; firstName: string | null; todo?: number; children: React.ReactNode }) {
  const meta = user.user_metadata;
  const avatarUrl = typeof meta.avatar_url === "string" ? meta.avatar_url : typeof meta.picture === "string" ? meta.picture : null;
  return <Shell bar={<TopBar firstName={firstName} avatarUrl={avatarUrl} isAdmin={isAdminEmail(user.email)} todo={todo} />}>{children}</Shell>;
}
