import type { Metadata } from "next";
import { Motion3DLoader } from "@/components/motion3d/Motion3DLoader";

export const metadata: Metadata = { title: "3D Motion Lab" };

export default function Page() {
  return <Motion3DLoader />;
}
