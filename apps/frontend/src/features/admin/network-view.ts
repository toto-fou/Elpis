// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/network-view.ts — console › Sandbox › Network: a profile being edited, the values typed in its fields, what the drawing says of it, and the answer of a test read on the drawing. */
import { LOCAL_RANGES, METADATA_RANGES } from "@elpis/common/network-ranges";
import { gitServerOf, isLocalServer } from "@elpis/common/repo-url";
import type { ConfigExecuteurs, NetworkGroup, NetworkTestReply } from "@elpis/contracts";

import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";

type StoredProfile = ConfigExecuteurs["network_profiles"][number];
/** A profile as the page edits it: `mode` only says whether it opens the Internet (`bridge`), its groups say the rest. */
export type EditedNetworkProfile = Required<Omit<StoredProfile, "ports">> & {
  ports: (string | number)[];
  _shown?: { name?: string; description?: string };
};

/** The profile of the accounts that follow no other one: it never has a network. */
export const isFallback = (p: Pick<EditedNetworkProfile, "id">): boolean => p.id === "isolated";
/** Mode a profile is saved with. */
export const networkMode = (p: Pick<EditedNetworkProfile, "mode" | "groups">): string =>
  p.mode === "bridge" ? "bridge" : p.groups.length ? "allowlist_ip" : "none";

// ── Values typed ─────────────────────────────────────────────────────────────

