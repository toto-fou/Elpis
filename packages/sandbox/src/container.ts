// SPDX-License-Identifier: MIT
/** packages/sandbox/src/container.ts — persistent Docker container of an account (executors/_user_sandbox.py): run options, creation, reconciliations, stop, purge, agent and exec. */
import { randomUUID } from "node:crypto";
import {
  chmodSync,
  closeSync,
  constants,
  existsSync,
  fchmodSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  rmSync,
  statSync,
  unlinkSync,
} from "node:fs";
import path from "node:path";

import {
  decoderUtf8,
  ErreurDecodage,
  fixedText,
  groupeDonnees,
  journalDe,
  bestEffort,
  isErrno,
  messageErreurOs,
  modePartage,
  realpathLenient,
  warnThrottled,
  safeSlice,
  integerFromText,
} from "@elpis/common";
import { config, configFile, safeSandboxName } from "@elpis/config";
import type { ExecutorsSection } from "@elpis/config";
import { hostAddressesRecent, O_PATH, viaFd } from "@elpis/security";
import type { HoteMachine } from "@elpis/security";

import { debugClass, warnClass, warnUnlessAbsent } from "./absence";
import { erreurAgent, estErreurAgent, fabriqueAgent } from "./agent";
import type { AgentBac, BacPourAgent, EtatBac } from "./agent";
import { CaptureBornee, execCaptureMaxBytes } from "./capture";
import { ensureImageLoaded } from "./image-loader";
import type { ImageLoadState } from "./image-loader";
import { DockerCli } from "./cli";
import type { DockerClient, DockerReply } from "./cli";
import { sousVerrouDeCycle } from "./cycle";
import { getReadinessCache } from "./disponibilite";
import { containerName, decoderRemplace, label, labelTpl } from "./docker";
import {
  HARDENED_CAPABILITIES,
  CAPABILITIES_SUDO,
  ROOT_ENTRY,
  isEntryAllowed,
  ENTRY_FORMAT,
  hardenedRootOptions,
  ACCOUNT_PATH,
  NPM_PREFIX,
  SYSTEM_PATH,
  filteredProfile,
  RUN_SPEC,
  hardenedUser,
  IMAGE_USER,
} from "./hardening";
import { effectiveImage } from "./image";
import {
  AGENT_MOUNT,
  AGENT_SOCKET,
  agentDir,
  agentFingerprint,
  startScriptFingerprint,
  RELAY_DIR,
  RELAY_MOUNT,
  START_SCRIPT,
} from "./montages";
import {
  BROWSER_CA_CERT,
  BROWSER_DATA,
  BROWSER_HOST_NAMES,
  BROWSER_MOUNTS,
  BROWSER_START_SCRIPT,
  BROWSER_UID,
  BROWSER_USER,
  browserFingerprint,
  browserMounts,
} from "./browser";
import { checkMounts } from "./run-options";
import {
  configBacDepuis,
  etiquetteDomaines,
  etiquetteNetcfg,
  netcfgHash,
  profilParId,
  protectionsDe,
} from "./profils";
import {
  adressesEpinglables,
  argvCreationReseau,
  DNS_DE_GARDE,
  FORMAT_RESEAU,
  plagesRefusees,
  RESEAU_BACS,
  RESEAU_CONFORME,
  resoudreIpv4,
} from "./reseau";
import type { Avertir, ConfigBac, ProfilReseau } from "./profils";
import { estNomMisDeCote } from "./suppression";
import {
  AGENT_RUN_DIR,
  writeMarker,
  readMarker,
  MODES_MARKER,
  PERMS_MARKER_LEGACY,
  WORK_SUBDIR,
} from "./work";

/** Capabilities of the container when the account may become root in it; `HARDENED_CAPABILITIES` otherwise. */
export const CAPABILITIES: readonly string[] = CAPABILITIES_SUDO;
export { RUN_SPEC };
/** Refusal to enter a container that would keep control of its network filter, or reply of a stale agent; the detail goes to the log. */
export const RESTART_SANDBOX =
  "The sandbox must be restarted. If the problem persists, ask your administrator.";
/** Start impossible because of the installation (script, network, daemon); the detail goes to the log. */
const CANNOT_START = "The sandbox cannot start. Ask your administrator.";
const STATUS_FORMAT = "{{.Id}}|{{.Name}}|{{.State.Running}}|{{.Config.Image}}|{{.State.StartedAt}}";
const FORMAT_STATS =
  '{"cpu":"{{.CPUPerc}}","mem":"{{.MemUsage}}","mem_pct":"{{.MemPerc}}",' + '"pids":"{{.PIDs}}"}';
const RIGHTS_SCRIPT =
  'chown "$1" /work && chmod 0755 /work || exit 1; ' +
  '[ "$2" = 1 ] || exit 0; chown -R "$1" /work && chmod -R go-w /work';
/** `timeout -k 5` in its own group (stdin kept, INT/QUIT not ignored); on expiry, the group and the processes marked `ELPIS_EXEC_ID` (gone through setsid or setpgid) get 5 s then are killed; `$0` (other than `--`) sets the id, which the host uses to kill this exec when abandoned. */
export const EXEC_WRAPPER =
  'umask 0022; t="$1"; shift; exec 3<&0; u=$$; read -r u </proc/sys/kernel/random/uuid 2>/dev/null; [ "$0" = -- ] || u="$0"; ' +
  'env --default-signal=INT,QUIT ELPIS_EXEC_ID="$u" timeout -k 5 "$t" "$@" <&3 3<&- & p=$!; exec 3<&-; ' +
  'wait "$p" 2>/dev/null; rc=$?; if [ "$rc" -eq 124 ]; then ' +
  'm() { grep -lsxzF "ELPIS_EXEC_ID=$u" /proc/[0-9]*/environ | sed "s,^/proc/,,;s,/.*,,"; }; ' +
  'k=$(m); [ -z "$k" ] || kill -TERM $k 2>/dev/null; n=0; ' +
  'while [ "$n" -lt 5 ] && { kill -0 "-$p" 2>/dev/null || [ -n "$(m)" ]; }; do sleep 1; n=$((n + 1)); done; ' +
  'kill -KILL "-$p" $(m) 2>/dev/null; fi; exit "$rc"';

/** Kills the processes marked `ELPIS_EXEC_ID=$1` (one retry after 1 s if the exec has not started yet): TERM, 5 s of grace, then KILL; `timeout` relays TERM to its group. */
const KILL_EXEC_SCRIPT =
  'u="$1"; m() { grep -lsxzF "ELPIS_EXEC_ID=$u" /proc/[0-9]*/environ | sed "s,^/proc/,,;s,/.*,,"; }; ' +
  'k=$(m); [ -n "$k" ] || { sleep 1; k=$(m); }; [ -n "$k" ] || exit 0; kill -TERM $k 2>/dev/null; n=0; ' +
  'while [ "$n" -lt 5 ] && [ -n "$(m)" ]; do sleep 1; n=$((n + 1)); done; kill -KILL $(m) 2>/dev/null; exit 0';

/** Delays and waits, adjustable by tests. */
export const sandboxSettings = {
  /** Recreation deferred for lack of image: delay before retrying (s). */
  configRetryS: 60,
  /** Wait after `docker run` before checking that the entrypoint holds (ms). */
  creationWaitMs: 800,
  /** Wait for a killed `docker exec` to end (ms). */
  killedWaitMs: 2_000,
  /** Timeout of the call that kills an abandoned exec's processes in the container (s): 1 s retry, 5 s grace, margin. */
  killExecS: 15,
};

/** `SandboxAdminConfig`: `ConfigBac` and the effective image. */
export type SandboxConfig = ConfigBac & { image: string };

/** `SandboxAdminConfig.from_dict` (image included). */
export function sandboxAdminConfigFrom(section: ExecutorsSection, warn?: Avertir): SandboxConfig {
  return { image: effectiveImage(section.image), ...configBacDepuis(section, warn) };
}

/** `load_admin_config`: `executors` section of config.json, read again on each call. */
export function loadAdminConfig(): SandboxConfig {
  return sandboxAdminConfigFrom(configFile().executors);
}

