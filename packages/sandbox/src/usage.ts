// SPDX-License-Identifier: MIT
/** packages/sandbox/src/usage.ts — occupation of an account's sandbox (cached, one computation at a time, corrected by `bump` and `invalidate`) and cleaning of the abandoned uploads. */
import { bestEffort, inParallel, journalDe, realpathLenient, trimEndChars } from "@elpis/common";
import { config } from "@elpis/config";

import { callDocker, decoderRemplace, labelFilter, labelTpl, which } from "./docker";
import { ROOT_ENTRY, RUN_SPEC } from "./hardening";
import { startScriptFingerprint } from "./montages";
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

/** Running containers of THIS instance (their folders are under `root`) with these labels: name of each, then its labels `read`; throws when Docker does not answer. */
export async function runningContainers(
  root: string,
  labels: string[],
  read: string[] = [],
): Promise<string[][]> {
  if (which("docker") === null) return [];
  const bases = [root, realpathLenient(root)].map((b) => trimEndChars(b, "/")).filter(Boolean);
  const format = ["{{.Mounts}}", "{{.Names}}", ...read.map((key) => labelTpl(key, true))].join("\t");
  const ps = await callDocker(["ps", "--no-trunc", ...labels, "--format", format], 15_000);
  if (ps.timedOut || ps.code !== 0) throw new Error("docker ps failed");
  const own = (mounts: string): boolean => bases.some((b) => `,${mounts}`.includes(`,${b}/`));
  return decoderRemplace(ps.output)
    .split("\n")
    .map((line) => line.split("\t"))
    .flatMap(([mounts = "", ...container]) => (own(mounts) ? [container] : []));
}

/** `_sweep_orphan_part_files`: in every running container OF THIS INSTANCE, chunked-upload temp files older than `maxAgeS` seconds under /work. */
export async function balayerPartsOrphelines(
  maxAgeS = JOUR_S,
  racineBacs: string = config.SANDBOX_DIR || "",
): Promise<number> {
  const bacs = await bestEffort("[sandbox] running containers not listed, sweep skipped", () =>
    runningContainers(racineBacs, labelFilter("spec", RUN_SPEC)),
  );
  const minutes = String(Math.max(1, Math.floor(maxAgeS / 60)));
  let retires = 0;
  for (const [nom = ""] of bacs ?? []) {
    try {
      const r = await callDocker(
        [
          ...["exec", ...ROOT_ENTRY, nom, "find", "/work", "-xdev", "-type", "f"],
          ...["-name", `*${UPLOAD_TMP_SUFFIX}`, "-mmin", `+${minutes}`, "-print", "-delete"],
        ],
        120_000,
      );
      if (r.timedOut) continue;
      retires += decoderRemplace(r.output)
        .split("\n")
        .filter((ligne) => ligne.trim() !== "").length;
    } catch (e) {
      warnClass("[sandbox] upload leftovers not swept in a container", e);
    }
  }
  return retires;
}

/** Running containers of THIS instance launched with former options (`elpis.spec`), or not hardened once sudo is refused: stopped, created again at their next use; throws when Docker does not answer or when one still runs. */
export async function stopOutdated(
  sandboxesRoot: string = config.SANDBOX_DIR || "",
  sudo: boolean = chargerConfigBac().allow_sudo,
): Promise<void> {
  const running = await runningContainers(sandboxesRoot, labelFilter("user_id"), ["spec", "durci"]);
  const outdated = running.filter(([, spec, hardened]) => spec !== RUN_SPEC || (!sudo && hardened !== "1"));
  const left = await inParallel(outdated, 4, async ([name = ""]) => {
    const { code } = await callDocker(["stop", "-t", "5", name], 30_000);
    if (code !== 0) return [name];
    journalDe("sandbox").info(`[sandbox] ${name}: outdated launch options → stopped`);
    return [];
  });
  if (left.flat().length > 0) throw new Error(`still running: ${left.flat().join(", ")}`);
}

/** Accounts whose container of THIS instance runs with the current options and start script, as a former start of the host left it. */
export async function runningAccounts(sandboxesRoot: string = config.SANDBOX_DIR || ""): Promise<number[]> {
  const upToDate = [...labelFilter("spec", RUN_SPEC), ...labelFilter("entry", startScriptFingerprint())];
  const left = await runningContainers(sandboxesRoot, upToDate, ["user_id"]);
  return left.map(([, userId]) => Number(userId)).filter((id) => id > 0);
}
