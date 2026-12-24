// SPDX-License-Identifier: MIT
/** packages/sandbox/src/hardening.ts — hardening of the account containers: PATH of the root and account steps, host root entry, filtered profile. */
import { journalDe } from "@elpis/common";

import { entryInspectionSchema } from "./docker-inspect-schema";
import { protectionsDe } from "./profils";
import type { ProfilReseau } from "./profils";

/** Version of the security-related `docker run` options (label `elpis.spec`); changing it recreates the containers. */
export const RUN_SPEC = "14";

/** PATH of the root steps (start, host maintenance): system folders only, never those of `/work`. */
export const SYSTEM_PATH = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";
/** PATH of the account's entries (commands, agent, terminal): its `/work` folders first. */
export const ACCOUNT_PATH = `/work/.python-user/bin:/work/.local/bin:/work/.npm-global/bin:${SYSTEM_PATH}`;
/** Prefix of the account's global npm packages: `npm install -g` writes there without root. */
export const NPM_PREFIX = "/work/.npm-global";
/** `docker exec` options of a root step of the host: system PATH, working folder outside `/work`. */
export const ROOT_ENTRY: readonly string[] = ["-u", "0:0", "-e", `PATH=${SYSTEM_PATH}`, "-w", "/"];

/** Capabilities of a container where the account may become root (`--cap-drop ALL` then these). */
export const CAPABILITIES_SUDO: readonly string[] = [
  "CHOWN",
  "DAC_OVERRIDE",
  "FOWNER",
  "FSETID",
  "SETUID",
  "SETGID",
  "SETPCAP",
  "KILL",
  "AUDIT_WRITE",
  "NET_BIND_SERVICE",
];
/** Capabilities of a hardened container: those of the root steps only (/work rights, privilege drop, process stop). */
export const HARDENED_CAPABILITIES: readonly string[] = [
  "CHOWN",
  "DAC_OVERRIDE",
  "FOWNER",
  "SETUID",
  "SETGID",
  "SETPCAP",
  "KILL",
];

/** Options of a hardened container: read-only root, `/tmp` (executable, half the sandbox memory), `/var/tmp` and the image's home folder in memory. */
export function hardenedRootOptions(memoryMb: number): string[] {
  const tmp = Math.max(64, Math.floor(memoryMb / 2));
  return [
    "--read-only",
    "--tmpfs",
    `/tmp:rw,exec,nosuid,nodev,size=${tmp}m,mode=1777`,
    "--tmpfs",
    "/var/tmp:rw,nosuid,nodev,size=64m,mode=1777",
    "--tmpfs",
    "/home/elpis:rw,nosuid,nodev,size=64m,mode=0700,uid=10001,gid=10001",
  ];
}

/** Profile whose network is filtered in the container (allow list, or open profile with a protection): the account never becomes root there. */
export function filteredProfile(
  profile: Pick<ProfilReseau, "mode" | "block_metadata" | "block_lan" | "block_host">,
): boolean {
  return profile.mode === "allowlist_ip" || protectionsDe(profile).length > 0;
}

/** `docker inspect` template read by `readEntry`: privileged, added capabilities, security options, one JSON value per line. */
export const ENTRY_FORMAT =
  "{{json .HostConfig.Privileged}}\n{{json .HostConfig.CapAdd}}\n{{json .HostConfig.SecurityOpt}}";

/** Numeric `uid:gid` of an ordinary account (non-zero UID). */
const ACCOUNT_UID = /^0*[1-9][0-9]*:[0-9]+$/u;
/** The image's user, the default for accounts. */
export const IMAGE_USER = "10001:10001";

/** User of the account's entries in a hardened container: `exec_user` if it is an ordinary UID, else the image's (never root). */
export function hardenedUser(execUser: string): string {
  return ACCOUNT_UID.test(execUser) ? execUser : IMAGE_USER;
}

/** What the inspection says of the container: it can touch its network (`network`), its processes gain no privilege (`noNewPrivileges`); `null` when unreadable. */
export function readEntry(inspection: string): { network: boolean; noNewPrivileges: boolean } | null {
  const lines = inspection.trim().split("\n");
  if (lines.length !== 3) {
    journalDe("sandbox").debug("[sandbox] hardening inspection has an unexpected number of lines");
    return null;
  }
  let values: unknown[];
  try {
    values = lines.map((l) => JSON.parse(l) as unknown);
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    journalDe("sandbox").debug("[sandbox] hardening inspection is not JSON");
    return null;
  }
  const parsed = entryInspectionSchema.safeParse(values);
  if (!parsed.success) {
    journalDe("sandbox").debug("[sandbox] hardening inspection is not of Docker's form");
    return null;
  }
  const [privileged, capabilities, options] = parsed.data;
  const network = privileged || (capabilities ?? []).some((c) => /^(?:CAP_)?(?:NET_ADMIN|ALL)$/iu.test(c));
  const last = (options ?? []).filter((o) => /^no-new-privileges/iu.test(o)).at(-1);
  return { network, noNewPrivileges: last !== undefined && /^no-new-privileges(?:[:=]true)?$/iu.test(last) };
}

/** Entry allowed in the inspected container: if it can touch its network or must be hardened (`hardenedExpected`), `no-new-privileges` is required; in a hardened container, never an account entry as root (`null`: root step of the host). */
export function isEntryAllowed(
  inspection: string,
  execUser: string | null,
  hardenedExpected = false,
): boolean {
  const e = readEntry(inspection);
  if (e === null) return false;
  if (hardenedExpected && execUser !== null && !e.noNewPrivileges) return false;
  if (e.noNewPrivileges && execUser !== null && !ACCOUNT_UID.test(execUser)) return false;
  if (!e.network) return true;
  return e.noNewPrivileges && (execUser === null || ACCOUNT_UID.test(execUser));
}
