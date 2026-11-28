// SPDX-License-Identifier: MIT
/** apps/core/src/relay/hotes.ts — hôtes d'outils déclarés dans mcp.json (`sandboxHosts`/`toolHosts`, `placement`) et hôte d'un compte. */
import {
  hostname,
  urlsplit,
  ErreurPython,
  journalDe,
  warnThrottled,
  lire,
  texteOu,
  trimEndChars,
} from "@elpis/common";
import type { Dict } from "@elpis/common";
import { declaredHosts, manifestPath, oublierManifeste, stripMcpPath, substitute } from "@elpis/mcp";
import type { HostDescriptor, Placement } from "@elpis/mcp";

import { hostForUser, placementOf } from "./placement";

export { manifestPath, stripMcpPath, substitute as substituer };

export interface SandboxHost {
  readonly id: string;
  readonly url: string;
  readonly token: string;
  readonly relay: boolean;
}

export interface HotesDeclares {
  readonly hotes: ReadonlyMap<string, HostDescriptor>;
  readonly placement: Placement;
  /** Hosts declared as objects that the manifest could not read: nothing may be sent to them, nor to another host in their place. */
  readonly unreadable: ReadonlySet<string>;
  /** Host keys in declaration order, readable or not. */
  readonly order: readonly string[];
  /** The placement block is present but unreadable: no host is chosen implicitly. */
  readonly placementBlocked: boolean;
}

const AUCUN: HotesDeclares = {
  hotes: new Map(),
  placement: {},
  unreadable: new Set(),
  order: [],
  placementBlocked: false,
};

/** The manifest's hosts as `@elpis/mcp` reads them (environment overrides included); an unreadable manifest declares no host and is logged. */
export function lireHotes(): HotesDeclares {
  try {
    const d = declaredHosts();
    return {
      hotes: d.hosts,
      placement: d.placement,
      unreadable: d.unreadable,
      order: d.order,
      placementBlocked: d.placementBlocked,
    };
  } catch (e) {
    journalDe("relay").error(
      `[relay] hosts manifest unreadable (${e instanceof Error ? e.name : "non-error"})`,
    );
    return AUCUN;
  }
}

/** Oublie le manifeste en cache (relecture forcée). */
export function oublierHotes(): void {
  oublierManifeste();
}

/** `_is_loopback` : hôte vide, `localhost`, `127.0.0.1` ou `::1`. */
export function isLoopback(url: string): boolean {
  let hote: string;
  try {
    hote = (hostname(urlsplit(url)) ?? "").toLowerCase();
  } catch (e) {
    if (e instanceof RangeError || e instanceof ErreurPython) return false;
    throw e;
  }
  return hote === "127.0.0.1" || hote === "localhost" || hote === "::1" || hote === "";
}

/** `host_from_spec` : `relay` explicite, sinon actif hors loopback ; `null` sans URL. */
export function hostFromSpec(id: string, spec: Dict): SandboxHost | null {
  const url = texteOu(lire(spec, "url"), "").trim();
  if (!url) return null;
  const relay = lire(spec, "relay");
  return {
    id,
    url: trimEndChars(url, "/"),
    token: texteOu(lire(spec, "token"), ""),
    relay: typeof relay === "boolean" ? relay : !isLoopback(url),
  };
}

/** `sandbox_host_for` : hôte du placement, `by_user` par la table (affectation enregistrée au premier passage, sauf `affecter` faux), sinon le premier déclaré. */
export async function sandboxHostFor(uid: number | null, affecter = true): Promise<SandboxHost | null> {
  let declares: HotesDeclares;
  try {
    declares = lireHotes();
  } catch (e) {
    warnThrottled("[relay] hosts manifest invalid", e);
    return null;
  }
  const { hotes, placement } = declares;
  if (hotes.size === 0) return null;
  if (declares.placementBlocked) {
    journalDe("relay").error("[relay] placement unreadable, no host returned");
    return null;
  }
  let id = texteOu(lire(placement, "host"), "");
  if (texteOu(lire(placement, "strategy"), "single") === "by_user" && uid) {
    try {
      id = (affecter ? await hostForUser(uid, hotes, id) : await placementOf(uid)) || id;
    } catch (e) {
      journalDe("relay").error(
        `[relay] placement unreadable, no host returned (${e instanceof Error ? e.name : "non-error"})`,
      );
      return null;
    }
  }
  if (declares.unreadable.has(id)) return null;
  if (!id || !hotes.has(id)) {
    id = declares.order[0] ?? "";
    if (declares.unreadable.has(id)) return null;
  }
  return hostFromSpec(id, hotes.get(id) ?? {});
}
