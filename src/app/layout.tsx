import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/figtree";
import "./globals.css";
import type { Metadata } from "next";
import Link from "next/link";
import { BRAND } from "@/lib/config";
import { currentUser } from "@/lib/auth";
import { phonesFor } from "@/lib/phones";
import { signOutAction } from "./actions";

export const metadata: Metadata = {
  title: { default: `${BRAND}: meet and hire a virtual assistant`, template: `%s | ${BRAND}` },
  description: "Tell us what you need, meet two matched virtual assistants on one call, and start with your tools already set up.",
};
export const dynamic = "force-dynamic";

export default async function Layout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  const hasPhone = !!user && (await phonesFor(user.id)).length > 0;
  return (
    <html lang="en">
      <body>
        <header className="site">
          <div className="wrap">
            <Link className="logo" href="/">{BRAND}</Link>
            <nav aria-label="Main">
              <Link href="/vas">Meet the VAs</Link>
              {user ? (
                <>
                  {hasPhone && <Link href="/phone">Phone</Link>}
                  <Link href="/account">{user.isAdmin ? "Team" : "Your account"}</Link>
                  <form action={signOutAction}><button className="link">Sign out</button></form>
                </>
              ) : <Link href="/login">Sign in</Link>}
              {!user && <Link className="btn sm" href="/book">Book a call</Link>}
            </nav>
          </div>
        </header>
        {children}
        <footer className="site"><div className="wrap row between"><span>{BRAND}</span><span className="row"><Link href="/apply">Work as a VA</Link><Link href="/terms">Service rules</Link></span></div></footer>
      </body>
    </html>
  );
}
