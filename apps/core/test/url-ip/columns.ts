// SPDX-License-Identifier: MIT
/** apps/core/test/url-ip/columns.ts — every caller that reads a URL or an address, as one outcome text per input: access verdicts with a fixed resolver and machine, display and rebuilt texts. */
import { adresseIpOuNul } from "@elpis/common";
import type { AdresseIp, Reseau } from "@elpis/common";
import { analyserMandataires, cleAdresse, cleAdresseExacte, estMandataireDeConfiance } from "@elpis/auth";
import { jugeRelaisBac, normalizeUrl } from "@elpis/browser";
import type { ProfilRelais } from "@elpis/browser";
import { amont } from "@elpis/sandbox/shared";
import { gardeDepot, montrer } from "../../../toolhost/src/files";
import { stripMcpPath } from "@elpis/mcp";
import { adressesEpinglables, ipv4Canonique } from "@elpis/sandbox";
import { blockRemoteUrlReason, cibleNonAmbigue } from "@elpis/security";
import type { HoteMachine } from "@elpis/security";

import { court } from "../../src/admin/vue";
import { cheminDeLUrl, hoteJoint } from "../../src/git/connecteurs";
import { normalizeHost } from "../../src/git/detection";
import { hostIsPrivate } from "../../src/git/fournisseurs";
import { gardeGit } from "../../src/git/garde";
import { retirerIdentifiants } from "../../src/git/http";
import { jugeSortant } from "../../src/identity/sortant";
import { engineOrigin } from "../../src/images/config";
import { parseTarget } from "../../src/ops/transfert";
import { isLoopback } from "../../src/relay/hotes";
import { masquerAdresse, urlSansSecret } from "../../src/tools/mcp/clients";
import { reecrireUrlLocale } from "../../src/web/urls-publiques";

const PUBLIC = "93.184.216.34";

/** Fixed resolver: numeric names as getaddrinfo reads them, a few named answers, the rest public. */
async function resolve(host: string): Promise<string[]> {
  const h = host.toLowerCase();
  if (h.startsWith("nx") || h.includes("nxdomain"))
    throw Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" });
  if (/^[0-9a-fx.]+$/u.test(h) && URL.canParse(`http://${h}/`)) {
    const numeric = new URL(`http://${h}/`).hostname;
    if (/^[0-9.]+$/u.test(numeric)) return [numeric];
  }
  const named: readonly (readonly [string, string[]])[] = [
    ["meta", ["169.254.169.254"]],
    ["priv", ["10.1.2.3"]],
    ["v6loop", ["::1"]],
    ["mixed", [PUBLIC, "127.0.0.1"]],
    ["mapped", ["::ffff:127.0.0.1"]],
    ["nat64", ["64:ff9b::a00:1"]],
    ["corp.lan", ["10.0.0.5"]],
  ];
  for (const [part, addresses] of named) if (h.includes(part)) return addresses;
  return [PUBLIC, "2606:2800:220:1:248:1893:25c8:1946"];
}

function address(s: string): AdresseIp {
  const a = adresseIpOuNul(s);
  if (a === null) throw new Error(`not an address: ${s}`);
  return a;
}

function network(s: string, prefix: number): Reseau {
  const a = address(s);
  const bits = a.version === 4 ? 32n : 128n;
  const mask = ((1n << bits) - 1n) ^ ((1n << (bits - BigInt(prefix))) - 1n);
  return { version: a.version, adresse: a.valeur & mask, masque: mask };
}

/** Machine hosting Elpis: a LAN address, a container bridge, loopback and a ULA; three container networks. */
export const MACHINE: HoteMachine = {
  adresses: ["192.168.1.10", "172.17.0.1", "::1", "fd00:dead::1"].map(address),
  reseaux: [network("172.17.0.0", 16), network("172.18.0.0", 16), network("fd00:dead::", 64)],
  diffusions: ["192.168.1.255"].map(address),
};

/** The input inside an outcome is written U+E000 (inputs of six characters or more), so that outcomes repeat across inputs. */
function encode(value: unknown, input: string): string {
  const s = typeof value === "string" ? value : (JSON.stringify(value) ?? "undefined");
  return input.length >= 6 ? s.replaceAll(input, "\uE000") : s;
}

/** Outcome text of `f(input)`: its value, or `!` with the error code or class and message. */
export async function outcome(input: string, f: (s: string) => unknown): Promise<string> {
  try {
    return encode(await f(input), input);
  } catch (e) {
    const code = e instanceof Error && "code" in e && typeof e.code === "string" ? e.code : null;
    return encode(e instanceof Error ? `!${code ?? e.name}: ${e.message}` : "!non-error", input);
  }
}

