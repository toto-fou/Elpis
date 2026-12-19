// SPDX-License-Identifier: MIT
/** packages/sandbox/src/image.ts — image des conteneurs : image livrée, image tierce de config.json, archive hors ligne (`_user_sandbox.py`, `_image_loader.py`). */
import { statSync } from "node:fs";
import path from "node:path";

import { trimWhiteSpace } from "@elpis/common";
import { config, racineDepot } from "@elpis/config";

import { warnUnlessAbsent } from "./absence";

/** Image livrée avec cette version d'Elpis (`deploy/docker/sandbox`). */
export const DEFAULT_IMAGE = "elpis/sandbox:1.8.0";

/** `_image_repo` : `elpis/sandbox:1.8.0` → `elpis/sandbox` (registre à port compris). */
function imageRepo(ref: string): string {
  const r = ref.split("@", 1)[0] ?? "";
  const i = r.lastIndexOf(":");
  return i >= 0 && !r.slice(i + 1).includes("/") ? r.slice(0, i) : r;
}

/** `configured_image` : l'image de config.json si elle est TIERCE, sinon l'image livrée. */
export function effectiveImage(configured: string): string {
  const image = trimWhiteSpace(configured);
  return image && imageRepo(image) !== imageRepo(DEFAULT_IMAGE) ? image : DEFAULT_IMAGE;
}

/** Where the image archive is looked for: `$ELPIS_SANDBOX_IMAGE_TAR`, then `sandbox_images/` of the data folder, then `deploy/docker/sandbox/` of the code. */
export function candidateTarPaths(image: string): string[] {
  const sur = image.replaceAll(":", "-").replaceAll("/", "-");
  const noms = [`${sur}.tar.gz`, `${sur}.tar`];
  const chemins: string[] = [];
  const env = process.env["ELPIS_SANDBOX_IMAGE_TAR"];
  if (env) chemins.push(env);
  for (const nom of noms) chemins.push(path.posix.join(config.DATA_DIR, "sandbox_images", nom));
  for (const nom of noms) chemins.push(path.posix.join(racineDepot(), "deploy", "docker", "sandbox", nom));
  return chemins;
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
