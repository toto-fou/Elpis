// SPDX-License-Identifier: MIT
/** apps/core/src/ops/last-send-schema.ts — the record of the last remote backup send (`.backup_last_send.json`, or `backup.remote.last_send` of an older config.json): each field is read on its own, an unreadable one takes its empty value. */
import { estDict } from "@elpis/common";
import { z } from "zod";

/** Seconds: a finite number, or the float wrapper the JSON decoder gives. */
const seconds = z
  .unknown()
  .optional()
  .transform((v) => {
    const n = typeof v === "object" && v !== null && "valeur" in v ? v.valeur : v;
    return typeof n === "number" && Number.isFinite(n) ? n : 0;
  });
const text = z
  .unknown()
  .optional()
  .transform((v) => (typeof v === "string" ? v : ""));
const outcome = z
  .unknown()
  .optional()
  .transform((v): boolean | null => (typeof v === "boolean" ? v : null));
const flag = z
  .unknown()
  .optional()
  .transform((v) => v === true);

const lastSendSchema = z.object({
  at: seconds,
  ok: outcome,
  ok_at: seconds,
  trigger: text,
  filename: text,
  error: text,
  incomplete: flag,
});

export type LastSend = z.output<typeof lastSendSchema>;

/** The last send held by `raw`; anything that is not an object holds none. Never throws. */
export function readLastSend(raw: unknown): LastSend {
  return lastSendSchema.parse(estDict(raw) ? raw : {});
}
