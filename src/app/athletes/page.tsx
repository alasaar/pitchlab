import type { Metadata } from "next";
import { AthletesClient } from "@/components/athletes/AthletesClient";

export const metadata: Metadata = { title: "Athletes" };

export default function Page() {
  return <AthletesClient />;
}
