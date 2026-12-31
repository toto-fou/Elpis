// SPDX-License-Identifier: MIT
/** packages/browser/src/url.ts — destinations of the browser of a sandbox: the rule of its network profile, under the policy of the browser (never the machine of Elpis nor cloud metadata; the internet, then what the allowlist of the local network covers). */
import { dansReseau, parseNetwork, texteIp } from "@elpis/common";
import type { AdresseIp } from "@elpis/common";
import { configFile, UNREADABLE } from "@elpis/config";
import { egressJudge } from "@elpis/sandbox/shared";
import type { EgressJudge, EgressOptions, ProfilReseau } from "@elpis/sandbox/shared";

import { warnNameOnly } from "./trace";

type Allowlist = readonly string[] | typeof UNREADABLE;

interface BrowserJudgeOptions extends Pick<EgressOptions, "resolve" | "machine"> {
  /** Allowlist of the local network, as `browser.url_allowlist` reads; absent: that key, read live. */
  readonly allowlist?: Allowlist;
}

/** `browser.url_allowlist` as it is now; unreadable, it leaves out every local network. */
function liveAllowlist(): Allowlist {
  try {
    return configFile().browser.url_allowlist;
  } catch (e) {
    warnNameOnly("[browser] url allowlist unreadable, local networks refused", e);
    return UNREADABLE;
  }
}

/** True when an entry covers the host: network, suffix (`*.x`, `.x`) or exact name. */
function covers(entry: string, name: string, ip: AdresseIp): boolean {
  const e = entry
    .trim()
    .toLowerCase()
    .replace(/^\*(?=\.)/u, "");
  const network = parseNetwork(e);
  if (network !== null) return dansReseau(ip, network);
  return e.startsWith(".") ? name.endsWith(e) : name === e;
}

/** Judge of the destinations of a sandbox's browser: the rule of its network profile, under the policy of the browser. */
export function browserJudge(
  profile: () => ProfilReseau | Promise<ProfilReseau>,
  { allowlist, ...o }: BrowserJudgeOptions = {},
): EgressJudge {
  return egressJudge(profile, {
    ...o,
    ipv6: true,
    policy: (ip, name, { own, metadata, internet }) => {
      if (metadata) return `address reserved to the host or its local network (${texteIp(ip)})`;
      if (own) return `address of the machine hosting Elpis (${texteIp(ip)})`;
      if (internet) return null;
      const list = allowlist ?? liveAllowlist();
      const allowed =
        list !== UNREADABLE && (list.every((e) => e.trim() === "") || list.some((e) => covers(e, name, ip)));
      return allowed ? null : `local network host not in the allowlist (${name})`;
    },
  });
}
