// SPDX-License-Identifier: MIT
/** packages/sandbox/test/raw-readers.ts — raw `disk` and git-rule literals read as config.json reads them, for this package's tests only. */
import { gitRuleFrom, signalerUneFois } from "../src/profils";
import type { Avertir, ProfilReseau } from "../src/profils";
import { diskThresholdsFrom } from "../src/seuils-disque";
import type { SeuilsDisque } from "../src/seuils-disque";
import { sectionFromRaw } from "../src/test";

/** Git rule of one raw profile entry, read as config.json reads it. */
export function regleGitDepuis(
  raw: unknown,
  id: string,
  warn: Avertir,
): Pick<ProfilReseau, "git_access" | "git_servers"> {
  const [entry] = sectionFromRaw({ network_profiles: [raw] }, warn).network_profiles;
  if (entry === undefined) throw new RangeError("network profile not read");
  return gitRuleFrom(entry, id, warn);
}

/** Disk thresholds of a raw `disk` value, read as config.json reads it. */
export function seuilsDisqueDepuis(raw: unknown): SeuilsDisque {
  return diskThresholdsFrom(sectionFromRaw({ disk: raw }, signalerUneFois).disk);
}