/** Decimal IPv4 address, octets without leading zeros. */
const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
/** A name with a dot, which does not end like an address written wrong. */
const SITE =
  /^(?=.{1,253}$)(?!.*\.\d+$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** Lists the page edits, value by value. */
export type NetworkList = "addresses" | "git_servers" | "ports" | "dns";
type ReadValue = { readonly value: string | number } | { readonly problem: string };

const expected = (key: TextKey): ReadValue => ({ problem: t(key) });

/** A typed value as it is saved, or what is expected instead; the server reads it again on saving. */
export function readValue(list: NetworkList, typed: string): ReadValue {
  const text = typed.trim().toLowerCase();
  if (list === "ports") {
    const port = /^\d{1,5}$/.test(text) ? Number(text) : 0;
    return port >= 1 && port <= 65535 ? { value: port } : expected("admin:network.expected.port");
  }
  if (list === "dns") return IPV4.test(text) ? { value: text } : expected("admin:network.expected.dns");
  if (list === "git_servers") {
    const server = gitServerOf(typed);
    return server === null ? expected("admin:network.expected.git_server") : { value: server };
  }
  if (text.includes("*")) return expected("admin:network.expected.wildcard");
  if (/^[\d./]+$/.test(text))
    return ranges([text]).length ? { value: text } : expected("admin:network.expected.address");
  // A pasted address of a page: its host alone.
  const host = text.replace(/^[a-z][a-z0-9+.-]*:\/\/([^/?#]*@)?/, "").split(/[/?#:]/)[0] ?? "";
  const site = host.replace(/\.$/, "");
  return SITE.test(site) || IPV4.test(site) ? { value: site } : expected("admin:network.expected.site");
}

// ── Addresses ────────────────────────────────────────────────────────────────

export interface AddressRange {
  readonly base: number;
  readonly size: number;
}

/** IPv4 addresses and networks as ranges, anything else left out. */
export function ranges(texts: readonly string[]): AddressRange[] {
  return texts.flatMap((text) => {
    const [address = "", prefix = "32", ...rest] = text.split("/");
    if (rest.length || !IPV4.test(address) || !/^\d{1,2}$/.test(prefix) || Number(prefix) > 32) return [];
    const size = 2 ** (32 - Number(prefix));
    const value = address.split(".").reduce((v, o) => v * 256 + Number(o), 0);
    return [{ base: value - (value % size), size }];
  });
}
const contains = (a: AddressRange, b: AddressRange): boolean =>
  b.base >= a.base && b.base + b.size <= a.base + a.size;
const inside = (a: AddressRange, list: readonly AddressRange[]): boolean => list.some((b) => contains(b, a));
const meets = (a: AddressRange, list: readonly AddressRange[]): boolean =>
  inside(a, list) || list.some((b) => contains(a, b));

/** Reached under no profile: loopback, multicast and what is no destination. */
const NEVER = ranges([
  "0.0.0.0/8",
  "127.0.0.0/8",
  "192.88.99.0/24",
  "198.18.0.0/15",
  "224.0.0.0/4",
  "240.0.0.0/4",
]);
const LOCAL = ranges(LOCAL_RANGES);
const METADATA = ranges(METADATA_RANGES);

/** Nothing of it is ever reached; cloud metadata, like the host machine, pass by their very address, never by a network. */
const never = (r: AddressRange): boolean => inside(r, NEVER) || (r.size > 1 && inside(r, METADATA));
/** An address that no sandbox ever reaches. */
export const neverReached = (address: string): boolean => ranges([address]).some(never);

/** Sensitive accesses, which an open profile refuses unless they are allowed. */
export const PROTECTIONS = [
  {
    key: "lan",
    field: "block_lan",
    label: "admin:network.others.lan.label",
    help: "admin:network.others.lan.help",
    title: "admin:network.others.lan.title",
  },
  {
    key: "host",
    field: "block_host",
    label: "admin:network.others.host.label",
    help: "admin:network.others.host.help",
    title: "admin:network.others.host.title",
  },
  {
    key: "metadata",
    field: "block_metadata",
    label: "admin:network.others.metadata.label",
    help: "admin:network.others.metadata.help",
    title: "admin:network.others.metadata.title",
  },
] as const satisfies readonly (Record<"label" | "help" | "title", TextKey> &
  Record<"key" | "field", string>)[];
type Protection = (typeof PROTECTIONS)[number];

/** Sensitive accesses that an address opens besides what it says; a network is told of the local one only when it is wider. */
export function opensToo(address: string, machine: readonly AddressRange[]): Protection[] {
  const [r] = ranges([address]);
  if (r === undefined || never(r)) return [];
  const opened = {
    lan: LOCAL.some((local) => local.size < r.size && contains(r, local)),
    host: inside(r, machine),
    metadata: inside(r, METADATA),
  };
  return PROTECTIONS.filter(({ key }) => opened[key]);
}

/** Lets an address out without its group, as far as it says: public, or refused by no protection. */
function passesAnyway(p: EditedNetworkProfile, address: string, machine: readonly AddressRange[]): boolean {
  const [r] = ranges([address]);
  if (r === undefined) return !p.block_lan || !isLocalServer(address);
  return !(
    (p.block_lan && (meets(r, LOCAL) || meets(r, machine) || inside(r, METADATA))) ||
    (p.block_host && inside(r, machine)) ||
    (p.block_metadata && inside(r, METADATA))
  );
}

// ── Drawing ──────────────────────────────────────────────────────────────────

/** Elements of the drawing that open their settings; a group is `g:<id>`. */
export type Part = "profile" | "elpis" | "git" | "others" | `g:${string}`;

/** A destination of the drawing. */
export interface Destination {
  readonly key: Part;
  readonly name: string;
  readonly detail: string;
  /** Its wire is drawn, its switch is on. */
  readonly on: boolean;
  /** Passes without a link: the profile opens the Internet. */
  readonly included?: boolean;
  /** Included, but for a site that would lead to the local network: only a link opens that one. */
  readonly mayNeedLink?: boolean;
  /** Opens a sensitive access. */
  readonly sensitive?: boolean;
}

/** The groups, as a profile links them. */
export const groupRows = (
  p: EditedNetworkProfile,
  groups: readonly NetworkGroup[],
  machine: readonly AddressRange[],
): Destination[] =>
  groups.map(({ id, name, addresses }) => {
    const on = p.groups.includes(id);
    const free = !on && p.mode === "bridge" && addresses.length > 0;
    const included = free && addresses.every((a) => passesAnyway(p, a, machine));
    return {
      key: `g:${id}`,
      name,
      detail: included
        ? t("admin:network.groups.included")
        : t("admin:network.groups.addresses", { count: addresses.length }),
      on,
      included,
      mayNeedLink: included && p.block_lan && addresses.some((a) => !ranges([a]).length),
      sensitive: on && addresses.some((a) => opensToo(a, machine).length > 0),
    };
  });

/** What is no group: the Git repositories, then everything else. */
export function usualRows(p: EditedNetworkProfile): Destination[] {
  const open = p.mode === "bridge";
  const wider = PROTECTIONS.some(({ field }) => !p[field]);
  const git: Readonly<Record<string, string>> = {
    none: t("admin:network.git.refused"),
    servers: t("admin:network.git.count", { count: p.git_servers.length }),
    accounts: t("admin:network.git.accounts"),
  };
  return [
    {
      key: "git",
      name: t("admin:network.git.title"),
      detail: git[p.git_access] ?? t("admin:network.git.every"),
      on: p.git_access !== "none",
    },
    {
      key: "others",
      name: t("admin:network.others.title"),
      detail: !open
        ? t("admin:network.others.refused")
        : t(wider ? "admin:network.others.extended" : "admin:network.others.internet"),
      on: open,
      sensitive: open,
    },
  ];
}

/** What Elpis lets through, under its name: up to `most` ports named, else their number. */
export function portsText(p: EditedNetworkProfile, most: number): string {
  if (networkMode(p) === "none") return t("admin:network.gate.offline");
  if (p.mode === "bridge" || !p.ports.length) return t("admin:network.gate.every_port");
  const count = p.ports.length;
  return count > most
    ? t("admin:network.gate.ports_count", { count })
    : t("admin:network.gate.ports", { count, ports: p.ports.join(", ") });
}

// ── Test ─────────────────────────────────────────────────────────────────────

/** Answer of a test, as the drawing shows it. */
export interface TestVerdict {
  readonly allowed: boolean;
  /** Destination that lets it out or refuses it, else Elpis. */
  readonly at: Part;
  readonly reason: string;
  /** What would allow it: a group to link, a port to open, an address to put in a group. */
  readonly fix?: { readonly group: NetworkGroup } | { readonly port: number } | { readonly address: string };
  /** The answer to the browser, when it is not the same. */
  readonly browser?: string;
}

type Refusal = NonNullable<NetworkTestReply["refusal"]>;
/** Refusals that no setting of the page lifts. */
const FINAL: Readonly<Partial<Record<Refusal, TextKey>>> = {
  unknown: "admin:network.test.refusal.unknown",
  dns: "admin:network.test.refusal.dns",
  ipv6: "admin:network.test.refusal.ipv6",
  never: "admin:network.test.refusal.never",
  inside: "admin:network.test.refusal.inside",
  machine: "admin:network.test.refusal.machine",
};

/** The answer of the host on a destination: where it is decided, why, and the gesture that would change it. */
export function testVerdict(
  { refusal, port, host, browser, groups: opening, addable }: NetworkTestReply,
  p: EditedNetworkProfile,
  groups: readonly NetworkGroup[],
): TestVerdict {
  const openers = groups.filter((g) => opening.includes(g.id));
  const told = browser !== (refusal === null) && {
    browser: t(browser ? "admin:network.test.browser_allowed" : "admin:network.test.browser_refused"),
  };
  if (refusal === null) {
    const allowed = { ...told, allowed: true } as const;
    const linked = openers.find((g) => p.groups.includes(g.id));
    if (linked)
      return {
        ...allowed,
        at: `g:${linked.id}`,
        reason: t("admin:network.test.group", { name: linked.name }),
      };
    // A name in one group, its address in another: they open it together.
    return p.mode === "bridge"
      ? { ...allowed, at: "others", reason: t("admin:network.test.others") }
      : { ...allowed, at: "elpis", reason: t("admin:network.test.several") };
  }
  const refused = { ...told, allowed: false, at: "elpis" } as const;
  const final = FINAL[refusal];
  if (final) return { ...refused, reason: t(final) };
  if (isFallback(p)) return { ...refused, reason: t("admin:network.test.refusal.none") };
  if (refusal === "port")
    return { ...refused, reason: t("admin:network.test.refusal.port", { port }), fix: { port } };
  const [group] = openers;
  if (group)
    return {
      ...refused,
      at: `g:${group.id}`,
      reason: t("admin:network.test.refusal.group", { name: group.name }),
      fix: { group },
    };
  const sensitive = PROTECTIONS.find(({ key }) => key === refusal);
  return {
    ...refused,
    ...(sensitive
      ? { at: "others", reason: t(sensitive.label).toLowerCase() }
      : { reason: t("admin:network.test.refusal.list") }),
    ...(addable && { fix: { address: host } }),
  };
}
