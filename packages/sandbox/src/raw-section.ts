// SPDX-License-Identifier: MIT
/** packages/sandbox/src/raw-section.ts — raw values of the executors section read through the config schema, for the console readers of apps/core/src/admin until they take the typed section, and for test sections written by hand. */
import { parseConfigFile } from "@elpis/config";
import type { ExecutorsSection } from "@elpis/config";

import { effectiveImage } from "./image";
import { gitRuleFrom, networkProfileFrom, signalerUneFois } from "./profils";
import type { Avertir, ProfilReseau } from "./profils";
import { diskThresholdsFrom } from "./seuils-disque";
import type { SeuilsDisque } from "./seuils-disque";

/** `raw` read as the `executors` section of config.json; each key that fell back is warned by its path. */
function sectionFromRaw(raw: unknown, warn: Avertir): ExecutorsSection {
  const { file, fallbacks } = parseConfigFile({ executors: raw });
  for (const f of fallbacks) warn(`config.json › ${f.path}: ${f.reason}`);
  return file.executors;
}

/** A raw executors section read as config.json reads it, without warnings (keys that fall back take their default or restrictive value). */
export function executorsSection(raw: unknown): ExecutorsSection {
  return sectionFromRaw(raw, () => undefined);
}

/** One raw profile entry, read as config.json reads it; throws when the entry names no valid profile. */
export function profilReseauDepuis(raw: unknown, warn: Avertir = signalerUneFois): ProfilReseau {
  const [entry] = sectionFromRaw({ network_profiles: [raw] }, warn).network_profiles;
  const profile = entry === undefined ? null : networkProfileFrom(entry, warn);
  if (profile === null) throw new RangeError("network profile not read");
  return profile;
}

/** Git rule of one raw profile entry, read as config.json reads it. */
export function regleGitDepuis(
  raw: unknown,
  id: string,
  warn: Avertir,
): Pick<ProfilReseau, "git_access" | "git_servers"> {
  const [entry] = sectionFromRaw({ network_profiles: [raw] }, warn).network_profiles;
  return entry === undefined ? { git_access: "servers", git_servers: [] } : gitRuleFrom(entry, id, warn);
}

/** Disk thresholds of a raw `disk` value, read as config.json reads it. */
export function seuilsDisqueDepuis(raw: unknown): SeuilsDisque {
  return diskThresholdsFrom(sectionFromRaw({ disk: raw }, signalerUneFois).disk);
}

/** Image of a raw `image` value, read as config.json reads it. */
export function configuredImage(raw: unknown): string {
  return effectiveImage(sectionFromRaw({ image: raw }, signalerUneFois).image);
}
