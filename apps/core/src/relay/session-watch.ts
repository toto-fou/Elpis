// SPDX-License-Identifier: MIT
/** apps/core/src/relay/session-watch.ts — the session behind a long answer (a chat turn, an image job) checked again while it runs. */
import { metaSession, revaliderFlux } from "@elpis/auth";
import type { DependancesAuth } from "@elpis/auth";
import { estErreurAnnulation, warnThrottled } from "@elpis/common";
import type { FastifyRequest } from "fastify";

import { guardRevalidation } from "../events/revalidation-guard";

export const SESSION_CHECK_MS = 60_000;

/** Without `auth` (routes mounted alone), nothing is checked. */
export interface SessionWatch {
  readonly auth?: DependancesAuth;
  readonly revalidationMs?: number;
}

/** Checks the session again every `revalidationMs`; session lost → `onLost` once; a passing failure is tolerated by `guardRevalidation`; returns what stops the timer. */
export function watchSession(
  { auth, revalidationMs }: SessionWatch,
  uid: number,
  req: FastifyRequest,
  onLost: () => Promise<void> | void,
  label = "[chat]",
): () => void {
  if (!auth) return () => undefined;
  const loginTs = req.session.get("_login_ts");
  const sid = req.session.get("_sid");
  const meta = metaSession(req.session);
  const stillValid = guardRevalidation(() => revaliderFlux(auth, uid, loginTs, sid, meta), label);
  let checking = false;
  let over = false;
  const timer = setInterval(() => {
    if (checking || over) return;
    checking = true;
    void (async () => {
      try {
        if (await stillValid()) return;
      } finally {
        checking = false;
      }
      over = true;
      clearInterval(timer);
      try {
        await onLost();
      } catch (e) {
        if (!estErreurAnnulation(e)) warnThrottled(`${label} session loss handler`, e);
      }
    })();
  }, revalidationMs ?? SESSION_CHECK_MS);
  timer.unref();
  return () => {
    over = true;
    clearInterval(timer);
  };
}
