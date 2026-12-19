// SPDX-License-Identifier: MIT
/** packages/sandbox/src/browser.ts — browser in each account's sandbox: read-only mounts (service bundle, its modules, Node runtime, headless shell), paths in the container and start script. */
import { createHash } from "node:crypto";
import { existsSync, lstatSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

import { warnUnlessAbsent } from "./absence";
import { realpathLenient } from "@elpis/common";
import { config, racineDepot } from "@elpis/config";

/** Browser service socket in the container (agent folder, `<P>/.elpis-agent` on the host). */
export const BROWSER_SOCKET = "/run/elpis/browser.sock";
/** Socket of the host's secret relay, opened by the tool host in the same folder. */
export const BROWSER_RELAY_SOCKET = "/run/elpis/browser-relay.sock";
/** Certificate alone of the relay's authority, written by the tool host. */
export const BROWSER_CA_CERT = "/run/elpis/browser-ca.crt";
/** Account of the service in the container, which is not the agent's: the account's shell reads neither its memory nor its files, and cannot take its socket's place. */
export const BROWSER_UID = 10002;
export const BROWSER_USER = `${BROWSER_UID}:${BROWSER_UID}`;
/** Working folder of the service, a volume of the container given to that account by the start script: screenshots, recordings under way, NSS profile, log. */
export const BROWSER_DATA = "/var/lib/elpis-browser";
/** Folder `<P>/…` where the host keeps the saved states of browser sessions: never mounted in the container. */
export const BROWSER_STATES_DIR = ".elpis-browser";
/** Names on the host in `<P>/.elpis-agent` (mounted on /run/elpis). */
export const BROWSER_HOST_NAMES = {
  socket: "browser.sock",
  relay: "browser-relay.sock",
  ca: "browser-ca.crt",
} as const;

/** Read-only mount destinations in the container. */
export const BROWSER_MOUNTS = {
  service: "/opt/elpis/browser-service",
  bundle: "/opt/elpis/browser-service/dist/main.mjs",
  modules: "/opt/elpis/browser-service/node_modules",
  node: "/opt/elpis/node",
  playwright: "/opt/elpis/ms-playwright",
} as const;

/** Only service code mounted in the sandbox: its bundle (`npm run build:browser`), never the rest of the folder (sources, data of earlier installs, offline packages). */
const SERVICE_BUNDLE = "dist/main.mjs";

/** Test overrides of the mount sources (`null`: the installation's). */
export const browserMountSources: {
  service: string | null;
  node: string | null;
  playwright: string | null;
} = { service: null, node: null, playwright: null };

function realFolder(p: string): string | null {
  try {
    const r = realpathSync.native(p);
    return statSync(r).isDirectory() ? r : null;
  } catch (e) {
    warnUnlessAbsent("[sandbox] browser mount source unreadable", e);
    return null;
  }
}

/** Mount sources: the repo's `services/browser/` and its modules (resolved), the installation's Node runtime, the Playwright cache. */
export function browserSources(): {
  service: string | null;
  modules: string | null;
  node: string | null;
  playwright: string | null;
} {
  const service = realFolder(
    browserMountSources.service ?? path.posix.join(racineDepot(), "services/browser"),
  );
  const modules = service === null ? null : realFolder(path.posix.join(service, "node_modules"));
  const node =
    realFolder(browserMountSources.node ?? path.posix.join(config.PROJECT_ROOT, "node")) ??
    realFolder(path.dirname(path.dirname(realpathLenient(process.execPath))));
  const playwright = realFolder(
    browserMountSources.playwright ??
      (process.env["PLAYWRIGHT_BROWSERS_PATH"] || path.join(homedir(), ".cache", "ms-playwright")),
  );
  return { service, modules, node, playwright };
}

/** Service bundle (regular file, no link), `null` when not built. */
function serviceBundleFile(service: string): string | null {
  const f = path.posix.join(service, SERVICE_BUNDLE);
  try {
    return lstatSync(f).isFile() ? f : null;
  } catch (e) {
    warnUnlessAbsent("[sandbox] browser service bundle unreadable", e);
    return null;
  }
}

/** Browser `-v source:destination:ro` arguments, the service bundle alone; `null` when a source is missing (bundle, modules, Node or Playwright). */
export function browserMounts(): string[] | null {
  const s = browserSources();
  if (s.service === null || s.modules === null || s.node === null || s.playwright === null) return null;
  if (!existsSync(path.posix.join(s.node, "bin/node"))) return null;
  const bundle = serviceBundleFile(s.service);
  if (bundle === null) return null;
  const v = [
    `${bundle}:${BROWSER_MOUNTS.bundle}:ro`,
    `${s.modules}:${BROWSER_MOUNTS.modules}:ro`,
    `${s.node}:${BROWSER_MOUNTS.node}:ro`,
    `${s.playwright}:${BROWSER_MOUNTS.playwright}:ro`,
  ];
  return v.flatMap((m) => ["-v", m]);
}

/** `elpis.browser` label: 12 hex of the SHA-256 of the mounts and the inodes of their sources (a file replaced by an update stays mounted at the old inode), `""` without mounts; a change recreates the container. */
export function browserFingerprint(): string {
  const m = browserMounts();
  if (m === null) return "";
  const inodes = m
    .filter((x) => x !== "-v")
    .map((x) => {
      try {
        return String(statSync(x.slice(0, x.indexOf(":"))).ino);
      } catch (e) {
        warnUnlessAbsent("[sandbox] browser mount inode unreadable", e);
        return "?";
      }
    });
  return createHash("sha256")
    .update([...m, ...inodes].join("\n"), "utf8")
    .digest("hex")
    .slice(0, 12);
}

/** Start script (sh): the tokens, one line of standard input, go to the service the same way; temporary files in a folder per service (those of dead ones removed), NSS database with the relay's certificate, bounded log. Last line printed: a file of its account in the shared folder, where the host reads which UID that account has outside. */
export const BROWSER_START_SCRIPT = [
  `cd ${BROWSER_DATA} && IFS= read -r TOKENS || exit 1`,
  'export HOME="$PWD/home"; N="$HOME/.pki/nssdb"; mkdir -p "$N" || exit 1',
  'for t in tmp/*; do [ -d "$t" ] && [ ! -d "/proc/${t##*/}" ] && rm -rf "$t"; done',
  '[ -f "$N/cert9.db" ] || certutil -N -d "sql:$N" --empty-password || exit 1',
  'certutil -D -d "sql:$N" -n elpis-relay-ca >/dev/null 2>&1',
  `certutil -A -d "sql:$N" -n elpis-relay-ca -t C,, -i ${BROWSER_CA_CERT} || exit 1`,
  '[ "$(stat -c %s service.log 2>/dev/null || echo 0)" -lt 5242880 ] || mv -f service.log service.log.1',
  `mktemp ${path.posix.dirname(BROWSER_SOCKET)}/.browser-XXXXXXXX || exit 1`,
  `printf '%s\\n' "$TOKENS" | setsid sh -c 'export TMPDIR="$PWD/tmp/$$"; mkdir -p "$TMPDIR" && exec ${BROWSER_MOUNTS.node}/bin/node ${BROWSER_MOUNTS.bundle}' >>service.log 2>&1 &`,
].join("\n");