/** `{{.State.ExitCode}}` as Docker prints it, a decimal integer; `null` for any other text. */
function exitCodeOf(text: string): number | null {
  return integerFromText(text.trim(), { trim: false, sign: "minus", unbounded: true }) ?? null;
}

/** `resolve_network_profile_id`: the admin's forced choice, else the account's, else "isolated". */
export function resolveNetworkProfileIdFromSettings(settings: {
  readonly forced_network_profile_id: string;
  readonly network_profile_id: string;
}): string {
  return settings.forced_network_profile_id.trim() || settings.network_profile_id.trim() || "isolated";
}

/** `ExecError`: infrastructure failure (daemon, image, start), with the container logs when it crashed. */
export class ExecError extends Error {
  readonly containerLogs: string | null;

  constructor(message: string, containerLogs: string | null = null) {
    super(message);
    this.name = "ExecError";
    this.containerLogs = containerLogs;
  }
}

export interface ExecResult {
  returncode: number;
  stdout: Buffer;
  stderr: Buffer;
  duration_s: number;
  timed_out: boolean;
  executor_tag: string;
  container_id: string | null;
}

export interface ExecOptions {
  readonly workdirInContainer?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly stdin?: Buffer;
  readonly timeoutS?: number | null;
  /** `on_chunk(stream, bytes)` on each chunk read; an exception raised there is ignored. */
  readonly onChunk?: (stream: "stdout" | "stderr", data: Buffer) => void;
  readonly signal?: AbortSignal;
}

export type ImageLoader = (
  image: string,
  options: { blocking?: boolean; signal?: AbortSignal },
) => Promise<ImageLoadState>;
export type DomainResolver = (profile: ProfilReseau) => Promise<Record<string, string[]>>;

export interface UserSandboxOptions {
  readonly cli?: DockerClient;
  readonly loadImage?: ImageLoader;
  readonly resolveDomains?: DomainResolver;
  /** Reading of the machine's addresses ("host" protection). */
  readonly readHost?: () => Promise<HoteMachine>;
}

function sandboxState(fields: Partial<EtatBac> & { exists: boolean; running: boolean }): EtatBac {
  return {
    container_id: null,
    container_name: null,
    image: null,
    started_at: null,
    error: null,
    ...fields,
  };
}

function isCancellation(e: unknown, signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true && e === signal.reason;
}

/** `resolve_profile_domains`: the profile's domains as sorted IPv4 (best effort: an unresolvable domain is skipped). */
export async function resolveProfileDomains(profile: ProfilReseau): Promise<Record<string, string[]>> {
  const resolved: Record<string, string[]> = {};
  for (const domain of profile.domains) {
    try {
      const ips = await resoudreIpv4(domain);
      if (ips.length > 0) resolved[domain] = ips;
    } catch (e) {
      journalDe("sandbox").warn(
        `[sandbox] profile ${profile.id}: domain '${domain}' cannot be resolved (${(e as Error).message}): ignored`,
      );
    }
  }
  return resolved;
}

/** `_racine_privee`: sandbox root reserved to the service account (0700), readable but not writable by the data group (0750, setgid kept) when each service has its own account. */
export function privateRoot(root: string): void {
  const wanted = modePartage(0o700, true);
  try {
    mkdirSync(root, { recursive: true, mode: wanted });
    const st = statSync(root);
    if (st.uid === process.getuid?.() && st.mode & 0o777 & ~wanted)
      chmodSync(root, wanted | (st.mode & 0o2000));
  } catch (e) {
    journalDe("sandbox").warn(`[sandbox] ${root}: permissions not restricted (${(e as Error).message})`);
  }
}

/** Entries the sandbox's agent and browser recreate in their folder; left by another UID, the sticky bit would make them impossible to replace. */
const AGENT_ENTRIES = /^(?:agent\.lock|gitconfig|.*\.sock)$/u;

