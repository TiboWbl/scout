import Link from "next/link";
import { Shell, TopBar } from "@/components/top-bar";

export const dynamic = "force-dynamic";

// The public demo: the real product on real offers, for a fictional persona, without an account.
export default function DemoLayout({ children }: { children: React.ReactNode }) {
  const account = (
    <Link href="/" className="btn-soft flex min-h-11 items-center">
      Quitter la démo
    </Link>
  );
  return (
    <Shell bar={<TopBar base="/demo" firstName="Camille" avatarUrl={null} isAdmin={false} account={account} />}>
      <p className="mb-6 text-[15px] text-muted">
        <span className="font-semibold text-ink">Démo avec un profil fictif.</span> Les offres sont réelles, tout est modifiable, rien n&apos;est enregistré.
      </p>
      {children}
    </Shell>
  );
}
