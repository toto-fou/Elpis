// SPDX-License-Identifier: MIT
/** apps/core/src/admin/routes-folders.ts — console: where the application keeps what it holds, and the space each takes on the disk, measured by `du` in the background. */
import { execFile } from "node:child_process";
import { existsSync, statfsSync } from "node:fs";
import { hostname } from "node:os";
import path from "node:path";
import { setTimeout } from "node:timers/promises";

import { warnThrottled } from "@elpis/common";
import { config, inUserDb } from "@elpis/config";
import type { FolderId, Places } from "@elpis/contracts";
import { dbInfo } from "@elpis/db";
import type { Base } from "@elpis/db";
import { manifestPath } from "@elpis/mcp";
import { defaultAuditDir, etatCleCoffre } from "@elpis/security";

import type { CoreModule } from "../core-module";
import { sharedLogPath } from "../events";
import { cibleActive } from "../ops/bascule";
import { describe } from "../ops/transfert";
import { promptOverridesDir } from "../prompts/system";
import { routesOf } from "../routes";
import type { Famille } from "../routes";

interface Size {
  /** `null` until it is measured. */
  readonly bytes: number | null;
  /** The console cannot read everything in it. */
  readonly partial: boolean;
}

const KEPT_MS = 10 * 60_000;
const MEASURE_MS = 10 * 60_000;
/** Time a request gives to the sizes that are not measured yet. */
const WAIT_MS = 1500;

const present = (file: string): string | null => (existsSync(file) ? file : null);

/** Where each thing is, with the variable of `.env` that moves it. */
function placesOf(base: Base): Places["places"] {
  const history = process.env["APP_FILE_HISTORY_DIR"] || inUserDb("file_history");
  const all: readonly (readonly [id: FolderId, path: string | null, variable?: string])[] = [
    base.dialecte === "sqlite"
      ? ["database", config.DB_PATH, "APP_DB_PATH"]
      : ["database", describe(cibleActive())],
    ["sandboxes", config.SANDBOX_DIR, "APP_SANDBOX_DIR"],
    ["memory", config.MEMORY_DIR, "APP_MEMORY_DIR"],
    ["skills", config.SKILLS_DIR, "APP_SKILLS_DIR"],
    ["user_skills", config.USER_SKILLS_DIR, "APP_USER_SKILLS_DIR"],
    ["history", history, "APP_FILE_HISTORY_DIR"],
    ["skins", config.SKINS_DIR, "APP_SKINS_DIR"],
    ["prompts", promptOverridesDir()],
    ["backups", path.join(config.DATA_DIR, "backups")],
    ["config", present(config.CONFIG_JSON_PATH)],
    ["mcp", present(manifestPath())],
    ["env", present(path.join(config.PROJECT_ROOT, ".env"))],
    ["vault_key", etatCleCoffre().chemin, "ELPIS_VAULT_KEY_PATH"],
    ["logs", path.dirname(sharedLogPath()), "ELPIS_APP_LOG_DIR"],
    ["audit", defaultAuditDir(process.env), "ELPIS_AUDIT_DIR"],
    ["program", config.PROJECT_ROOT],
  ];
  return all.flatMap(([id, where, variable]) =>
    where === null ? [] : [{ id, path: where, ...(variable ? { variable } : {}) }],
  );
}

function placesView(base: Base): Places {
  const { bavail, bsize } = statfsSync(config.DATA_DIR);
  return { server: hostname(), free_bytes: bavail * bsize, places: placesOf(base) };
}

/** Space a folder or a file takes, `without` those it holds; what cannot be read makes `du` fail after its total. */
function sizeOf(folder: string, without: readonly string[]): Promise<Size> {
  if (!existsSync(folder)) return Promise.resolve({ bytes: 0, partial: false });
  const excluded = without.map((other) => `--exclude=${other.replace(/[\\*?[]/gu, "\\$&")}`);
  const args = ["-s", "--block-size=1", ...excluded, "--", folder];
  return new Promise((resolve) => {
    execFile("du", args, { timeout: MEASURE_MS }, (error, total) => {
      const bytes = Number.parseInt(total, 10);
      if (Number.isNaN(bytes)) warnThrottled("[admin] size of a folder not read", error);
      resolve({ bytes: Number.isNaN(bytes) ? null : bytes, partial: error !== null });
    });
  });
}

export function folderFamily(base: Base): Famille {
  const sizes = new Map<FolderId, Size>();
  let measuredAt = -Infinity;
  let measuring: Promise<void> | null = null;
  async function measure(): Promise<void> {
    const { size_bytes: bytes } = await dbInfo(base, { location: "", cheminSqlite: config.DB_PATH });
    sizes.set("database", { bytes, partial: false });
    const all = placesOf(base).filter(({ id }) => id !== "database");
    const counted = all.map((place) => place.path);
    if (base.dialecte === "sqlite") counted.push(config.DB_PATH, `${config.DB_PATH}-wal`);
    for (const { id, path: folder } of all) {
      const inside = counted.filter((other) => other.startsWith(`${folder}/`));
      sizes.set(id, await sizeOf(folder, inside));
    }
    measuredAt = performance.now();
  }
  return {
    nom: "admin-folders",
    routes: [
      routesOf(["admin"], "staff")("GET", "/api/admin/folders", async () => {
        if (performance.now() - measuredAt > KEPT_MS)
          measuring ??= measure()
            .catch((e: unknown) => {
              warnThrottled("[admin] size of the folders not read", e);
            })
            .finally(() => {
              measuring = null;
            });
        if (measuring) await Promise.race([measuring, setTimeout(WAIT_MS, undefined, { ref: false })]);
        const unknown: Size = { bytes: null, partial: false };
        return { folders: placesOf(base).map(({ id }) => ({ id, ...(sizes.get(id) ?? unknown) })) };
      }),
      routesOf(["admin"], "admin")("GET", "/api/admin/places", () => placesView(base)),
    ],
  };
}

export const module: CoreModule = {
  name: "admin-folders",
  routes: (ctx) => folderFamily(ctx.base),
};
