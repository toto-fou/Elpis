// SPDX-License-Identifier: MIT
/** apps/toolhost/src/office/previews/cache.ts — the cache of the previews, outside /work: a folder per account and per version of a file, its manifest written last. */
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { journalDe, readOne } from "@elpis/common";
import { config, configFile } from "@elpis/config";

import { warnUnlessAbsent } from "../../redacted-cause";
import { parseUtf8Json } from "../../utf8-json";
import { PreviewError } from "./error";
import { manifestSchema } from "./manifest-schema";
import type { Manifest } from "./manifest-schema";
import type { SourceState } from "./source";
import { inTurn } from "./turns";

const log = journalDe("office");
export const KEY_RE = /^[0-9a-f]{40}$/u;
export const MANIFEST = "manifest.json";

/** Root of the cache (a relative setting starts from the data folder), created 0700, brought back to 0700 when this account owns it, refused otherwise: only the tool host reads and writes it. */
export function cacheRoot(): string {
  const raw =
    (process.env["APP_OFFICE_CACHE_DIR"] ?? "").trim() ||
    configFile().office_preview.cache_dir.trim() ||
    path.join(config.SANDBOX_DIR, ".office-cache");
  const root = raw.startsWith("/") ? raw : path.join(config.DATA_DIR, raw);
  let st;
  try {
    mkdirSync(root, { recursive: true, mode: 0o700 });
    st = lstatSync(root);
  } catch (e) {
    log.warn(`[office] cache ${root} cannot be used: ${(e as Error).message}`);
    throw new PreviewError("failed", 500, "Cache d'aperçu indisponible");
  }
  const isMine = st.isDirectory() && st.uid === process.geteuid?.();
  if (isMine && st.mode & 0o7077) {
    try {
      chmodSync(root, 0o700);
      st = lstatSync(root);
    } catch {
      throw new PreviewError("failed", 500, "Cache d'aperçu non sûr");
    }
  }
  if (!isMine || st.mode & 0o077) {
    log.warn(`[office] cache ${root} refused: it must be a folder of this account, closed to the others`);
    throw new PreviewError("failed", 500, "Cache d'aperçu non sûr");
  }
  return root;
}

/** The previews of an account: `<root>/u/<account folder>`. */
export function userCacheDir(userDir: string): string {
  if (!userDir || userDir.includes("/") || userDir === "." || userDir === "..")
    throw new PreviewError("failed", 500, "Utilisateur invalide");
  const d = path.join(cacheRoot(), "u", userDir);
  mkdirSync(d, { recursive: true, mode: 0o700 });
  return d;
}

/** Folder of a key (forged key: 400). */
export function keyDir(userDir: string, key: string): string {
  if (!KEY_RE.test(key || "")) throw new PreviewError("invalid", 400, "Clé d'aperçu invalide");
  return path.join(userCacheDir(userDir), key);
}

/** Fingerprint of the account, path, version of the file and what draws it. */
export function cacheKey(uid: number, rel: string, st: SourceState, version: string): string {
  const parts = [uid, rel, st.dev, st.ino, st.mtimeNs, st.size, version];
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 40);
}

export function isRegularFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch (e) {
    warnUnlessAbsent("office: checking a preview file", e);
    return false;
  }
}

/** The manifest of a preview; `null` when there is none, or none this host wrote. */
export async function readManifest(d: string): Promise<Manifest | null> {
  let data: unknown;
  try {
    data = parseUtf8Json(await readFile(path.join(d, MANIFEST)));
  } catch (e) {
    warnUnlessAbsent("office: reading a preview manifest", e);
    return null;
  }
  return readOne(manifestSchema, data, "office: preview manifest made again");
}

/** Changes the manifest, one change at a time, by a file put in its place; `null` from `change` leaves it as it is. */
export function changeManifest<T extends Manifest | null>(
  d: string,
  change: (known: Manifest | null) => T,
): Promise<T> {
  return inTurn(`manifest-${d}`, async () => {
    const manifest = change(await readManifest(d));
    if (manifest === null) return manifest;
    const aside = path.join(d, `.${MANIFEST}.${randomBytes(4).toString("hex")}`);
    writeFileSync(aside, JSON.stringify(manifest), "utf8");
    renameSync(aside, path.join(d, MANIFEST));
    return manifest;
  });
}

/** Usage stamp of the manifest, at most once an hour. */
export function touch(d: string): void {
  try {
    const p = path.join(d, MANIFEST);
    if (Date.now() / 1000 - statSync(p).mtimeMs / 1000 > 3600) {
      const t = Date.now() / 1000;
      utimesSync(p, t, t);
    }
  } catch (e) {
    warnUnlessAbsent("office: touching a preview manifest", e);
  }
}

export function newJobDir(userDir: string, key: string): string {
  const job = path.join(userCacheDir(userDir), `.tmp-${key}-${randomBytes(4).toString("hex")}`);
  mkdirSync(job);
  return job;
}

/** Moves what was made into the folder of its key. */
export function publish(job: string, d: string, made: readonly string[]): void {
  mkdirSync(d, { recursive: true, mode: 0o700 });
  for (const name of made) {
    const place = path.join(d, name);
    rmSync(place, { recursive: true, force: true });
    renameSync(path.join(job, name), place);
  }
}
