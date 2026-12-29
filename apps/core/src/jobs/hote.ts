// SPDX-License-Identifier: MIT
/** apps/core/src/jobs/hote.ts — calls to the tool host of the account (placement `sandboxHostFor`, service token and signed envelope, path of `callHost`): stop of jobs, watch handed over, files attached to deleted chats. */
import { getUsernameById } from "@elpis/auth";
import { estDict } from "@elpis/common";
import type { Dict } from "@elpis/common";
import type { Base } from "@elpis/db";

import { callHost } from "../sandbox";
import { sandboxHostFor } from "../relay/hotes";

const DELAI_ARRET_S = 30;

export type ParArret = "user" | "core";

/** What is asked of the host; throws when it is absent or refuses. */
export interface PortHoteJobs {
  tuer(uid: number, jobIds: readonly string[], par: ParArret, purge: boolean): Promise<Dict[]>;
  /** `POST /api/internal/jobs/watch`: the host (re)starts the watch of the account (idempotent); gives `watching`. */
  veiller(uid: number, jobIds: readonly string[], sinceSeq: number): Promise<boolean>;
  /** Erases the files attached to deleted chats; without a host, there are none. */
  eraseAttachments(uid: number, chatIds: readonly string[]): Promise<void>;
}

export class HoteIndisponible extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HoteIndisponible";
  }
}

/** Host the account is placed on (this machine's included), read without placing it. */
export function hoteJobsParDefaut(base: Base): PortHoteJobs {
  const appeler = async (
    uid: number,
    chemin: string,
    json: Dict,
    tolererSuspension = false,
  ): Promise<unknown> => {
    const hote = await sandboxHostFor(uid, false);
    if (hote === null) throw new HoteIndisponible("no tool host declared");
    const nom = (await getUsernameById(base, uid)) || `user_${uid}`;
    return callHost(hote, uid, nom, "POST", chemin, {
      json,
      timeoutS: DELAI_ARRET_S,
      allowSuspended: tolererSuspension,
    });
  };
  return {
    async tuer(uid, jobIds, par, purge) {
      if (!jobIds.length) return [];
      const r = await appeler(uid, "/api/internal/jobs/kill", { job_ids: [...jobIds], by: par, purge }, true);
      const resultats = estDict(r) && Array.isArray(r["results"]) ? (r["results"] as unknown[]) : [];
      return resultats.filter(estDict);
    },
    async veiller(uid, jobIds, sinceSeq) {
      const r = await appeler(uid, "/api/internal/jobs/watch", { job_ids: [...jobIds], since_seq: sinceSeq });
      return estDict(r) && r["watching"] === true;
    },
    async eraseAttachments(uid, chatIds) {
      if ((await sandboxHostFor(uid, false)) === null) return;
      await appeler(uid, "/api/internal/sandbox/erase-attachments", { chat_ids: [...chatIds] }, true);
    },
  };
}
