// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/events.ts — decodes one NDJSON stream value into a `StreamEvent` validated by `@elpis/contracts`. */
import { isStreamEventType, schemaEvenementFlux } from "@elpis/contracts";
import type { EvenementFlux, StreamEventType } from "@elpis/contracts";

// Field and status values are the stream contract (kept as is).
export type Decoded =
  | { readonly status: "valide"; readonly ev: EvenementFlux }
  | { readonly status: "hors_contrat"; readonly type: StreamEventType; readonly reason: string }
  | { readonly status: "inconnu"; readonly type: string }
  | { readonly status: "invalide"; readonly reason: string };

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

const DELTA_KEYS = new Set(["type", "text", "n", "_s"]);

/** Text delta matching the strict schema (`text` string, `n` and `_s` optional integers, no other key): the most frequent stream shape, checked without Zod. */
function isPlainDelta(raw: Record<string, unknown>): boolean {
  if (typeof raw["text"] !== "string") return false;
  for (const key in raw) {
    if (!DELTA_KEYS.has(key)) return false;
    if ((key === "n" || key === "_s") && !Number.isSafeInteger(raw[key])) return false;
  }
  return true;
}

/** Known type but payload off-schema: "hors_contrat" (reported, never typed); unknown type or non-object value: refused. */
export function decodeEvent(raw: unknown): Decoded {
  if (!isObject(raw)) return { status: "invalide", reason: "value is not an object" };
  const type = raw["type"];
  if (typeof type !== "string") return { status: "invalide", reason: "type field missing" };
  if (!isStreamEventType(type)) return { status: "inconnu", type };
  if ((type === "content_token" || type === "thinking_token") && isPlainDelta(raw))
    return { status: "valide", ev: raw as EvenementFlux };
  const r = schemaEvenementFlux.safeParse(raw);
  if (r.success) return { status: "valide", ev: r.data };
  const first = r.error.issues[0];
  const reason = first ? `${first.path.join(".") || "(root)"}: ${first.message}` : "schema";
  return { status: "hors_contrat", type, reason };
}
