// SPDX-License-Identifier: MIT
/** apps/core/src/cli/diagnostic.ts — checks of `./elpis doctor` made by the core: data folders on a local disk (fs-local file lock), settings read from the configuration. */
import path from "node:path";

import { config, DB_BACKENDS_RETIRED, inUserDb } from "@elpis/config";
import { systemesDistants } from "@elpis/locks";

import type { Sorties } from "./commun";

/** Folders where shared locks live (database, sandboxes, memory, skills, history, runtime). */
export function dataPaths(env: NodeJS.ProcessEnv = process.env): string[] {
  const out = [
    path.posix.dirname(config.DB_PATH),
    config.SANDBOX_DIR,
    config.MEMORY_DIR,
    config.SKILLS_DIR,
    config.USER_SKILLS_DIR,
    env["APP_FILE_HISTORY_DIR"] || inUserDb("file_history"),
  ];
  const runtime = (env["ELPIS_RUNTIME_DIR"] ?? "").trim();
  if (runtime) out.push(runtime);
  return out;
}

/** Local file-system check on [PATH…]: exit code 1 and the list if a folder is on a network file system. */
export function fsLocal(paths: readonly string[], s: Sorties, mounts?: string): number {
  const remote = systemesDistants(paths.length ? paths : dataPaths(), mounts);
  if (remote === null) {
    s.sortie("mount table unreadable\n");
    return 1;
  }
  s.sortie(`${remote.map(([c, fs]) => `${c} sur ${fs}`).join("; ") || "disques locaux"}\n`);
  return remote.length ? 1 : 0;
}

/** `config NAME`: text setting of the configuration (SANDBOX_DIR, LLAMA_URL…); `base-retiree`: "oui" if the engine is retired. */
export function printSetting(name: string, s: Sorties): number {
  if (name === "base-retiree") {
    s.sortie(`${DB_BACKENDS_RETIRED.includes(config.DB_BACKEND) ? "oui" : "non"}\n`);
    return 0;
  }
  const v = Object.hasOwn(config, name) ? (config as unknown as Record<string, unknown>)[name] : undefined;
  if (typeof v !== "string") {
    s.erreur(`réglage inconnu ou non textuel : ${name}\n`);
    return 2;
  }
  s.sortie(`${v}\n`);
  return 0;
}
