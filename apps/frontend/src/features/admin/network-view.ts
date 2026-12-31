// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/network-view.ts — what the sandboxes of a network profile being edited reach, judged as the host does at each connection (`egressJudge` of @elpis/sandbox), as data: texts are catalogue messages that network-labels.ts turns into text. */
import type { TextKey } from "@elpis/i18n";

/** "Metadata" protection (`METADATA_RANGES` of @elpis/sandbox). */
export const METADATA_RANGES: readonly string[] = [
  "169.254.0.0/16",
  "100.100.100.200/32",
  "168.63.129.16/32",
];
/** "Local network" protection (`LOCAL_RANGES` of @elpis/sandbox). */
export const LOCAL_RANGES: readonly string[] = [
  "10.0.0.0/8",
  "172.16.0.0/12",
  "192.168.0.0/16",
  "100.64.0.0/10",
  "169.254.0.0/16",
  "224.0.0.0/4",
  "240.0.0.0/4",
];
/** Reached under no profile: loopback, multicast and what is no destination. */
const NEVER_REACHED: readonly string[] = ["0.0.0.0/8", "127.0.0.0/8", "224.0.0.0/4", "240.0.0.0/4"];
/** Decimal IPv4 address, octets without leading zeros. */
export const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

/** A catalogue text and its parameters, turned into text by `showText` (network-labels.ts). */
export interface Message {
  key: TextKey;
  params?: Readonly<Record<string, Shown | number>>;
}
/** Texts shown together: joined with the language's list format, or with `separator`. */
export interface MessageList {
  list: readonly Shown[];
  separator?: Shown;
}
/** What a row says: data as is (an address, a name, `""`), a catalogue message, or a list of them. */
export type Shown = string | Message | MessageList;

const message = (key: TextKey, params?: Message["params"]): Message =>
  params === undefined ? { key } : { key, params };

/** The ports text of a destination that is open on all ports. */
export const ALL_PORTS: Message = message("admin:network.ports_all");

export type ProtectionKey = "metadata" | "lan" | "host";
// Verdict values are also CSS class suffixes (`np-arc--refus`): they keep their names.
export type Verdict = "ok" | "partiel" | "refus" | "relais";
/** State of `/api/admin/executors/status`: not yet received, failed, received. */
export type ServerState = "pending" | "failed" | "loaded";

/** Profile as the console edits it: entered values, protections, Git rule, port policy (`all`: no filter). */
export interface ProfileView {
  id: string;
  mode: string;
  ips?: readonly (string | number)[];
  domains?: readonly (string | number)[];
  ports?: readonly (string | number)[];
  dns?: readonly (string | number)[];
  block_metadata?: boolean;
  block_lan?: boolean;
  block_host?: boolean;
  git_access?: string;
  git_servers?: readonly string[];
  _portsMode?: string;
}

/** What the view knows beyond the profile: sudo allowed, addresses of the machine (`machine` of /api/admin/executors/status), server state. */
export interface ViewContext {
  sudo: boolean;
  machine: { addresses: readonly string[] } | null;
  state: ServerState;
}

/** A destination seen from a profile's sandbox (graph and table); `ports`: `""` when none pass. */
export interface ViewRow {
  key: string;
  name: Shown;
  verdict: Verdict;
  detail: Shown;
  icon: string;
  ports: Shown;
  /** Sensitive access opened, fully or partly. */
  risk: boolean;
}

export const VERDICTS: readonly Verdict[] = ["ok", "partiel", "refus", "relais"];
export const VERDICT_LABELS: Readonly<Record<Verdict, TextKey>> = {
  ok: "admin:network.verdict.ok",
  partiel: "admin:network.verdict.partial",
  refus: "admin:network.verdict.refused",
  relais: "admin:network.verdict.relay",
};
export const VERDICT_ICONS: Readonly<Record<Verdict, string>> = {
  ok: "ph-check",
  partiel: "ph-circle-half",
  refus: "ph-prohibit",
  relais: "ph-arrows-left-right",
};

