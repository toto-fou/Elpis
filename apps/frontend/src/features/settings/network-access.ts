// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/network-access.ts — what a network profile lets the sandbox reach, read from the profile alone, for Settings › Sandbox. */
import type { ProfilReseau } from "./sandbox";

export interface NetworkAccess {
  /** `none`: nothing goes out; `list`: the listed sites and addresses; `all`: the whole Internet. */
  kind: "none" | "list" | "all";
  sites: string[];
  /** Listed IP addresses, summed up ("2 adresses du réseau interne"); the detail stays in `ips`. */
  addresses: string[];
  ips: string[];
  blocked: string[];
  git: string;
  ports: string[];
}

const PORT_NAMES: Readonly<Record<string, string>> = { "22": "SSH", "80": "HTTP", "443": "HTTPS" };
const PRIVATE_IP = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;
const count = (n: number, one: string, many: string): string => (n === 1 ? one : `${n} ${many}`);

function gitOf(p: ProfilReseau): string {
  if (p.git_access === "accounts") return "les dépôts de vos comptes Git";
  if (p.git_access === "servers") return (p.git_servers ?? []).join(", ") || "aucun dépôt";
  return "tous les dépôts";
}

/** Sites, addresses and ports allowed, what stays blocked, and the Git repositories the relay reaches. */
export function networkAccess(p: ProfilReseau): NetworkAccess {
  const empty = { sites: [], addresses: [], ips: [], ports: [], git: gitOf(p) };
  if (p.mode === "none") return { ...empty, kind: "none", blocked: ["Internet"] };
  if (p.mode === "bridge") {
    const blocked = [p.block_lan && "votre réseau local", p.block_host && "le serveur Elpis"];
    return { ...empty, kind: "all", blocked: blocked.filter((x): x is string => !!x) };
  }
  const ips = p.ips ?? [];
  const internal = ips.filter((x) => PRIVATE_IP.test(x)).length;
  const other = ips.length - internal;
  const addresses = [
    internal && count(internal, "1 adresse du réseau interne", "adresses du réseau interne"),
    other && count(other, "1 autre adresse", "autres adresses"),
  ].filter((x): x is string => !!x);
  const ports = (p.ports ?? []).map((x) => PORT_NAMES[String(x)] ?? `port ${String(x)}`);
  return {
    ...empty,
    kind: "list",
    sites: p.domains ?? [],
    addresses,
    ips,
    blocked: ["tout le reste"],
    ports,
  };
}

/** One line for the profile menu: "Aucun accès à Internet", "9 sites · HTTPS", "Tout Internet, sauf …". */
export function accessSummary(p: ProfilReseau): string {
  const a = networkAccess(p);
  if (a.kind === "none") return "Aucun accès à Internet";
  if (a.kind === "all") return "Tout Internet" + (a.blocked.length ? ", sauf " + a.blocked.join(" et ") : "");
  const parts = [a.sites.length ? count(a.sites.length, "1 site", "sites") : "", ...a.addresses].filter(
    Boolean,
  );
  return (parts.join(", ") || "Aucune destination") + (a.ports.length ? " · " + a.ports.join(", ") : "");
}
