// SPDX-License-Identifier: MIT
/** packages/sandbox/test/balayage-parts.test.ts — tmp d'envoi par morceaux abandonnés dans les bacs en marche de cette instance (docker simulé), balayés par l'hôte d'outils. */
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { balayerPartsOrphelines, RUN_SPEC } from "../src/index";

let dossier = "";

beforeEach(() => {
  dossier = mkdtempSync(join(tmpdir(), "elpis-balayage-parts-"));
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dossier, { recursive: true, force: true });
});

describe("balayerPartsOrphelines (docker simulé)", () => {
  function fauxDocker(corps: string): string {
    const bin = join(dossier, "bin");
    mkdirSync(bin);
    const script = join(bin, "docker");
    writeFileSync(script, `#!/bin/sh\necho "$@" >> "${join(dossier, "appels")}"\n${corps}\n`);
    chmodSync(script, 0o755);
    vi.stubEnv("PATH", bin);
    return join(dossier, "appels");
  }

  it("un find -delete par conteneur de sandbox en marche DE CETTE INSTANCE (/work sous ses bacs), lignes comptées, conteneur en échec ignoré, celui d'une autre instance jamais touché", async () => {
    const bacs = join(dossier, "bacs");
    const appels = fauxDocker(`case "$1" in
  ps) for n in a b c; do printf '/opt/agent,${bacs}/%s/work\telpis-sb-%s\n' $n $n; done
    printf '/srv/autre-instance/bacs/a/work\telpis-sb-autre\n${bacs}x/a/work\telpis-sb-x\n' ;;
  exec) case "$8" in
    elpis-sb-a) echo /work/x.elpis-upload.part; echo; echo /work/d/y.elpis-upload.part ;;
    elpis-sb-b) exit 1 ;;
    *) echo /work/z.elpis-upload.part ;;
  esac ;;
esac`);
    expect(await balayerPartsOrphelines(undefined, bacs)).toBe(3);
    const lignes = readFileSync(appels, "utf8").trim().split("\n");
    expect(lignes[0]).toBe(
      `ps --no-trunc --filter label=elpis.spec=${RUN_SPEC} --format {{.Mounts}}\t{{.Names}}`,
    );
    expect(lignes[1]).toBe(
      "exec -u 0:0 -e PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin -w / elpis-sb-a find /work -xdev -type f -name *.elpis-upload.part -mmin +1440 -print -delete",
    );
    expect(lignes).toHaveLength(4);
  });

  it("âge en minutes d'au moins 1 ; sans dossier de bacs, docker absent ou en panne : rien", async () => {
    const appels = fauxDocker(`case "$1" in ps) printf '${join(dossier, "bacs")}/c/work\tc\n' ;; esac`);
    await balayerPartsOrphelines(30, join(dossier, "bacs"));
    expect(readFileSync(appels, "utf8")).toContain("-mmin +1 ");
    expect(await balayerPartsOrphelines(30, "")).toBe(0);
    vi.stubEnv("PATH", join(dossier, "vide"));
    expect(await balayerPartsOrphelines()).toBe(0);
  });
});
