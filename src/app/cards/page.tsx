import type { Metadata } from "next";
import { CardStudioClient } from "@/components/cards/CardStudioClient";

export const metadata: Metadata = { title: "Card Studio" };

export default function Page() {
  return <CardStudioClient />;
}
