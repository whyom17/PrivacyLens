import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "dist");
const pages = [
  "offscreen/index.html",
  "popup/index.html",
  "sidepanel/index.html",
];

for (const rel of pages) {
  const file = path.join(dist, rel);
  if (!fs.existsSync(file)) {
    continue;
  }
  let html = fs.readFileSync(file, "utf8");
  html = html.replace(/\s+crossorigin(="[^"]*")?/g, "");
  html = html.replace(/(src|href)="\/assets\//g, '$1="../assets/');
  fs.writeFileSync(file, html);
}