const PROTECTIONS = [
  ["metadata", "block_metadata"],
  ["lan", "block_lan"],
  ["host", "block_host"],
] as const satisfies readonly (readonly [ProtectionKey, keyof ProfileView])[];
const PROTECTION_LABELS: Readonly<Record<ProtectionKey, TextKey>> = {
  metadata: "admin:network.protection.metadata",
  lan: "admin:network.protection.lan",
  host: "admin:network.protection.host",
};
const protectionName = (key: ProtectionKey): Message => message(PROTECTION_LABELS[key]);

/** List values as text, trimmed, without the empty ones. */
function listTexts(l: readonly (string | number)[] | undefined): string[] {
  return (l ?? []).map((x) => String(x).trim()).filter((x) => x !== "");
}

/** Protections applied: those ticked on an open profile, none elsewhere (`protectionsDe`). */
function viewProtections(p: ProfileView): ProtectionKey[] {
  if (p.mode !== "bridge") return [];
  return PROTECTIONS.filter(([, field]) => p[field] === true).map(([key]) => key);
}

/** IPv4 address or network in the form the server saves (host bits cleared, `/32` removed); `null` for other input. */
export function canonicalIpv4(text: string): string | null {
  const [address = "", prefix, ...rest] = text.trim().split("/");
  if (rest.length || !IPV4.test(address)) return null;
  if (prefix !== undefined && (!/^\d{1,2}$/.test(prefix) || Number(prefix) > 32)) return null;
  const n = prefix === undefined ? 32 : Number(prefix);
  const value = address.split(".").reduce((v, o) => v * 256 + Number(o), 0);
  const network = value - (value % 2 ** (32 - n));
  const networkText = [24, 16, 8, 0].map((d) => Math.floor(network / 2 ** d) % 256).join(".");
  return n === 32 ? networkText : `${networkText}/${n}`;
}

/** TCP ports of a list: the valid ones, none under "All". */
function effectivePorts(p: ProfileView): string[] {
  if (p._portsMode === "all") return [];
  return listTexts(p.ports).filter((x) => /^\d{1,5}$/.test(x) && Number(x) >= 1 && Number(x) <= 65535);
}

/** Listed destinations, read as the server does: IPv4 in saved form, IPv4 resolvers; requested ports none of which is valid close the profile. */
function readList(p: ProfileView): { ips: string[]; domains: string[]; dns: string[] } {
  const closed = p._portsMode !== "all" && listTexts(p.ports).length > 0 && effectivePorts(p).length === 0;
  const once = (l: readonly string[]): string[] => (closed ? [] : [...new Set(l)]);
  return {
    ips: once(listTexts(p.ips).flatMap((x) => canonicalIpv4(x) ?? [])),
    domains: once(listTexts(p.domains).map((d) => d.toLowerCase().replace(/\.+$/, ""))),
    dns: once(listTexts(p.dns).filter((x) => IPV4.test(x))),
  };
}

interface Range {
  text: string;
  base: number;
  size: number;
}

/** Addresses and networks as ranges, in saved form; unreadable ones left out. */
function ranges(texts: readonly string[]): Range[] {
  return texts.flatMap((x) => {
    const text = canonicalIpv4(x);
    if (text === null) return [];
    const [address = "", n = "32"] = text.split("/");
    return [
      {
        text,
        base: address.split(".").reduce((v, o) => v * 256 + Number(o), 0),
        size: 2 ** (32 - Number(n)),
      },
    ];
  });
}

const contains = (a: Range, b: Range): boolean => b.base >= a.base && b.base + b.size <= a.base + a.size;

/** What a list takes of the units: whole ones, or its ranges inside them (`text`: the narrower of the two); `all`: every unit is taken whole. */
function taken<T extends Range>(
  units: readonly Range[],
  list: readonly T[],
): { hits: { text: string; from: T }[]; all: boolean } {
  let all = units.length > 0;
  const hits = units.flatMap((u) => {
    const over = list.filter((r) => contains(r, u));
    if (over.length) return over.map((from) => ({ text: u.text, from }));
    all = false;
    return list.filter((r) => contains(u, r)).map((from) => ({ text: from.text, from }));
  });
  return { hits, all };
}

const joined = (items: readonly string[]): string => [...new Set(items)].join(", ");
const listedPorts = (p: ProfileView): Shown => {
  const ports = effectivePorts(p);
  return ports.length ? `TCP ${ports.join(", ")}` : ALL_PORTS;
};

type Judged = Pick<ViewRow, "verdict" | "detail" | "ports">;

