import { exec, getPackagesInfo, pm } from "kernelsu";
import { setColorScheme } from "mdui/functions/setColorScheme.js";
import { setTheme } from "mdui/functions/setTheme.js";

const MODULE_DIRS = ["/data/adb/modules/Yukari", "/data/adb/modules_update/Yukari"];
const TARGET_RE = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+(?::[A-Za-z0-9._]+)?$/;
const HEX_RE = /^#[0-9A-Fa-f]{6}$/;
const DEFAULT_SEED = "#7250A4";
const EXEC_TIMEOUT_MS = 20000;

const previewApps = [
  ["com.android.chrome", "Chrome"],
  ["com.discord", "Discord"],
  ["com.google.android.apps.maps", "Google Maps"],
  ["com.google.android.apps.photos", "Google Photos"],
  ["com.instagram.android", "Instagram"],
  ["com.netflix.mediaclient", "Netflix"],
  ["com.reddit.frontpage", "Reddit"],
  ["org.thoughtcrime.securesms", "Signal"],
  ["com.spotify.music", "Spotify"],
  ["org.telegram.messenger", "Telegram"],
  ["com.zhiliaoapp.musically", "TikTok"],
  ["com.whatsapp", "WhatsApp"],
  ["com.google.android.youtube", "YouTube"],
  ["com.google.android.apps.youtube.music", "YouTube Music"]
].sort((a, b) => a[1].localeCompare(b[1]));

const previewState = { config: { enabled: true, hide_features: true, hide_resources: true, targets: ["com.android.chrome", "com.discord", "com.spotify.music", "com.example.removed"] } };

function hasBridge() {
  return Boolean(globalThis.ksu && typeof globalThis.ksu.exec === "function");
}

function detectPreview() {
  if (typeof globalThis.ksu !== "undefined") return false;
  const location = globalThis.location;
  if (!location) return false;
  if ((location.protocol === "http:" || location.protocol === "https:") && (location.hostname === "localhost" || location.hostname === "127.0.0.1")) return true;
  return location.protocol === "file:" && new URLSearchParams(location.search).get("preview") === "1";
}

const PREVIEW = detectPreview();

