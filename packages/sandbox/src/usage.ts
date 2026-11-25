// SPDX-License-Identifier: MIT
/** packages/sandbox/src/usage.ts — occupation du bac d'un compte (routes/_helpers.py : `_sandbox_size_bytes`, `sandbox_usage_bytes` en cache et à vol unique, `bump`, `invalidate`) et ménage des envois abandonnés (`_sweep_orphan_part_files`). */
import { rstripPy, strPy, warnThrottled } from "@elpis/common";
import { config, pyPath, realpathPy } from "@elpis/config";

import { appelDocker, decoderRemplace, labelFilter, labelTpl, which } from "./docker";
import { ENTREE_ROOT, RUN_SPEC } from "./durcissement";
import { chargerConfigBac } from "./profils";
import { warnClass } from "./absence";

export {
  bumpSandboxUsage,
  invalidateSandboxUsage,
  oublierOccupations,
  sandboxUsageBytes,
  tailleBac,
} from "./occupation";

const JOUR_S = 86_400;
export const UPLOAD_TMP_SUFFIX = ".elpis-upload.part";

/** Conteneurs dont le montage `/work` est sous `racine` (bacs de CETTE instance) ; inspection en échec : aucun. */
async function conteneursDeLInstance(noms: readonly string[], racine: string): Promise<string[]> {
  if (noms.length === 0 || !racine) return [];
  const bases = new Set([pyPath(racine), realpathPy(racine)].map((b) => rstripPy(b, "/")));
  const sous = (source: string): boolean => [...bases].some((b) => b && source.startsWith(`${b}/`));
  try {
    const r = await appelDocker(
      [
        "inspect",
        "--format",
        '{{.Name}}|{{range .Mounts}}{{if eq .Destination "/work"}}{{.Source}}{{end}}{{end}}',
        ...noms,
      ],
      15_000,
    );
    if (r.delaiDepasse) return [];
    const retenus = new Set<string>();
    for (const ligne of decoderRemplace(r.sortie).split("\n")) {
      const i = ligne.indexOf("|");
      if (i > 0 && sous(ligne.slice(i + 1).trim())) retenus.add(ligne.slice(0, i).replace(/^\//u, ""));
    }
    return noms.filter((n) => retenus.has(n));
  } catch (e) {
    warnThrottled("[sandbox] container mounts not inspected, none kept", e);
    return [];
  }
}

/** `_sweep_orphan_part_files` : dans chaque conteneur de bac en marche DE CETTE INSTANCE (`/work` sous `racineBacs`, écart : le Python les prenait tous), les tmp d'envoi par morceaux de plus de `maxAgeS` secondes sous /work. */
export async function balayerPartsOrphelines(
  maxAgeS = JOUR_S,
  racineBacs: string = strPy(config.SANDBOX_DIR || ""),
): Promise<number> {
  if (which("docker") === null) return 0;
  let noms: string[];
  try {
    const filtres = [...labelFilter("user_id"), ...labelFilter("spec", RUN_SPEC)];
    const ps = await appelDocker(["ps", ...filtres, "--format", "{{.Names}}"], 15_000);
    if (ps.delaiDepasse) return 0;
    noms = decoderRemplace(ps.sortie).split(/\s+/u).filter(Boolean);
  } catch (e) {
    warnThrottled("[sandbox] running containers not listed, sweep skipped", e);
    return 0;
  }
  noms = await conteneursDeLInstance(noms, racineBacs);
  const minutes = String(Math.max(1, Math.floor(maxAgeS / 60)));
  let retires = 0;
  for (const nom of noms) {
    try {
      const r = await appelDocker(
        [
          ...["exec", ...ENTREE_ROOT, nom, "find", "/work", "-xdev", "-type", "f"],
          ...["-name", `*${UPLOAD_TMP_SUFFIX}`, "-mmin", `+${minutes}`, "-print", "-delete"],
        ],
        120_000,
      );
      if (r.delaiDepasse) continue;
      retires += decoderRemplace(r.sortie)
        .split("\n")
        .filter((ligne) => ligne.trim() !== "").length;
    } catch (e) {
      warnClass("[sandbox] upload leftovers not swept in a container", e);
      continue;
    }
  }
  return retires;
}

/** Conteneurs en marche de CETTE instance lancés avec d'anciennes options (`elpis.spec`), ou non durcis quand sudo est refusé : arrêtés, recréés à leur prochain usage ; rend leurs noms. */
export async function arreterBacsPerimes(
  racineBacs: string = strPy(config.SANDBOX_DIR || ""),
  sudo: boolean = chargerConfigBac().allow_sudo,
): Promise<string[]> {
  if (which("docker") === null) return [];
  const gabarit = `{{.Names}}\t${labelTpl("spec", true)}\t${labelTpl("durci", true)}`;
  const ps = await appelDocker(["ps", ...labelFilter("user_id"), "--format", gabarit], 15_000);
  if (ps.delaiDepasse || ps.code !== 0) return [];
  const anciens = decoderRemplace(ps.sortie)
    .split("\n")
    .map((ligne) => ligne.split("\t"))
    .filter(
      ([nom = "", spec = "", durci = ""]) =>
        nom !== "" && (spec.trim() !== RUN_SPEC || (!sudo && durci.trim() !== "1")),
    )
    .map(([nom = ""]) => nom);
  const arretes: string[] = [];
  for (const nom of await conteneursDeLInstance(anciens, racineBacs)) {
    const arret = await appelDocker(["stop", "-t", "5", nom], 30_000);
    if (arret.code === 0) arretes.push(nom);
  }
  return arretes;
}
