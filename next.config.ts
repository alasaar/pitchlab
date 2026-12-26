import type { NextConfig } from "next";

/**
 * Cross-origin isolation (COOP + COEP) enables SharedArrayBuffer, which lets
 * onnxruntime-web run multi-threaded WASM inference for the on-device ball
 * detector (D-FINE-Nano). Every subresource this app loads is same-origin
 * (self-hosted MediaPipe wasm + .task models, /ort runtime, /examples clips,
 * blob: object URLs for user clips), so require-corp breaks nothing.
 */
const crossOriginIsolationHeaders = [
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Embedder-Policy", value: "require-corp" },
];

const nextConfig: NextConfig = {
  /* config options here */
  output: "standalone", // Docker/HF Space deploys run .next/standalone/server.js
  devIndicators: false, // keep the dev preview clean - the floating badge covered the sidebar footer
  cacheComponents: true,
  partialPrefetching: true,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: crossOriginIsolationHeaders,
      },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
