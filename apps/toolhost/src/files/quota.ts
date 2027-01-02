// SPDX-License-Identifier: MIT
/** apps/toolhost/src/files/quota.ts — quota of an account's sandbox: account setting asked back from the core, per-account lock, capacity of an import; disk filling warning and refusal. */
import { statfsSync } from "node:fs";

import { sandboxUsageBytes, seuilsDisque } from "@elpis/sandbox";
import { HttpError, inTurn, warnThrottled, within } from "@elpis/common";
import type { Places } from "@elpis/common";
import { configFile, sandboxImportMaxPct } from "@elpis/config";

import type { FilesCallback } from "./common";
import { redactedCause } from "../redacted-cause";

const MIO = 1024 * 1024;
export type QuotaSource = Pick<FilesCallback, "accountQuota">;
const verrous = new Map<number, Places>();

/** Capacity check then write, serialised per account (a single process serves the sandbox: no `flock`). */
export function sousVerrouQuota<T>(uid: number, f: () => Promise<T>): Promise<T> {
  return inTurn(verrous, uid, f);
}

/** Quota of the account in megabytes, 0 without limit; without a core, that of config.json; unknown (core unreachable): 503. */
export async function quotaMb(rappel: QuotaSource, uid: number): Promise<number> {
  const compte = await rappel.accountQuota(uid);
  if (compte === undefined) throw new HttpError(503, "Account quota unavailable (core unreachable)");
  return compte !== null ? compte : configFile().app.sandbox_quota_mb;
}

/** Effective quota of the account in bytes (/work import); unlimited or unreadable gives 5120 MB. */
export async function quotaOctetsImport(rappel: FilesCallback, uid: number): Promise<number> {
  try {
    const mb = await quotaMb(rappel, uid);
    return (mb > 0 ? mb : 5120) * MIO;
  } catch (e) {
    warnThrottled("files: reading the account quota", redactedCause(e));
    return 5120 * MIO;
  }
}

/** Free (non root) space of the volume of `racine`, 0 if the measurement fails. */
export function espaceLibre(racine: string): number {
  try {
    const st = statfsSync(racine);
    return st.bavail * st.bsize;
  } catch (e) {
    warnThrottled("files: measuring free space", redactedCause(e));
    return 0;
  }
}

/** Fill level (%) of the volume of `racine`: (total − free) / total, `null` if the measurement fails. */
export function remplissageVolume(racine: string): number | null {
  try {
    const st = statfsSync(racine);
    return st.blocks > 0 ? ((st.blocks - st.bavail) * 100) / st.blocks : null;
  } catch (e) {
    warnThrottled("files: measuring volume usage", redactedCause(e));
    return null;
  }
}

/** Freshness (s) of the usage that confirms a refusal (no `du` on each call); bounded wait (ms) for each quota measurement. */
export const reglagesRemplissage = { fraicheurRefusS: 5, attenteQuotaMs: 400 };

/** `p` if it settles within `ms`, else `null` (the measurement finishes and fills the cache); a failure gives `null`. */
export function bornee<T>(p: Promise<T | null>, ms: number): Promise<T | null> {
  const mesure = p.catch((e: unknown) => {
    warnThrottled("files: bounded measurement failed", redactedCause(e));
    return null;
  });
  return within(mesure, { ms, late: () => null });
}

const CONSEIL =
  "Free some space: delete old logs in /work/.tool-output/, large build artifacts or downloads.";

/** Fill level (%) of the account's effective quota and that quota in MB, usage from the gauge's cache (`maxAgeS`: fresher); `null` if unlimited. */
async function remplissageQuota(
  rappel: Pick<FilesCallback, "accountQuota">,
  uid: number,
  racine: string,
  maxAgeS?: number,
): Promise<[number, number] | null> {
  const qMb = await quotaMb(rappel, uid);
  if (qMb <= 0) return null;
  const usage = await sandboxUsageBytes(uid, racine, maxAgeS === undefined ? {} : { maxAgeS });
  return [(usage * 100) / (qMb * MIO), qMb];
}

