// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/failure.ts — console: failure toast of an action (silent when the session ended or the response is stale) and free-object schema for responses without a contract. */
import { z } from "zod";

import { failureMessage } from "../../platform/http/result";
import type { ApiResult } from "../../platform/http/result";
import type { CtxAdmin } from "./types";
import { t } from "../../platform/i18n";

/** JSON response without contract: an object, then read field by field with a fallback (`objet`, `nombre`, `texte`). */
export const objectSchema = z.record(z.string(), z.unknown());

interface OptionsFailure {
  /** A server refusal gives its `detail` (else the fallback text). */
  readonly detail?: boolean;
  /** Text of a network cut when the screen has its own. */
  readonly network?: string;
  /** Mutation whose outcome is unknown (network, server outage, unreadable response): "not confirmed: check the list". */
  readonly ambigu?: string;
}

/** Toast of a read that fails: the screen's message also stands for a network cut (there is nothing else to say). */
export function reportReadFailure(
  ctx: Pick<CtxAdmin, "showToast">,
  r: ApiResult<unknown>,
  message: string,
): boolean {
  return reportFailure(ctx, r, message, { network: message });
}

/** Failure message of an outcome, or `null` if there is nothing to add. */
export function adminFailureMessage(
  r: ApiResult<unknown>,
  fallback: string,
  opts: OptionsFailure = {},
): string | null {
  if (opts.ambigu !== undefined && r.type === "network" && opts.network === undefined) return opts.ambigu;
  return failureMessage(r, fallback, { ...opts, unconfirmed: opts.ambigu });
}

/** Error toast of a failed outcome; returns `true` if a message was shown. */
export function reportFailure(
  ctx: Pick<CtxAdmin, "showToast">,
  r: ApiResult<unknown>,
  fallback: string,
  opts: OptionsFailure = {},
): boolean {
  const message = adminFailureMessage(r, fallback, opts);
  if (message === null) return false;
  ctx.showToast(message, "error");
  return true;
}

/** Text of a screen zone (a test's error area, a form) for a failed call: the server's detail or the referral to the administrator; `null` when the session guard has said it all (session end, stale answer, abort). */
export function failureText(
  r: ApiResult<unknown>,
  fallback = t("admin:common.failure_ask_admin"),
): string | null {
  return failureMessage(r, fallback, { detail: true });
}
