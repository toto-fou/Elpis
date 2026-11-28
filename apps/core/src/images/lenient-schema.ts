// SPDX-License-Identifier: MIT
/** apps/core/src/images/lenient-schema.ts — a field that only feeds a display, a log or a bound enforced elsewhere: an unreadable value is read as absent, with one throttled warning that never holds a value. */
import { z } from "zod";

import { warnThrottled } from "@elpis/common";

import { issuePath } from "../llm/providers/schema-parts";

/** Warns (throttled) that `label` is unreadable, naming the path of the issue, never a value. */
export function traceUnreadable(label: string, error?: z.ZodError): void {
  const at = error === undefined ? "" : issuePath(error.issues);
  warnThrottled(`[images] ${label} is unreadable${at ? ` at ${at}` : ""}`, new Error("schema"));
}

/** Absent or `null` is absent; a value `schema` reads is its result; any other value is read as absent (traced). */
export function lenient<S extends z.ZodType>(schema: S, label: string) {
  return z
    .unknown()
    .transform((value): z.output<S> | undefined => {
      if (value === undefined || value === null) return undefined;
      const parsed = schema.safeParse(value);
      if (parsed.success) return parsed.data;
      traceUnreadable(label, parsed.error);
      return undefined;
    })
    .optional();
}
