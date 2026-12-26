import type { Metadata } from "next";
import { VaultClient } from "@/components/vault/VaultClient";

export const metadata: Metadata = { title: "Clip Vault" };

export default function Page() {
  return <VaultClient />;
}
