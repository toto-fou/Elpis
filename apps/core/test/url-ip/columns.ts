// SPDX-License-Identifier: MIT
/** apps/core/test/url-ip/columns.ts — every caller that reads a URL or an address, as one outcome text per input: access verdicts with a fixed resolver and machine, display and rebuilt texts. */
import { analyserMandataires, cleAdresse, cleAdresseExacte, estMandataireDeConfiance } from "@elpis/auth";
import { jugeRelaisBac, normalizeUrl } from "@elpis/browser";
import type { ProfilRelais } from "@elpis/browser";
import { isLocalServer } from "@elpis/common/repo-url";
import { stripMcpPath } from "@elpis/mcp";
import { adressesEpinglables, ipv4Canonique } from "@elpis/sandbox";
import { blockRemoteUrlReason, cibleNonAmbigue } from "@elpis/security";
import { MACHINE, resolve } from "@elpis/security/test";

import { court } from "../../src/admin/vue";
import { gitGuard } from "../../src/git/guard";
import { shouldDropCredentials } from "../../src/git/http";
import { outboundHostJudge } from "../../src/identity/outbound";
import { engineOrigin } from "../../src/images/config";
import { parseTarget } from "../../src/ops/transfert";
import { isLoopback } from "../../src/relay/hotes";
import { maskAddress, urlWithoutSecrets } from "../../src/tools/mcp/clients";
import { reecrireUrlLocale } from "../../src/web/urls-publiques";

/** A character as Python's repr writes it when it is not printable: \xNN, \uNNNN or \UNNNNNNNN. */
function pythonEscape(ch: string): string {
  const code = ch.codePointAt(0) ?? 0;
  if (code < 0x100) return `\\x${code.toString(16).padStart(2, "0")}`;
  if (code < 0x10000) return `\\u${code.toString(16).padStart(4, "0")}`;
  return `\\U${code.toString(16).padStart(8, "0")}`;
}

/** The refusal is in English and quotes its value as JSON ("x", \u0001); the recording holds the former French text with a Python repr ('x', \x01, non-printable characters escaped): only the spelling is swapped back. */
function parseTargetAsRecorded(u: string): unknown {
  try {
    return parseTarget(u);
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
    const swapped = e.message.replace(
      /^unreadable target: "(.*)" \(expected sqlite:\/… or postgres:\/\/…\)$/su,
      (_all, inner: string) =>
        `cible illisible : '${inner.replace(/\\u00([0-9a-f]{2})/gu, "\\x$1").replace(/[\p{C}\p{Z}]/gu, (c) => (c === " " ? c : pythonEscape(c)))}' (attendu sqlite:/… ou postgres://…)`,
    );
    throw new RangeError(swapped, { cause: e });
  }
}

/** Placeholders written in English today, in French in the recording. */
const asRecorded = (s: string): string =>
  s.replaceAll("(unreadable URL)", "(url illisible)").replaceAll("(address hidden)", "(adresse masquée)");

const REQUEST = {
  entete: (n: string) => (n === "host" ? "elpis.example.org:8443" : undefined),
  hoteClient: "10.0.0.7",
  schema: "https",
};

/** Git verdict in the shape the corpus recorded (`motif`, `adresses`). */
async function recordedVerdict(
  v: ReturnType<typeof gitGuard>,
): Promise<{ motif: string | null; adresses: readonly string[] | null }> {
  const { reason, addresses } = await v;
  return { motif: reason, adresses: addresses };
}

/** Callers given a URL. `gitGuard` reads the machine from `gitGuardSettings`, which the caller sets to `MACHINE`. */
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
  "core.gardeGit": (u) =>
    recordedVerdict(
      gitGuard(u, { allowSchemes: ["https", "http", "git"], allowHosts: ["git.corp.lan"], resolve }),
    ),
  "core.gardeGit.critical": (u) =>
    recordedVerdict(gitGuard(u, { allowSchemes: ["https"], allowHosts: [], criticalOnly: true, resolve })),
  "core.isLoopback": (u) => isLoopback(u),
  "core.engineOrigin": (u) => engineOrigin(u),
  "core.court": (u) => court(u),
  "core.parseTarget": (u) => parseTargetAsRecorded(u),
  "core.urlSansSecret": (u) => asRecorded(urlWithoutSecrets(u)),
  "core.masquerAdresse": (u) => maskAddress(`failed: ${u} | example.com:443 | 10.0.0.5 | localhost`, u),
  "core.retirerIdentifiants.to": (u) => shouldDropCredentials("https://example.com/a", u),
  "core.retirerIdentifiants.from": (u) => shouldDropCredentials(u, "https://example.com/b"),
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
  const outbound = outboundHostJudge(resolve);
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
    "common.isLocalServer": (h) => isLocalServer(h),
    "core.jugeSortant": (h) => outbound(h, 443),
  };
}
