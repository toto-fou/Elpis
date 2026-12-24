// SPDX-License-Identifier: MIT
/** packages/sandbox/src/run-options.ts — `docker run` options an administrator may add to sandboxes (`executors.extra_run_args`): allow list read without touching the disk; read-only mounts on `/mnt/<name>`, whose source is checked on disk at container creation and on save (`checkMounts`). */
import { lstat, realpath, stat } from "node:fs/promises";
import path from "node:path";

import { trimEndChars, trimWhiteSpace } from "@elpis/common";

import { warnUnlessAbsent } from "./absence";
import { config } from "@elpis/config";

/** Options with a value accepted as is. */
const PLAIN_OPTIONS = new Set([
  "--shm-size",
  "--add-host",
  "--gpus",
  "--cpuset-cpus",
  "--cpu-shares",
  "--hostname",
  "--dns",
  "--dns-search",
  "--dns-option",
  "--storage-opt",
]);
/** Short forms and their long option. */
const SHORT_FORMS: Readonly<Record<string, string>> = {
  "-e": "--env",
  "-v": "--volume",
  "-h": "--hostname",
  "-l": "--label",
  "-c": "--cpu-shares",
};
/** Allowed `--ulimit` limits: no core files (set by Elpis), no real-time priority (CPU limit), no process count (counted for all sandboxes together, same UID). */
const ULIMITS = new Set(["nofile", "stack", "memlock"]);
/** Variables the sandbox sets itself, or read by its root steps and their libraries (loader, iptables, glibc). */
const RESERVED_ENV =
  /^(?:PATH|HOME|ENV|BASH_ENV|LD_\w*|ELPIS_\w*|XTABLES_\w*|IPTABLES_\w*|IP6TABLES_\w*|GCONV_PATH|LOCPATH|NLSPATH|GLIBC_TUNABLES|MALLOC_\w*)$/iu;
/** Labels set by Elpis: the whole `elpis.` namespace. */
const RESERVED_LABEL = /^elpis\./u;
/** Host folders never mounted, nor their content nor a folder containing them. */
const FORBIDDEN_SOURCES = [
  "/etc",
  "/root",
  "/home",
  "/boot",
  "/proc",
  "/sys",
  "/dev",
  "/run",
  "/var",
  "/usr",
  "/bin",
  "/sbin",
  "/lib",
  "/lib32",
  "/lib64",
  "/libx32",
  "/opt",
  "/tmp",
  "/snap",
];
/** Only mount destination: a direct folder of `/mnt`. */
const DESTINATION = /^\/mnt\/(?!\.\.?$)[A-Za-z0-9._-]+$/u;
/** Mount source: absolute path of safe characters (Docker reads `--mount` as CSV: no comma, quote nor `=`). */
const SAFE_SOURCE = /^\/[A-Za-z0-9._@+/-]*$/u;
/** Mount as rendered by `allowedRunArgs`, read back by `checkMounts`. */
const RENDERED_MOUNT =
  /^--mount=type=bind,source=(\/[A-Za-z0-9._@+/-]*),target=(\/mnt\/[A-Za-z0-9._-]+),readonly$/u;
/** One argument: one line, 200 characters at most; 32 options at most. */
const MAX_LENGTH = 200;
const MAX_OPTIONS = 32;
/** Timeout of each disk read while checking a source (a silent network share does not hold up creation). */
export const sourceSettings = { timeoutMs: 5000 };

function isUnder(target: string, root: string): boolean {
  return target === root || target.startsWith(root.endsWith("/") ? root : `${root}/`);
}

/** Why a source path is refused by its form alone (without touching the disk), `null` if admissible. */
function pathRefusal(target: string): string | null {
  if (!SAFE_SOURCE.test(target) || target.split("/").some((x) => x === "." || x === ".."))
    return "source : chemin absolu fait de lettres, chiffres et . _ @ + - seulement";
  const net = trimEndChars(path.posix.normalize(target), "/") || "/";
  if (net === "/") return "racine de l'hôte";
  if (FORBIDDEN_SOURCES.some((r) => isUnder(net, r) || isUnder(r, net))) return "dossier système de l'hôte";
  return null;
}

/** Allowed mount rendered in the form read by `checkMounts` (`--mount=type=bind,…,readonly`); else the reason. */
function bindMount(
  source: string,
  destination: string,
  readOnly: boolean,
): { arg: string } | { reason: string } {
  if (!readOnly) return { reason: "montage en lecture seule seulement" };
  if (!DESTINATION.test(destination)) return { reason: "destination : /mnt/<nom> seulement" };
  const m = pathRefusal(source);
  if (m !== null) return { reason: m };
  const net = trimEndChars(path.posix.normalize(source), "/");
  return { arg: `--mount=type=bind,source=${net},target=${destination},readonly` };
}

