// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/auth/sso.ts — SSO sign-in: the methods offered, the start of the flow, the error return and the proof of ownership. */
import {
  CODES_ERREUR_CONNEXION,
  schemaHoteNonCanonique,
  schemaMethodeConnexionSso,
  schemaReponseDepartOidc,
  schemaReponsePreuveLien,
  schemaReponsePreuveLienReussie,
} from "@elpis/contracts";
import type { CodeErreurConnexion, CorpsDepartOidc, MethodeConnexionSso } from "@elpis/contracts";
import { ref } from "vue";
import { z } from "zod";

import { keepReturnAddress } from "../../platform/address";
import type { HttpClient } from "../../platform/http/client";
import type { ApiResult } from "../../platform/http/result";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { log } from "../../platform/log";

/** Access to the current address and to navigation, replaceable in tests. */
export interface SsoEnv {
  origin(): string;
  path(): string;
  search(): string;
  navigate(url: string): void;
  replaceUrl(url: string): void;
}

export const browserEnv: SsoEnv = {
  origin: () => window.location.origin,
  path: () => window.location.pathname,
  search: () => window.location.search,
  navigate: (url) => window.location.assign(url),
  replaceUrl: (url) => window.history.replaceState(window.history.state, "", url),
};

const AUTHORIZATION_MESSAGE = "auth:sso.errors.not_authorized";
const FAILED_MESSAGE = "auth:sso.errors.failed";
const PROOF_EXPIRED_MESSAGE = "auth:sso.errors.proof_expired";
const PROOF_STALE_MESSAGE = "auth:sso.errors.proof_stale";
const RATE_LIMIT_MESSAGE = "auth:sso.errors.rate_limited";
const UNAVAILABLE_MESSAGE = "auth:sso.errors.service_unavailable";

/** Text shown for each code of the closed list. */
const LOGIN_ERROR_MESSAGES = {
  denied: "auth:sso.errors.denied",
  expired: "auth:sso.errors.timeout",
  not_in_group: AUTHORIZATION_MESSAGE,
  groups_unknown: AUTHORIZATION_MESSAGE,
  conflict: AUTHORIZATION_MESSAGE,
  suspended: AUTHORIZATION_MESSAGE,
  mfa_required: "auth:sso.errors.mfa_required",
  unavailable: "auth:sso.errors.unavailable",
  failed: FAILED_MESSAGE,
} as const satisfies Record<CodeErreurConnexion, TextKey>;

/** Safe address for a navigation: https only. */
export function httpsUrl(value: unknown): string | null {
  if (typeof value !== "string" || !value.startsWith("https://")) return null;
  try {
    return new URL(value).protocol === "https:" ? value : null;
  } catch (err) {
    if (!(err instanceof TypeError)) throw err;
    return null;
  }
}

/** Where to go after a sign-in, as the server returns it: a local path (never `//` nor `\`) or an https address, otherwise home. */
function safeNext(value: unknown): string {
  if (typeof value !== "string") return "/";
  if (value.startsWith("/") && !value.startsWith("//") && !value.includes("\\")) return value;
  return httpsUrl(value) ?? "/";
}

/** Bare https origin (no path) coming from the server, otherwise `null`. */
function httpsOrigin(value: unknown): string | null {
  const address = httpsUrl(value);
  if (address === null) return null;
  const u = new URL(address);
  return u.origin === "null" ? null : u.origin;
}

/** Continuation of an OAuth authorization flow read from the query string, or an empty string (never an open redirect). */
export function validOAuthNext(search: string): string {
  let next: string;
  try {
    next = new URLSearchParams(search).get("oauth_next") || "";
  } catch (err) {
    if (!(err instanceof TypeError)) throw err;
    return "";
  }
  return next.startsWith("/oauth/authorize?") && !next.startsWith("//") ? next : "";
}

const methodsSchema = z.array(schemaMethodeConnexionSso);
const REFERENCE = /^[A-Za-z0-9_-]{8}$/u;
const RETURN_PARAMS = ["auth_error", "ref", "auth_link"];

