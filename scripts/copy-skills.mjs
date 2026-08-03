import { copyFileSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";

const srcDir = join(import.meta.dirname, "..", "agent", "skills");
const dstDir = join(import.meta.dirname, "..", "dist", "agent", "skills");

mkdirSync(dstDir, { recursive: true });

for (const file of readdirSync(srcDir)) {
  if (file.endsWith(".skill.md")) {
    copyFileSync(join(srcDir, file), join(dstDir, file));
  }
}

console.log(`[guardian] Copied skill files to ${dstDir}`);