/** Fields of a `--mount`: no quotes (Docker's CSV reading), each only once across all its aliases. */
function mountFields(value: string): Map<string, string> | null {
  if (/["']/u.test(value)) return null;
  const aliases: Readonly<Record<string, string>> = {
    type: "type",
    source: "source",
    src: "source",
    destination: "target",
    dst: "target",
    target: "target",
    readonly: "readonly",
    ro: "readonly",
  };
  const fields = new Map<string, string>();
  for (const raw of value.split(",")) {
    const equals = raw.indexOf("=");
    const key = aliases[trimWhiteSpace(equals < 0 ? raw : raw.slice(0, equals)).toLowerCase()];
    if (key === undefined || fields.has(key)) return null;
    fields.set(key, equals < 0 ? "" : raw.slice(equals + 1));
  }
  return fields;
}

/** Accepted option (form handed to Docker) or reason for refusal. */
function inspectOption(option: string, value: string): { args: string[] } | { reason: string } {
  if (option === "--ulimit")
    return ULIMITS.has(trimWhiteSpace(value.split("=", 1)[0] ?? "").toLowerCase())
      ? { args: [`--ulimit=${value}`] }
      : { reason: "limite non permise (nofile, stack ou memlock)" };
  if (PLAIN_OPTIONS.has(option))
    return value ? { args: [`${option}=${value}`] } : { reason: "valeur manquante" };
  if (option === "--env") {
    const name = value.split("=", 1)[0] ?? "";
    return /^[A-Za-z_][A-Za-z0-9_]*$/u.test(name) && value.includes("=") && !RESERVED_ENV.test(name)
      ? { args: [`--env=${value}`] }
      : { reason: "variable réservée ou mal formée" };
  }
  if (option === "--label")
    return value && !RESERVED_LABEL.test(value)
      ? { args: [`--label=${value}`] }
      : { reason: "étiquette réservée" };
  if (option === "--volume") {
    const parts = value.split(":");
    if (parts.length !== 3) return { reason: "montage : source:/mnt/<nom>:ro attendu" };
    const [source = "", destination = "", mode = ""] = parts;
    const m = bindMount(source, destination, mode === "ro");
    return "arg" in m ? { args: [m.arg] } : m;
  }
  if (option === "--mount") {
    const fields = mountFields(value);
    if (fields === null || fields.get("type") !== "bind")
      return { reason: "montage : type=bind sans champ répété" };
    const ro = fields.get("readonly");
    const m = bindMount(
      fields.get("source") ?? "",
      fields.get("target") ?? "",
      ro !== undefined && ["", "true", "1"].includes(ro.toLowerCase()),
    );
    return "arg" in m ? { args: [m.arg] } : m;
  }
  return { reason: "option non permise" };
}

/** Text of a refusal: never the value of a variable (possible secret). */
function refusalText(option: string, value: string, reason: string): string {
  const shown = option === "--env" ? `--env ${value.split("=", 1)[0] ?? ""}` : `${option} ${value}`.trim();
  return `${shown.slice(0, 80)} (${reason})`;
}

/** Option name of an invalid argument, without its value. */
function optionName(raw: string): string {
  return /^-{1,2}[A-Za-z][A-Za-z0-9-]*/u.exec(raw)?.[0] ?? "argument";
}

/** `extra_run_args` sorted without touching the disk: accepted options, rendered in the checked form (`--option=value`), and refusals with their reason. */
export function allowedRunArgs(args: readonly string[]): { allowed: string[]; refused: string[] } {
  const gardes: string[] = [];
  const refused: string[] = [];
  let accepted = 0;
  for (let i = 0; i < args.length; i++) {
    const raw = trimWhiteSpace(args[i] ?? "");
    if (!raw) continue;
    if (raw.length > MAX_LENGTH || /[\r\n\0]/u.test(raw)) {
      refused.push(`${optionName(raw)} (argument invalide : une ligne, 200 caractères au plus)`);
      continue;
    }
    let option = raw;
    let value: string | null = null;
    if (raw.startsWith("--")) {
      const equals = raw.indexOf("=");
      if (equals > 0) [option, value] = [raw.slice(0, equals), raw.slice(equals + 1)];
    } else if (/^-[A-Za-z]/u.test(raw)) {
      option = raw.slice(0, 2);
      if (raw.length > 2) value = raw.slice(2).replace(/^=/u, "");
    }
    option = SHORT_FORMS[option] ?? option;
    if (value === null) {
      const next = trimWhiteSpace(args[i + 1] ?? "");
      if (next && !next.startsWith("-") && next.length <= MAX_LENGTH && !/[\r\n\0]/u.test(next)) {
        value = next;
        i++;
      }
    }
    const r = inspectOption(option, value ?? "");
    if ("reason" in r) refused.push(refusalText(option, value ?? "", r.reason));
    else if (accepted >= MAX_OPTIONS)
      refused.push(refusalText(option, value ?? "", "trop d'options (32 au plus)"));
    else {
      accepted++;
      gardes.push(...r.args);
    }
  }
  return { allowed: gardes, refused: refused };
}

/** Promise bounded to `ms`: the system call may keep running, the check no longer waits. */
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("délai dépassé")), ms);
  });
  return Promise.race([p, deadline]).finally(() => clearTimeout(timer));
}

