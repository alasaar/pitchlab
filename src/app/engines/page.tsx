import type { Metadata } from "next";
import { EnginesClient } from "@/components/engines/EnginesClient";

export const metadata: Metadata = { title: "Engine Hub" };

export default function Page() {
  return <EnginesClient />;
}
