// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/message/interruption.ts — "Interrupted: cause" line of a failed reply: cause typed from the error kind, fitting action, copyable technical detail. */

import { t } from "../../../platform/i18n";
import type { TextKey } from "../../../platform/i18n";

type ActionInterruption = "reprendre" | "nouveau" | null;

interface Interruption {
  cause: string;
  action: ActionInterruption;
  /** Text copied by "Copy detail" (message then technical detail). */
  detail: string;
}

interface ErrorMessage {
  errorMessage?: string | null;
  errorDetail?: string | null;
  errorKind?: string | null;
}

const CAUSES: Readonly<Record<string, readonly [TextKey, ActionInterruption]>> = {
  unreachable: ["chat:message.interruption.causes.unreachable", "reprendre"],
  network: ["chat:message.interruption.causes.network", "reprendre"],
  timeout: ["chat:message.interruption.causes.timeout", "reprendre"],
  loading: ["chat:message.interruption.causes.loading", "reprendre"],
  rate_limited: ["chat:message.interruption.causes.busy", "reprendre"],
  busy: ["chat:message.interruption.causes.busy", "reprendre"],
  account_busy: ["chat:message.interruption.causes.account_busy", "reprendre"],
  context_overflow: ["chat:message.interruption.causes.context_overflow", "nouveau"],
  forbidden: ["chat:message.interruption.causes.forbidden", null],
  invalid_request: ["chat:message.interruption.causes.invalid_request", null],
  refused: ["chat:message.interruption.causes.refused", null],
  unknown: ["chat:message.interruption.causes.unknown", "reprendre"],
};

// Error from before the kinds (or from the browser): kind inferred from the message.
function inferredKind(message: string): string {
  if (/failed to fetch|networkerror|réseau|network/i.test(message)) return "network";
  if (/contexte|context/i.test(message)) return "context_overflow";
  return "unknown";
}

/** Cause, action and detail of a failed reply. */
export function interruption(m: ErrorMessage): Interruption {
  const message = (m.errorMessage || "").trim();
  const kind = m.errorKind && CAUSES[m.errorKind] ? m.errorKind : inferredKind(message);
  const [causeKey, action] = CAUSES[kind] ?? ["chat:message.interruption.causes.unknown", "reprendre"];
  const detail = [message, (m.errorDetail || "").trim()].filter(Boolean).join("\n");
  return { cause: t(causeKey), action, detail };
}