/** Folders of Elpis's data (installation, data folder, config, sandboxes, memory, skills, skins, database), links resolved. */
async function elpisDataFolders(): Promise<string[]> {
  const { PROJECT_ROOT, DATA_DIR, SANDBOX_DIR, MEMORY_DIR, SKILLS_DIR, USER_SKILLS_DIR, SKINS_DIR } = config;
  const folders = [PROJECT_ROOT, DATA_DIR, SANDBOX_DIR, MEMORY_DIR, SKILLS_DIR, USER_SKILLS_DIR, SKINS_DIR];
  for (const p of [config.DB_PATH, config.CONFIG_JSON_PATH]) folders.push(path.posix.dirname(p));
  return Promise.all(
    folders.map(async (d) => {
      try {
        return await withTimeout(realpath(d), sourceSettings.timeoutMs);
      } catch (e) {
        warnUnlessAbsent("[sandbox] protected folder not resolved, normalized path kept", e);
        return path.posix.normalize(d);
      }
    }),
  );
}

/** Mount source checked on disk: existing folder, links resolved, outside the system and Elpis data, whose every parent folder belongs to root and is writable by no other account (the source cannot be replaced before the mount); else the reason. */
async function verifiedSource(
  source: string,
  dataFolders: readonly string[],
): Promise<{ chemin: string } | { reason: string }> {
  const d = sourceSettings.timeoutMs;
  let real: string;
  try {
    real = await withTimeout(realpath(source), d);
  } catch (e) {
    warnUnlessAbsent("[sandbox] mount source refused, not resolved", e);
    return { reason: "source absente, illisible ou sans réponse" };
  }
  const shape = pathRefusal(real);
  if (shape !== null) return { reason: shape };
  if (dataFolders.some((r) => isUnder(real, r) || isUnder(r, real))) return { reason: "données d'Elpis" };
  try {
    if (!(await withTimeout(stat(real), d)).isDirectory()) return { reason: "source : un dossier attendu" };
    for (let parent = path.posix.dirname(real); ; parent = path.posix.dirname(parent)) {
      const s = await withTimeout(lstat(parent), d);
      if (!s.isDirectory() || s.uid !== 0 || (s.mode & 0o022) !== 0)
        return { reason: "un dossier parent de la source est modifiable par un autre compte que root" };
      if (parent === "/") break;
    }
  } catch (e) {
    warnUnlessAbsent("[sandbox] mount source refused, not readable", e);
    return { reason: "source illisible ou sans réponse" };
  }
  return { chemin: real };
}

/** Mounts of `extra_run_args` (`allowedRunArgs` form) checked on disk, at container creation and on save: rendered with the resolved path, or dropped with their reason; other options pass as is. */
export async function checkMounts(args: readonly string[]): Promise<{ args: string[]; refused: string[] }> {
  const kept: string[] = [];
  const refus: string[] = [];
  let dataFolders: string[] | null = null;
  for (const a of args) {
    const m = RENDERED_MOUNT.exec(a);
    if (m === null) {
      kept.push(a);
      continue;
    }
    const [, source = "", target = ""] = m;
    dataFolders ??= await elpisDataFolders();
    const v = await verifiedSource(source, dataFolders);
    if ("reason" in v) refus.push(`${source} → ${target} (${v.reason})`);
    else kept.push(`--mount=type=bind,source=${v.chemin},target=${target},readonly`);
  }
  return { args: kept, refused: refus };
}
