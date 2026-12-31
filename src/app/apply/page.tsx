import type { Metadata } from "next";
import { ProfileForm } from "@/components/ProfileForm";
import { applyAction } from "../actions";

export const metadata: Metadata = { title: "Work as a VA" };

export default function Apply() {
  return (
    <main className="wrap narrow stack-lg">
      <div className="stack"><h1>Work as a VA</h1><p className="soft">This becomes your profile. We review every application before it goes live.</p></div>
      <ProfileForm action={applyAction} apply />
    </main>
  );
}
