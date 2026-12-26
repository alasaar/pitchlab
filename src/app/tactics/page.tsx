import type { Metadata } from "next";
import { TacticsBoard } from "@/components/tactics/TacticsBoard";

export const metadata: Metadata = { title: "Tactics Board" };

export default function Page() {
  return <TacticsBoard />;
}