function withTimeout(promise, operation) {
  let timer;
  const watchdog = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${operation} timed out after ${EXEC_TIMEOUT_MS} ms`)), EXEC_TIMEOUT_MS);
  });
  return Promise.race([promise, watchdog]).finally(() => clearTimeout(timer));
}

async function run(command, operation = "KernelSU command") {
  if (!hasBridge()) throw new Error("KernelSU WebUI bridge is unavailable");
  const result = await withTimeout(exec(command), operation);
  const errno = Number(result?.errno);
  if (!Number.isFinite(errno)) throw new Error("KernelSU exec returned an invalid errno");
  if (errno !== 0) throw new Error(String(result?.stderr || result?.stdout || `Command failed with errno ${errno}`).trim());
  return String(result?.stdout || "");
}

function parseInfo(text) {
  const info = {};
  for (const line of text.split(/\r?\n/)) {
    const index = line.indexOf("=");
    if (index <= 0) continue;
    const key = line.slice(0, index).trim();
    if (/^[a-z_]+$/i.test(key)) info[key] = line.slice(index + 1).trim();
  }
  return info;
}

function parseLines(text) {
  return [...new Set(text.split(/\r?\n/).map((value) => value.trim()).filter(Boolean))];
}

function packageNameOf(target) { return target.split(":", 1)[0]; }

async function resolveModuleDir() {
  // An explicit exit can terminate the manager shell before it reports the result.
  const command = `for d in ${MODULE_DIRS.join(" ")}; do [ -f "$d/webui.sh" ] && { printf '%s\\n' "$d"; break; }; done`;
  const dir = (await run(command, "Resolve Yukari backend")).trim();
  if (!MODULE_DIRS.includes(dir)) throw new Error("Yukari WebUI backend was not found");
  return dir;
}

function normalizeConfig(config) {
  if (!config || typeof config !== "object" || Array.isArray(config)) throw new TypeError("config must be an object");
  const allowed = new Set(["enabled", "hide_features", "hide_resources", "targets"]);
  if (Object.keys(config).some((key) => !allowed.has(key))) throw new TypeError("config contains unsupported keys");
  for (const key of ["enabled", "hide_features", "hide_resources"]) if (typeof config[key] !== "boolean") throw new TypeError(`config.${key} must be boolean`);
  if (!Array.isArray(config.targets) || config.targets.some((target) => typeof target !== "string" || !TARGET_RE.test(target))) throw new TypeError("config.targets contains an invalid target");
  return { enabled: config.enabled, hide_features: config.hide_features, hide_resources: config.hide_resources, targets: [...new Set(config.targets)].sort() };
}

function labelsFromPm(packages, userId) {
  const labels = Object.fromEntries(packages.map((pkg) => [pkg, pkg]));
  let entries;
  try {
    if (pm?.support && typeof pm.getPackagesInfo === "function") {
      entries = pm.getPackagesInfo(packages);
    } else if (typeof getPackagesInfo === "function") {
      entries = getPackagesInfo(packages);
    } else {
      return labels;
    }
  } catch (error) {
    console.warn("KernelSU package info lookup failed", error);
    return labels;
  }
  if (!Array.isArray(entries)) return labels;
  for (const entry of entries) {
    if (!entry || entry.error || !packages.includes(entry.packageName)) continue;
    const entryUser = Number.isInteger(entry.userId)
      ? entry.userId
      : Number.isInteger(entry.uid)
        ? Math.floor(entry.uid / 100000)
        : userId;
    if (entryUser !== userId) continue;
    const label = typeof entry.appLabel === "string" ? entry.appLabel.trim() : "";
    if (label) labels[entry.packageName] = label;
  }
  return labels;
}

async function readAndroidSeed() {
  const command = "u=$(am get-current-user 2>/dev/null); case \"$u\" in ''|*[!0-9]*) u=0;; esac; c=$(/system/bin/cmd overlay lookup --user \"$u\" android android:color/system_accent1_600 2>/dev/null); printf '%s\\n' \"$c\"";
  try {
    const output = await run(command, "Read Android theme seed");
    const matches = [...output.matchAll(/#(?:[0-9A-Fa-f]{8}|[0-9A-Fa-f]{6})(?![0-9A-Fa-f])/g)];
    const raw = matches.at(-1)?.[0] || "";
    if (/^#[0-9A-Fa-f]{8}$/.test(raw) && raw.slice(1, 3).toLowerCase() !== "ff") return DEFAULT_SEED;
    const seed = raw.length === 9 ? "#" + raw.slice(-6) : raw;
    return HEX_RE.test(seed) ? seed : DEFAULT_SEED;
  } catch { return DEFAULT_SEED; }
}

function previewPayload() {
  const apps = previewApps.map(([pkg]) => pkg);
  const labels = Object.fromEntries(previewApps);
  labels["com.example.removed"] = "Legacy Camera";
  const icons = Object.fromEntries(apps.map((pkg) => [pkg, `assets/preview-icons.svg#${pkg}`]));
  return { info: { config: "ready", module: "installed", enabled: String(previewState.config.enabled), hide_features: String(previewState.config.hide_features), hide_resources: String(previewState.config.hide_resources), targets: String(previewState.config.targets.length), user: "0", version: "2.0.0", code: "2", author: "AkiHaza", path: "/data/adb/modules/Yukari/config.json" }, targets: [...previewState.config.targets], apps, labels, icons, seed: DEFAULT_SEED };
}

async function load() {
  if (PREVIEW) return previewPayload();
  const dir = await resolveModuleDir();
  const [infoText, appsText, seed] = await Promise.all([
    run(`sh ${dir}/webui.sh info`, "Read Yukari info"),
    run(`sh ${dir}/webui.sh apps`, "Read installed apps"),
    readAndroidSeed(),
  ]);
  const info = parseInfo(infoText);
  if (info.config !== "ready") throw new Error("Yukari configuration is unavailable");
  // New backends return the flags and targets from the same validated read.
  // Older backends can still be active until the first reboot after an update.
  const targets = typeof info.target_list === "string"
    ? (info.target_list === "" ? [] : info.target_list.split(","))
    : parseLines(await run(`sh ${dir}/webui.sh targets`, "Read Yukari targets"));
  if (typeof info.target_list === "string" &&
      (String(targets.length) !== info.targets || new Set(targets).size !== targets.length ||
       [info.enabled, info.hide_features, info.hide_resources].some(flag => flag !== "true" && flag !== "false"))) {
    throw new Error("Yukari configuration is incomplete");
  }
  const apps = parseLines(appsText);
  if (targets.some((target) => !TARGET_RE.test(target)) || apps.some((pkg) => !TARGET_RE.test(pkg))) throw new Error("Yukari backend returned an invalid package name");
  const packages = [...new Set([...apps, ...targets.map(packageNameOf)])];
  const labels = labelsFromPm(packages, Number(info.user || 0));
  const icons = pm?.support || typeof globalThis.ksu?.listPackages === "function"
    ? Object.fromEntries(apps.map((pkg) => [pkg, `ksu://icon/${encodeURIComponent(pkg)}`]))
    : {};
  return { info, targets, apps, labels, icons, seed };
}