/** Code of the closed list, otherwise `failed`. */
function errorCode(raw: string): CodeErreurConnexion {
  return (CODES_ERREUR_CONNEXION as readonly string[]).includes(raw)
    ? (raw as CodeErreurConnexion)
    : "failed";
}

export interface ReturnError {
  readonly message: string;
  readonly reference: string | null;
}

interface SsoHooks {
  /** Reads the public configuration again (a method turned off meanwhile). */
  reloadConfig(): Promise<unknown>;
  /** True in the admin console (the flow starts with `target: "console"`). */
  fromConsole?(): boolean;
}

export function setupSso(http: HttpClient, hooks: SsoHooks, env: SsoEnv) {
  const loginMethods = ref<MethodeConnexionSso[]>([]);
  const authOrigin = ref("");
  const ssoBusy = ref(false);
  const ssoError = ref("");
  const authReturn = ref<ReturnError | null>(null);
  const proofUsername = ref<string | null>(null);
  const proofPassword = ref("");
  const proofBusy = ref(false);
  const proofError = ref("");

  /** Keeps the methods and canonical origin the public configuration returns (invalid values ignored). */
  function applyConfig(data: { login_methods?: unknown; auth_origin?: unknown }): void {
    const m = methodsSchema.safeParse(data.login_methods);
    loginMethods.value = m.success ? m.data : [];
    authOrigin.value = loginMethods.value.length > 0 ? (httpsOrigin(data.auth_origin) ?? "") : "";
  }

  async function start(id: string): Promise<void> {
    const inConsole = hooks.fromConsole?.() === true;
    const body: CorpsDepartOidc = { target: inConsole ? "console" : "app" };
    const next = inConsole ? "" : validOAuthNext(env.search());
    if (next !== "") body.oauth_next = next;
    const r: ApiResult<{ url: string }> = await http.request(
      `/api/auth/oidc/${encodeURIComponent(id)}/start`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
      { schema: schemaReponseDepartOidc, ignore401: true },
    );
    if (r.type === "ok") {
      const url = httpsUrl(r.value.url);
      if (url === null) ssoError.value = t(FAILED_MESSAGE);
      else {
        if (!inConsole) keepReturnAddress(env.path());
        env.navigate(url);
        return;
      }
    } else if (r.type === "conflict") {
      const h = schemaHoteNonCanonique.safeParse(r.error.raw);
      const target = h.success ? httpsOrigin(h.data.canonical) : null;
      if (target === null) ssoError.value = t(FAILED_MESSAGE);
      else {
        env.navigate(target + env.path() + env.search());
        return;
      }
    } else if (r.type === "rejected" && r.status === 429) ssoError.value = t(RATE_LIMIT_MESSAGE);
    else if (r.type === "rejected" && r.status === 404) {
      ssoError.value = t(FAILED_MESSAGE);
      await hooks.reloadConfig();
    } else if (r.type === "server" && r.status === 503) ssoError.value = t(UNAVAILABLE_MESSAGE);
    else if (r.type === "network") ssoError.value = t("auth:errors.offline");
    else if (r.type !== "aborted" && r.type !== "stale") ssoError.value = t(FAILED_MESSAGE);
    ssoBusy.value = false;
  }

  /** Current address (port, path, parameters kept) moved onto the canonical host name. */
  function urlOnHost(host: string): string {
    const u = new URL(env.origin() + env.path() + env.search());
    u.hostname = host;
    return u.toString();
  }

  /** Click on a method: the canonical host first, then the flow starts; one flow at a time. */
  async function startSso(id: string): Promise<void> {
    if (ssoBusy.value) return;
    ssoBusy.value = true;
    ssoError.value = "";
    try {
      const canonicalHost = authOrigin.value === "" ? "" : new URL(authOrigin.value).hostname;
      if (canonicalHost !== "" && new URL(env.origin()).hostname !== canonicalHost) {
        const target = httpsUrl(urlOnHost(canonicalHost));
        if (target === null) {
          ssoError.value = t(FAILED_MESSAGE);
          ssoBusy.value = false;
          return;
        }
        env.navigate(target);
        return;
      }
      await start(id);
    } catch (err) {
      log.warn("[auth] SSO start failed", err);
      ssoError.value = t(FAILED_MESSAGE);
      ssoBusy.value = false;
    }
  }

  function cleanUrl(): void {
    const p = new URLSearchParams(env.search());
    if (!RETURN_PARAMS.some((c) => p.has(c))) return;
    for (const c of RETURN_PARAMS) p.delete(c);
    const rest = p.toString();
    try {
      env.replaceUrl(env.path() + (rest === "" ? "" : "?" + rest));
    } catch (err) {
      log.debug("[auth] history unavailable", err);
    }
  }

  async function readReturn(): Promise<void> {
    const p = new URLSearchParams(env.search());
    const rawError = p.get("auth_error");
    const link = p.get("auth_link") === "1";
    if (rawError !== null) {
      const reference = p.get("ref");
      authReturn.value = {
        message: t(LOGIN_ERROR_MESSAGES[errorCode(rawError)]),
        reference: reference !== null && REFERENCE.test(reference) ? reference : null,
      };
    }
    cleanUrl();
    if (!link) return;
    const r = await http.request(
      "/api/auth/oidc/link-proof",
      {},
      { schema: schemaReponsePreuveLien, ignore401: true },
    );
    if (r.type === "ok" && r.value.pending && r.value.username !== null)
      proofUsername.value = r.value.username;
    else if (r.type === "ok") {
      authReturn.value = { message: t(PROOF_EXPIRED_MESSAGE), reference: null };
    } else if (r.type === "network" || r.type === "server" || r.type === "invalid") {
      authReturn.value = { message: t(FAILED_MESSAGE), reference: null };
    }
  }

  /** Once the public configuration is known: without an external method, the return parameters are ignored and removed from the URL. */
  async function handleReturn(): Promise<void> {
    if (loginMethods.value.length === 0) cleanUrl();
    else await readReturn();
  }

  function cancelProof(): void {
    proofUsername.value = null;
    proofPassword.value = "";
    proofError.value = "";
  }

  /** Sends the password to the proof route only, then clears it from the field whatever the answer. */
  async function submitProof(): Promise<void> {
    if (proofBusy.value || proofPassword.value === "") return;
    proofBusy.value = true;
    proofError.value = "";
    let r: ApiResult<{ ok: true; next: string }>;
    try {
      r = await http.request(
        "/api/auth/oidc/link-proof",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ password: proofPassword.value }),
        },
        { schema: schemaReponsePreuveLienReussie, ignore401: true },
      );
    } finally {
      proofPassword.value = "";
    }
    try {
      if (r.type === "ok") {
        cancelProof();
        env.navigate(safeNext(r.value.next));
        return;
      } else if (r.type === "rejected" && r.status === 401)
        proofError.value = t("auth:sso.errors.wrong_password");
      else if (r.type === "conflict") {
        cancelProof();
        authReturn.value = { message: t(PROOF_STALE_MESSAGE), reference: null };
      } else if (r.type === "rejected" && r.status === 429) proofError.value = t(RATE_LIMIT_MESSAGE);
      else if (r.type === "network") proofError.value = t("auth:errors.offline");
      else if (r.type !== "aborted" && r.type !== "stale") proofError.value = t(FAILED_MESSAGE);
    } finally {
      proofBusy.value = false;
    }
  }

  return {
    loginMethods,
    authOrigin,
    ssoBusy,
    ssoError,
    authReturn,
    proofUsername,
    proofPassword,
    proofBusy,
    proofError,
    applyConfig,
    startSso,
    readReturn,
    handleReturn,
    cancelProof,
    submitProof,
  };
}
