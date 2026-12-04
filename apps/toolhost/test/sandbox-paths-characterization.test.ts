// SPDX-License-Identifier: MIT
/** apps/toolhost/test/sandbox-paths-characterization.test.ts — path forms at the tool host's sandbox decisions: where an account's snapshot folder lands, and which /work an idle container is judged by (docker faked, no container started). */
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { surchargerConfig } from "@elpis/config";
import { resetUserSandboxCache } from "@elpis/sandbox";
import { creerFauxDocker } from "@elpis/sandbox/test";
import { oublierConfigurationAudit } from "@elpis/security";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { arreterInactifs } from "../src/sandbox/console";
import { entetes, hoteTest } from "./aides";
import type { HoteTest } from "./aides";

/** Temporary root, written `{T}` in the rows. */
let T = "";

beforeAll(() => {
  T = realpathSync.native(mkdtempSync(path.join(tmpdir(), "elpis-toolhost-paths-")));
});

afterAll(() => {
  rmSync(T, { recursive: true, force: true });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const at = (s: string): string => s.replaceAll("{T}", T);

describe("GET /api/sandbox/snapshots: SANDBOX_DIR → where the account's snapshot folder is created", () => {
  let host: HoteTest;

  /** `dlink` links to `deep/z`; `trap/_snapshots` is a link to `elsewhere`. */
  beforeAll(async () => {
    for (const d of ["snap/deep/z", "snap/elsewhere", "snap/trap"])
      mkdirSync(path.join(T, d), { recursive: true });
    symlinkSync(path.join(T, "snap", "deep", "z"), path.join(T, "snap", "dlink"));
    symlinkSync(path.join(T, "snap", "elsewhere"), path.join(T, "snap", "trap", "_snapshots"));
    writeFileSync(path.join(T, "snap", "config.json"), "{}");
    host = await hoteTest();
  });

  afterAll(async () => host.fermer());

  const rows: [string, number, string, string][] = [
    ["{T}/snap/dlink/../sb", 200, "{T}/snap/deep/sb/_snapshots/hugo", "{T}/snap/sb"],
    ["{T}/snap/fresh/", 200, "{T}/snap/fresh/_snapshots/hugo", "{T}/snap/fresh/_snapshots/user_7"],
    ["{T}/snap/trap", 403, "{T}/snap/trap/_snapshots", "{T}/snap/elsewhere/hugo"],
  ];
  it.each(rows)("%j → %i, %j exists, %j does not", async (sandboxDir, status, present, absent) => {
    const docker = creerFauxDocker(path.join(T, "snap", `docker-${status}-${path.basename(sandboxDir)}`));
    vi.stubEnv("PATH", `${docker.bin}${path.delimiter}${process.env["PATH"] ?? ""}`);
    vi.stubEnv("FAUX_DOCKER", docker.etat);
    vi.stubEnv("ELPIS_AUDIT_DIR", path.join(T, "snap", "audit"));
    oublierConfigurationAudit();
    const restore = surchargerConfig({
      SANDBOX_DIR: at(sandboxDir),
      CONFIG_JSON_PATH: path.join(T, "snap", "config.json"),
    });
    try {
      const r = await host.app.inject({
        method: "GET",
        url: "/api/sandbox/snapshots",
        headers: entetes(7, "hugo"),
      });
      expect([r.statusCode, existsSync(at(present)), existsSync(at(absent))]).toEqual([status, true, false]);
    } finally {
      restore();
      resetUserSandboxCache();
      oublierConfigurationAudit();
    }
  });
});

describe("arreterInactifs: account label of a container → the /work its activity is read from (docker faked)", () => {
  /** SANDBOX_DIR = `gc/sblink`, a link to `gc/real/sb`; only `alice`'s /work is old; `bob` has none; `gc/up/work` is where `../up` leads on the text. */
  beforeAll(() => {
    for (const d of ["gc/real/sb/alice/work", "gc/real/up/work", "gc/up/work", "gc/abs/work", "gc/bin"])
      mkdirSync(path.join(T, d), { recursive: true });
    utimesSync(path.join(T, "gc", "real", "sb", "alice", "work"), 1_000_000_000, 1_000_000_000);
    symlinkSync(path.join(T, "gc", "real", "sb"), path.join(T, "gc", "sblink"));
    writeFileSync(
      path.join(T, "gc", "bin", "docker"),
      `#!/bin/sh
echo "$*" >> "${path.join(T, "gc", "calls")}"
case "$1" in
  ps) printf 'elpis-sb-alice\\nelpis-sb-abs\\nelpis-sb-up\\nelpis-sb-bob\\n' ;;
  inspect) for a; do n="$a"; done
    case "$n" in
      elpis-sb-alice) echo alice ;;
      elpis-sb-abs) echo "${path.join(T, "gc", "abs")}" ;;
      elpis-sb-up) echo "../up" ;;
      elpis-sb-bob) echo bob ;;
    esac ;;
esac
`,
    );
    chmodSync(path.join(T, "gc", "bin", "docker"), 0o755);
  });

  it("a label that is not one folder name (absolute, `..`) counts as idle, like a missing /work", async () => {
    vi.stubEnv("PATH", path.join(T, "gc", "bin"));
    const restore = surchargerConfig({ SANDBOX_DIR: path.join(T, "gc", "sblink") });
    try {
      expect(await arreterInactifs(1)).toEqual([
        "elpis-sb-alice",
        "elpis-sb-abs",
        "elpis-sb-up",
        "elpis-sb-bob",
      ]);
      const stops = readFileSync(path.join(T, "gc", "calls"), "utf8")
        .split("\n")
        .filter((l) => l.startsWith("stop "));
      expect(stops).toEqual([
        "stop -t 5 elpis-sb-alice",
        "stop -t 5 elpis-sb-abs",
        "stop -t 5 elpis-sb-up",
        "stop -t 5 elpis-sb-bob",
      ]);
    } finally {
      restore();
    }
  });
});
