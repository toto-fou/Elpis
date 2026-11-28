// SPDX-License-Identifier: MIT
/** packages/sandbox/src/test.ts — test entry: raw `executors` literals read as config.json reads them, and a stateful fake `docker` binary (one container per name, `run` options kept, `find /work … -delete` played on the mount) for the core, the TS host and the Python toolhost. */
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { parseConfigFile } from "@elpis/config";
import type { ExecutorsSection } from "@elpis/config";

import { effectiveImage } from "./image";
import { gitRuleFrom, networkProfileFrom, signalerUneFois } from "./profils";
import type { Avertir, ProfilReseau } from "./profils";
import { diskThresholdsFrom } from "./seuils-disque";
import type { SeuilsDisque } from "./seuils-disque";

// ── Sections written by hand: the typed view of a raw literal, for tests of the readers ──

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
  if (entry === undefined) throw new RangeError("network profile not read");
  return gitRuleFrom(entry, id, warn);
}

/** Disk thresholds of a raw `disk` value, read as config.json reads it. */
export function seuilsDisqueDepuis(raw: unknown): SeuilsDisque {
  return diskThresholdsFrom(sectionFromRaw({ disk: raw }, signalerUneFois).disk);
}

/** Image of a raw `image` value, read as config.json reads it. */
export function configuredImage(raw: unknown): string {
  return effectiveImage(sectionFromRaw({ image: raw }, signalerUneFois).image);
}

/** Script shell : `$FAUX_DOCKER/<nom>.run` = argv du `docker run` ; `sans-image`, `demon-ko`, `run-ko` changent les réponses ; chaque appel journalisé. */
const SCRIPT = `#!/bin/sh
d="$FAUX_DOCKER"
printf '%s\\n' "$*" >> "$d/appels.log"
nom() { for a; do n="$a"; done; printf '%s' "$n"; }
case "$1" in
  version)
    [ -f "$d/demon-ko" ] && { echo "Cannot connect to the Docker daemon" >&2; exit 1; }
    echo "27.3.1"; exit 0 ;;
  image)
    [ -f "$d/sans-image" ] && exit 1; exit 0 ;;
  container)
    n="$3"
    [ -f "$d/$n.run" ] || { echo "Error: No such container: $n" >&2; exit 1; }
    case "$*" in
      *NetworkSettings*) echo "172.17.0.9 " ;;
      *) echo "0123456789abcdef0123|/$n|true|elpis/sandbox:1.8.0|2026-10-10T00:00:00Z" ;;
    esac
    exit 0 ;;
  inspect)
    n=$(nom "$@")
    [ -f "$d/$n.run" ] || { echo "Error: No such object: $n" >&2; exit 1; }
    case "$*" in
      *HostConfig.Privileged*) printf 'false\\nnull\\n["no-new-privileges:false"]\\n' ;;
      *Mounts*) sed -n 's/^\\(.*\\):\\/work:rw$/\\1/p' "$d/$n.run" ;;
      *elpis.netcfg*)
        net=$(sed -n 's/^elpis.netcfg=//p' "$d/$n.run"); spec=$(sed -n 's/^elpis.spec=//p' "$d/$n.run")
        ag=$(sed -n 's/^elpis.agent=//p' "$d/$n.run"); nav=$(sed -n 's/^elpis.browser=//p' "$d/$n.run")
        en=$(sed -n 's/^elpis.entry=//p' "$d/$n.run")
        du=$(sed -n 's/^elpis.durci=//p' "$d/$n.run")
        echo "$net|$spec|elpis/sandbox:1.8.0|$ag|$en|$du|$nav" ;;
      *State.Status*) echo "running|0" ;;
      *ExitCode*) echo "0|false" ;;
      *) echo "" ;;
    esac
    exit 0 ;;
  run)
    [ -f "$d/run-ko" ] && { echo "docker: Error response from daemon: boom." >&2; exit 125; }
    n=""; prev=""
    for a; do [ "$prev" = "--name" ] && n="$a"; prev="$a"; done
    : > "$d/$n.run"; for a; do printf '%s\\n' "$a" >> "$d/$n.run"; done
    echo "f00dcafe"; exit 0 ;;
  rm)
    for a; do case "$a" in -*) ;; rm) ;; *) rm -f "$d/$a.run" ;; esac; done; exit 0 ;;
  network)
    case "$2" in
      inspect) [ -f "$d/reseau" ] && { echo "bridge|false|false|br-elpis-sb"; exit 0; }; echo "Error: No such network" >&2; exit 1 ;;
      create) : > "$d/reseau"; exit 0 ;;
    esac
    exit 0 ;;
  stats) echo '{"cpu":"0.50%","mem":"12MiB / 2GiB","mem_pct":"0.59%","pids":"4"}'; exit 0 ;;
  logs) echo "journal du conteneur"; exit 0 ;;
  exec)
    shift; while :; do case "$1" in -u|-e|-w) shift 2 ;; -*) shift ;; *) break ;; esac; done
    n="$1"; shift
    case "$*" in
      "find /work "*-delete)
        src=$(sed -n 's/^\\(.*\\):\\/work:rw$/\\1/p' "$d/$n.run" 2>/dev/null)
        [ -n "$src" ] || { echo "Error: No such container: $n" >&2; exit 1; }
        chmod -R u+rwx "$src" && find "$src" -xdev -mindepth 1 -delete; exit $? ;;
    esac
    exit 0 ;;
  ps) exit 0 ;;
esac
exit 0
`;

export interface FauxDocker {
  readonly bin: string;
  readonly etat: string;
  appels(): string[];
  poser(drapeau: "sans-image" | "demon-ko" | "run-ko", actif?: boolean): void;
}

/** Crée `<dossier>/bin/docker` et l'état `<dossier>/etat` ; à mettre en tête du PATH avec `FAUX_DOCKER`. */
export function creerFauxDocker(dossier: string): FauxDocker {
  const bin = path.join(dossier, "bin");
  const etat = path.join(dossier, "etat");
  mkdirSync(bin, { recursive: true });
  mkdirSync(etat, { recursive: true });
  writeFileSync(path.join(bin, "docker"), SCRIPT);
  chmodSync(path.join(bin, "docker"), 0o755);
  writeFileSync(path.join(etat, "appels.log"), "");
  return {
    bin,
    etat,
    appels: () =>
      readFileSync(path.join(etat, "appels.log"), "utf-8")
        .split("\n")
        .filter((l) => l !== ""),
    poser(drapeau, actif = true) {
      if (actif) writeFileSync(path.join(etat, drapeau), "");
      else rmSync(path.join(etat, drapeau), { force: true });
    },
  };
}
