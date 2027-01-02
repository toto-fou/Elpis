// SPDX-License-Identifier: MIT
/** apps/core/src/context/reseau.ts — actual network capability of the account's sandbox, told to the model without the profile name or any address: level, allowed domains and ports, address ranges and resolvers counted, relay refusals, Git relay rule; the text stays stable as long as the applied profile does not change. */
import { protectionsDe } from "@elpis/sandbox/shared";

import type { ProfilEffectif } from "./ports";

type Refus = ReturnType<typeof protectionsDe>[number];

/** Git relay rule: all repositories, chosen servers (none: Git refused), repositories of the account's verified Git accounts. */
type RegleRelaisGit = { acces: "all" } | { acces: "servers"; serveurs: string[] } | { acces: "accounts" };

/** What the groups of the profile list: sites named, address ranges counted, never named. */
interface Destinations {
  domaines: string[];
  adresses: number;
}

/** What the shell and browser of the sandbox reach (nothing, the allowlist, everything but the ticked protections outside the list), Git relay rule; resolvers counted, never named. */
type CapaciteReseau = { git: RegleRelaisGit } & (
  | { niveau: "none" }
  | ({ niveau: "limited"; ports: number[]; dns: number } & Destinations)
  | ({ niveau: "full"; refus: Refus[] } & Destinations)
);

const NOMS_REFUS: Readonly<Record<Refus, string>> = {
  metadata: "cloud metadata",
  lan: "the local network (private addresses)",
  host: "the host machine",
};

/** Profile refusals that the chosen Git servers escape (never the cloud metadata). */
const DISPENSES_GIT: Readonly<Partial<Record<Refus, string>>> = {
  lan: "on the local network",
  host: "on the host machine",
};

/** Refusals specific to the browser relay, at every level that has network. */
const NAVIGATEUR =
  "The browser never reaches the host machine or its container networks, nor local-network hosts outside " +
  "the browser allowlist when the administrator set one.";

function tries(l: readonly unknown[] | undefined): string[] {
  return [...new Set((l ?? []).map(String))].sort();
}

/** What the shell's egress carries. */
const SHELL =
  "the shell has TCP over IPv4 only (no ping, no UDP), and every port looks open: a connection to a closed " +
  "or refused one is accepted, then reset";

/** Capability of the applied profile, that of the host's relays; unknown mode: no network (as when config.json is read), missing field: that of an empty profile. */
export function capaciteReseau(p: ProfilEffectif): CapaciteReseau {
  const coches = {
    mode: p.mode,
    block_metadata: p.block_metadata === true,
    block_lan: p.block_lan === true,
    block_host: p.block_host === true,
  };
  const git: RegleRelaisGit =
    p.git_access === "servers" || p.git_access === "none"
      ? { acces: "servers", serveurs: p.git_access === "none" ? [] : tries(p.git_servers) }
      : p.git_access === "accounts"
        ? { acces: "accounts" }
        : { acces: "all" };
  const listees: Destinations = { domaines: tries(p.domains), adresses: tries(p.ips).length };
  if (p.mode === "allowlist_ip")
    return {
      git,
      niveau: "limited",
      ...listees,
      ports: [...new Set(p.ports ?? [])].sort((a, b) => a - b),
      dns: tries(p.dns).length,
    };
  if (p.mode === "bridge") return { git, niveau: "full", refus: protectionsDe(coches), ...listees };
  return { git, niveau: "none" };
}

const nom = (n: number, un: string, plusieurs: string): string => (n > 1 ? plusieurs : un);

/** Beyond this, the sites are counted: the list is read again at every turn. */
const SITES_NOMMES = 32;

/** Listed sites and address ranges, empty without any. */
function cibles({ domaines, adresses }: Destinations): string {
  const reste = domaines.length - SITES_NOMMES;
  const noms = domaines.slice(0, SITES_NOMMES).join(", ") + (reste > 0 ? ` (and ${reste} more)` : "");
  return [
    domaines.length ? `the ${nom(domaines.length, "domain", "domains")} ${noms}` : "",
    adresses
      ? `${adresses} ${nom(adresses, "address range", "address ranges")} set by the administrator`
      : "",
  ]
    .filter((x) => x !== "")
    .join(" and ");
}

function phraseReseau(c: CapaciteReseau): string {
  if (c.niveau === "none")
    return "none. The shell and the browser reach nothing outside the sandbox (localhost only): every outbound connection fails (expected, not a bug).";
  if (c.niveau === "full") {
    const refus = c.refus.map((r) => NOMS_REFUS[r]);
    if (refus.length === 0)
      return `full. The shell and the browser have open network access; ${SHELL}. ${NAVIGATEUR}`;
    const liste = refus.length > 1 ? `${refus.slice(0, -1).join(", ")} and ${refus.at(-1)!}` : refus[0]!;
    const permises = cibles(c) && `, apart from ${cibles(c)}`;
    return `full. The shell and the browser have open network access, except to ${liste}: a connection there is refused (expected, not a bug)${permises}; ${SHELL}. ${NAVIGATEUR}`;
  }
  const ports = c.ports.length
    ? `on TCP ${nom(c.ports.length, "port", "ports")} ${c.ports.join(", ")}`
    : "on every port";
  const atteint = cibles(c)
    ? `The shell and the browser reach only ${cibles(c)}, ${ports}; ${SHELL}.`
    : "No destination is listed.";
  const dns =
    c.dns && c.adresses
      ? `Other names are looked up by the ${nom(c.dns, "resolver", "resolvers")} set by the administrator.`
      : c.domaines.length
        ? "Only the listed domains resolve."
        : "No name resolves.";
  return `limited. ${atteint} ${dns} A connection to anything else is refused (expected, not a bug). ${NAVIGATEUR}`;
}

function phraseGit(g: RegleRelaisGit): string {
  if (g.acces === "all") return "the relay allows every repository";
  if (g.acces === "accounts")
    return "the relay allows only the repositories covered by the user's own verified Git accounts";
  if (g.serveurs.length === 0) return "the relay refuses every repository (no Git server is allowed)";
  return `the relay allows only ${nom(g.serveurs.length, "this server", "these servers")}: ${g.serveurs.join(", ")}`;
}

/** Refusals of the Git relay on a protected open profile: those of the sandbox network, IPv6 included; the chosen servers escape the local network and host machine refusals, never the metadata one. */
function refusGit(c: CapaciteReseau): string {
  if (c.niveau !== "full" || c.refus.length === 0) return "";
  const g = c.git;
  if (g.acces === "servers" && g.serveurs.length === 0) return "";
  const dispenses = g.acces === "servers" ? c.refus.flatMap((r) => DISPENSES_GIT[r] ?? []) : [];
  const sauf =
    g.acces === "servers" && dispenses.length
      ? `, except that ${nom(g.serveurs.length, "this server", "these servers")} may be ${dispenses.join(" or ")}`
      : "";
  return ` The relay refuses what the sandbox network refuses${sauf}.`;
}

/** Tells whether a tool family is on. */
export type IsOn = (family: string) => boolean;

/** "Network" and "Git" bullets of the `<runtime_context>`, each one only when its family is on. */
export function texteReseau(c: CapaciteReseau, isOn: IsOn = () => true): string {
  const git =
    "  • Git: remote operations of the git_* tools go through the host's Git relay, not the sandbox network; " +
    `${phraseGit(c.git)}.${refusGit(c)}`;
  if (!isOn("shell")) return isOn("git") ? git : "";
  const network = `  • Network: ${phraseReseau(c)}`;
  return isOn("git")
    ? `${network}\n${git} A git command run in the shell has only the sandbox network.`
    : network;
}
