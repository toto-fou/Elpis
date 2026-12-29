// SPDX-License-Identifier: MIT
/** apps/frontend/src/platform/http/result.ts — `ApiResult<T>`: the typed outcome of a REST call, and the decoding of `{"detail"}` and 422 errors. */
import { schemaErreur422, schemaErreurApi } from "@elpis/contracts";
import type { ValidationIssue } from "@elpis/contracts";

import { t } from "../i18n";
import { log } from "../log";

/** Readable detail of an error: the server's text, or `null` (body not JSON, `detail` not text). */
interface DecodedError {
  readonly detail: string | null;
  readonly raw: unknown;
  readonly validation: readonly ValidationIssue[] | null;
}

export type ApiResult<T> =
  | { readonly type: "ok"; readonly status: number; readonly value: T; readonly headers: Headers }
  | { readonly type: "expired"; readonly status: 401 }
  | {
      readonly type: "forbidden";
      readonly status: 403;
      readonly error: DecodedError;
      readonly mustChangePassword: boolean;
    }
  | { readonly type: "conflict"; readonly status: 409; readonly error: DecodedError }
  | {
      readonly type: "rejected";
      readonly status: number;
      readonly error: DecodedError;
      /** Response headers (`Retry-After` of a 429). */
      readonly headers?: Headers;
    }
  | { readonly type: "server"; readonly status: number; readonly error: DecodedError }
  | { readonly type: "invalid"; readonly status: number; readonly reason: string }
  | { readonly type: "aborted" }
  | { readonly type: "network"; readonly reason: string }
  | { readonly type: "stale" };

/** Adapter for the older callers: the value, or `null` for any other outcome. */
export function valueOrNull<T>(r: ApiResult<T>): T | null {
  return r.type === "ok" ? r.value : null;
}

function validationText(issues: readonly ValidationIssue[]): string {
  return issues
    .map((e) =>
      e.loc.length ? t("common:errors.validation_field", { field: e.loc.join("."), message: e.msg }) : e.msg,
    )
    .join(t("common:errors.validation_join"));
}

/** Decodes the body of an error response: `{"detail": text}`, a 422 validation, or plain text (uncaught 500). */
export function decodeError(text: string, contentType: string | null): DecodedError {
  if (!contentType || !contentType.toLowerCase().includes("json")) {
    return { detail: null, raw: text, validation: null };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    log.debug("[http] error body announced as JSON is not JSON", e);
    return { detail: null, raw: text, validation: null };
  }
  const v422 = schemaErreur422.safeParse(raw);
  if (v422.success) return { detail: validationText(v422.data.detail), raw, validation: v422.data.detail };
  const api = schemaErreurApi.safeParse(raw);
  if (api.success && typeof api.data.detail === "string") {
    return { detail: api.data.detail, raw, validation: null };
  }
  return { detail: null, raw, validation: null };
}

/** Screen text for a failed outcome (toasts of the older callers). */
export function legacyErrorMessage(r: ApiResult<unknown>): string {
  switch (r.type) {
    case "ok":
      return "";
    case "expired":
      return t("common:errors.session_expired");
    case "forbidden":
      return r.error.detail ?? t("common:errors.access_denied");
    case "conflict":
      return r.error.detail ?? t("common:errors.conflict");
    case "rejected":
      return r.error.detail ?? t("common:errors.rejected");
    case "server":
      return t("common:errors.server_problem");
    case "invalid":
      return t("common:errors.unexpected_response");
    case "aborted":
      return t("common:errors.canceled");
    case "network":
      return t("common:errors.network");
    case "stale":
      return "";
  }
}

export interface MessageOptions {
  /** A server refusal gives its `detail` (otherwise the fallback text). */
  readonly detail?: boolean;
  /** Text of a network drop when the screen has its own (otherwise "Network error"). */
  readonly network?: string;
  /** Mutation whose outcome is unknown (server failure, unreadable answer): this text instead of the fallback. */
  readonly unconfirmed?: string;
}

/** Screen text of a failed outcome, or `null` when there is nothing to add (session end or forced password change already shown by the guard, stale answer, aborted request). */
export function failureMessage(
  r: ApiResult<unknown>,
  fallback: string,
  opts: MessageOptions = {},
): string | null {
  switch (r.type) {
    case "ok":
    case "expired":
    case "stale":
    case "aborted":
      return null;
    case "network":
      return opts.network ?? t("common:errors.network");
    case "forbidden":
    case "conflict":
    case "rejected":
      if (r.type === "forbidden" && r.mustChangePassword) return null;
      return (opts.detail ? r.error.detail : null) ?? fallback;
    case "server":
    case "invalid":
      return opts.unconfirmed ?? fallback;
  }
}

/** Error toast of a failed outcome; none when `failureMessage` has nothing to add. */
export function reportFailure(
  showToast: (message: string, type?: string) => void,
  r: ApiResult<unknown>,
  fallback: string,
  opts?: MessageOptions,
): void {
  const message = failureMessage(r, fallback, opts);
  if (message !== null) showToast(message, "error");
}
