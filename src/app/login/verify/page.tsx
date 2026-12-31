import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { safeNext } from "@/lib/auth";
import { verifyAction } from "../../actions";

export const metadata: Metadata = { title: "Sign in", referrer: "no-referrer", robots: { index: false } };

/** Signing in takes a click, because email scanners open links on their own and would use the token up. */
export default async function Verify({ searchParams }: { searchParams: Promise<{ token?: string; next?: string }> }) {
  const { token = "", next } = await searchParams;
  return (
    <main className="wrap narrow stack-lg">
      <h1>You're almost in</h1>
      <ActionForm action={verifyAction} fields={{ token, next: safeNext(next) }} label="Sign in" busy="Signing in…" />
      <p className="soft"><Link href="/login">Send me a new link</Link></p>
    </main>
  );
}