/** Authority of `scheme://` as a plain reading finds it, userinfo left out: the host a connector would be registered under. */
function plainAuthority(u: string): string {
  return /^[A-Za-z][A-Za-z0-9+.-]*:\/\/(?:[^@/?#]*@)?([^/?#]*)/u.exec(u)?.[1] ?? "";
}

const ACCOUNT = { user_id: 1, username: "u" };
const SOURCE = {
  gitCredential: () => Promise.resolve(null),
  connectorHosts: () => Promise.resolve(["git.corp.lan", "10.0.0.5:8443"]),
  connectorScopes: () => Promise.resolve([]),
};
const PROTECTED = { local: true, machine: true, metadonnees: true, permis: new Set(["git.corp.lan"]) };
const REQUEST = {
  entete: (n: string) => (n === "host" ? "elpis.example.org:8443" : undefined),
  hoteClient: "10.0.0.7",
  schema: "https",
};

function relayRefusal(u: string): unknown {
  try {
    return amont(u);
  } catch (e) {
    if (e instanceof Error && "code" in e) return `!${String(e.code)}`;
    throw e;
  }
}

/** Callers given a URL. `gardeGit` reads the machine from `reglagesGardeGit`, which the caller sets to `MACHINE`. */
export const URL_COLUMNS: Readonly<Record<string, (u: string) => unknown>> = {
  "security.blockRemoteUrlReason.strict": (u) => blockRemoteUrlReason(u, { resoudre: resolve }),
  "security.blockRemoteUrlReason.critical": (u) =>
    blockRemoteUrlReason(u, {
      allowSchemes: ["http", "https", "git"],
      criticalOnly: true,
      resoudre: resolve,
    }),
  "security.blockRemoteUrlReason.allowHosts": (u) =>
    blockRemoteUrlReason(u, {
      allowHosts: ["git.corp.lan", "10.0.0.5:8443", "LOCALHOST"],
      resoudre: resolve,
    }),
  "security.blockRemoteUrlReason.http": (u) =>
    blockRemoteUrlReason(u, { allowSchemes: ["http"], resoudre: resolve }),
  "security.cibleNonAmbigue": (u) => cibleNonAmbigue(u)?.href ?? null,
  "fichiers.amont": relayRefusal,
  "fichiers.gardeDepot": (u) => gardeDepot(u, ACCOUNT, SOURCE, resolve, () => Promise.resolve(MACHINE)),
  "fichiers.gardeDepot.protected": (u) =>
    gardeDepot(u, ACCOUNT, SOURCE, resolve, () => Promise.resolve(MACHINE), PROTECTED),
  "fichiers.montrer": (u) => montrer(u, "https://git.example.com/"),
  "core.gardeGit": (u) =>
    gardeGit(u, { allowSchemes: ["https", "http", "git"], allowHosts: ["git.corp.lan"], resoudre: resolve }),
  "core.gardeGit.critical": (u) =>
    gardeGit(u, { allowSchemes: ["https"], allowHosts: [], criticalOnly: true, resoudre: resolve }),
  "core.isLoopback": (u) => isLoopback(u),
  "core.engineOrigin": (u) => engineOrigin(u),
  "core.court": (u) => court(u),
  "core.parseTarget": (u) => parseTarget(u),
  "core.urlSansSecret": (u) => urlSansSecret(u),
  "core.masquerAdresse": (u) => masquerAdresse(`failed: ${u} | example.com:443 | 10.0.0.5 | localhost`, u),
  "core.hoteJoint": (u) => hoteJoint(u, plainAuthority(u)),
  "core.cheminDeLUrl": (u) => cheminDeLUrl(u),
  "core.normalizeHost": (u) => normalizeHost(u),
  "core.retirerIdentifiants.to": (u) => retirerIdentifiants("https://example.com/a", u),
  "core.retirerIdentifiants.from": (u) => retirerIdentifiants(u, "https://example.com/b"),
  "core.reecrireUrlLocale": (u) => reecrireUrlLocale(u, REQUEST),
  "mcp.stripMcpPath": (u) => stripMcpPath(u),
  "browser.normalizeUrl": (u) => normalizeUrl(u),
};

const BRIDGE: ProfilRelais = { id: "p1", mode: "bridge", ips: [], domains: [], ports: [] };
const GUARDED: ProfilRelais = {
  ...BRIDGE,
  id: "p2",
  block_metadata: true,
  block_lan: true,
  block_host: true,
};
const LISTED: ProfilRelais = {
  id: "p3",
  mode: "allowlist_ip",
  ips: ["93.184.216.0/24", "10.0.0.5"],
  domains: ["example.com"],
  ports: [],
};

/** Callers given a host or an address, each judge created fresh (they keep a verdict cache). */
export function hostColumns(): Readonly<Record<string, (h: string) => unknown>> {
  const open = jugeRelaisBac(() => BRIDGE, { allowlist: [], hote: MACHINE, resoudre: resolve });
  const closed = jugeRelaisBac(() => GUARDED, {
    allowlist: ["10.0.0.0/8", "*.corp.lan"],
    hote: MACHINE,
    resoudre: resolve,
  });
  const listed = jugeRelaisBac(() => LISTED, { allowlist: [], hote: MACHINE, resoudre: resolve });
  const outbound = jugeSortant(resolve);
  const proxies = analyserMandataires("127.0.0.0/8,::1,10.0.0.0/8,fd00::/8");
  return {
    "browser.jugeRelaisBac.bridge": (h) => open(h, 443),
    "browser.jugeRelaisBac.protected": (h) => closed(h, 443),
    "browser.jugeRelaisBac.allowlist_ip": (h) => listed(h, 443),
    "sandbox.adressesEpinglables": (h) =>
      adressesEpinglables([h], ["10.0.0.0/8", "93.184.216.0/24"], MACHINE).gardees.length,
    "sandbox.ipv4Canonique": (h) => ipv4Canonique(h),
    "auth.cleAdresse": (h) => cleAdresse(h),
    "auth.cleAdresseExacte": (h) => cleAdresseExacte(h),
    "auth.estMandataireDeConfiance": (h) => estMandataireDeConfiance(h, proxies),
    "core.hostIsPrivate": (h) => hostIsPrivate(h),
    "core.jugeSortant": (h) => outbound(h, 443),
  };
}
