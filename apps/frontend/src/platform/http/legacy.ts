// SPDX-License-Identifier: MIT
/** apps/frontend/src/platform/http/legacy.ts — `fetchAuth` (Response or `null`) reserved to Studio, a frozen zone (lint: `ZONES_HTTP_LEGACY`), on the TS session; `showToast` and `showSignedOut` serve only it; the display of session ends lives in `features/auth/session-guard.ts`. */
import type { SessionManager } from "../../features/auth/session";
import { t } from "../i18n";
import { noteServerTime } from "../clock";
import type { Fetch } from "./client";
import { isAbortError } from "./client";

type Toast = (message: string, type?: string, options?: { duration?: number }) => void;

interface HttpLegacyDeps {
  readonly session: SessionManager;
  readonly showToast: Toast;
  /** Switches the display to the sign-in card (`user = null`). */
  readonly showSignedOut: () => void;
  /** Session end on a 401 (session guard: closes it, detaches the display). */
  readonly handleSessionExpired: () => void;
  readonly fetch?: Fetch;
}

export interface HttpLegacy {
  fetchAuth(url: string, options?: RequestInit, soft?: boolean): Promise<Response | null>;
}

export function createHttpLegacy(dep: HttpLegacyDeps): HttpLegacy {
  const doFetch: Fetch = dep.fetch ?? ((u, i) => globalThis.fetch(u, i));
  const handleSessionExpired = dep.handleSessionExpired;

  async function fetchAuth(url: string, init: RequestInit = {}, soft = false): Promise<Response | null> {
    const generation = dep.session.generation;
    let res: Response;
    try {
      res = await doFetch(url, { credentials: "same-origin", ...init });
    } catch (e) {
      if (isAbortError(e)) return null;
      if (!soft) dep.showToast(t("common:errors.network"), "error");
      return null;
    }
    noteServerTime(res.headers?.get("date"));
    if (!dep.session.isCurrent(generation)) return null;
    if (res.status === 401) {
      handleSessionExpired();
      return null;
    }
    if (res.status === 403) {
      let detail: unknown = null;
      try {
        const body: unknown = await res.clone().json();
        if (body !== null && typeof body === "object") detail = (body as { detail?: unknown }).detail;
      } catch {
        detail = null;
      }
      if (detail === "must_change_password") {
        dep.session.requirePasswordChange();
        dep.showSignedOut();
        return null;
      }
    }
    return res;
  }

  return { fetchAuth };
}
