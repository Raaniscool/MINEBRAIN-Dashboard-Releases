import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const target = path.join(root, "frontend");
fs.mkdirSync(target, { recursive: true });
for (const file of ["index.html", "renderer.js", "styles.css", "compact-theme.css", "tauri-bridge.js", "mind-state.js"]) {
  fs.copyFileSync(path.join(root, file), path.join(target, file));
}
console.log("Prepared Tauri frontend:", target);
