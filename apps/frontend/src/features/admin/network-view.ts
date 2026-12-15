// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/network-view.ts — what the sandboxes of a network profile being edited see (rules the start script would set, verdict per destination), as data: texts are catalogue messages that network-labels.ts turns into text. */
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
/** What the "host" protection refuses on top of the machine's addresses: general broadcast and multicast. */
export const HOST_BROADCASTS: readonly string[] = ["255.255.255.255/32", "224.0.0.0/4"];
/** Docker network of the sandboxes that have an interface (`SANDBOX_NETWORK` of @elpis/sandbox). */
export const SANDBOX_NETWORK = "elpis-sandbox";
/** Resolver of an allowlist without a resolver (`FALLBACK_DNS` of @elpis/sandbox): never reachable. */
export const FALLBACK_DNS = "192.0.2.1";
/** Ports per `multiport` rule, as the start script does. */
export const PORTS_PER_RULE = 15;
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

const HEADER_IPV4: readonly string[] = [
  "*filter",
  ":INPUT ACCEPT [0:0]",
  ":FORWARD ACCEPT [0:0]",
  ":OUTPUT DROP [0:0]",
  "-A OUTPUT -o lo -j ACCEPT",
  "-A OUTPUT -m state --state RELATED,ESTABLISHED -j ACCEPT",
];
const REJECT_IPV4 = "-j REJECT --reject-with icmp-host-unreachable";
const IPV6: readonly string[] = [
  "-P OUTPUT DROP",
  "-A OUTPUT -o lo -j ACCEPT",
  "-A OUTPUT -m state --state RELATED,ESTABLISHED -j ACCEPT",
  "-A OUTPUT -j REJECT --reject-with icmp6-adm-prohibited",
];

export type ProtectionKey = "metadata" | "lan" | "host";
// Verdict values are also CSS class suffixes (`np-arc--refus`): they keep their names.
export type Verdict = "ok" | "partiel" | "inactif" | "refus" | "relais";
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

/** Machine reading served by the console (`machine` of /api/admin/executors/status). */
export interface MachineView {
  addresses: readonly string[];
  broadcasts: readonly string[];
}

/** What the view knows beyond the profile: sudo allowed, machine reading, domain addresses (`null`: no answer in time, `[]`: name not found), server state. */
export interface ViewContext {
  sudo: boolean;
  machine: MachineView | null;
  domains: Readonly<Record<string, readonly string[] | null>>;
  state: ServerState;
}

/** Origin of a rule: `""` (final rule), `"resolver"`, `"list"`, `"domain:<name>"` or `"protections:<key>,<key>"` (the ticked protections that refuse the range). */
type Cause = "" | "resolver" | "list" | `domain:${string}` | `protections:${string}`;

/** Container rules, or the reason for their absence; `causes`: origin of each destination rule; `unread`: domains still without a reading. */
export type RulesView =
  | { kind: "no-network" }
  | { kind: "no-filter" }
  | { kind: "unknown-machine" }
  | {
      kind: "rules";
      ipv4: string[];
      ipv6: string[];
      unread: string[];
      causes: Readonly<Record<string, Cause>>;
    };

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

