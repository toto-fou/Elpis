// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/failure.ts — HTTP failure message for the editor: one text per screen, nothing when the session ended or the reply is stale. */
import { failureMessage } from "../../platform/http/result";
import { t } from "../../platform/i18n";
import type { ApiResult } from "../../platform/http/result";

/** A failure message followed by the usual advice: try again, or ask the administrator. */
export const withAdvice = (message: string): string => t("editor:errors.advice", { message });

type Toast = (message: string, type?: string) => void;

interface OptionsSignal {
  readonly detail?: boolean;
  readonly network?: string;
  /** Toast level (error by default). */
  readonly type?: string;
}

/** Error toast for a failed outcome; false when there is nothing to say (session end already announced, stale reply, request aborted). */
export function reportFailure(
  showToast: Toast,
  r: ApiResult<unknown>,
  fallback: string,
  opts: OptionsSignal = {},
): boolean {
  const message = failureMessage(r, fallback, opts);
  if (message === null) return false;
  showToast(message, opts.type ?? "error");
  return true;
}