async function save(config) {
  const clean = normalizeConfig(config);
  if (PREVIEW) {
    previewState.config = { ...clean, targets: [...clean.targets] };
    return;
  }
  const dir = await resolveModuleDir();
  const payload = JSON.stringify(clean);
  // All schema values are ASCII. Leave space for the newline written by the backend.
  if (payload.length >= 65536) throw new Error("Yukari config exceeds 64 KiB");
  if (payload.includes("'")) throw new TypeError("config must not contain single quotes");
  let output;
  try {
    output = (await run(`sh ${dir}/webui.sh save '${payload}'`, "Save Yukari config")).trim();
  } catch {
    throw new Error("Failed to save Yukari config");
  }
  if (output !== "saved") throw new Error("Yukari backend did not confirm the save");
}

async function logs() {
  if (PREVIEW) return ["12-24 20:41:07.118 I/Yukari: config loaded, 4 targets", "12-24 20:41:09.442 I/Yukari: com.android.chrome matched package rule", "12-24 20:41:09.447 I/Yukari: filtered ROM feature declarations", "12-24 20:43:31.902 I/Yukari: com.spotify.music matched package rule"].join("\n");
  const dir = await resolveModuleDir();
  return (await run(`sh ${dir}/webui.sh logs`, "Read Yukari logs")).trim();
}

async function diagnostics() {
  if (PREVIEW) return "Yukari (preview)\nlast_ready_setup=unknown\nlast_crash_event=unknown";
  const dir = await resolveModuleDir();
  return (await run(`sh ${dir}/webui.sh diagnostics`, "Read Yukari diagnostics")).trim();
}

async function status() {
  if (PREVIEW) return { state: "empty" };
  try {
    const dir = await resolveModuleDir();
    const line = (await run(`sh ${dir}/webui.sh status`, "Read Yukari loading status")).trim();
    if (!line) return { state: "empty" };
    // Only accept the exact one-line record emitted by postAppSpecialize.
    const match = /^(\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3})\s+I\/Yukari\s*\(\s*\d+\): active process=(\S+) services=(\w+) cache=(\w+) feature_query=(\w+) feature_enum=(\w+) resources=(\w+)$/.exec(line);
    if (!match) return { state: "unavailable" };
    const [, time, process, services, cache, feature_query, feature_enum, resources] = match;
    const states = ["off", "ready", "unavailable"];
    if (!TARGET_RE.test(process) || ![services, cache, feature_query, feature_enum].every(x => states.includes(x)) ||
        !(states.includes(resources) || resources === "partial")) return { state: "unavailable" };
    return { state: "record", time, process, services, cache, feature_query, feature_enum, resources };
  } catch {
    return { state: "unavailable" };
  }
}

async function forceStop() {
  if (PREVIEW) return previewState.config.targets.filter((target) => target !== "com.example.removed").length;
  const dir = await resolveModuleDir();
  const targets = parseLines(await run(`sh ${dir}/webui.sh targets`, "Read Yukari targets for force stop"));
  if (targets.some((target) => !TARGET_RE.test(target))) throw new Error("Yukari backend returned an invalid force-stop target");
  const packages = [...new Set(targets.map(packageNameOf))];
  const args = packages.length ? ` ${packages.join(" ")}` : "";
  const result = parseInfo(await run(`sh ${dir}/webui.sh force-stop --${args}`, "Force stop Yukari targets"));
  const count = Number(result.stopped);
  if (!Number.isInteger(count) || count < 0) throw new Error("Invalid force-stop response");
  return count;
}

function applyTheme(mode, seed = DEFAULT_SEED) {
  if (!["auto", "light", "dark"].includes(mode)) throw new TypeError("mode must be auto, light, or dark");
  const color = HEX_RE.test(seed) ? seed : DEFAULT_SEED;
  setColorScheme(color);
  setTheme(mode);
  const dark = mode === "dark" || (mode === "auto" && globalThis.matchMedia?.("(prefers-color-scheme: dark)").matches === true);
  document.documentElement.dataset.dark = String(dark);
  return color;
}

export function createYukariRuntime(overrides = {}) {
  const runtime = {
    preview: PREVIEW,
    load,
    save,
    logs,
    diagnostics,
    status,
    forceStop,
    applyTheme,
    ...overrides,
  };
  return Object.freeze(runtime);
}

globalThis.YukariRuntime = createYukariRuntime();

if (typeof document !== "undefined") {
  applyTheme("auto", DEFAULT_SEED);
}
