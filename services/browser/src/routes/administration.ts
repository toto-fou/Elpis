// SPDX-License-Identifier: MIT
/** services/browser/src/routes/administration.ts — /sessions, /cleanup, /cleanup_children: sessions of an owner and their cleaning. */
import type { Application, Request, Response } from "express";

import type { ServiceContext } from "../contexte.ts";
import {
  groupOccupancy,
  ownerFromRequest,
  sessionsToClean,
  sessionSummary,
  oldChildSessions,
} from "../session_util.ts";
import { MAX_SESSIONS_PER_GROUP, MAX_SESSIONS_PER_OWNER, SESSION_TTL_MS, closeSession } from "../sessions.ts";

/** Query of /sessions. */
interface QuerySessions {
  owner?: string;
}

/** Body of /cleanup. */
interface CorpsNettoyage {
  owner?: string;
}

/** Body of /cleanup_children. */
interface CorpsNettoyageEnfants {
  older_than_ms?: number;
}

export function registerAdminRoutes(app: Application, ctx: ServiceContext) {
  const { sessions } = ctx;
  app.get("/sessions", (req: Request<unknown, QuerySessions>, res: Response) => {
    const now = Date.now();
    const owner = ownerFromRequest(req);
    const list = [];
    for (const [sid, s] of sessions) {
      // Only the sessions of the owner (none without an owner).
      if (!owner || s.owner !== owner) continue;
      list.push({
        session_id: sid,
        owner,
        ...sessionSummary(s, now, 120),
        ttl_remaining_sec: Math.max(0, Math.round((SESSION_TTL_MS - (now - s.lastActivity)) / 1000)),
        ...(s.isolated ? { isolated: true } : {}),
        ...(s.tls ? { secret: true } : {}),
      });
    }
    // Caps: per owner, per group (the account and its sub-agents), and what this owner can still open.
    const groupe = owner ? groupOccupancy(sessions, owner) : { account: 0, children: 0 };
    const effectif = Math.max(0, Math.min(MAX_SESSIONS_PER_OWNER, MAX_SESSIONS_PER_GROUP - groupe.children));
    res.json({
      count: list.length,
      max_per_owner: MAX_SESSIONS_PER_OWNER,
      max_per_group: MAX_SESSIONS_PER_GROUP,
      effective_max: effectif,
      ttl_min: SESSION_TTL_MS / 60000,
      sessions: list,
      limits_note: `You can keep ${effectif} session(s) at once (${MAX_SESSIONS_PER_OWNER} per owner, ${MAX_SESSIONS_PER_GROUP} for the account and its sub-agents). At the limit, start closes your oldest idle session (an isolated one first) and says so; a busy session or one opened for a secret is never closed.`,
    });
  });

  app.post("/cleanup", async (req: Request<CorpsNettoyage>, res: Response): Promise<Response | void> => {
    // Closes the sessions of the calling owner and those of the sub-agents of its group (never those of another account).
    const owner = ownerFromRequest(req);
    if (!owner) return res.status(400).json({ error: "owner required." });
    const siennes = sessionsToClean(sessions, owner);
    await Promise.all(siennes.map((sid) => closeSession(ctx, sid, "force_cleanup")));
    res.json({ cleaned: siennes.length });
  });

  // Sessions of the sub-agents open for more than `older_than_ms`, never the account's own; without an owner: the core at its start (those of the runs of the former process).
  app.post(
    "/cleanup_children",
    async (req: Request<CorpsNettoyageEnfants>, res: Response): Promise<Response | void> => {
      const ageMinMs = req.body?.older_than_ms;
      if (typeof ageMinMs !== "number" || !(ageMinMs >= 0))
        return res.status(400).json({ error: "older_than_ms requis (ms, >= 0)." });
      const sids = oldChildSessions(sessions, ageMinMs);
      await Promise.all(sids.map((sid) => closeSession(ctx, sid, "orphan_children")));
      res.json({ cleaned: sids.length });
    },
  );
}
