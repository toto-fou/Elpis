// SPDX-License-Identifier: MIT
/** packages/browser/src/url-session.ts — current address of a browser session, asked to the service of its sandbox (a network call, hence outside the `./shared` entry). */
import { UTF8 } from "@elpis/common";

import { serviceRequest } from "./mode";
import type { BrowserService } from "./mode";
import { pwOwner } from "./session";
import { parseSnapshot } from "./service-reply-schema";

/** Current address of a session, asked to the service of the account `owner` (2 s); `null` when the service does not give it. */
export async function currentSessionUrl(
  service: BrowserService,
  owner: string,
  sessionId: string,
): Promise<string | null> {
  const qs = new URLSearchParams({ session_id: sessionId, owner: pwOwner(owner) });
  const r = await serviceRequest(service, `/url?${qs}`, { delaiMs: 2000 });
  if (r.statut !== 200) return null;
  const snapshot = parseSnapshot(JSON.parse(UTF8.strictNoBom.decode(r.corps)));
  return snapshot?.fields.url || null;
}
