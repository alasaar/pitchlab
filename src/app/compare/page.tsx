import type { Metadata } from "next";
import { CompareClient } from "@/components/compare/CompareClient";

export const metadata: Metadata = { title: "Compare Studio" };

export default function Page() {
  return <CompareClient />;
}
