// SPDX-License-Identifier: MIT
/** apps/core/test/observability/sondes.test.ts — system figures read from recorded /proc and /sys trees, then from this machine. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  cpuCountCores,
  cpuFreq,
  diskIoCounters,
  diskUsage,
  MesureCpu,
  openFiles,
  processStatus,
  virtualMemory,
} from "../../src/observability/sondes";
import type { CompteursEs } from "../../src/observability/sondes";

interface Scenario {
  nom: string;
  fichiers: Record<string, string>;
  dossiers: string[];
}

const { entrees, sorties } = JSON.parse(
  readFileSync(new URL("../vecteurs/observabilite-sondes.json", import.meta.url), "utf8"),
) as {
  entrees: { scenarios: Scenario[]; sequence_cpu: string[] };
  sorties: {
    scenarios: { disques: CompteursEs | null; coeurs: number | null; frequence: number | null }[];
    cpu: number[];
  };
};

let dossier = "";
const root = (nom: string): string => path.join(dossier, nom);

beforeAll(() => {
  dossier = mkdtempSync(path.join(tmpdir(), "elpis-sondes-"));
  for (const sc of entrees.scenarios) {
    for (const rel of sc.dossiers) mkdirSync(path.join(root(sc.nom), rel), { recursive: true });
    for (const [rel, texte] of Object.entries(sc.fichiers)) {
      mkdirSync(path.dirname(path.join(root(sc.nom), rel)), { recursive: true });
      writeFileSync(path.join(root(sc.nom), rel), texte, "latin1");
    }
  }
});

afterAll(() => {
  rmSync(dossier, { recursive: true, force: true });
});

describe.each(entrees.scenarios.map((sc, i) => [sc.nom, i] as const))("recorded tree %s", (nom, i) => {
  it("disk traffic without the partitions, physical cores, mean frequency", () => {
    expect({
      disques: diskIoCounters(root(nom)),
      coeurs: cpuCountCores(root(nom)),
      frequence: cpuFreq(root(nom)),
    }).toEqual(sorties.scenarios[i]);
  });
});

it("a CPU switched off, whose frequency does not read, counts for 0 in the mean", () => {
  const tree = root("half-off");
  const cpus = path.join(tree, "sys/devices/system/cpu/cpufreq");
  mkdirSync(path.join(cpus, "policy0"), { recursive: true });
  mkdirSync(path.join(cpus, "policy1/scaling_cur_freq"), { recursive: true });
  writeFileSync(path.join(cpus, "policy0/scaling_cur_freq"), "3000000\n");
  mkdirSync(path.join(tree, "proc"));
  writeFileSync(path.join(tree, "proc/cpuinfo"), "cpu MHz\t\t: 3000.000\n");
  expect(cpuFreq(tree)).toBe(1500);
});

describe("CPU load", () => {
  it("each reading since the previous one (a counter that goes back as 0, guests not counted twice)", () => {
    const fichier = path.join(root("moderne"), "proc", "stat");
    const reste = readFileSync(fichier, "latin1").split("\n").slice(1).join("\n");
    const mesure = new MesureCpu(root("moderne"));
    const obtenus = entrees.sequence_cpu.map((premiere) => {
      writeFileSync(fichier, `${premiere}\n${reste}`, "latin1");
      return mesure.pourcentage();
    });
    expect(obtenus).toEqual(sorties.cpu);
  });

  it("a tree without /proc fails: the caller logs it", () => {
    expect(() => new MesureCpu(root("absent")).pourcentage()).toThrow("ENOENT");
    expect(() => diskIoCounters(root("absent"))).toThrow("ENOENT");
  });
});

describe("on this machine", () => {
  it("the figures of the process agree with Node's", () => {
    const rss = processStatus("VmRSS") * 1024;
    expect(Math.abs(rss - process.memoryUsage.rss())).toBeLessThan(64 * 1024 * 1024);
    expect(processStatus("Threads")).toBeGreaterThanOrEqual(1);
    expect(openFiles()).toBeGreaterThan(2);
  });

  it("memory, disks and CPUs are read", () => {
    const m = virtualMemory();
    expect(m.total).toBeGreaterThan(m.used);
    expect(m.percent).toBeCloseTo((m.used / m.total) * 100, 1);
    const available =
      Number(/^MemAvailable:\s+(\d+)/mu.exec(readFileSync("/proc/meminfo", "latin1"))?.[1]) * 1024;
    expect(Math.abs(m.total - m.used - available)).toBeLessThan(512 * 1024 * 1024);
    const d = diskUsage("/");
    expect(d.total).toBeGreaterThanOrEqual(d.used);
    expect(d.percent).toBeLessThanOrEqual(100);
    const premier = new MesureCpu().pourcentage();
    expect(premier).toBeGreaterThanOrEqual(0);
    expect(premier).toBeLessThanOrEqual(100);
  });
});
