// SPDX-License-Identifier: MIT
/** packages/sandbox/test/isolated-builtin.test.ts — the built-in isolated profile, every account's fallback, is the code's: an entry of config.json with its id is ignored with one warning by key path, the other entries are read, its hash stays the pinned one. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { brancherJournal } from "@elpis/common";
import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  chargerConfigBac,
  netcfgHash,
  oublierSignalements,
  profilParId,
  profilReseauDepuis,
} from "../src/index";

const OPEN_ISOLATED = {
  id: "isolated",
  name: "Ouvert à tous",
  description: "réécrit",
  mode: "bridge",
  ips: ["10.0.0.0/8"],
  domains: ["example.com"],
  ports: [443],
  git_access: "servers",
  git_servers: ["git.example.com"],
};
const BUILT_IN = {
  id: "isolated",
  name: "Isolé total",
  mode: "none",
  ips: [],
  description: "Aucun accès réseau. Sécurité maximale.",
  domains: [],
  ports: [],
  dns: [],
  block_metadata: false,
  block_lan: false,
  block_host: false,
  git_access: "all",
  git_servers: [],
};
const WARNING =
  "config.json › executors.network_profiles: an entry for the built-in profile isolated is ignored, its built-in definition is used";

let dir = "";
let restore: () => void = () => undefined;
const warnings: string[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "elpis-isolated-"));
  restore = surchargerConfig({ CONFIG_JSON_PATH: join(dir, "config.json") });
  oublierSignalements();
  warnings.length = 0;
  const mute = (): void => undefined;
  brancherJournal(() => ({
    debug: mute,
    info: mute,
    warn: (...a: unknown[]) => warnings.push(a.map(String).join(" ")),
    error: mute,
  }));
});

afterEach(() => {
  brancherJournal(null);
  restore();
  invalidateConfigCache();
  rmSync(dir, { recursive: true, force: true });
});

function writeProfiles(profiles: unknown[]): void {
  writeFileSync(
    join(dir, "config.json"),
    JSON.stringify({ executors: { network_profiles: profiles } }),
    "utf-8",
  );
  invalidateConfigCache();
}

describe("the built-in isolated profile", () => {
  it("an entry written as an open profile is ignored, warned once by key path, and the other entries are read", () => {
    writeProfiles([{ id: "web", name: "Web", mode: "bridge" }, OPEN_ISOLATED]);
    for (let i = 0; i < 2; i++) {
      const cfg = chargerConfigBac();
      expect(cfg.network_profiles.map((p) => [p.id, p.mode])).toEqual([
        ["web", "bridge"],
        ["isolated", "none"],
      ]);
      expect(profilParId(cfg, "isolated")).toEqual(BUILT_IN);
    }
    expect(warnings.filter((w) => w.includes("built-in"))).toEqual([WARNING]);
    expect(warnings.join("\n")).not.toContain("Ouvert à tous");
  });

  it("every fallback ends on the built-in definition: an unknown id, no id, an entry written with spaces", () => {
    writeProfiles([
      { ...OPEN_ISOLATED, id: " isolated " },
      { id: "lan", name: "LAN", mode: "allowlist_ip", ips: ["10.0.0.0/24"] },
    ]);
    const cfg = chargerConfigBac();
    for (const id of ["isolated", "inconnu", ""]) expect(profilParId(cfg, id), id).toEqual(BUILT_IN);
    expect(profilParId(cfg, "lan").ips).toEqual(["10.0.0.0/24"]);
  });

  it("the console's raw entry point reads the built-in definition too", () => {
    expect(profilReseauDepuis(OPEN_ISOLATED, () => undefined)).toEqual(BUILT_IN);
  });

  it("its hash is the pinned literal, whatever the entry written", () => {
    writeProfiles([OPEN_ISOLATED]);
    expect(netcfgHash(profilParId(chargerConfigBac(), "isolated"))).toBe("6907f24f152c");
    writeProfiles([]);
    expect(netcfgHash(profilParId(chargerConfigBac(), "isolated"))).toBe("6907f24f152c");
  });
});
