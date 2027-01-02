// SPDX-License-Identifier: MIT
/** apps/core/src/context/branchements.ts — context ports set at start-up: the account's network profile, AX memory of the sites, account and session index of the compressor. */
import { getUser, readUserSettings } from "@elpis/auth";
import { chargerConfigBac, profilParId } from "@elpis/sandbox/shared";
import { estDict } from "@elpis/common";
import type { Base, Executeur } from "@elpis/db";
import {
  detectSessionUrl,
  detectSitesFromText,
  normalizeUrl,
  renderSiteContextual,
} from "@elpis/browser/shared";
import type { LireUrlSession } from "@elpis/browser/shared";

import { accountRules, networkProfileId } from "../accounts/rights";
import { callHost } from "../sandbox";
import { sessionIndexMessages } from "../memory/sessions";
import { recordTurnUsage, usageScope } from "../observability/usage-contexte";
import { sandboxHostFor } from "../relay/hotes";
import { installerMemoireAx, installerPortCompresseur, installerProfilReseau } from "./ports";
import type { PortCompresseur, PortMemoireAx, PortProfilReseau } from "./ports";

/** Network profile of an account's sandbox; an unknown account or profile is isolated. */
export function profilReseauDuProcess(base: Executeur): PortProfilReseau {
  return {
    async profilReseau(username) {
      const uid = Number((await getUser(base, username))?.id ?? 0);
      if (uid === 0) return profilParId(chargerConfigBac(), "isolated");
      const { network_profile_id: chosen } = await readUserSettings(base, uid);
      return profilParId(chargerConfigBac(), networkProfileId(await accountRules(base, uid), chosen));
    },
  };
}

/** Session URL reader: the tool host of account `owner` reads it from its sandbox's service (2 s); `null` without an account, without a host or on refusal. */
function urlDeSessionParHote(base: Executeur, owner: string): LireUrlSession {
  return async (sessionId) => {
    const ligne = await getUser(base, owner);
    if (ligne === undefined) return null;
    const uid = Number(ligne.id);
    const hote = await sandboxHostFor(uid, false);
    if (hote === null) return null;
    const r = await callHost(hote, uid, owner, "POST", "/api/internal/browser/session-url", {
      json: { session_id: sessionId },
      timeoutS: 3,
    });
    const u = estDict(r) ? r["url"] : null;
    return typeof u === "string" && u ? u : null;
  };
}

function memoireAxDuProcess(base: Executeur): PortMemoireAx {
  return {
    detectSitesFromText,
    detectSessionUrl: (messages, owner) =>
      detectSessionUrl(messages, owner, urlDeSessionParHote(base, owner)),
    normalizeUrl,
    renderSiteContextual: (site, o) =>
      renderSiteContextual(base, site, {
        currentPath: o.currentPath,
        iteration: o.iteration,
        owner: o.owner,
      }),
  };
}

/** Compressor of the process; the dedicated endpoint records its turn in the usage registry under the source "compression". */
export function compresseurDuProcess(base: Base): PortCompresseur {
  return {
    async userIdParNom(username) {
      const ligne = await getUser(base, username);
      return ligne === undefined ? null : Number(ligne.id);
    },
    sessionIndexMessages: (rows) => sessionIndexMessages(base, rows),
    recordTurnUsage: (usage, o) =>
      void usageScope("compression", {}, () =>
        recordTurnUsage(base, {
          usage,
          model: o.model,
          path: o.path,
          durationMs: o.durationMs,
          iterations: o.iterations,
        }),
      ),
  };
}

export function brancherContexte(base: Base): void {
  installerProfilReseau(profilReseauDuProcess(base));
  installerMemoireAx(memoireAxDuProcess(base));
  installerPortCompresseur(compresseurDuProcess(base));
}