/** Agent entries of `folder` (opened without following a link) left by an account other than this host and the sandbox entry UID (`null`: unknown), removed by descriptor; a failure is logged. */
export function clearAgentFolder(folder: string, execUid: number | null): void {
  let fd: number;
  try {
    fd = openSync(folder, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT")
      journalDe("sandbox").warn(`[sandbox] ${folder} not read again: ${messageErreurOs(e, folder)}`);
    return;
  }
  try {
    for (const name of readdirSync(viaFd(fd))) {
      if (!AGENT_ENTRIES.test(name)) continue;
      try {
        const st = lstatSync(viaFd(fd, name));
        if (st.isDirectory() || st.uid === process.geteuid?.() || st.uid === execUid) continue;
        unlinkSync(viaFd(fd, name));
      } catch (e) {
        journalDe("sandbox").warn(`[sandbox] ${folder}/${name} not removed: ${messageErreurOs(e, name)}`);
      }
    }
  } finally {
    closeSync(fd);
  }
}

/** Mode of the agent folder: sticky, owned by this host, open to the sandbox account ("others"), closed to the group (main and the console belong to it). */
const AGENT_FOLDER_MODE = 0o1707;

/** `<P>/.elpis-agent` (created if missing, opened without following a link) in 01707: chmod only when it differs and belongs to this account; otherwise detail in the log, plain refusal. */
export function prepareAgentFolder(folder: string): void {
  let reason = "";
  try {
    try {
      mkdirSync(folder);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
    const fd = openSync(folder, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
    try {
      const { mode, uid } = fstatSync(fd);
      if ((mode & 0o7777) !== AGENT_FOLDER_MODE && uid === process.geteuid?.())
        fchmodSync(fd, AGENT_FOLDER_MODE);
      else if ((mode & 0o7777) !== AGENT_FOLDER_MODE)
        reason = `in ${(mode & 0o7777).toString(8).padStart(4, "0")} instead of 1707, owned by another account (uid ${uid})`;
    } finally {
      closeSync(fd);
    }
  } catch (e) {
    reason = messageErreurOs(e, folder);
  }
  if (!reason) return;
  journalDe("sandbox").warn(
    `[sandbox] agent folder ${folder} ${reason}: run sudo ./elpis service install again`,
  );
  throw new ExecError(CANNOT_START);
}

/** Folder only this account and root can change: owned by one of them, not writable by group or others. */
function ownedByThisAccount(fd: number): boolean {
  const st = fstatSync(fd);
  return (st.uid === process.geteuid?.() || st.uid === 0) && (st.mode & 0o022) === 0;
}

/** Same folder (device and inode) behind two descriptors. */
function sameFolder(a: number, b: number): boolean {
  const x = fstatSync(a, { bigint: true });
  const y = fstatSync(b, { bigint: true });
  return x.dev === y.dev && x.ino === y.ino;
}

/** Why the mounts of `sandboxPath` are refused (`""`: allowed), see `requireSafeMounts`; `allowMissing`: an absent entry (created later) is not refused. */
export function mountRefusal(sandboxPath: string, root: string, name?: string, allowMissing = false): string {
  if (groupeDonnees() === null) return "";
  const S = realpathLenient(root);
  const P = path.posix.dirname(sandboxPath);
  const parentName = P.slice(P.lastIndexOf("/") + 1);
  const entry = name ?? parentName;
  const folder = O_PATH | constants.O_DIRECTORY | constants.O_NOFOLLOW;
  const isMissing = (e: unknown): boolean => allowMissing && (e as NodeJS.ErrnoException).code === "ENOENT";
  const fds: number[] = [];
  const openFolder = (target: string): number | null => {
    try {
      const fd = openSync(target, folder);
      fds.push(fd);
      return fd;
    } catch (e) {
      if (isMissing(e)) return null;
      throw e;
    }
  };
  let reason = "";
  try {
    if (path.posix.dirname(P) !== S || `${P}/${WORK_SUBDIR}` !== sandboxPath)
      return `${sandboxPath} outside ${S}`;
    const fS = openFolder(S);
    if (fS === null) return "";
    const fP = openFolder(viaFd(fS, parentName));
    const fN = entry === parentName ? fP : openFolder(viaFd(fS, entry));
    if ((fP === null) !== (fN === null) || (fP !== null && fN !== null && !sameFolder(fN, fP)))
      return `${S}/${entry} is not ${P}`;
    if (!ownedByThisAccount(fS) || (fP !== null && !ownedByThisAccount(fP)))
      return `${S} or ${P} can be changed by another account`;
    for (const [fd, n] of [
      [fP, WORK_SUBDIR],
      [fP, AGENT_RUN_DIR],
      [fS, RELAY_DIR],
    ] as const) {
      if (fd === null) continue;
      try {
        if (!lstatSync(viaFd(fd, n)).isDirectory()) reason = `unexpected link or entry under ${S} (${n})`;
      } catch (e) {
        if (!isMissing(e)) throw e;
      }
    }
  } catch (e) {
    reason = `unexpected link or entry under ${S} (${(e as NodeJS.ErrnoException).code ?? String(e)})`;
  } finally {
    for (const fd of fds) closeSync(fd);
  }
  return reason;
}

/** One account per service: `/work` is mounted only if `<S>` and `<P>` can be changed by this account only, `<S>/<name>` (the account name, unresolved) is `<P>` itself and no link leads from `<S>` to `/work`, the agent folder or the relay (`allowMissing`: absent ones allowed, before creating them); else detail in the log, plain refusal. */
export function requireSafeMounts(
  sandboxPath: string,
  root: string = String(config.SANDBOX_DIR),
  name?: string,
  allowMissing = false,
): void {
  const reason = mountRefusal(sandboxPath, root, name, allowMissing);
  if (!reason) return;
  journalDe("sandbox").warn(
    `[sandbox] mounts of ${sandboxPath} refused: ${reason}: run sudo ./elpis service install again`,
  );
  throw new ExecError(CANNOT_START);
}

/** Whether `target` lies strictly under `root`, on the text (both canonical). */
function isUnder(target: string, root: string): boolean {
  return target !== root && target.startsWith(root.endsWith("/") ? root : `${root}/`);
}

export class UserSandbox implements BacPourAgent {
  readonly userId: number;
  readonly username: string;
  readonly sandboxPath: string;
  cfg: SandboxConfig;
  networkProfileId: string | null;
  mountVerified = false;
  modesVerified = false;
  configVerified = false;
  configRetryAt = 0;
  deferredRecreation = "";
  /** Last read of the container options failed: neither recreated nor held as verified (read again later). */
  private inspectionUncertain = false;
  /** Settings for which the container was verified (`expectedSettings`): once changed, it is verified again. */
  private verifiedFor = "";
  private agentClient: AgentBac | null = null;
  private readonly verifiedEntries = new Set<string>();
  readonly cli: DockerClient;
  private readonly loadImage: ImageLoader;
  private readonly resolveDomains: DomainResolver;
  private readonly readHost: () => Promise<HoteMachine>;

  constructor(
    userId: number,
    username: string | null,
    sandboxPath: string,
    cfg?: SandboxConfig | null,
    networkProfileId?: string | null,
    options: UserSandboxOptions = {},
  ) {
    this.userId = userId;
    this.username = safeSandboxName(username);
    this.sandboxPath = sandboxPath;
    this.cfg = cfg ?? loadAdminConfig();
    this.networkProfileId = networkProfileId ?? null;
    this.cli = options.cli ?? new DockerCli();
    this.loadImage = options.loadImage ?? ensureImageLoaded;
    this.resolveDomains = options.resolveDomains ?? resolveProfileDomains;
    this.readHost = options.readHost ?? (() => hostAddressesRecent());
  }

  /** Container name: the account's, or that of the set-aside sandbox (purges), which no account can bear. */
  get containerName(): string {
    return containerName(this.accountEntry());
  }

  /** Active network profile (resolved on each access). */
  get networkProfile(): ProfilReseau {
    return profilParId(this.cfg, this.networkProfileId || "isolated");
  }

  private call(args: readonly string[], timeoutS: number, signal?: AbortSignal): Promise<DockerReply> {
    return this.cli.call(args, { timeoutS, ...(signal ? { signal } : {}) });
  }

  async status(signal?: AbortSignal): Promise<EtatBac> {
    const [rc, out] = await this.call(
      ["container", "inspect", this.containerName, "--format", STATUS_FORMAT],
      10,
      signal,
    );
    const missing = sandboxState({ exists: false, running: false, container_name: this.containerName });
    if (rc !== 0) return missing;
    const line = decoderRemplace(out).trim();
    if (!line) return missing;
    const [cid = "", name = "", running = "", image = "", startedAt = ""] = [
      ...line.split("|"),
      "",
      "",
      "",
      "",
      "",
    ];
    return sandboxState({
      exists: true,
      running: running.toLowerCase() === "true",
      container_id: cid,
      container_name: name.replace(/^\/+/u, ""),
      image,
      started_at: startedAt || null,
    });
  }

  /** IP of the container on its Docker network; `null` without a container, stopped or isolated. */
  async containerIp(): Promise<string | null> {
    const [rc, out] = await this.call(
      [
        "container",
        "inspect",
        this.containerName,
        "--format",
        "{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}",
      ],
      10,
    );
    if (rc !== 0) return null;
    return (
      decoderRemplace(out)
        .split(/\s+/u)
        .find((t) => t !== "") ?? null
    );
  }

  /** Container's /work mounted on `sandboxPath` (resolved sources); in doubt (inspection, source absent or not found): true, unless `exact`. */
  private async workMountMatches(signal?: AbortSignal, exact = false): Promise<boolean> {
    const [rc, out] = await this.call(
      [
        "inspect",
        "--format",
        '{{range .Mounts}}{{if eq .Destination "/work"}}{{.Source}}{{end}}{{end}}',
        this.containerName,
      ],
      5,
      signal,
    );
    if (rc !== 0) return !exact;
    const source = decoderRemplace(out).trim();
    if (!source) return !exact;
    try {
      return realpathLenient(source) === realpathLenient(this.sandboxPath);
    } catch (e) {
      warnUnlessAbsent("[sandbox] work mount source not resolved", e);
      return !exact;
    }
  }

  /** Name of `<P>` under `<S>`: that of this account's set-aside sandbox if it is the one, else the account's safe name (never a resolved name). */
  private accountEntry(): string {
    const P = path.posix.dirname(this.sandboxPath);
    const name = P.slice(P.lastIndexOf("/") + 1);
    return estNomMisDeCote(name, this.userId) ? name : this.username;
  }

  /** `requireSafeMounts` for this sandbox, under `SANDBOX_DIR`; `allowMissing`: before creating what is missing (nothing is removed nor created on refusal). */
  private requireMounts(allowMissing = false): void {
    requireSafeMounts(this.sandboxPath, String(config.SANDBOX_DIR), this.accountEntry(), allowMissing);
  }

  /** `<P>/.elpis-agent`, mounted on /run/elpis. */
  private agentFolder(): string {
    return path.posix.join(path.posix.dirname(this.sandboxPath), AGENT_RUN_DIR);
  }

  /** Stopped container restartable as is: /work, agent folder and relay in place (nothing a docker start would create) and /work mounted on `sandboxPath` itself. */
  private async restartable(signal?: AbortSignal): Promise<boolean> {
    if (mountRefusal(this.sandboxPath, String(config.SANDBOX_DIR), this.accountEntry())) return false;
    return this.workMountMatches(signal, true);
  }

  /** Numeric UID of the account's entries (`root`: 0); `null` for a user name of the image. */
  private execUid(): number | null {
    const u = this.accountUser().split(":", 1)[0] ?? "";
    if (u === "root") return 0;
    return integerFromText(u, { trim: false, sign: "none" }) ?? null;
  }

  /** /work of the running container mounted on `sandboxPath`, else recreated; a refused tree stops first, without resolving or removing; held as verified once done. */
  private async reconcileWorkMount(st: EtatBac, signal?: AbortSignal): Promise<EtatBac> {
    this.requireMounts(true);
    if (await this.workMountMatches(signal)) {
      this.mountVerified = true;
      return st;
    }
    journalDe("sandbox").info(
      `[sandbox] ${this.containerName}: /work mounted the former flat layout → created again on ${this.sandboxPath}`,
    );
    const res = await sousVerrouDeCycle(
      this.userId,
      async () => {
        const cur = await this.status(signal);
        if (cur.running && !(await this.workMountMatches(signal))) {
          await this.recreate(signal);
        }
        return this.status(signal);
      },
      signal,
    );
    this.mountVerified = true;
    return res;
  }

  /** `_config_matches`: run options, image, agent, entry user and network config of the container up to date; when unsure, true except for a hardened container (read again later). */
  async configMatches(signal?: AbortSignal): Promise<boolean> {
    const profile = this.networkProfile;
    this.inspectionUncertain = false;
    // Browser installed: its label must follow the mounts (otherwise nothing to compare).
    const browserPrint = browserFingerprint();
    const fields = [
      labelTpl("netcfg"),
      labelTpl("spec"),
      "{{.Config.Image}}",
      labelTpl("agent"),
      labelTpl("entry"),
      labelTpl("durci"),
      labelTpl("exec"),
    ];
    if (browserPrint) fields.push(labelTpl("browser"));
    const [rc, out] = await this.call(
      ["inspect", "--format", fields.join("|"), this.containerName],
      5,
      signal,
    );
    if (rc !== 0) {
      this.inspectionUncertain = true;
      return !this.hardened(profile);
    }
    const [
      cur = "",
      spec = "",
      image = "",
      agent = "",
      entry = "",
      hardenedLabel = "",
      exec = "",
      browserLabel = "",
    ] = [...decoderRemplace(out).trim().split("|"), "", "", "", "", "", "", ""];
    if (spec !== RUN_SPEC || (image && image !== this.cfg.image) || !["", agentFingerprint()].includes(agent))
      return false;
    if (entry !== this.startFingerprint() || hardenedLabel !== (this.hardened(profile) ? "1" : "0"))
      return false;
    if (exec !== this.accountUser()) return false;
    if (browserPrint && browserLabel !== browserPrint) return false;
    if (!cur || cur === "<no value>") return !this.hardened(profile);
    return cur === (await this.expectedNetcfg(profile)) || (await this.alreadyRefuses(profile, cur, signal));
  }

  /** Protected profile where only the machine's ranges changed: up to date while the container already refuses all the current ones (a vanished address does not recreate it). */
  private async alreadyRefuses(profile: ProfilReseau, label: string, signal?: AbortSignal): Promise<boolean> {
    if (protectionsDe(profile).length === 0 || !label.startsWith(`${netcfgHash(profile)}-`)) return false;
    let wanted: string[];
    try {
      wanted = await this.profileRanges(profile);
    } catch (e) {
      warnThrottled("[sandbox] network ranges unreadable, container treated as outdated", e);
      return false;
    }
    const [rc, out] = await this.call(
      ["inspect", "--format", "{{range .Config.Env}}{{println .}}{{end}}", this.containerName],
      5,
      signal,
    );
    if (rc !== 0) return false;
    const line = decoderRemplace(out)
      .split("\n")
      .find((l) => l.startsWith("ELPIS_BLOCKED="));
    const applied = new Set((line ?? "").slice("ELPIS_BLOCKED=".length).split(" ").filter(Boolean));
    return wanted.every((r) => applied.has(r));
  }

  /** Fingerprint of the start script; unreadable (incomplete installation): detail in the log, plain refusal. */
  private startFingerprint(): string {
    try {
      return startScriptFingerprint();
    } catch (e) {
      journalDe("sandbox").warn(`[sandbox] start script unreadable: ${(e as Error).message}`);
      throw new ExecError(CANNOT_START);
    }
  }

  /** `_stale`: must be recreated and the configured image is available; else recreation is deferred (message kept). */
  private async stale(signal?: AbortSignal): Promise<boolean> {
    if (await this.configMatches(signal)) {
      this.deferredRecreation = "";
      return false;
    }
    try {
      await this.ensureImage(signal);
    } catch (e) {
      if (!(e instanceof ExecError)) throw e;
      journalDe("sandbox").warn(
        `[sandbox] ${this.containerName}: outdated options, re-creation postponed (${e.message})`,
      );
      this.configVerified = false;
      this.configRetryAt = performance.now() / 1000 + sandboxSettings.configRetryS;
      this.deferredRecreation =
        `image ${this.cfg.image} missing: the sandbox container dates from an earlier version and cannot ` +
        "be created again yet (files, editor and git unavailable). Build the image (./install.sh " +
        "--sandbox build) or load its archive (deploy/docker/sandbox/load_image.sh), then restart.";
      return false;
    }
    this.deferredRecreation = "";
    return true;
  }

  private async reconcileConfig(st: EtatBac, signal?: AbortSignal): Promise<EtatBac> {
    const expected = await this.expectedSettings();
    this.configVerified = true;
    this.verifiedFor = expected;
    try {
      if (!(await this.stale(signal))) {
        if (this.inspectionUncertain) {
          this.configVerified = false;
          this.configRetryAt = performance.now() / 1000 + sandboxSettings.configRetryS;
        }
        return st;
      }
    } catch (e) {
      this.configVerified = false;
      throw e;
    }
    journalDe("sandbox").info(
      `[sandbox] ${this.containerName}: outdated launch options or network config (profile '${this.networkProfileId || "isolated"}') ` +
        "→ created again",
    );
    return sousVerrouDeCycle(
      this.userId,
      async () => {
        const cur = await this.status(signal);
        if (cur.running && (await this.stale(signal))) {
          try {
            this.prepareTree();
          } catch (e) {
            this.configVerified = false;
            throw e;
          }
          await this.call(["rm", "-fv", this.containerName], 10, signal);
          await this.create(signal);
        }
        return this.status(signal);
      },
      signal,
    );
  }

  /** `_reconcile_work_modes`: /work to the container's UID (0755) once per process, the whole tree once per account and owner. */
  private async reconcileWorkModes(signal?: AbortSignal): Promise<void> {
    if (this.modesVerified) return;
    this.modesVerified = true;
    const marker = path.posix.join(path.posix.dirname(this.sandboxPath), MODES_MARKER);
    const owner = this.accountUser();
    const doneFor = decoderRemplace(readMarker(marker) ?? Buffer.alloc(0)).trim();
    const everything = doneFor !== owner;
    try {
      await this.requireEntry(null, signal);
      const [rc, , err] = await this.call(
        [
          "exec",
          ...ROOT_ENTRY,
          this.containerName,
          "sh",
          "-c",
          RIGHTS_SCRIPT,
          "--",
          owner,
          everything ? "1" : "0",
        ],
        everything ? 600 : 30,
        signal,
      );
      if (rc !== 0) {
        journalDe("sandbox").warn(
          `[sandbox] permissions of /work not taken over (${this.containerName}, rc=${rc}): ` +
            `${err.length ? safeSlice(decoderRemplace(err), 0, 200) : ""}`,
        );
      } else if (everything) {
        bestEffort("[sandbox] permissions marker not written", () => writeMarker(marker, owner));
        for (const legacy of PERMS_MARKER_LEGACY) {
          bestEffort(
            "[sandbox] legacy permissions marker not removed",
            () => unlinkSync(path.posix.join(path.posix.dirname(marker), legacy)),
            (e) => isErrno(e, "ENOENT"),
          );
        }
      }
    } catch (e) {
      if (isCancellation(e, signal)) {
        this.modesVerified = false;
        throw e;
      }
      journalDe("sandbox").warn(
        `[sandbox] permissions of /work not taken over (${this.containerName}): ${(e as Error).message}`,
      );
    }
  }

  /** `daemon_reachable`: (true, server version) or (false, first line of the error). */
  async daemonReachable(): Promise<[boolean, string]> {
    const [rc, out, err] = await this.call(["version", "--format", "{{.Server.Version}}"], 5);
    if (rc === 0) return [true, decoderUtf8(out).trim()];
    return [false, decoderRemplace(err).trim().split("\n")[0] ?? ""];
  }

  /** `ensure_running`: running, created or restarted; creation serialized per account (life-cycle lock). */
  async ensureRunning(signal?: AbortSignal): Promise<EtatBac> {
    if (this.configVerified && this.verifiedFor !== (await this.expectedSettings())) this.forgetChecks();
    const cache = getReadinessCache();
    if (this.mountVerified && this.configVerified && cache.confirmedRunning(this.containerName))
      return sandboxState({ exists: true, running: true, container_name: this.containerName });
    let st = await this.status(signal);
    if (st.running) {
      if (!this.mountVerified) st = await this.reconcileWorkMount(st, signal);
      if (st.running && !this.configVerified && performance.now() / 1000 >= this.configRetryAt)
        st = await this.reconcileConfig(st, signal);
      this.refuseStale();
      if (st.running) {
        await this.reconcileWorkModes(signal);
        cache.recordRunning(this.containerName);
      }
      return st;
    }
    return sousVerrouDeCycle(
      this.userId,
      async () => {
        const cur = await this.status(signal);
        if (cur.running) {
          await this.reconcileWorkModes(signal);
          cache.recordRunning(this.containerName);
          return cur;
        }
        const res = await this.ensureRunningLocked(cur, signal);
        if (res.running) {
          await this.reconcileWorkModes(signal);
          cache.recordRunning(this.containerName);
        }
        return res;
      },
      signal,
    );
  }

  /** `_ensure_running_locked`: stopped container restarted (137/143 without OOM = a stop, not a crash) on its own /work only, agent folder emptied first, else recreated; refused tree: kept as is; absent: created. */
  async ensureRunningLocked(st: EtatBac, signal?: AbortSignal): Promise<EtatBac> {
    if (st.exists) {
      this.requireMounts(true);
      const [rcInspect, outInspect] = await this.call(
        ["inspect", "--format", "{{.State.ExitCode}}|{{.State.OOMKilled}}", this.containerName],
        5,
        signal,
      );
      let oom = false;
      let exitCode: number;
      try {
        const text = decoderUtf8(outInspect).trim();
        const i = text.indexOf("|");
        const code = i < 0 ? text : text.slice(0, i);
        const rest = i < 0 ? "" : text.slice(i + 1);
        exitCode = rcInspect === 0 ? (exitCodeOf(code) ?? -1) : -1;
        oom = rest.trim().toLowerCase() === "true";
      } catch (e) {
        if (!(e instanceof ErreurDecodage)) throw e;
        exitCode = -1;
      }
      if ((exitCode === 137 || exitCode === 143) && !oom) exitCode = 0;
      const stale = exitCode === 0 && (await this.stale(signal));
      if (exitCode !== 0 || stale) {
        journalDe("sandbox").info(
          `[sandbox] container ${this.containerName} in state exited (code=${exitCode}${stale ? ", outdated options" : ""}) ` +
            "→ destroy + recreate",
        );
        await this.recreate(signal);
      } else {
        this.refuseStale();
        if (!(await this.restartable(signal))) {
          journalDe("sandbox").info(
            `[sandbox] container ${this.containerName} stopped, mounts to check again → destroy + recreate`,
          );
          await this.recreate(signal);
          return this.status(signal);
        }
        clearAgentFolder(this.agentFolder(), this.execUid());
        const [rc, , err] = await this.call(["start", this.containerName], 15, signal);
        if (rc !== 0) {
          journalDe("sandbox").warn(
            `[sandbox ${this.containerName}] start KO, recreate: ${decoderRemplace(err)}`,
          );
          await this.recreate(signal);
        }
      }
    } else {
      await this.create(signal);
    }
    return this.status(signal);
  }

  /** Hardened container (no sudo, no writable root): when sudo is refused, and always for a filtered profile. */
  hardened(profile: ProfilReseau): boolean {
    return !this.cfg.allow_sudo || filteredProfile(profile);
  }

  /** User of the account's entries: `exec_user`, never root in a hardened container. */
  accountUser(): string {
    const u = this.cfg.exec_user || IMAGE_USER;
    return this.hardened(this.networkProfile) ? hardenedUser(u) : u;
  }

  /** Container checks forgotten (profile or settings changed): options read again, /work rights and entries checked again on next use. */
  forgetChecks(): void {
    this.configVerified = false;
    this.configRetryAt = 0;
    this.modesVerified = false;
    this.verifiedEntries.clear();
  }

  /** What decides the container's options and entries: hardening, network (refused ranges read again), image, user. */
  private async expectedSettings(): Promise<string> {
    const profile = this.networkProfile;
    const network = await this.expectedNetcfg(profile);
    return [this.hardened(profile) ? "1" : "0", network, this.cfg.image, this.accountUser()].join("|");
  }

  /** Ranges refused by the profile's protections, read now; error when the machine cannot be read. */
  private profileRanges(profile: ProfilReseau): Promise<string[]> {
    return plagesRefusees(protectionsDe(profile), this.readHost);
  }

  /** `elpis.netcfg` label a container created now would have; machine unreadable for a protected profile: `"!"` (never up to date). */
  private async expectedNetcfg(profile: ProfilReseau): Promise<string> {
    if (protectionsDe(profile).length === 0) return netcfgHash(profile);
    try {
      return etiquetteNetcfg(profile, await this.profileRanges(profile));
    } catch (e) {
      warnThrottled("[sandbox] machine unreadable for a protected profile, label never current", e);
      return "!";
    }
  }

  /** `_build_run_args`: `docker run` argv, pure (resolved domains and ranges refused by the protections come from the caller). */
  buildRunArgs(
    profile: ProfilReseau,
    resolved: Readonly<Record<string, readonly string[]>> | null = null,
    blocked: readonly string[] = [],
  ): string[] {
    const hardened = this.hardened(profile);
    const args = [
      "run",
      "-d",
      "--init",
      "--no-healthcheck",
      "--entrypoint",
      "/bin/sh",
      "--name",
      this.containerName,
      "--label",
      label("user_id", String(this.userId)),
      "--label",
      label("username", this.accountEntry()),
      "--security-opt",
      `no-new-privileges:${hardened ? "true" : "false"}`,
      "--cap-drop",
      "ALL",
      ...(hardened ? HARDENED_CAPABILITIES : CAPABILITIES_SUDO).flatMap((cap) => ["--cap-add", cap]),
      ...(hardened ? hardenedRootOptions(this.cfg.memory_mb) : []),
      "--tmpfs",
      "/run:rw,size=10m,mode=755",
      "--shm-size",
      "1g",
      "--memory",
      `${this.cfg.memory_mb}m`,
      "--memory-swap",
      `${this.cfg.memory_mb}m`,
      "--ulimit",
      "core=0:0",
      "--log-driver",
      "json-file",
      "--log-opt",
      "max-size=1m",
      "--log-opt",
      "max-file=2",
      "--cpus",
      fixedText(this.cfg.cpu_quota_pct / 100, 2),
      "--pids-limit",
      String(this.cfg.pids_max),
      "-e",
      `PATH=${SYSTEM_PATH}`,
      "-e",
      "HOME=/work",
      "-e",
      "LANG=C.UTF-8",
      "-e",
      "LC_ALL=C.UTF-8",
      "-e",
      "TZ=UTC",
      "-e",
      "MOZ_HEADLESS=1",
      "-v",
      `${this.sandboxPath}:/work:rw`,
      "-v",
      `${path.posix.join(path.posix.dirname(this.sandboxPath), AGENT_RUN_DIR)}:/run/elpis:rw`,
      "-v",
      `${agentDir()}:${AGENT_MOUNT}:ro`,
      "-v",
      `${path.posix.join(path.posix.dirname(path.posix.dirname(this.sandboxPath)), RELAY_DIR)}:${RELAY_MOUNT}:ro`,
      "--workdir",
      "/work",
    ];
    if (this.cfg.runtime) args.splice(2, 0, "--runtime", this.cfg.runtime);
    args.push(
      "--label",
      label("netcfg", etiquetteNetcfg(profile, blocked)),
      "--label",
      label("spec", RUN_SPEC),
      "--label",
      label("agent", agentFingerprint()),
      "--label",
      label("entry", this.startFingerprint()),
      "--label",
      label("durci", hardened ? "1" : "0"),
      "--label",
      label("exec", this.accountUser()),
    );
    if (profile.mode === "none") args.push("--network", "none");
    else args.push("--network", RESEAU_BACS);
    if (profile.mode === "allowlist_ip") {
      args.push("--cap-add", "NET_ADMIN", "-e", "ELPIS_NET_MODE=allowlist");
      const r = resolved ?? {};
      const allowed: string[] = profile.ips.map((x) => x as string);
      for (const domain of profile.domains) {
        const ips = Object.hasOwn(r, domain) ? [...(r[domain] ?? [])] : [];
        allowed.push(...ips);
        if (ips.length > 0) args.push("--add-host", `${domain}:${ips[0]}`);
      }
      const seen = new Set<string>();
      const unique = allowed.filter((x) => !seen.has(x) && seen.add(x) !== undefined);
      args.push("-e", `ELPIS_ALLOWLIST=${unique.join(" ")}`);
      if (profile.ports.length > 0) args.push("-e", `ELPIS_ALLOWLIST_PORTS=${profile.ports.join(",")}`);
      if (profile.dns.length > 0) {
        args.push("-e", `ELPIS_DNS=${profile.dns.join(" ")}`);
        for (const ip of profile.dns) args.push("--dns", ip);
      } else args.push("--dns", DNS_DE_GARDE);
      if (profile.domains.length > 0) args.push("--label", label("resolved", etiquetteDomaines(r)));
    } else if (protectionsDe(profile).length > 0)
      args.push(
        "--cap-add",
        "NET_ADMIN",
        "-e",
        "ELPIS_NET_MODE=blocklist",
        "-e",
        `ELPIS_BLOCKED=${blocked.join(" ")}`,
      );
    const browserPrint = browserMounts();
    if (browserPrint !== null)
      args.push(...browserPrint, "-v", BROWSER_DATA, "--label", label("browser", browserFingerprint()));
    for (const a of this.cfg.extra_run_args) args.push(a);
    args.push(this.cfg.image, START_SCRIPT, "sleep", "infinity");
    return args;
  }

  /** `_ensure_image`: image present, else loaded from its archive; `ExecError` if it stays unavailable. */
  private async ensureImage(signal?: AbortSignal): Promise<void> {
    const [rc] = await this.call(["image", "inspect", this.cfg.image], 10, signal);
    if (rc === 0) return;
    const st = await this.loadImage(this.cfg.image, { blocking: true, ...(signal ? { signal } : {}) });
    if (st.status === "loading")
      throw new ExecError(
        `Image '${this.cfg.image}' is still loading (${st.progress_msg}). Try again in a few moments.`,
      );
    if (st.status !== "loaded")
      throw new ExecError(`Image '${this.cfg.image}' unavailable. ${st.error || st.progress_msg}`);
  }

  /** Sandbox network present (created if needed, a race between processes tolerated) and read again after any creation; refused unless exactly Elpis's (bridge, no IPv6, no traffic between containers). */
  private async ensureNetwork(signal?: AbortSignal): Promise<void> {
    const readNetwork = async (): Promise<string | null> => {
      const [rc, out] = await this.call(
        ["network", "inspect", RESEAU_BACS, "--format", FORMAT_RESEAU],
        10,
        signal,
      );
      return rc === 0 ? decoderRemplace(out).trim() : null;
    };
    let seen = await readNetwork();
    let error = "";
    if (seen === null) {
      const [, , err] = await this.call(argvCreationReseau(), 20, signal);
      error = decoderRemplace(err).trim();
      seen = await readNetwork();
    }
    if (seen === RESEAU_CONFORME) return;
    const reason =
      seen === null
        ? `creation refused: ${safeSlice(error, 0, 300)}`
        : `it exists in ${seen} instead of ${RESEAU_CONFORME} (docker network rm ${RESEAU_BACS} once the ` +
          "sandboxes are stopped: it will be created again)";
    journalDe("sandbox").warn(`[sandbox] Docker network ${RESEAU_BACS} unusable: ${reason}`);
    throw new ExecError("The sandbox network is unavailable. Ask your administrator.");
  }

  /** `_create`: idempotent against a concurrent creation; container logs returned when the entrypoint crashes. */
  /** Resolved addresses reduced to those the sandbox may pin (`adressesEpinglables`); the others are reported in the log. */
  private async pinnable(
    profile: ProfilReseau,
    resolved: Record<string, string[]>,
  ): Promise<Record<string, string[]>> {
    const h = await this.readHost().catch((e: unknown) => {
      warnThrottled("[sandbox] machine addresses unreadable, pinning without them", e);
      return null;
    });
    const kept: Record<string, string[]> = {};
    for (const [domain, ips] of Object.entries(resolved)) {
      const { gardees: pinned, ecartees: dropped } = adressesEpinglables(ips, profile.ips, h);
      if (dropped.length > 0)
        journalDe("sandbox").warn(
          `[sandbox] profile ${profile.id}: domain '${domain}': ${dropped.join(", ")} not pinned (${h === null ? "machine unreadable" : "local, machine or metadata address"}); ` +
            "add to the profile's addresses to allow it",
        );
      if (pinned.length > 0) kept[domain] = pinned;
    }
    return kept;
  }

  /** Container removed with its volumes, then created again. */
  private async recreate(signal?: AbortSignal): Promise<void> {
    this.prepareTree();
    await this.call(["rm", "-fv", this.containerName], 10, signal);
    await this.create(signal);
  }

  /** Sandbox tree ready before any container removal or creation: check (absent allowed), root, `/work`, agent folder, relay, then full check; a refusal leaves the container in place. */
  private prepareTree(): void {
    this.requireMounts(true);
    if (isUnder(this.sandboxPath, config.SANDBOX_DIR)) privateRoot(config.SANDBOX_DIR);
    mkdirSync(this.sandboxPath, { recursive: true });
    prepareAgentFolder(this.agentFolder());
    const relayFolder = path.posix.join(path.posix.dirname(path.posix.dirname(this.sandboxPath)), RELAY_DIR);
    try {
      if (!existsSync(relayFolder) || !statSync(relayFolder).isDirectory()) {
        mkdirSync(relayFolder, { mode: 0o755 });
        chmodSync(relayFolder, 0o755);
      }
    } catch (e) {
      journalDe("sandbox").warn(
        `[sandbox] Git relay folder ${relayFolder}: ${messageErreurOs(e, relayFolder)}: run sudo ./elpis ` +
          "service install again",
      );
      throw new ExecError(CANNOT_START);
    }
    this.requireMounts();
  }

  private async create(signal?: AbortSignal): Promise<void> {
    const pre = await this.status(signal);
    if (pre.running) return;
    if (this.cfg.unreadableKeys.length > 0) {
      journalDe("sandbox").warn(
        `[sandbox] ${this.containerName} not created: ${this.cfg.unreadableKeys.join(", ")} unreadable in config.json`,
      );
      throw new ExecError(CANNOT_START);
    }
    this.verifiedEntries.clear();
    await this.ensureImage(signal);
    this.prepareTree();
    if (pre.exists) await this.call(["rm", "-fv", this.containerName], 10, signal);
    const profile = this.networkProfile;
    let resolved: Record<string, string[]> = {};
    if (profile.mode === "allowlist_ip" && profile.domains.length > 0) {
      try {
        resolved = await this.resolveDomains(profile);
      } catch (e) {
        journalDe("sandbox").warn(
          `[sandbox] resolution of the domains of profile ${profile.id} failed: ${(e as Error).message}`,
        );
      }
      resolved = await this.pinnable(profile, resolved);
    }
    if (profile.mode !== "none") await this.ensureNetwork(signal);
    let blocked: string[];
    try {
      blocked = await this.profileRanges(profile);
    } catch (e) {
      journalDe("sandbox").warn(
        `[sandbox] profile ${profile.id}: "host" protection cannot be applied (${(e as Error).message})`,
      );
      throw new ExecError("The sandbox cannot start. Ask your administrator.");
    }
    this.requireMounts();
    clearAgentFolder(this.agentFolder(), this.execUid());
    const launch = await checkMounts(this.buildRunArgs(profile, resolved, blocked));
    for (const r of launch.refused)
      journalDe("sandbox").warn(
        `[sandbox] ${this.containerName}: mount of executors.extra_run_args left out: ${r}`,
      );
    const [rc, , err] = await this.call(launch.args, 60, signal);
    if (rc !== 0) {
      const text = decoderRemplace(err).trim();
      if (text.toLowerCase().includes("already in use")) {
        const st = await this.status(signal);
        if (st.running) {
          journalDe("sandbox").info(
            `[sandbox] ${this.containerName} already created by a concurrent call: reused`,
          );
          return;
        }
      }
      journalDe("sandbox").warn(
        `[sandbox] ${this.containerName}: docker run failed: ${safeSlice(text, 0, 400)}`,
      );
      throw new ExecError(CANNOT_START);
    }
    if (sandboxSettings.creationWaitMs > 0) await sleep(sandboxSettings.creationWaitMs, signal);
    const [rcState, outState] = await this.call(
      ["inspect", "--format", "{{.State.Status}}|{{.State.ExitCode}}", this.containerName],
      5,
      signal,
    );
    if (rcState === 0) {
      const stateText = decoderUtf8(outState).trim();
      if (stateText.startsWith("exited") || stateText.startsWith("dead")) {
        const [rcLogs, outLogs] = await this.call(["logs", "--tail", "30", this.containerName], 5, signal);
        const logText = rcLogs === 0 ? decoderRemplace(outLogs).trim() : "(logs unavailable)";
        journalDe("sandbox").warn(
          `[sandbox] container ${this.containerName} crashed (state=${stateText}). Logs:\n${safeSlice(logText, -500)}`,
        );
        throw new ExecError(`Container crashed at start (state=${stateText}).`, safeSlice(logText, -1500));
      }
    }
    journalDe("sandbox").info(
      `[sandbox] container created: ${this.containerName} for user_id=${this.userId} (profile=${profile.id}, ` +
        `mode=${String(profile.mode)})`,
    );
  }

  /** Stop under the life-cycle lock; readiness cache forgotten. */
  async stop(): Promise<void> {
    await sousVerrouDeCycle(this.userId, () => this.call(["stop", "-t", "5", this.containerName], 15));
    this.verifiedEntries.clear();
    getReadinessCache().recordStopped(this.containerName);
  }

  async destroy(): Promise<void> {
    await sousVerrouDeCycle(this.userId, () => this.call(["rm", "-fv", this.containerName], 20));
    this.verifiedEntries.clear();
    getReadinessCache().recordStopped(this.containerName);
  }

  /** `purge` (account deletion): the account's processes killed, /work emptied by the container's root (restarted if the stop stopped it, recreated if it does not mount `sandboxPath` itself, checked again just before each emptying), then container removed. */
  async purge(): Promise<void> {
    let st = await this.ensureRunning();
    if (st.running && !(await this.workMountMatches(undefined, true))) {
      journalDe("sandbox").info(
        `[sandbox] ${this.containerName}: /work does not mount ${this.sandboxPath} → created again before emptying it`,
      );
      st = await sousVerrouDeCycle(this.userId, async () => {
        await this.recreate();
        return this.status();
      });
    }
    if (!st.running) throw new ExecError(`${this.containerName}: container stopped, /work not emptied`);
    await this.requireEntry(null);
    const execUid = this.accountUser().split(":", 1)[0] ?? "";
    if (/^[0-9]+$/u.test(execUid) && execUid !== "0")
      await this.call(
        ["exec", ...ROOT_ENTRY, this.containerName, "pkill", "-KILL", "-U", `${execUid},${BROWSER_UID}`],
        15,
      );
    const empty = async (): Promise<DockerReply> => {
      if (!(await this.workMountMatches(undefined, true)))
        throw new ExecError(`${this.containerName}: /work does not mount ${this.sandboxPath}, not emptied`);
      return this.call(
        ["exec", ...ROOT_ENTRY, this.containerName, "find", "/work", "-xdev", "-mindepth", "1", "-delete"],
        600,
      );
    };
    let [rc, , err] = await empty();
    if (rc !== 0 && decoderRemplace(err).toLowerCase().includes("is not running")) {
      if ((await this.ensureRunning()).running) [rc, , err] = await empty();
    }
    if (rc !== 0)
      throw new ExecError(
        `${this.containerName}: /work not emptied: ${safeSlice(decoderRemplace(err).trim(), 0, 300)}`,
      );
    await this.destroy();
  }

  async restart(): Promise<EtatBac> {
    await this.destroy();
    return this.ensureRunning();
  }

  /** Hardened container: a container whose recreation is deferred is never used nor restarted. */
  private refuseStale(): void {
    if (this.deferredRecreation && this.hardened(this.networkProfile))
      throw new ExecError(this.deferredRecreation);
  }

  /** Entry checked once per container and user (`null`: root step of the host, never in a container with stale options whose recreation is deferred); refused if the container would keep control of its network filter. */
  private async requireEntry(execUser: string | null, signal?: AbortSignal): Promise<void> {
    const key = execUser ?? "";
    if (execUser === null && this.deferredRecreation) {
      journalDe("sandbox").warn(
        `[sandbox] ${this.containerName}: root step left out (outdated container options, user label ` +
          "included, re-creation postponed)",
      );
      throw new ExecError(RESTART_SANDBOX);
    }
    if (this.verifiedEntries.has(key)) return;
    const [rc, out] = await this.call(["inspect", "--format", ENTRY_FORMAT, this.containerName], 5, signal);
    if (rc !== 0 || !isEntryAllowed(decoderRemplace(out), execUser, this.hardened(this.networkProfile))) {
      journalDe("sandbox").warn(
        `[sandbox] ${this.containerName}: entry refused (${
          rc !== 0
            ? "inspection impossible"
            : "container from before the update, overridden security options, or root or non-numeric user in a " +
              "hardened container"
        })`,
      );
      throw new ExecError(RESTART_SANDBOX);
    }
    this.verifiedEntries.add(key);
  }

  /** Client of this sandbox's agent (factory set by the composition); without a factory: `agent_unavailable`. */
  get agent(): AgentBac {
    if (this.agentClient === null) {
      const f = fabriqueAgent();
      if (f === null) throw erreurAgent("agent_unavailable", "agent client not installed");
      this.agentClient = f(this);
    }
    return this.agentClient;
  }

  /** `start_agent`: agent started detached under `exec_user`, entered directly; `replace`: a frozen agent is killed first. */
  async startAgent(replace = false): Promise<void> {
    if (this.deferredRecreation) throw new ExecError(this.deferredRecreation);
    const execUser = this.accountUser();
    await this.requireEntry(execUser);
    if (replace)
      await this.call(
        ["exec", ...ROOT_ENTRY, this.containerName, "pkill", "-KILL", "-f", `${AGENT_MOUNT}/server.py`],
        10,
      );
    const [rc, , err] = await this.call(
      [
        "exec",
        "-d",
        "--user",
        execUser,
        "-e",
        `PATH=${ACCOUNT_PATH}`,
        "-e",
        `NPM_CONFIG_PREFIX=${NPM_PREFIX}`,
        this.containerName,
        "/usr/bin/python3",
        "-I",
        "-S",
        `${AGENT_MOUNT}/server.py`,
        "--root",
        "/work",
        "--socket",
        AGENT_SOCKET,
      ],
      15,
    );
    if (rc !== 0)
      throw new ExecError(
        `Agent not started in ${this.containerName}: ${safeSlice(decoderRemplace(err).trim(), 0, 300)}`,
      );
  }

  /** Browser service of the sandbox, started under its own account; its tokens go through standard input, hence in no environment nor argument. Returns the UID of that account on this host (rootless Docker and `userns-remap` shift it). */
  async startBrowser(idleSeconds: number, tokens: readonly string[]): Promise<number> {
    if (this.deferredRecreation) throw new ExecError(this.deferredRecreation);
    await this.requireEntry(BROWSER_USER);
    // Only this host can remove a socket that another account left there.
    rmSync(path.posix.join(this.agentFolder(), BROWSER_HOST_NAMES.socket), { force: true });
    const env = [
      `PATH=${SYSTEM_PATH}`,
      `PLAYWRIGHT_BROWSERS_PATH=${BROWSER_MOUNTS.playwright}`,
      `NODE_EXTRA_CA_CERTS=${BROWSER_CA_CERT}`,
      `BROWSER_IDLE_EXIT_S=${idleSeconds}`,
    ].flatMap((x) => ["-e", x]);
    const [rc, out, err] = await this.cli.call(
      ["exec", "-i", "--user", BROWSER_USER, ...env, this.containerName, "sh", "-c", BROWSER_START_SCRIPT],
      { timeoutS: 15, input: Buffer.from(`${tokens.join(" ")}\n`) },
    );
    if (rc !== 0)
      throw new ExecError(
        `Browser service not started in ${this.containerName}: ${safeSlice(decoderRemplace(err).trim(), 0, 300)}`,
      );
    const probe = path.posix.join(this.agentFolder(), path.posix.basename(decoderRemplace(out).trim()));
    const { uid } = lstatSync(probe);
    rmSync(probe);
    return uid;
  }

  /** Stops the sandbox's browser service (TERM to the service process). */
  async stopBrowser(): Promise<void> {
    await this.requireEntry(null);
    await this.call(
      ["exec", ...ROOT_ENTRY, this.containerName, "pkill", "-TERM", "-f", BROWSER_MOUNTS.bundle],
      10,
    );
  }

  /** Account activity (pw_* tools included) pushed to the agent without waiting (the idle GC reads the mtime of /work). */
  markActivity(): void {
    try {
      this.agent.hello().catch(traceActivity);
    } catch (e) {
      traceActivity(e);
    }
  }

  /** `exec`: command in the container under the account's UID, no root step (umask 0022, `timeout` on the container side), bounded output; with `signal`, abandoning also kills the command in the container (killing the `docker exec` client does not stop it). */
  async exec(cmd: readonly string[], options: ExecOptions = {}): Promise<ExecResult> {
    const signal = options.signal;
    const st = await this.ensureRunning(signal);
    if (!st.running) throw new ExecError(`Container ${this.containerName} could not start`);
    if (this.deferredRecreation && this.hardened(this.networkProfile))
      throw new ExecError(this.deferredRecreation);
    const timeout = options.timeoutS || this.cfg.timeout_s;
    this.markActivity();
    const execUser = this.accountUser();
    await this.requireEntry(execUser, signal);
    const args = ["exec", "--user", execUser, "--workdir", options.workdirInContainer ?? "/work"];
    if (options.stdin !== undefined) args.push("-i");
    const env = new Map(Object.entries(options.env ?? {}));
    if (!env.has("PATH")) env.set("PATH", ACCOUNT_PATH);
    if (!env.has("GIT_CONFIG_COUNT")) {
      env.set("GIT_CONFIG_COUNT", "1");
      env.set("GIT_CONFIG_KEY_0", "safe.directory");
      env.set("GIT_CONFIG_VALUE_0", "*");
    }
    for (const [k, v] of env) args.push("-e", `${k}=${v}`);
    const execId = signal === undefined ? null : randomUUID();
    args.push(
      this.containerName,
      "sh",
      "-c",
      EXEC_WRAPPER,
      execId ?? "--",
      String(Math.trunc(timeout)),
      ...cmd,
    );
    signal?.throwIfAborted();
    const t0 = performance.now();
    const proc = this.cli.start(args, { input: options.stdin !== undefined });
    const max = execCaptureMaxBytes();
    const outCapture = new CaptureBornee(max);
    const error = new CaptureBornee(max);
    const pump = async (stream: AsyncIterable<Buffer>, name: "stdout" | "stderr", capture: CaptureBornee) => {
      for await (const data of stream) {
        capture.add(data);
        if (options.onChunk === undefined) continue;
        try {
          options.onChunk(name, data);
        } catch (e) {
          warnThrottled("[sandbox] exec chunk callback failed", e);
        }
      }
    };
    const feed = async (): Promise<void> => {
      if (options.stdin === undefined || proc.stdin === null) return;
      const input = proc.stdin;
      await new Promise<void>((done) => {
        input.once("error", () => done());
        input.end(options.stdin, () => done());
      });
    };
    let exitStatus: number | null = null;
    const tasks = Promise.all([
      feed(),
      pump(proc.stdout, "stdout", outCapture),
      pump(proc.stderr, "stderr", error),
      proc.done.then((c) => {
        exitStatus = c;
      }),
    ]);
    let timedOut = false;
    let timer: NodeJS.Timeout | undefined;
    let onAbort: (() => void) | undefined;
    const outcome = await new Promise<"fini" | "delai" | "annule" | { error: unknown }>((done) => {
      tasks.then(
        () => done("fini"),
        (e: unknown) => done({ error: e }),
      );
      const safetyMs = (timeout + 10) * 1000;
      if (safetyMs <= 2_147_483_647) timer = setTimeout(() => done("delai"), safetyMs);
      onAbort = () => done("annule");
      signal?.addEventListener("abort", onAbort, { once: true });
    });
    clearTimeout(timer);
    if (onAbort) signal?.removeEventListener("abort", onAbort);
    if (outcome !== "fini") {
      proc.kill();
      proc.stdout.destroy();
      proc.stderr.destroy();
      await Promise.race([
        proc.done.catch((e: unknown) => debugClass("[sandbox] exec process ended after the kill", e)),
        sleep(sandboxSettings.killedWaitMs),
      ]);
      if (outcome === "annule") {
        if (execId !== null) await this.killExec(execId, execUser);
        throw signal?.reason as Error;
      }
      if (outcome !== "delai") throw outcome.error;
      timedOut = true;
    } else if (exitStatus === 124) timedOut = true;
    const out = outCapture.value();
    const err = error.value();
    const rc = exitStatus;
    if (rc !== null && rc !== 0 && rc !== 124) {
      const lowered = decoderRemplace(err).toLowerCase();
      if (lowered.includes("no such container") || lowered.includes("is not running"))
        getReadinessCache().recordStopped(this.containerName);
    }
    return {
      returncode: rc ?? -1,
      stdout: out,
      stderr: err,
      duration_s: (performance.now() - t0) / 1000,
      timed_out: timedOut,
      executor_tag: `docker.user.${this.username}`,
      container_id: st.container_id,
    };
  }

  /** Kills in the container the processes of exec `id` (same mechanism as the timeout); best effort: a daemon failure lets the command end by itself at its timeout. */
  private async killExec(id: string, user: string): Promise<void> {
    try {
      await this.call(
        ["exec", "--user", user, this.containerName, "sh", "-c", KILL_EXEC_SCRIPT, "tuer-exec", id],
        sandboxSettings.killExecS,
      );
    } catch (e) {
      journalDe("sandbox").warn(`[sandbox] exec ${id} not killed in ${this.containerName}: ${String(e)}`);
    }
  }

  /** `stats`: `docker stats --no-stream` of the container, `{}` on failure. */
  async stats(): Promise<unknown> {
    const [rc, out] = await this.call(
      ["stats", "--no-stream", "--format", FORMAT_STATS, this.containerName],
      10,
    );
    if (rc !== 0) return {};
    try {
      return JSON.parse(decoderUtf8(out).trim()) as unknown;
    } catch (e) {
      warnThrottled("[sandbox] docker stats output unreadable", e);
      return {};
    }
  }
}

/** Ping failure: an absent agent or a stopped container is expected (debug), anything else warns; class and code only. */
function traceActivity(e: unknown): void {
  if (estErreurAgent(e) && (e.code === "agent_unavailable" || e.code === "container_down"))
    debugClass("[sandbox] activity ping skipped", e);
  else warnClass("[sandbox] activity ping not sent", e);
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((ok, fail) => {
    if (signal?.aborted) return fail(signal.reason as Error);
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      ok();
    }, ms);
    const abort = (): void => {
      clearTimeout(t);
      fail(signal?.reason as Error);
    };
    signal?.addEventListener("abort", abort, { once: true });
  });
}
