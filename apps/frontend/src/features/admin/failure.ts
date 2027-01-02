// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/failure.ts — console: an action sent to the server, its busy flag and its failure toast (silent when the session ended or the response is stale); free-object schema for responses without a contract. */
import type { Ref } from "vue";
import { z } from "zod";

import { failureMessage } from "../../platform/http/result";
import type { ApiResult } from "../../platform/http/result";
import type { BaseAdmin, BlockId, Saved } from "./state";
import type { CtxAdmin } from "./types";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";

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

/** Error toast of a failed outcome; returns `true` if a message was shown. */
export function reportFailure(
  ctx: Pick<CtxAdmin, "showToast">,
  r: ApiResult<unknown>,
  fallback: string,
  opts: OptionsFailure = {},
): boolean {
  const network = opts.network ?? opts.ambigu;
  const message = failureMessage(r, fallback, { detail: opts.detail, network, unconfirmed: opts.ambigu });
  if (message === null) return false;
  ctx.showToast(message, "error");
  return true;
}

interface SendOptions<T> {
  readonly json?: unknown;
  readonly schema?: z.ZodType<T>;
  /** A server refusal gives its `detail` (else `refusal`). */
  readonly detail?: boolean;
  /** Said when the outcome is unknown (else `refusal`). */
  readonly unconfirmed?: TextKey;
}

/** Sends an action: the accepted answer, or `null` once its failure toast is shown. */
export async function send<T = undefined>(
  { http, ctx }: Pick<BaseAdmin, "http" | "ctx">,
  method: string,
  url: string,
  refusal: TextKey,
  { detail, unconfirmed, ...call }: SendOptions<T> = {},
): Promise<{ readonly value: T } | null> {
  const r = await http.request(url, { method }, call);
  if (r.type === "ok") return r;
  reportFailure(ctx, r, t(refusal), { detail, ambigu: unconfirmed && t(unconfirmed) });
  return null;
}

/** Why an action did not go through, `null` when the session guard has said it all; `unsure`: said when it may have. */
export function actionRefusal(r: ApiResult<unknown>, refusal: TextKey, unsure: TextKey): string | null {
  const unconfirmed = t(unsure);
  return failureMessage(r, t(refusal), { detail: true, network: unconfirmed, unconfirmed });
}
export const saveRefusal = (r: ApiResult<unknown>): string | null =>
  actionRefusal(r, "admin:shell.savebar.not_saved", "admin:shell.savebar.unconfirmed");

interface BlockRequest<T> {
  readonly method?: string;
  readonly url: string;
  readonly json: unknown;
  readonly schema: z.ZodType<T>;
}

/** Sends a whole block. `adopt` takes the reply in; when something was edited while it was awaited (`untouched` false), the edit stays, still to be saved. */
export async function saveBlock<T>(
  { http, links }: Pick<BaseAdmin, "http" | "links">,
  id: BlockId,
  { method = "POST", url, json, schema }: BlockRequest<T>,
  adopt: (reply: T, untouched: boolean) => void,
): Promise<Saved> {
  const sent = links.storeSnapshot(id);
  const r = await http.request(url, { method }, { json, schema });
  if (r.type !== "ok") return { refusal: saveRefusal(r) };
  const untouched = links.storeSnapshot(id) === sent;
  adopt(r.value, untouched);
  return { held: untouched ? links.storeSnapshot(id) : sent };
}

/** Runs `action` with `flag` up; the flag comes down whatever the outcome. */
export async function whileBusy<T>(flag: Ref<boolean>, action: () => Promise<T>): Promise<T> {
  flag.value = true;
  try {
    return await action();
  } finally {
    flag.value = false;
  }
}

/** Text of a screen zone (a test's error area, a form) for a failed call: the server's detail or the referral to the administrator; `null` when the session guard has said it all (session end, stale answer, abort). */
export function failureText(
  r: ApiResult<unknown>,
  fallback = t("admin:common.failure_see_log"),
): string | null {
  return failureMessage(r, fallback, { detail: true });
}
