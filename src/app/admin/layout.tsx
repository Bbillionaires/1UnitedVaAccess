import Link from "next/link";
import { requireAdmin } from "@/lib/auth";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  await requireAdmin();
  return (
    <main className="wrap stack-lg">
      <nav aria-label="Team"><Link href="/admin">Clients</Link><Link href="/admin/vas">VAs</Link><Link href="/admin/partners">Partner links</Link><Link href="/admin/setup">Connections</Link></nav>
      {children}
    </main>
  );
}
