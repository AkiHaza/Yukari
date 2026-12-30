import { build } from "esbuild";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const webroot = resolve(root, "module/webroot");
const output = resolve(webroot, "assets");
// Match .gitattributes even when dependency files use CRLF.
const writeText = (path, text) => writeFile(path, text.replace(/\r\n?/g, "\n"), "utf8");
const dynamicComponents = new Set(["mdui-checkbox"]);
const dynamicIcons = new Set(["brightness-auto--rounded", "light-mode--rounded", "dark-mode--rounded"]);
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
// Keep Lit's whitespace character classes on one line in the checked-in bundle.
await writeText(outputFiles[0].path, outputFiles[0].text.replaceAll(" \t\n\\f\\r", " \\t\\n\\f\\r"));
await writeText(resolve(output, "runtime.css"), await readFile(resolve(here, "node_modules/mdui/mdui.css"), "utf8"));
const lock = JSON.parse(await readFile(resolve(here, "package-lock.json"), "utf8"));
const notices = [
  "Yukari WebUI runtime third-party notices",
  "",
  "Yukari original code is GPL-2.0-only. See LICENSE at the module archive root.",
  "LICENSING.md at the archive root grants the additional permission for distribution of this bundle with its Apache-2.0 packages.",
  "Third-party components below retain their own license terms.",
  "",
  "Runtime dependencies bundled into assets/runtime.js and assets/runtime.css.",
  "",
];
const licenseSections = new Map();
for (const [path, meta] of Object.entries(lock.packages)) {
  if (!path.startsWith("node_modules/") || meta.dev || !meta.version) continue;
  const name = path.slice("node_modules/".length);
  notices.push(`${name} ${meta.version} — ${meta.license}`);
  const dir = resolve(here, path);
  const files = (await readdir(dir)).filter(file => /^(license|notice)(\.(md|txt))?$/i.test(file)).sort();
  if (!files.length) {
    // Neither package ships a separate license file in its npm tarball.
    if (name === "kernelsu" && meta.license === "Apache-2.0") {
      notices.push("  Author: weishu. Apache-2.0 as declared in the npm package metadata.");
    } else if (name === "@lit-labs/ssr-dom-shim" && meta.license === "BSD-3-Clause") {
      notices.push("  Copyright 2019, 2023 Google LLC. See the Lit BSD 3-Clause terms below.");
    } else {
      throw new Error(`Missing license file for ${name}. Review its distribution terms.`);
    }
  }
  for (const file of files) {
    const text = (await readFile(resolve(dir, file), "utf8")).replace(/\r\n?/g, "\n").trim();
    if (!licenseSections.has(text)) licenseSections.set(text, []);
    licenseSections.get(text).push(`${name} (${meta.license})`);
  }
}
for (const [text, packages] of licenseSections) {
  const title = packages.join(", ");
  notices.push("", title, "-".repeat(title.length), "", text);
}
notices.push(
  "",
  "The exact dependency graph and integrity hashes are recorded in tools/webui/package-lock.json.",
  ""
);
await writeText(resolve(output, "NOTICE.txt"), notices.join("\n"));
console.log(`Registered ${components.size} MDUI components and ${icons.size} SVG icon elements.`);
