import type { Metadata } from "next";
import { BookForm } from "@/components/BookForm";
import { config } from "@/lib/config";
import { availableSlots } from "@/lib/flow";

export const metadata: Metadata = { title: "Book a call" };

export default async function Book() {
  const slots = (await availableSlots()).map((s) => s.toISOString());
  return <main className="wrap narrow"><BookForm slots={slots} fallbackTz={config.timezone} /></main>;
}
