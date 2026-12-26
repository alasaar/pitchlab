/**
 * Generate a preview of every engine Space (the exact files the provision
 * route commits) into /tmp/spaces/<engine>/ so the Python can be syntax-
 * checked and eyeballed without touching HuggingFace.
 *
 * Run: npx -y tsx scripts/gen_space_preview.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { buildSpaceFiles, SPACE_DEFS, SPACE_ENGINE_IDS } from "../src/lib/space-defs";

for (const id of SPACE_ENGINE_IDS) {
  const def = SPACE_DEFS[id];
  const worker = `#!/usr/bin/env python3\n# stand-in for the real ${def.workerFile} (present in the real deploy)\n`;
  const files = buildSpaceFiles(def, { workerContent: worker, hardware: def.defaultHardware });
  const dir = `/tmp/spaces/${id}`;
  mkdirSync(dir, { recursive: true });
  for (const f of files) writeFileSync(`${dir}/${f.path}`, f.content);
  console.log(
    `${id}: ${files.map((f) => f.path).join(", ")} (apis=${def.apis.join("+")}, hardware=${def.defaultHardware})`,
  );
}
console.log("done -> /tmp/spaces/<engine>");
