// SPDX-License-Identifier: MIT
/** apps/toolhost/test/console-host.ts — the console's container reports on the fake docker of the suite, with scripted `ps` and `inspect` output: no container is started. */
import { chmodSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { resetUserSandboxCache } from "@elpis/sandbox";
import { creerFauxDocker } from "@elpis/sandbox/test";
import { surchargerConfig } from "@elpis/config";
import { oublierConfigurationAudit } from "@elpis/security";
import { vi } from "vitest";

import { entetes } from "./aides";
import type { HoteTest } from "./aides";

/** Over the fake docker: `ps`, `ps -a` and the label `inspect` read their output from `<state>/<key>.out`. */
const OVERLAY = `#!/bin/sh
d="$FAUX_DOCKER"
case "$1" in
  ps) case "$*" in *" -a "*) k=ps-a ;; *netcfg*) k=ps-netcfg ;; *) k=ps-noms ;; esac ;;
  inspect) for a; do n="$a"; done
           case "$*" in *user_id*) k="inspect-$n" ;; *username*) k="inspect-nom-$n" ;; *) exec "$(dirname "$0")/docker-base" "$@" ;; esac ;;
  *) exec "$(dirname "$0")/docker-base" "$@" ;;
esac
printf '%s\\n' "$*" >> "$d/appels.log"
[ -f "$d/$k.out" ] && cat "$d/$k.out"
[ -f "$d/$k.err" ] && cat "$d/$k.err" >&2
[ -f "$d/$k.rc" ] && exit "$(cat "$d/$k.rc")"
exit 0
`;

export interface ConsoleSpec {
  name: string;
  route: "running" | "containers";
  /** Output of the matching `ps`. */
  ps: string;
  /** Output of `docker inspect` of the labels, by container name. */
  labels?: Record<string, string>;
}

export async function playConsole(
  host: HoteTest,
  spec: ConsoleSpec,
): Promise<{ status: number; body: unknown }> {
  const tmp = mkdtempSync(path.join(tmpdir(), "elpis-console-"));
  const docker = creerFauxDocker(path.join(tmp, "docker"));
  renameSync(path.join(docker.bin, "docker"), path.join(docker.bin, "docker-base"));
  writeFileSync(path.join(docker.bin, "docker"), OVERLAY);
  chmodSync(path.join(docker.bin, "docker"), 0o755);
  vi.stubEnv("PATH", `${docker.bin}${path.delimiter}${process.env["PATH"] ?? ""}`);
  vi.stubEnv("FAUX_DOCKER", docker.etat);
  vi.stubEnv("ELPIS_AUDIT_DIR", path.join(tmp, "audit"));
  oublierConfigurationAudit();
  mkdirSync(path.join(tmp, "sb"), { recursive: true });
  const restore = surchargerConfig({ SANDBOX_DIR: path.join(tmp, "sb") });
  writeFileSync(path.join(docker.etat, spec.route === "running" ? "ps-netcfg.out" : "ps-a.out"), spec.ps);
  for (const [name, text] of Object.entries(spec.labels ?? {}))
    writeFileSync(path.join(docker.etat, `inspect-${name}.out`), text);
  try {
    const r = await host.app.inject({
      method: "GET",
      url: `/api/internal/sandboxes/${spec.route}`,
      headers: entetes(),
    });
    return { status: r.statusCode, body: r.statusCode === 500 ? r.body : r.json() };
  } finally {
    resetUserSandboxCache();
    oublierConfigurationAudit();
    restore();
    vi.unstubAllEnvs();
    rmSync(tmp, { recursive: true, force: true });
  }
}
