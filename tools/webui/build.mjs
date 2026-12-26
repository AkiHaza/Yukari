import { build } from "esbuild";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const webroot = resolve(root, "module/webroot");
const output = resolve(webroot, "assets");
// Match .gitattributes even when dependency files use CRLF.
const writeText = (path, text) => writeFile(path, text.replace(/\r\n?/g, "\n"), "utf8");
const dynamicComponents = new Set(["mdui-checkbox"]);
const dynamicIcons = new Set(["brightness-auto--rounded", "light-mode--rounded", "dark-mode--rounded", "apps--rounded", "public--rounded", "forum--rounded", "map--rounded", "photo-camera--rounded", "headphones--rounded", "send--rounded", "music-note--rounded", "photo-library--rounded", "movie--rounded", "dynamic-feed--rounded", "shield--rounded", "smart-display--rounded", "chat-bubble--rounded"]);
const source = (await Promise.all([readFile(resolve(webroot, "index.html"), "utf8"), readFile(resolve(output, "app.js"), "utf8")])).join("\n");
const components = new Set(dynamicComponents);
for (const match of source.matchAll(/<\/?(mdui-[a-z0-9-]+)/g)) if (!match[1].startsWith("mdui-icon-")) components.add(match[1]);
for (const match of source.matchAll(/createElement\(\s*["'](mdui-[a-z0-9-]+)["']\s*\)/g)) if (!match[1].startsWith("mdui-icon-")) components.add(match[1]);
const icons = new Set(dynamicIcons);
for (const match of source.matchAll(/mdui-icon-([a-z0-9-]+--(?:rounded|outlined|sharp|two-tone))/g)) icons.add(match[1]);
const direct = new Set(["button", "button-icon", "checkbox", "chip", "dialog", "dropdown", "linear-progress", "list", "list-item", "menu", "menu-item", "navigation-bar", "navigation-bar-item", "snackbar", "switch", "text-field", "top-app-bar", "top-app-bar-title"]);
const imports = [];
for (const tag of [...components].sort()) { const name = tag.slice(5); if (!direct.has(name)) throw new Error(`No MDUI import mapping for ${tag}`); imports.push(`import "mdui/components/${name}.js";`); }
for (const icon of [...icons].sort()) imports.push(`import "@mdui/icons/${icon}.js";`);
const { outputFiles } = await build({
  stdin: {
    contents: imports.join("\n") + "\nimport \"./entry.js\";\n",
    resolveDir: here,
    sourcefile: "generated-entry.js",
  },
  outfile: resolve(output, "runtime.js"),
  write: false,
  bundle: true,
  minify: true,
  format: "iife",
  platform: "browser",
  target: ["chrome90"],
  legalComments: "none",
});
await writeText(outputFiles[0].path, outputFiles[0].text);
await writeText(resolve(output, "runtime.css"), await readFile(resolve(here, "node_modules/mdui/mdui.css"), "utf8"));
const lock = JSON.parse(await readFile(resolve(here, "package-lock.json"), "utf8"));
const notices = ["Yukari WebUI runtime third-party notices", "", "Runtime dependencies bundled into assets/runtime.js and assets/runtime.css.", ""];
for (const [path, meta] of Object.entries(lock.packages)) {
  if (!path.startsWith("node_modules/") || meta.dev || !meta.version) continue;
  notices.push(`${path.slice(13)} ${meta.version} — ${meta.license || "license declared by package"}`);
}
const licenseSections = [
  ["MIT License", resolve(here, "node_modules/mdui/LICENSE")],
  ["Apache License 2.0", resolve(here, "node_modules/@material/material-color-utilities/LICENSE")],
  ["BSD 3-Clause License", resolve(here, "node_modules/lit/LICENSE")],
  ["0BSD License", resolve(here, "node_modules/tslib/LICENSE.txt")],
];
for (const [title, file] of licenseSections) {
  notices.push("", title, "-".repeat(title.length), "", (await readFile(file, "utf8")).trim());
}
notices.push(
  "",
  "KernelSU npm package 3.3.0 declares Apache-2.0 in its package metadata.",
  "The exact dependency graph and integrity hashes are recorded in tools/webui/package-lock.json.",
  ""
);
await writeText(resolve(output, "NOTICE.txt"), notices.join("\n"));
console.log(`Registered ${components.size} MDUI components and ${icons.size} SVG icon elements.`);
