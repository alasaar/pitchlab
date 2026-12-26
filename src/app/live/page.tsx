import type { Metadata } from "next";
import { LiveCoachLoader } from "@/components/live/LiveCoachLoader";

export const metadata: Metadata = { title: "Live Coach" };

export default function Page() {
  return <LiveCoachLoader />;
}
