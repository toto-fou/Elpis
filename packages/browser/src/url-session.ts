// SPDX-License-Identifier: MIT
/** packages/browser/src/url-session.ts — URL courante d'une session Playwright, demandée au service navigateur du bac (appel réseau, hors de l'entrée `./shared`). */
import { pyJsonLoads } from "@elpis/common";

import { requeteService } from "./mode";
import type { ServiceNavigateur } from "./mode";
import { pwOwner } from "./session";
import { parseSnapshot } from "./service-reply-schema";

/** `smart_inspect` léger de la session au service navigateur du bac du compte `owner` (2 s) : son URL courante, `null` si le service ne la donne pas. */
export async function urlCouranteDeSession(
  service: ServiceNavigateur,
  owner: string,
  sessionId: string,
  signal?: AbortSignal,
): Promise<string | null> {
  const qs = new URLSearchParams({
    session_id: sessionId,
    owner: pwOwner(owner),
    skip_screenshot: "true",
    level: "lite",
  });
  const r = await requeteService(service, `/smart_inspect?${qs.toString()}`, {
    delaiMs: 2000,
    ...(signal ? { signal } : {}),
  });
  if (r.statut !== 200) return null;
  const snapshot = parseSnapshot(pyJsonLoads(new TextDecoder("utf-8", { fatal: true }).decode(r.corps)));
  return snapshot?.fields.url || null;
}