/** What a list lets out of a sensitive category, on its ports: a network opens neither the machine nor the metadata, their exact address does. */
function judgedByList(p: ProfileView, cat: Category): Judged {
  const local = cat.key === "lan";
  const listed = ranges(readList(p).ips).filter((r) => local || r.size === 1);
  const { hits, all: covered } = taken(ranges(cat.units), listed);
  const all = covered && !local;
  if (!hits.length) return { verdict: "refus", detail: message("admin:network.closed.other"), ports: "" };
  const items = joined(hits.map((h) => h.from.text));
  return {
    verdict: all ? "ok" : "partiel",
    detail: message(all ? "admin:network.detail.in_list" : "admin:network.detail.in_list_partly", { items }),
    ports: listedPorts(p),
  };
}

/** What the ticked protections of an open profile leave of a sensitive category: all of it, a part, nothing. */
function judgedByProtections(p: ProfileView, ctx: ViewContext, cat: Category): Judged {
  const ticked = viewProtections(p);
  const refused = (names: readonly ProtectionKey[]): Judged => ({
    verdict: "refus",
    detail: message("admin:network.detail.refused_by", { names: { list: names.map(protectionName) } }),
    ports: "",
  });
  if (ticked.includes(cat.key)) return refused([cat.key]);
  if (ticked.includes("lan")) return refused(["lan"]);
  const lists = { metadata: METADATA_RANGES, lan: LOCAL_RANGES, host: ctx.machine?.addresses ?? [] };
  const { hits, all } = taken(
    ranges(cat.units),
    ticked.flatMap((by) => ranges(lists[by]).map((r) => ({ ...r, by }))),
  );
  const causes = ticked.filter((by) => hits.some((h) => h.from.by === by));
  if (all) return refused(causes);
  if (!hits.length) return { verdict: "ok", detail: cat.open, ports: ALL_PORTS };
  const refusals = causes.map((by) =>
    message("admin:network.detail.refusal_item", {
      items: joined(hits.filter((h) => h.from.by === by).map((h) => h.text)),
      names: protectionName(by),
    }),
  );
  return {
    verdict: "partiel",
    detail: message("admin:network.detail.except", { items: { list: refusals, separator: ", " } }),
    ports: ALL_PORTS,
  };
}

/** Sensitive destinations, each with its protection: the ranges that stand for it and the text of an access left open. */
interface Category {
  key: ProtectionKey;
  icon: string;
  units: readonly string[];
  open: Message;
}

const categories = (ctx: ViewContext): Category[] => [
  {
    key: "metadata",
    icon: "ph-cloud",
    units: METADATA_RANGES,
    open: message("admin:network.open.metadata"),
  },
  {
    key: "lan",
    icon: "ph-house-line",
    units: LOCAL_RANGES.filter((r) => !NEVER_REACHED.includes(r)),
    open: message("admin:network.open.lan"),
  },
  {
    key: "host",
    icon: "ph-desktop-tower",
    units: ctx.machine?.addresses ?? [],
    open: message("admin:network.open.host"),
  },
];

/** Row of a sensitive category; the machine without a recorded address says so, unless its protection refuses it whole. */
function categoryRow(p: ProfileView, ctx: ViewContext, cat: Category): ViewRow {
  const judged = p.mode === "bridge" ? judgedByProtections(p, ctx, cat) : judgedByList(p, cat);
  const row = {
    key: cat.key,
    name: protectionName(cat.key),
    icon: cat.icon,
    ...judged,
    risk: judged.verdict !== "refus",
  };
  if (cat.units.length || (p.mode === "bridge" && judged.verdict === "refus")) return row;
  const state = message(
    ctx.state === "pending" ? "admin:network.host.reading" : "admin:network.host.unavailable",
  );
  return { ...row, detail: message("admin:network.host.with_state", { detail: judged.detail, state }) };
}

