// SPDX-License-Identifier: MIT
/** packages/sandbox/test/paths-characterization.test.ts — path forms at the sandbox's access decisions: the mount check, the work root, the browser and agent mount sources, the image archive candidates and the containers of this instance (docker faked). */
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { surchargerConfig } from "@elpis/config";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import {
  agentDir,
  balayerPartsOrphelines,
  candidateTarPaths,
  racineTravail,
  reglagesNavigateurBac,
  sourcesNavigateur,
} from "../src/index";
import { motifMontages } from "../src/conteneur";

/** Temporary root, written `{T}` in the rows. */
let T = "";

beforeAll(() => {
  T = realpathSync.native(mkdtempSync(path.join(tmpdir(), "elpis-sandbox-paths-")));
  for (const d of [
    "deep/z",
    "elsewhere",
    "real",
    "real2",
    "svc/node_modules",
    "node/bin",
    "pw",
    "agentreal",
    "repo/services",
    "repo2",
  ])
    mkdirSync(path.join(T, d), { recursive: true });
  symlinkSync(path.join(T, "deep", "z"), path.join(T, "dlink"));
  symlinkSync(path.join(T, "real"), path.join(T, "lien"));
  symlinkSync(path.join(T, "elsewhere"), path.join(T, "real2", "alice"));
  symlinkSync(path.join(T, "svc"), path.join(T, "svclink"));
  symlinkSync(path.join(T, "agentreal"), path.join(T, "repo", "services", "sandbox-agent"));
});

