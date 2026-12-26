import type { Metadata } from "next";
import { ProgressClient } from "@/components/progress/ProgressClient";

export const metadata: Metadata = { title: "Progress Hub" };

export default function Page() {
  return <ProgressClient />;
}
