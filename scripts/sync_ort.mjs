/**
 * Sync the onnxruntime-web WASM runtime into public/ort for self-hosted
 * inference (no CDN, same policy as the MediaPipe wasm under public/mediapipe).
 *
 * Ships two variants:
 *  - ort-wasm-simd-threaded(.wasm/.mjs)        -> WASM SIMD execution provider
 *  - ort-wasm-simd-threaded.jsep(.wasm/.mjs)   -> WebGPU execution provider
 *
 * Run after `npm install`:  node scripts/sync_ort.mjs
 */
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "node_modules", "onnxruntime-web", "dist");
const dst = join(root, "public", "ort");

mkdirSync(dst, { recursive: true });

const files = [
  "ort-wasm-simd-threaded.wasm",
  "ort-wasm-simd-threaded.mjs",
  "ort-wasm-simd-threaded.jsep.wasm",
  "ort-wasm-simd-threaded.jsep.mjs",
];

for (const f of files) {
  copyFileSync(join(src, f), join(dst, f));
  console.log(`copied ${f}`);
}
console.log("onnxruntime-web runtime synced to public/ort");