/** Findings in English (account or volume of `racine` at `seuilPct` % or more): volume first, no wait; quota bounded, confirmed by a recent usage if `confirmer` (the cache stands if the fresh measurement is late). */
async function constatsRemplissage(
  rappel: Pick<FilesCallback, "accountQuota"> | null,
  uid: number,
  racine: string,
  seuilPct: number,
  confirmer = false,
): Promise<string[]> {
  const constats: string[] = [];
  const v = remplissageVolume(racine);
  const attente = reglagesRemplissage.attenteQuotaMs;
  let q = rappel !== null && uid ? await bornee(remplissageQuota(rappel, uid, racine), attente) : null;
  if (confirmer && rappel !== null && q !== null && q[0] >= seuilPct) {
    const frais = remplissageQuota(rappel, uid, racine, reglagesRemplissage.fraicheurRefusS);
    q = (await bornee(frais, attente)) ?? q;
  }
  if (q !== null && q[0] >= seuilPct)
    constats.push(`your sandbox uses ${Math.floor(q[0])}% of its ${q[1]} MB quota`);
  if (v !== null && v >= seuilPct) constats.push(`the disk holding /work is ${Math.floor(v)}% full`);
  return constats;
}

/** Filling warning in English at the warning threshold (`executors.disk.warn_pct` by default), `null` otherwise; never an error. */
export async function alerteRemplissage(
  rappel: Pick<FilesCallback, "accountQuota"> | null,
  uid: number,
  racine: string,
  seuilPct = seuilsDisque().warn_pct,
): Promise<string | null> {
  const constats = await constatsRemplissage(rappel, uid, racine, seuilPct);
  return constats.length
    ? `Disk space low: ${constats.join("; ")}. ${CONSEIL} Writes and new background jobs are refused from ` +
        `${seuilsDisque().refuse_pct}%.`
    : null;
}

/** Refusal reason in English at the refusal threshold (`executors.disk.refuse_pct` by default), confirmed by a recent usage; `null` otherwise, never an error. */
export async function refusRemplissage(
  rappel: Pick<FilesCallback, "accountQuota"> | null,
  uid: number,
  racine: string,
  seuilPct = seuilsDisque().refuse_pct,
): Promise<string | null> {
  const constats = await constatsRemplissage(rappel, uid, racine, seuilPct, true);
  return constats.length
    ? `Disk almost full: ${constats.join("; ")}. Writes and new background jobs are refused from ${seuilPct}% ` +
        "so the sandbox keeps working; deleting files still works."
    : null;
}

/** Capacity offered to an import (`fresh`: exact usage, without the gauge's cache). */
export async function capaciteImport(rappel: FilesCallback, uid: number, racine: string, fresh: boolean) {
  const qMb = await quotaMb(rappel, uid);
  const maxPct = sandboxImportMaxPct();
  let quotaBytes: number;
  let used: number;
  let remaining: number | null;
  let capacite: number | null;
  if (qMb > 0) {
    quotaBytes = qMb * MIO;
    used = fresh
      ? await sandboxUsageBytes(uid, racine, { maxAgeS: 0 })
      : await sandboxUsageBytes(uid, racine, { quotaBytes });
    remaining = Math.max(0, quotaBytes - used);
    capacite = quotaBytes;
  } else {
    quotaBytes = 0;
    used = await sandboxUsageBytes(uid, racine);
    const libre = espaceLibre(racine);
    remaining = libre > 0 ? libre : null;
    capacite = libre > 0 ? libre : null;
  }
  return {
    unlimited: qMb <= 0,
    quota_bytes: quotaBytes,
    used_bytes: used,
    remaining_bytes: remaining,
    limit_bytes: capacite !== null ? Math.floor((capacite * maxPct) / 100) : null,
    max_pct: maxPct,
  };
}
