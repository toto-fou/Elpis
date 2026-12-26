// SPDX-License-Identifier: MIT
/** packages/sandbox/src/image.ts — container image: shipped image, third-party image of config.json, offline archive (`_user_sandbox.py`, `_image_loader.py`). */
import { statSync } from "node:fs";
import path from "node:path";

import { trimWhiteSpace } from "@elpis/common";
import { config } from "@elpis/config";

import { warnUnlessAbsent } from "./absence";

/** Image shipped with this version of Elpis (`deploy/docker/sandbox`). */
export const DEFAULT_IMAGE = "elpis/sandbox:1.8.1";

/** `_image_repo`: `elpis/sandbox:1.8.1` → `elpis/sandbox` (registry with a port included). */
function imageRepo(ref: string): string {
  const r = ref.split("@", 1)[0] ?? "";
  const i = r.lastIndexOf(":");
  return i >= 0 && !r.slice(i + 1).includes("/") ? r.slice(0, i) : r;
}

/** `configured_image`: the config.json image if it is THIRD-PARTY, else the shipped one. */
export function effectiveImage(configured: string): string {
  const image = trimWhiteSpace(configured);
  return image && imageRepo(image) !== imageRepo(DEFAULT_IMAGE) ? image : DEFAULT_IMAGE;
}

/** Where the image archive is looked for: `$ELPIS_SANDBOX_IMAGE_TAR`, then `sandbox_images/` of the data folder, then `deploy/docker/sandbox/` of the code. */
export function candidateTarPaths(image: string): string[] {
  const safe = image.replaceAll(":", "-").replaceAll("/", "-");
  const names = [`${safe}.tar.gz`, `${safe}.tar`];
  const paths: string[] = [];
  const env = process.env["ELPIS_SANDBOX_IMAGE_TAR"];
  if (env) paths.push(env);
  for (const name of names) paths.push(path.posix.join(config.DATA_DIR, "sandbox_images", name));
  for (const name of names)
    paths.push(path.posix.join(config.PROJECT_ROOT, "deploy", "docker", "sandbox", name));
  return paths;
}

/** First candidate that is a regular file, else `null`; a candidate unreadable for another reason than its absence is logged, then skipped. */
export function findImageArchive(image: string): string | null {
  for (const p of candidateTarPaths(image)) {
    try {
      if (statSync(p).isFile()) return p;
    } catch (e) {
      warnUnlessAbsent("[sandbox] image archive candidate unreadable", e);
    }
  }
  return null;
}
