// SPDX-License-Identifier: MIT
/** packages/sandbox/src/hardening.ts — hardening of the account containers: PATH of the root and account steps, host root entry, entry checks. */
import { journalDe } from "@elpis/common";
import { z } from "zod";

/** Version of the security-related `docker run` options (label `elpis.spec`); changing it recreates the containers. */
export const RUN_SPEC = "16";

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

/** `docker inspect` template read by `readEntry`: privileged, added capabilities, security options, network asked for, networks it is on, one JSON value per line. */
export const ENTRY_FORMAT =
  "{{json .HostConfig.Privileged}}\n{{json .HostConfig.CapAdd}}\n{{json .HostConfig.SecurityOpt}}\n{{json .HostConfig.NetworkMode}}\n{{json .NetworkSettings.Networks}}";

/** Values of `ENTRY_FORMAT`, one per line; Docker prints `null` for an empty list. */
const entryInspectionSchema = z.tuple([
  z.boolean(),
  z.array(z.string()).nullable(),
  z.array(z.string()).nullable(),
  z.string(),
  z.record(z.string(), z.unknown()),
]);

/** Numeric `uid:gid` of an ordinary account (non-zero UID). */
const ACCOUNT_UID = /^0*[1-9][0-9]*:[0-9]+$/u;
/** The image's user, the default for accounts. */
export const IMAGE_USER = "10001:10001";

/** User of the account's entries in a hardened container: `exec_user` if it is an ordinary UID, else the image's (never root). */
export function hardenedUser(execUser: string): string {
  return ACCOUNT_UID.test(execUser) ? execUser : IMAGE_USER;
}

/** What the inspection says of the container: it has a network of its own or a right Elpis does not give, which may open one (`network`), its processes gain no privilege (`noNewPrivileges`); `null` when unreadable. */
export function readEntry(inspection: string): { network: boolean; noNewPrivileges: boolean } | null {
  const lines = inspection.trim().split("\n");
  if (lines.length !== 5) {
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
  const [privileged, capabilities, options, mode, networks] = parsed.data;
  const network =
    privileged ||
    [mode, ...Object.keys(networks)].some((n) => n !== "none") ||
    (capabilities ?? []).some((c) => !CAPABILITIES_SUDO.includes(c.toUpperCase().replace(/^CAP_/u, "")));
  const last = (options ?? []).filter((o) => /^no-new-privileges/iu.test(o)).at(-1);
  return { network, noNewPrivileges: last !== undefined && /^no-new-privileges(?:[:=]true)?$/iu.test(last) };
}

/** Entry allowed in the inspected container: never when it could reach the network without the host; `no-new-privileges` required of a hardened one (`hardenedExpected`), where an account entry is never root (`null`: root step of the host). */
export function isEntryAllowed(
  inspection: string,
  execUser: string | null,
  hardenedExpected = false,
): boolean {
  const e = readEntry(inspection);
  if (e === null || e.network) return false;
  if (hardenedExpected && execUser !== null && !e.noNewPrivileges) return false;
  return !e.noNewPrivileges || execUser === null || ACCOUNT_UID.test(execUser);
}
