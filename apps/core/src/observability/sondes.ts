// SPDX-License-Identifier: MIT
/** apps/core/src/observability/sondes.ts — system figures: those of Node when it has them, else /proc and /sys (CPU load, disk traffic, cores, frequency), read under `root` ("" on a real machine). */
import { existsSync, readdirSync, readFileSync, statfsSync } from "node:fs";
import { freemem, totalmem } from "node:os";

import { bestEffort, fixedText, isAbsent } from "@elpis/common";

const SECTOR_BYTES = 512;

function read(file: string): string {
  return readFileSync(file, "latin1").trim();
}

function sum(values: readonly number[]): number {
  return values.reduce((total, v) => total + v, 0);
}

/** `part` of `whole` in percent, to one decimal. */
function percentOf(part: number, whole: number): number {
  return whole === 0 ? 0 : Number(fixedText((part / whole) * 100, 1));
}

/** CPU load of the machine since the caller's previous reading (the first compares two immediate ones); waiting for a disk counts as idle, a counter that goes back as 0. */
export class MesureCpu {
  private previous: number[] | null = null;
  private readonly root: string;

  constructor(root = "") {
    this.root = root;
  }

  /** user, nice, system, idle, iowait, irq, softirq, steal (guest time is already in the first two). */
  private times(): number[] {
    return read(`${this.root}/proc/stat`).split("\n", 1).join().split(/\s+/u).slice(1, 9).map(Number);
  }

  pourcentage(): number {
    const before = this.previous ?? this.times();
    this.previous = this.times();
    const spent = this.previous.map((v, i) => Math.max(0, v - (before[i] ?? 0)));
    const all = sum(spent);
    return percentOf(all - (spent[3] ?? 0) - (spent[4] ?? 0), all);
  }
}

export interface MemoireVirtuelle {
  total: number;
  percent: number;
  used: number;
}

/** Memory of the machine: used = total less what the kernel says is available. */
export function virtualMemory(): MemoireVirtuelle {
  const total = totalmem();
  const used = total - freemem();
  return { total, percent: percentOf(used, total), used };
}

export interface CompteursEs {
  read_bytes: number;
  write_bytes: number;
}

/** Bytes read and written by the whole disks (no partition) since the machine started; `null` without a disk. */
export function diskIoCounters(root = ""): CompteursEs | null {
  const disks = read(`${root}/proc/diskstats`)
    .split("\n")
    .map((line) => line.trim().split(/\s+/u))
    .filter(([, , name]) => name && existsSync(`${root}/sys/block/${name.replaceAll("/", "!")}`));
  const bytes = (field: number): number => sum(disks.map((d) => Number(d[field]) * SECTOR_BYTES));
  return disks.length ? { read_bytes: bytes(5), write_bytes: bytes(9) } : null;
}

/** Entries of a folder of /sys/devices/system/cpu that `pattern` keeps; none if the folder is missing. */
function cpuFolders(root: string, sub: string, pattern: RegExp): string[] {
  const folder = `${root}/sys/devices/system/cpu${sub}`;
  const names = bestEffort("[observability] list cpu folders", () => readdirSync(folder), isAbsent) ?? [];
  return names.filter((n) => pattern.test(n)).map((n) => `${folder}/${n}`);
}

/** Physical cores: the distinct groups of sibling threads; `null` if the topology is not readable. */
export function cpuCountCores(root = ""): number | null {
  const lists = cpuFolders(root, "", /^cpu\d/u).map((cpu) => `${cpu}/topology/core_cpus_list`);
  return new Set(lists.filter((f) => existsSync(f)).map(read)).size || null;
}

/** Mean frequency in MHz: "cpu MHz" of cpuinfo, or sysfs when cpuinfo does not give one value per frequency policy; `null` without a measure. */
export function cpuFreq(root = ""): number | null {
  const lines = read(`${root}/proc/cpuinfo`).matchAll(/^cpu mhz[^:]*:(.*)$/gimu);
  const cpus = [...lines].map((m) => Number(m[1]));
  const policies = cpuFolders(root, "/cpufreq", /^policy\d/u);
  // A CPU switched off keeps its policy, whose reading fails (EBUSY): it counts for 0.
  const mhzOf = (p: string): number =>
    (bestEffort("[observability] cpu frequency", () => Number(read(`${p}/scaling_cur_freq`)), isAbsent) ??
      0) / 1000;
  const mhz = !policies.length || policies.length === cpus.length ? cpus : policies.map(mhzOf);
  return mhz.length ? sum(mhz) / mhz.length : null;
}

export interface UsageDisque {
  total: number;
  used: number;
  percent: number;
}

/** Space of a file system as an ordinary user sees it. */
export function diskUsage(chemin = "/"): UsageDisque {
  const { blocks, bfree, bavail, bsize } = statfsSync(chemin);
  const used = (blocks - bfree) * bsize;
  return { total: blocks * bsize, used, percent: percentOf(used, used + bavail * bsize) };
}

/** A figure of this process: resident memory (kB) or number of threads. */
export function processStatus(key: "VmRSS" | "Threads"): number {
  return Number(new RegExp(`^${key}:\\s+(\\d+)`, "mu").exec(read("/proc/self/status"))?.[1]);
}

/** Files and sockets this process holds open. */
export function openFiles(): number {
  return readdirSync("/proc/self/fd").length;
}