export const VERDICTS: readonly Verdict[] = ["ok", "partiel", "inactif", "refus", "relais"];
export const VERDICT_LABELS: Readonly<Record<Verdict, TextKey>> = {
  ok: "admin:network.verdict.ok",
  partiel: "admin:network.verdict.partial",
  inactif: "admin:network.verdict.inactive",
  refus: "admin:network.verdict.refused",
  relais: "admin:network.verdict.relay",
};
export const VERDICT_ICONS: Readonly<Record<Verdict, string>> = {
  ok: "ph-check",
  partiel: "ph-circle-half",
  inactif: "ph-warning",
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
const isProtectionKey = (x: string): x is ProtectionKey => PROTECTIONS.some(([key]) => key === x);

const protectionsCause = (keys: readonly ProtectionKey[]): Cause => `protections:${keys.join(",")}`;
/** Protections named by a cause (none for the other causes). */
const causeProtections = (cause: Cause): ProtectionKey[] =>
  cause.startsWith("protections:")
    ? cause.slice("protections:".length).split(",").filter(isProtectionKey)
    : [];
/** How a cause reads in a sentence. */
function causeText(cause: Cause): Shown {
  if (cause === "resolver") return message("admin:network.cause.resolver");
  if (cause === "list") return message("admin:network.cause.list");
  if (cause.startsWith("domain:"))
    return message("admin:network.cause.domain", { domain: cause.slice("domain:".length) });
  return { list: causeProtections(cause).map(protectionName) };
}

const byDottedCode = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const withoutMask = (text: string): string => text.replace(/\/32$/, "");

/** List values as text, trimmed, without the empty ones. */
function listTexts(l: readonly (string | number)[] | undefined): string[] {
  return (l ?? []).map((x) => String(x).trim()).filter((x) => x !== "");
}

/** Protections applied: those ticked on an open profile, none elsewhere (`protectionsDe`). */
export function viewProtections(p: ProfileView): ProtectionKey[] {
  if (p.mode !== "bridge") return [];
  return PROTECTIONS.filter(([, field]) => p[field] === true).map(([key]) => key);
}

/** Filtered network in the container: allowlist, or a protected open profile (`isFilteredProfile`). */
export function isFilteredProfile(p: ProfileView): boolean {
  return p.mode === "allowlist_ip" || viewProtections(p).length > 0;
}

/** Hardened sandbox, without sudo and with a read-only system: sudo refused everywhere, or a filtered profile (`UserSandbox.durci`). */
export function isHardenedProfile(p: ProfileView, sudo: boolean): boolean {
  return !sudo || isFilteredProfile(p);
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

/** TCP ports the container receives: the valid listed ones, none under "All". */
function effectivePorts(p: ProfileView): string[] {
  if (p._portsMode === "all") return [];
  return listTexts(p.ports).filter((x) => /^\d{1,5}$/.test(x) && Number(x) >= 1 && Number(x) <= 65535);
}

/** Listed destinations, read as the server does: IPv4 in saved form, IPv4 resolvers; requested ports none of which is valid close the profile. */
function readList(p: ProfileView): { ips: string[]; domains: string[]; dns: string[] } {
  const closed = p._portsMode !== "all" && listTexts(p.ports).length > 0 && effectivePorts(p).length === 0;
  return {
    ips: closed
      ? []
      : [...new Set(listTexts(p.ips).map(canonicalIpv4))].filter((x): x is string => x !== null),
    domains: closed ? [] : listTexts(p.domains).map((d) => d.toLowerCase().replace(/\.+$/, "")),
    dns: listTexts(p.dns).filter((x) => IPV4.test(x)),
  };
}

/** Addresses read for a domain: a list (empty if the name is not found), `null` with no answer in time, `undefined` if it has no reading yet. */
function addressesOf(ctx: ViewContext, domain: string): readonly string[] | null | undefined {
  return Object.hasOwn(ctx.domains, domain) ? ctx.domains[domain] : undefined;
}

/** Profile domains without an address right now (not found, or no answer in time). */
export function domainsWithoutAddress(p: ProfileView, ctx: ViewContext): string[] {
  if (p.mode !== "allowlist_ip") return [];
  return readList(p).domains.filter((d) => {
    const ips = addressesOf(ctx, d);
    return ips === null || (ips !== undefined && ips.length === 0);
  });
}

/** Resolvers the container of an allowlist receives (`--dns`): the profile's, otherwise the fallback resolver. */
export function containerResolvers(p: ProfileView): string[] {
  if (p.mode !== "allowlist_ip") return [];
  const dns = readList(p).dns;
  return dns.length ? dns : [FALLBACK_DNS];
}

/** Names pinned in the container's /etc/hosts (`--add-host`): the first address read for each domain. */
export function pinnedHosts(p: ProfileView, ctx: ViewContext): string[] {
  if (p.mode !== "allowlist_ip") return [];
  return readList(p).domains.flatMap((d) => {
    const ips = addressesOf(ctx, d);
    return ips?.length ? [`${d}:${ips[0]}`] : [];
  });
}

/** Ranges refused by the ticked protections, and the protections refusing each; "host" without a machine address: `null`, or only its broadcasts with `withoutMachine`. */
function originRanges(
  protections: readonly ProtectionKey[],
  machine: MachineView | null,
  withoutMachine = false,
): Map<string, ProtectionKey[]> | null {
  const ranges = new Map<string, ProtectionKey[]>();
  const note = (range: string, protection: ProtectionKey): void => {
    const l = ranges.get(range) ?? [];
    if (!l.includes(protection)) l.push(protection);
    ranges.set(range, l);
  };
  for (const [key] of PROTECTIONS) {
    if (!protections.includes(key)) continue;
    if (key === "metadata") for (const x of METADATA_RANGES) note(x, key);
    else if (key === "lan") for (const x of LOCAL_RANGES) note(x, key);
    else {
      const reading = machine?.addresses.length ? machine : null;
      if (reading === null && !withoutMachine) return null;
      for (const ip of reading === null ? [] : [...reading.addresses, ...reading.broadcasts])
        note(`${ip}/32`, key);
      for (const x of HOST_BROADCASTS) note(x, key);
    }
  }
  return ranges;
}

/** IPv4 networks refused by the protections, sorted without duplicates (`refusedRanges`); `null` if the "host" protection has no machine address. */
export function refusedRanges(
  protections: readonly ProtectionKey[],
  machine: MachineView | null,
): string[] | null {
  const ranges = originRanges(protections, machine);
  return ranges === null ? null : [...ranges.keys()].sort(byDottedCode);
}

/** Rules a profile's sandbox would receive if created now: the iptables-restore input and the ip6tables calls of the start script. */
export function appliedRules(p: ProfileView, ctx: ViewContext): RulesView {
  return buildRules(p, ctx, false);
}

/** `appliedRules`; with `withoutMachine`, the "host" protection without a reading keeps only its broadcasts (the chain the view evaluates). */
function buildRules(p: ProfileView, ctx: ViewContext, withoutMachine: boolean): RulesView {
  const allowlist = p.mode === "allowlist_ip";
  if (!allowlist && p.mode !== "bridge") return { kind: "no-network" };
  const protections = viewProtections(p);
  if (!allowlist && protections.length === 0) return { kind: "no-filter" };
  const ipv4 = [...HEADER_IPV4];
  const causes: Record<string, Cause> = {};
  const put = (row: string, cause: Cause | null): void => {
    ipv4.push(row);
    if (cause !== null) causes[row] = cause;
  };
  const unread: string[] = [];
  if (allowlist) {
    const read = readList(p);
    for (const ip of read.dns) {
      put(`-A OUTPUT -d ${ip} -p udp --dport 53 -j ACCEPT`, "resolver");
      put(`-A OUTPUT -d ${ip} -p tcp --dport 53 -j ACCEPT`, "resolver");
    }
    const ports = effectivePorts(p);
    const packets: string[] = [];
    for (let i = 0; i < ports.length; i += PORTS_PER_RULE)
      packets.push(ports.slice(i, i + PORTS_PER_RULE).join(","));
    const allowed = new Map<string, Cause>(read.ips.map((ip) => [ip, "list"]));
    for (const domain of read.domains) {
      const ips = addressesOf(ctx, domain);
      if (ips === undefined) unread.push(domain);
      else for (const ip of ips ?? []) if (!allowed.has(ip)) allowed.set(ip, `domain:${domain}`);
    }
    for (const [ip, cause] of allowed) {
      if (!packets.length) put(`-A OUTPUT -d ${ip} -j ACCEPT`, cause);
      for (const q of packets) put(`-A OUTPUT -d ${ip} -p tcp -m multiport --dports ${q} -j ACCEPT`, cause);
    }
    put(`-A OUTPUT ${REJECT_IPV4}`, null);
  } else {
    const origins = originRanges(protections, ctx.machine, withoutMachine);
    if (origins === null) return { kind: "unknown-machine" };
    for (const n of [...origins.keys()].sort(byDottedCode))
      put(`-A OUTPUT -d ${n} ${REJECT_IPV4}`, protectionsCause(origins.get(n) ?? []));
    put("-A OUTPUT -j ACCEPT", null);
  }
  ipv4.push("COMMIT");
  return { kind: "rules", ipv4, ipv6: [...IPV6], unread, causes };
}

// ── Evaluator of the OUTPUT chain ──────────────────────────────────────────

interface Range {
  base: number;
  size: number;
}
/** A rule that judges a new connection: destination (`null`: all), protocol and ports (`null`: all), target, origin (`""`: final rule). */
interface RuleRead {
  range: Range | null;
  dest: string;
  ports: string | null;
  accepts: boolean;
  cause: Cause;
}
interface Chain {
  rules: RuleRead[];
  policyAccepts: boolean;
}
/** Judgement of a range: the rule deciding it (or the policy), what passes on some ports before it, and the sub-ranges opened or refused before it. */
interface Issue {
  accepts: boolean;
  cause: Cause;
  dest: string;
  passes: RuleRead[];
  opened: RuleRead[];
  closed: RuleRead[];
}

const RULE_RE =
  /^-A OUTPUT(?: -d (\S+))?(?: -p (tcp|udp)(?: --dport (\d+)| -m multiport --dports (\S+)))? -j (ACCEPT|REJECT)\b/;

/** Range of an IPv4 address or network; `null` otherwise. */
function rangeOf(text: string): Range | null {
  const c = canonicalIpv4(text);
  if (c === null) return null;
  const [address = "", n = "32"] = c.split("/");
  return { base: address.split(".").reduce((v, o) => v * 256 + Number(o), 0), size: 2 ** (32 - Number(n)) };
}

const contains = (a: Range, b: Range): boolean => b.base >= a.base && b.base + b.size <= a.base + a.size;

/** Rules that judge a new connection (loopback and established connections set aside), in order, and the policy. */
function readChain(r: Extract<RulesView, { kind: "rules" }>): Chain {
  const rules: RuleRead[] = [];
  for (const row of r.ipv4) {
    const m = RULE_RE.exec(row);
    if (!m) continue;
    const [, dest, proto, port, ports, target] = m;
    const range = dest === undefined ? null : rangeOf(dest);
    if (dest !== undefined && range === null) continue;
    rules.push({
      range,
      dest: withoutMask(dest ?? ""),
      ports:
        proto === undefined ? null : `${proto.toUpperCase()} ${(port ?? ports ?? "").split(",").join(", ")}`,
      accepts: target === "ACCEPT",
      cause: r.causes[row] ?? "",
    });
  }
  return { rules, policyAccepts: !r.ipv4.includes(":OUTPUT DROP [0:0]") };
}

/** First rule without port restriction covering the range, else the policy; with `subRanges`, the narrower rules met before also count. */
function evaluate(u: Range, c: Chain, subRanges: boolean): Issue {
  const seen: Pick<Issue, "passes" | "opened" | "closed"> = { passes: [], opened: [], closed: [] };
  for (const r of c.rules) {
    if (r.range === null || contains(r.range, u)) {
      if (r.ports === null) return { ...seen, accepts: r.accepts, cause: r.cause, dest: r.dest };
      if (r.accepts) seen.passes.push(r);
    } else if (subRanges && contains(u, r.range)) (r.accepts ? seen.opened : seen.closed).push(r);
  }
  return { ...seen, accepts: c.policyAccepts, cause: "", dest: "" };
}

/** Protocols and ports that pass, grouped by protocol ("UDP 53, TCP 53"). */
function merge(rules: readonly RuleRead[]): string {
  const byProto = new Map<string, string[]>();
  for (const r of rules) {
    const [proto = "", ...rest] = (r.ports ?? "").split(" ");
    byProto.set(proto, [...(byProto.get(proto) ?? []), ...rest.join(" ").split(", ")]);
  }
  return [...byProto].map(([proto, ports]) => `${proto} ${[...new Set(ports)].join(", ")}`).join(", ");
}

/** Chain the view evaluates: the profile's; without a machine reading, the "host" protection keeps only its broadcasts (the "Host machine" row says so). */
function chainOf(p: ProfileView, ctx: ViewContext): Chain {
  const r = buildRules(p, ctx, true);
  return r.kind === "rules" ? readChain(r) : { rules: [], policyAccepts: r.kind === "no-filter" };
}

/** Verdict of a range in the chain: everything passes, some ports pass (and which), nothing passes. */
function judge(text: string, c: Chain): { verdict: Verdict; ports: Shown } {
  const u = rangeOf(text);
  const i = u === null ? null : evaluate(u, c, false);
  if (i?.accepts) return { verdict: "ok", ports: ALL_PORTS };
  return i?.passes.length ? { verdict: "partiel", ports: merge(i.passes) } : { verdict: "refus", ports: "" };
}

/** Verdict of an address or network for a profile's sandbox, drawn from the rules set: allowed, partial (ports that pass) or refused. */
export function judgeAddress(
  p: ProfileView,
  ctx: ViewContext,
  target: string,
): { verdict: Verdict; ports: Shown } {
  return judge(target, chainOf(p, ctx));
}

/** Texts of the sentences that agree with the name of a category (masculine, feminine, feminine plural). */
const AGREEMENT = {
  "": {
    reachable: "admin:network.detail.reachable",
    allowedBy: "admin:network.detail.allowed_by",
    refusedBy: "admin:network.detail.refused_by",
    reachableExcept: "admin:network.detail.reachable_except",
    refusedByNames: "admin:network.detail.refused_by_names",
  },
  e: {
    reachable: "admin:network.detail.reachable",
    allowedBy: "admin:network.detail.allowed_by_f",
    refusedBy: "admin:network.detail.refused_by_f",
    reachableExcept: "admin:network.detail.reachable_except",
    refusedByNames: "admin:network.detail.refused_by_names_f",
  },
  es: {
    reachable: "admin:network.detail.reachable_plural",
    allowedBy: "admin:network.detail.allowed_by_fp",
    refusedBy: "admin:network.detail.refused_by_fp",
    reachableExcept: "admin:network.detail.reachable_except_plural",
    refusedByNames: "admin:network.detail.refused_by_names_fp",
  },
} as const satisfies Record<"" | "e" | "es", Record<string, TextKey>>;

/** Category of destinations judged by representative ranges; `agreement`: ending of the participles agreeing with its name. */
interface Category {
  key: string;
  name: Shown;
  icon: string;
  units: readonly string[];
  subRanges: boolean;
  agreement: "" | "e" | "es";
  /** Texts of a fully open access, and a fully refused one, by the final rule. */
  open: Message;
  closed: Message;
  protection: ProtectionKey | null;
  sensitive: boolean;
}

/** Row of a category: each range judged by the chain, then the overall verdict, what passes and what is refused, with their cause. */
function categoryRow(cat: Category, c: Chain): ViewRow {
  const passing = new Map<Cause, Map<string, RuleRead[] | null>>();
  const refusals = new Map<Cause, string[]>();
  let portsRemain = true;
  const openRow = (cause: Cause, dest: string, r: RuleRead | null): void => {
    const m = passing.get(cause) ?? new Map<string, RuleRead[] | null>();
    const already = m.get(dest);
    m.set(dest, r === null || r.ports === null || already === null ? null : [...(already ?? []), r]);
    passing.set(cause, m);
  };
  const refused = (cause: Cause, item: string): void => {
    const l = refusals.get(cause) ?? [];
    if (!l.includes(item)) l.push(item);
    refusals.set(cause, l);
  };
  for (const text of cat.units) {
    const u = rangeOf(text);
    if (u === null) continue;
    const name = withoutMask(text);
    const i = evaluate(u, c, cat.subRanges);
    if (i.accepts) {
      openRow(i.cause, i.dest || name, null);
      for (const f of i.closed) refused(f.cause, f.dest);
      continue;
    }
    for (const r of [...i.passes, ...i.opened]) openRow(r.cause, r.dest, r);
    if (i.cause === "" && !i.passes.length) portsRemain = false;
    refused(i.cause, name);
  }
  const verdict: Verdict = passing.size === 0 ? "refus" : refusals.size === 0 ? "ok" : "partiel";
  const agree = AGREEMENT[cat.agreement];
  const items = (m: Map<string, RuleRead[] | null>): string =>
    [...m].map(([dest, rules]) => (rules === null ? dest : `${dest} (${merge(rules)})`)).join(", ");
  const openedBy = ([cause, m]: [Cause, Map<string, RuleRead[] | null>]): Message =>
    message("admin:network.detail.open_line", {
      head:
        cause === ""
          ? message(agree.reachable)
          : cause === "resolver"
            ? causeText(cause)
            : message(agree.allowedBy, { cause: causeText(cause) }),
      items: items(m),
    });
  const refusedBy = ([cause, l]: [Cause, string[]]): Message =>
    cause === ""
      ? portsRemain
        ? message("admin:network.detail.other_refused")
        : message("admin:network.detail.rest_outside")
      : message(agree.refusedBy, { cause: causeText(cause), items: l.join(", ") });
  const separator = message("admin:network.detail.separator");
  const refusedCount = [...refusals.values()].reduce((sum, l) => sum + l.length, 0);
  const passedCount = [...passing.values()].reduce((sum, m) => sum + m.size, 0);
  let detail: Shown;
  if (verdict === "ok")
    detail =
      passing.size === 1 && passing.has("") ? cat.open : { list: [...passing].map(openedBy), separator };
  else if (verdict === "refus")
    detail = refusals.size === 1 && refusals.has("") ? cat.closed : refusalDetail(cat, refusals);
  else if (passing.size === 1 && passing.has("") && !refusals.has("") && refusedCount < passedCount)
    detail = message(agree.reachableExcept, {
      except: {
        list: [...refusals].map(([cause, l]) =>
          message("admin:network.detail.refusal_item", { items: l.join(", "), cause: causeText(cause) }),
        ),
        separator: ", ",
      },
    });
  else detail = { list: [...[...passing].map(openedBy), ...[...refusals].map(refusedBy)], separator };
  return {
    key: cat.key,
    name: cat.name,
    verdict,
    detail,
    icon: cat.icon,
    ports: verdict === "ok" ? ALL_PORTS : "",
    risk: cat.sensitive && verdict !== "refus",
  };
}

/** Full refusal by protections: the category's if it covers everything, else all those involved; "Host machine" counts its addresses. */
function refusalDetail(cat: Category, refusals: ReadonlyMap<Cause, string[]>): Shown {
  const causes = [...refusals.keys()];
  const own = cat.protection;
  const names =
    own !== null && causes.every((c) => causeProtections(c).includes(own))
      ? [own]
      : PROTECTIONS.map(([key]) => key).filter((key) =>
          causes.some((c) => causeProtections(c).includes(key)),
        );
  const namesList: MessageList = { list: names.map(protectionName) };
  if (cat.key !== "host") return message(AGREEMENT[cat.agreement].refusedByNames, { names: namesList });
  const broadcast = names.includes("host") ? message("admin:network.detail.broadcast_too") : "";
  return message("admin:network.detail.host_addresses", {
    count: cat.units.length,
    names: namesList,
    broadcast,
  });
}

/** Destinations seen from a profile's sandbox: verdicts drawn from the rules set (allowed, partial, refused), domains without an address (inactive), host relay. */
export function viewDestinations(p: ProfileView, ctx: ViewContext): ViewRow[] {
  const rows: ViewRow[] = [];
  const add = (l: Omit<ViewRow, "ports" | "risk"> & Partial<ViewRow>): void =>
    void rows.push({ ports: "", risk: false, ...l });
  const allowlist = p.mode === "allowlist_ip";
  if (allowlist || p.mode === "bridge") {
    const c = chainOf(p, ctx);
    if (allowlist) listRows(p, ctx, c, add);
    const reading = ctx.machine?.addresses ?? [];
    const cat = (
      key: string,
      name: Shown,
      icon: string,
      units: readonly string[],
      agreement: Category["agreement"],
      open: Message,
      protection: ProtectionKey | null,
    ): Category => ({
      key,
      name,
      icon,
      units,
      subRanges: key !== "internet",
      agreement,
      open,
      closed: message(key === "internet" ? "admin:network.closed.internet" : "admin:network.closed.other"),
      protection,
      sensitive: key !== "internet",
    });
    const internet = cat(
      "internet",
      message(allowlist ? "admin:network.names.rest_of_internet" : "admin:network.names.internet"),
      "ph-globe-hemisphere-west",
      ["0.0.0.0/0"],
      "",
      message("admin:network.open.internet"),
      null,
    );
    const metadata = cat(
      "metadata",
      protectionName("metadata"),
      "ph-cloud",
      METADATA_RANGES,
      "es",
      message("admin:network.open.metadata"),
      "metadata",
    );
    const lan = cat(
      "lan",
      protectionName("lan"),
      "ph-house-line",
      LOCAL_RANGES,
      "",
      message("admin:network.open.lan"),
      "lan",
    );
    const host = cat(
      "host",
      protectionName("host"),
      "ph-desktop-tower",
      reading,
      "e",
      message("admin:network.open.host"),
      "host",
    );
    for (const x of allowlist ? [internet, lan, host, metadata] : [internet, metadata, lan, host])
      rows.push(x === host && reading.length === 0 ? hostRowNoReading(p, ctx, x) : categoryRow(x, c));
  } else
    add({
      key: "all",
      name: message("admin:network.names.all"),
      verdict: "refus",
      detail: message("admin:network.detail.no_interface"),
      icon: "ph-prohibit",
    });
  add({
    key: "sandboxes",
    name: message("admin:network.names.sandboxes"),
    verdict: "refus",
    detail:
      allowlist || p.mode === "bridge"
        ? message("admin:network.detail.sandboxes_cut_by", { network: SANDBOX_NETWORK })
        : message("admin:network.detail.sandboxes_cut"),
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
  const browser = allowlist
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

/** Rows specific to an allowlist: listed addresses and networks, domains, resolvers; a listed entry is allowed on the ports that pass. */
function listRows(
  p: ProfileView,
  ctx: ViewContext,
  c: Chain,
  add: (l: Omit<ViewRow, "ports" | "risk"> & Partial<ViewRow>) => void,
): void {
  const read = readList(p);
  const entry = (ip: string): { verdict: Verdict; ports: Shown } => {
    const j = judge(ip, c);
    return { verdict: j.verdict === "refus" ? "refus" : "ok", ports: j.ports };
  };
  for (const ip of read.ips)
    add({
      key: `ip:${ip}`,
      name: ip,
      ...entry(ip),
      detail: message(
        ip.includes("/") ? "admin:network.list.network_allowed" : "admin:network.list.address_allowed",
      ),
      icon: "ph-hard-drives",
    });
  const ports = effectivePorts(p);
  const plannedPorts: Shown = ports.length ? `TCP ${ports.join(", ")}` : ALL_PORTS;
  const waiting: Readonly<Record<ServerState, Message>> = {
    pending: message("admin:network.list.resolving"),
    failed: message("admin:network.list.resolution_unavailable"),
    loaded: message("admin:network.list.recorded_on_save"),
  };
  for (const domain of new Set(read.domains)) {
    const addresses = addressesOf(ctx, domain);
    const row = { key: `dom:${domain}`, name: domain, icon: "ph-globe" };
    if (addresses === undefined)
      add({ ...row, verdict: "ok", ports: plannedPorts, detail: waiting[ctx.state] });
    else if (addresses === null)
      add({ ...row, verdict: "inactif", detail: message("admin:network.list.dns_timeout") });
    else if (addresses.length === 0)
      add({ ...row, verdict: "inactif", detail: message("admin:network.list.not_found") });
    else {
      const [firstAddress = "", ...others] = addresses;
      const also = others.length
        ? message("admin:network.list.also", { count: others.length, others: others.join(", ") })
        : "";
      add({
        ...row,
        ...entry(firstAddress),
        detail: message("admin:network.list.pinned", { first: firstAddress, also }),
      });
    }
  }
  for (const ip of new Set(read.dns))
    add({
      key: `dns:${ip}`,
      name: ip,
      ...entry(ip),
      detail: causeText("resolver"),
      icon: "ph-signpost",
    });
  if (!read.dns.length)
    add({
      key: "names",
      name: message("admin:network.names.other_names"),
      verdict: "refus",
      detail: message("admin:network.list.no_resolver"),
      icon: "ph-signpost",
    });
}

/** "Host machine" without a recorded address: refused if its protection is ticked (the sandbox would not start without a reading); otherwise the final rule, reading reported missing. */
function hostRowNoReading(p: ProfileView, ctx: ViewContext, cat: Category): ViewRow {
  const state = message(
    ctx.state === "pending"
      ? "admin:network.host.reading"
      : ctx.machine === null
        ? "admin:network.host.unavailable"
        : "admin:network.host.none",
  );
  const row = { key: cat.key, name: cat.name, icon: cat.icon };
  if (viewProtections(p).includes("host"))
    return {
      ...row,
      verdict: "refus",
      detail:
        ctx.state === "loaded" && ctx.machine !== null
          ? message("admin:network.host.would_not_start", { state })
          : state,
      ports: "",
      risk: false,
    };
  if (p.mode === "allowlist_ip")
    return {
      ...row,
      verdict: "refus",
      detail: message("admin:network.host.outside_list", { state }),
      ports: "",
      risk: false,
    };
  return {
    ...row,
    verdict: "ok",
    detail: message("admin:network.host.open_with_state", { open: cat.open, state }),
    ports: ALL_PORTS,
    risk: true,
  };
}

/** "Profile sandbox" box of the graph: sudo and network interface. */
export function sourceView(p: ProfileView, ctx: ViewContext): { sudo: Message; network: Message } {
  const noNetwork = p.mode !== "allowlist_ip" && p.mode !== "bridge";
  return {
    sudo: message(
      isHardenedProfile(p, ctx.sudo) ? "admin:network.source.no_sudo" : "admin:network.source.sudo",
    ),
    network: noNetwork
      ? message("admin:network.source.no_interface")
      : message("admin:network.source.network", { network: SANDBOX_NETWORK }),
  };
}
