import type { Metadata } from "next";
import { LoginForm } from "@/components/LoginForm";
import { safeNext } from "@/lib/auth";

export const metadata: Metadata = { title: "Sign in" };

export default async function Login({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  return <main className="wrap narrow stack-lg"><div className="stack"><h1>Sign in</h1><p className="soft">We'll email you a link. There's no password to remember.</p></div><LoginForm next={safeNext((await searchParams).next)} /></main>;
}
