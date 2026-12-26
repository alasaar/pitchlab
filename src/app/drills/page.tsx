import type { Metadata } from "next";
import { DrillsLoader } from "@/components/drills/DrillsLoader";

export const metadata: Metadata = { title: "Drills" };

export default function Page() {
  return <DrillsLoader />;
}
