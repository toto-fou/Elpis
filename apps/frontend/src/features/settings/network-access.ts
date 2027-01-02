// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/network-access.ts — what a network profile lets the sandbox reach, read from the profile alone, for Settings › Sandbox. */
import { isLocalServer } from "@elpis/common/repo-url";

import { formatList } from "../../platform/format";
import { t } from "../../platform/i18n";
import type { NetworkProfile } from "./sandbox";

interface NetworkAccess {
  /** `none`: nothing goes out; `list`: the listed sites and addresses; `all`: the whole Internet. */
  kind: "none" | "list" | "all";
  sites: string[];
  /** Listed IP addresses, summed up ("2 internal network addresses"); the detail stays in `ips`. */
  addresses: string[];
  ips: string[];
  blocked: string[];
  git: string;
  ports: string[];
}

const PORT_NAMES: Readonly<Record<string, string>> = { "22": "SSH", "80": "HTTP", "443": "HTTPS" };
const PRIVATE_IP = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;

function gitOf(p: NetworkProfile): string {
  if (p.git_access === "none") return t("settings:sandbox.net.git_none");
  if (p.git_access === "accounts") return t("settings:sandbox.net.git_accounts");
  if (p.git_access === "servers")
    return (p.git_servers ?? []).join(", ") || t("settings:sandbox.net.git_none");
  return t("settings:sandbox.net.git_all");
}

/** Sites, addresses and ports allowed, what stays blocked, and the Git repositories the relay reaches. */
export function networkAccess(p: NetworkProfile): NetworkAccess {
  const empty = { sites: [], addresses: [], ips: [], ports: [], git: gitOf(p) };
  if (p.mode === "none") return { ...empty, kind: "none", blocked: [t("settings:sandbox.net.internet")] };
  const ips = p.ips ?? [];
  const internal = ips.filter((x) => PRIVATE_IP.test(x));
  const inside = internal.length
    ? [t("settings:sandbox.net.internal_addresses", { count: internal.length })]
    : [];
  if (p.mode === "bridge") {
    const blocked = [
      p.block_lan && t("settings:sandbox.net.local_network"),
      p.block_host && t("settings:sandbox.net.elpis_server"),
    ].filter((x): x is string => !!x);
    // What its groups open in spite of what it blocks.
    const opened = blocked.length
      ? { sites: (p.domains ?? []).filter(isLocalServer), addresses: inside, ips: internal }
      : {};
    return { ...empty, ...opened, kind: "all", blocked };
  }
  const other = ips.length - internal.length;
  const ports = (p.ports ?? []).map(
    (x) => PORT_NAMES[String(x)] ?? t("settings:sandbox.net.port", { port: String(x) }),
  );
  return {
    ...empty,
    kind: "list",
    sites: p.domains ?? [],
    addresses: other ? [...inside, t("settings:sandbox.net.other_addresses", { count: other })] : inside,
    ips,
    blocked: [t("settings:sandbox.net.everything_else")],
    ports,
  };
}

/** One line for the profile menu: "No Internet access", "9 sites · HTTPS", "All Internet, except …". */
export function accessSummary(p: NetworkProfile): string {
  const a = networkAccess(p);
  if (a.kind === "none") return t("settings:sandbox.net.no_internet");
  if (a.kind === "all")
    return a.blocked.length
      ? t("settings:sandbox.net.all_internet_except", { items: formatList(a.blocked) })
      : t("settings:sandbox.all_internet");
  const parts = [
    a.sites.length ? t("settings:sandbox.net.sites", { count: a.sites.length }) : "",
    ...a.addresses,
  ].filter(Boolean);
  return (
    (parts.join(", ") || t("settings:sandbox.net.no_destination")) +
    (a.ports.length ? " · " + a.ports.join(", ") : "")
  );
}