/** Rows of a list: its addresses and networks, its domains, then the names it does not hold. */
function listRows(p: ProfileView): ViewRow[] {
  const { ips, domains, dns } = readList(p);
  const never = ranges(NEVER_REACHED);
  const entry = { risk: false, verdict: "ok" as const, ports: listedPorts(p) };
  const asked = dns.length > 0 && ips.length > 0;
  return [
    ...ranges(ips).map((r): ViewRow => {
      const row = { ...entry, key: `ip:${r.text}`, name: r.text, icon: "ph-hard-drives" };
      if (never.some((n) => contains(n, r)))
        return { ...row, verdict: "refus", ports: "", detail: message("admin:network.list.never_reached") };
      return {
        ...row,
        detail: message(
          r.size > 1 ? "admin:network.list.network_allowed" : "admin:network.list.address_allowed",
        ),
      };
    }),
    ...domains.map((d) => ({
      ...entry,
      key: `dom:${d}`,
      name: d,
      icon: "ph-globe",
      detail: message("admin:network.list.resolved_live"),
    })),
    {
      key: "names",
      name: message("admin:network.names.other_names"),
      icon: "ph-signpost",
      verdict: asked ? "relais" : "refus",
      detail: asked
        ? message("admin:network.list.asked_to", { dns: dns.join(", ") })
        : message("admin:network.list.listed_only"),
      ports: "",
      risk: false,
    },
  ];
}

/** Destinations seen from a profile's sandbox: allowed, partly allowed, refused, or through a relay of the host. */
export function viewDestinations(p: ProfileView, ctx: ViewContext): ViewRow[] {
  const listed = p.mode === "allowlist_ip";
  const rows: ViewRow[] = listed ? listRows(p) : [];
  const add = (l: Omit<ViewRow, "ports" | "risk"> & Partial<ViewRow>): void =>
    void rows.push({ ports: "", risk: false, ...l });
  if (listed || p.mode === "bridge") {
    const everything = listed && readList(p).ips.includes("0.0.0.0/0");
    add({
      key: "internet",
      name: message(listed ? "admin:network.names.rest_of_internet" : "admin:network.names.internet"),
      icon: "ph-globe-hemisphere-west",
      ...(listed && !everything
        ? { verdict: "refus", detail: message("admin:network.closed.internet") }
        : {
            verdict: "ok",
            detail: listed
              ? message("admin:network.detail.in_list", { items: "0.0.0.0/0" })
              : message("admin:network.open.internet"),
            ports: listed ? listedPorts(p) : ALL_PORTS,
          }),
    });
    rows.push(...categories(ctx).map((cat) => categoryRow(p, ctx, cat)));
  } else
    add({
      key: "all",
      name: message("admin:network.names.all"),
      verdict: "refus",
      detail: message("admin:network.detail.no_exit"),
      icon: "ph-prohibit",
    });
  add({
    key: "sandboxes",
    name: message("admin:network.names.sandboxes"),
    verdict: "refus",
    detail: message("admin:network.detail.sandboxes_cut"),
    icon: "ph-cube",
  });
  const servers = p.git_servers ?? [];
  const noServer = p.git_access === "servers" && servers.length === 0;
  const git: Shown =
    p.git_access === "servers"
      ? noServer
        ? message("admin:network.git.none_listed")
        : servers.join(", ")
      : p.git_access === "accounts"
        ? message("admin:network.git.accounts")
        : message("admin:network.git.all");
  add({
    key: "git",
    name: message("admin:network.names.git"),
    verdict: noServer ? "refus" : "relais",
    detail: message("admin:network.git.via_relay", { git }),
    icon: "ph-git-branch",
  });
  const browser = listed
    ? message("admin:network.browser.same_as_list")
    : p.mode !== "bridge"
      ? message("admin:network.browser.localhost_only")
      : viewProtections(p).length
        ? message("admin:network.browser.protections")
        : message("admin:network.browser.internet_lan");
  add({
    key: "browser",
    name: message("admin:network.names.browser"),
    verdict: "relais",
    detail: message("admin:network.browser.via_relay", { browser }),
    icon: "ph-browser",
  });
  return rows;
}

/** "Profile sandbox" box of the graph: sudo and way out. */
export function sourceView(p: ProfileView, ctx: ViewContext): { sudo: Message; network: Message } {
  const out = p.mode === "allowlist_ip" || p.mode === "bridge";
  return {
    sudo: message(ctx.sudo ? "admin:network.source.sudo" : "admin:network.source.no_sudo"),
    network: message(out ? "admin:network.source.through_host" : "admin:network.detail.no_exit"),
  };
}