afterAll(() => {
  rmSync(T, { recursive: true, force: true });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const at = (s: string): string => s.replaceAll("{T}", T);
const shown = (s: string | null): string | null => (s === null ? null : s.replaceAll(T, "{T}"));

/** The outcome as text: the value as JSON with the temporary root written `{T}`, or `<error name>: <message>`. */
function outcome(f: () => unknown): string {
  try {
    return JSON.stringify(f()).replaceAll(T, "{T}");
  } catch (e) {
    if (!(e instanceof Error)) throw e;
    return `${e.name}: ${e.message}`.replaceAll(T, "{T}");
  }
}

describe("motifMontages: sandbox path, root, missing entries allowed → verdict", () => {
  /** `<S>` = {T}/bacs and `<P>` = <S>/alice as the installation leaves them, `<S>/x` an ordinary folder, `lienS` a link to `<S>`. */
  beforeAll(() => {
    const S = path.join(T, "bacs");
    for (const d of ["alice/work", "alice/.elpis-agent", ".elpis-relay", "x"])
      mkdirSync(path.join(S, d), { recursive: true });
    for (const d of [S, path.join(S, "alice")]) chmodSync(d, 0o2750);
    symlinkSync(S, path.join(T, "lienS"));
  });

  const rows: [string, string, boolean, string][] = [
    ["{T}/bacs/alice/work", "{T}/bacs", false, '""'],
    ["{T}/bacs/alice/work/", "{T}/bacs", false, '"{T}/bacs/alice/work/ hors de {T}/bacs"'],
    ["{T}/bacs//alice/work", "{T}/bacs", false, '"{T}/bacs//alice/work hors de {T}/bacs"'],
    ["{T}/bacs/./alice/./work", "{T}/bacs", false, '"{T}/bacs/./alice/./work hors de {T}/bacs"'],
    ["/{T}/bacs/alice/work", "{T}/bacs", false, '"/{T}/bacs/alice/work hors de {T}/bacs"'],
    ["{T}/bacs/x/../alice/work", "{T}/bacs", false, '"{T}/bacs/x/../alice/work hors de {T}/bacs"'],
    ["{T}/bacs/alice/work", "{T}/bacs/", false, '""'],
    ["{T}/bacs/alice/work", "/{T}/bacs", false, '""'],
    ["{T}/bacs/alice/work", "{T}/lienS", false, '""'],
    ["{T}/lienS/alice/work", "{T}/lienS", false, '"{T}/lienS/alice/work hors de {T}/bacs"'],
    ["{T}/lienS/alice/work", "{T}/bacs", false, '"{T}/lienS/alice/work hors de {T}/bacs"'],
    ["{T}/bacs/alice/work", "{T}/missing/../bacs", false, '""'],
    ["{T}/absent/alice/work", "{T}/absent", false, '"lien ou entrée inattendue sous {T}/absent (ENOENT)"'],
    ["{T}/absent/alice/work", "{T}/absent", true, '""'],
    ["{T}/bacs/bob/work", "{T}/bacs", false, '"lien ou entrée inattendue sous {T}/bacs (ENOENT)"'],
    ["{T}/bacs/bob/work", "{T}/bacs", true, '""'],
    [
      "{T}/bacs/al\0ice/work",
      "{T}/bacs",
      false,
      '"lien ou entrée inattendue sous {T}/bacs (ERR_INVALID_ARG_VALUE)"',
    ],
    ["{T}/bacs/al\ud800/work", "{T}/bacs", false, '"lien ou entrée inattendue sous {T}/bacs (ENOENT)"'],
    ["{T}/bacs/al\ud800/work", "{T}/bacs", true, '""'],
    ["{T}/bacs/alice/work", "/x\0", false, "UnresolvablePathError: lstat: embedded null character in path"],
    [
      "{T}/bacs/alice/work",
      "/\ud800",
      false,
      "UnresolvablePathError: 'utf-8' codec can't encode character '\\ud800' in position 1: surrogates not allowed",
    ],
  ];
  it.each(rows)("%j under %j (missing allowed: %j) → %s", (sandboxPath, root, missing, expected) => {
    vi.stubEnv("ELPIS_GROUPE_DONNEES", String(process.getgid?.() ?? 0));
    expect(outcome(() => motifMontages(at(sandboxPath), at(root), undefined, missing))).toBe(expected);
  });
});

describe("racineTravail: SANDBOX_DIR and account name → work root", () => {
  const rows: [string, string, string][] = [
    ["{T}/lien", "alice", "{T}/real/alice/work"],
    ["{T}/real/", "bob", "{T}/real/bob/work"],
    ["/{T}/real", "carol", "{T}/real/carol/work"],
    ["{T}/real2", "alice", "{T}/elsewhere/work"],
    ["{T}/fresh", "dave", "{T}/fresh/dave/work"],
    ["{T}/dlink/../sb3", "erin", "{T}/deep/sb3/erin/work"],
    ["{T}/real", "../../etc", "{T}/real/etc/work"],
    ["{T}/real", "", "{T}/real/guest/work"],
  ];
  it.each(rows)("%j, %j → %j", async (sandboxDir, username, expected) => {
    const restore = surchargerConfig({ SANDBOX_DIR: at(sandboxDir) });
    try {
      expect(shown(await racineTravail(username))).toBe(expected);
    } finally {
      restore();
    }
  });
});

describe("sourcesNavigateur: service folder → [service, modules] mount sources", () => {
  afterAll(() => {
    Object.assign(reglagesNavigateurBac, { service: null, node: null, playwright: null });
  });

  const rows: [string, (string | null)[]][] = [
    ["{T}/svc", ["{T}/svc", "{T}/svc/node_modules"]],
    ["{T}/svclink", ["{T}/svc", "{T}/svc/node_modules"]],
    ["{T}/svclink/", ["{T}/svc", "{T}/svc/node_modules"]],
    ["/{T}/svc", ["{T}/svc", "{T}/svc/node_modules"]],
    ["{T}/dlink/../svc", [null, null]],
    ["{T}/nosvc", [null, null]],
    ["{T}/s\0vc", [null, null]],
    ["{T}/s\ud800vc", [null, null]],
  ];
  it.each(rows)("%j → %j", (service, expected) => {
    Object.assign(reglagesNavigateurBac, {
      service: at(service),
      node: at("{T}/node"),
      playwright: at("{T}/pw"),
    });
    const s = sourcesNavigateur();
    expect([shown(s.service), shown(s.modules)]).toEqual(expected);
  });
});

describe("agentDir: repository root (ELPIS_RACINE) → agent mount source", () => {
  const rows: [string, string][] = [
    ["{T}/repo", "{T}/agentreal"],
    ["{T}/repo/", "{T}/agentreal"],
    ["{T}/repo2", "{T}/repo2/services/sandbox-agent"],
    ["{T}/dlink/../repo", "{T}/deep/repo/services/sandbox-agent"],
  ];
  it.each(rows)("%j → %j", (root, expected) => {
    vi.stubEnv("ELPIS_RACINE", at(root));
    expect(shown(agentDir())).toBe(expected);
  });
});

describe("candidateTarPaths: ELPIS_SANDBOX_IMAGE_TAR → first candidate", () => {
  const rows: [string, string][] = [
    ["//x//y/./z.tar/", "//x//y/./z.tar/"],
    ["/a/../b.tar", "/a/../b.tar"],
    ["rel/x.tar", "rel/x.tar"],
    ["./", "./"],
  ];
  it.each(rows)("%j → %j", (value, expected) => {
    vi.stubEnv("ELPIS_SANDBOX_IMAGE_TAR", value);
    expect(candidateTarPaths("elpis/sandbox:1.8.0")[0]).toBe(expected);
  });
});

describe("balayerPartsOrphelines: sandboxes root → containers of this instance (docker faked)", () => {
  /** `/work` sources: c1 under the root, c2 through a link to it, c3 a sibling prefix, c4 with a leading `//`, c5 with `..`, c6 elsewhere. */
  beforeAll(() => {
    const bacs = path.join(T, "sweep", "bacs");
    mkdirSync(bacs, { recursive: true });
    symlinkSync(bacs, path.join(T, "sweep", "bl"));
    const bin = path.join(T, "sweep", "bin");
    mkdirSync(bin);
    writeFileSync(
      path.join(bin, "docker"),
      `#!/bin/sh
echo "$*" >> "${path.join(T, "sweep", "calls")}"
case "$1" in
  ps) echo "c1 c2 c3 c4 c5 c6" ;;
  inspect) echo "/c1|${bacs}/a/work"; echo "/c2|${T}/sweep/bl/b/work"; echo "/c3|${bacs}x/c/work"
    echo "/c4|/${bacs}/d/work"; echo "/c5|${bacs}/../bacs/e/work"; echo "/c6|${T}/other/f/work" ;;
  exec) echo "/work/$8.elpis-upload.part" ;;
esac
`,
    );
    chmodSync(path.join(bin, "docker"), 0o755);
  });

  const rows: [string, string[]][] = [
    ["{T}/sweep/bacs", ["c1", "c5"]],
    ["{T}/sweep/bacs/", ["c1", "c5"]],
    ["{T}/sweep/bl", ["c1", "c2", "c5"]],
    ["/{T}/sweep/bacs", ["c1", "c4", "c5"]],
    ["{T}/sweep/bl/../bacs", ["c1", "c5"]],
    ["{T}/sweep/absent", []],
    ["/", []],
  ];
  it.each(rows)("%j → %j", async (root, expected) => {
    vi.stubEnv("PATH", path.join(T, "sweep", "bin"));
    writeFileSync(path.join(T, "sweep", "calls"), "");
    const count = await balayerPartsOrphelines(undefined, at(root));
    const swept = readFileSync(path.join(T, "sweep", "calls"), "utf8")
      .split("\n")
      .filter((l) => l.startsWith("exec "))
      .map((l) => l.split(" ")[7]);
    expect([count, swept]).toEqual([expected.length, expected]);
  });
});
