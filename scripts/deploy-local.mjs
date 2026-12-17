import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const pluginId = "sr-companion";
const envFile = path.resolve(".env.local");

let pluginsDir = process.env.OBSIDIAN_VAULT_PLUGINS_DIR;
if (!pluginsDir && fs.existsSync(envFile)) {
  const lines = fs.readFileSync(envFile, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const match = line.match(/^\s*OBSIDIAN_VAULT_PLUGINS_DIR\s*=\s*(.+?)\s*$/);
    if (match) {
      pluginsDir = match[1].replace(/^["']|["']$/g, "");
      break;
    }
  }
}

if (!pluginsDir) {
  console.error(
    "Missing OBSIDIAN_VAULT_PLUGINS_DIR. Set it in your environment or .env.local (e.g. /path/to/Vault/.obsidian/plugins)."
  );
  process.exit(1);
}

const targetDir = path.join(pluginsDir, pluginId);
fs.mkdirSync(targetDir, { recursive: true });

for (const file of ["main.js", "manifest.json", "styles.css"]) {
  const src = path.resolve(file);
  if (!fs.existsSync(src)) {
    if (file === "styles.css") continue;
    console.error(`Missing build artifact: ${src}. Run npm run build first.`);
    process.exit(1);
  }
  fs.copyFileSync(src, path.join(targetDir, file));
}

console.log(`👴 Deployed ${pluginId} to ${targetDir}`);
