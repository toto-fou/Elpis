// SPDX-License-Identifier: MIT
/** services/browser/src/service_auth.ts — call token of the service, given by the tool host at its launch: required on every call. */
import { createHash, timingSafeEqual } from "node:crypto";

import type { RequestHandler } from "express";

const digest = (text: string): Buffer => createHash("sha256").update(text).digest();

/** Refuses (401) a call without the token; set before every route, static files included. */
export function tokenGuard(token: string): RequestHandler {
  const expected = digest(`Bearer ${token}`);
  return (req, res, next) => {
    if (timingSafeEqual(digest(req.get("authorization") ?? ""), expected)) return next();
    return res
      .status(401)
      .json({ error: "Unauthorized: missing or invalid browser service token", code: "unauthorized" });
  };
}
