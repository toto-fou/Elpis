// SPDX-License-Identifier: MIT
/** apps/core/src/sandbox/host-replies-schema.ts — error reply of a tool host to a call of the core. */
import { z } from "zod";

const hostErrorSchema = z.object({ detail: z.string() });

/** `detail` of an error reply, `null` when it holds none as text. */
export function hostErrorDetail(reply: unknown): string | null {
  const parsed = hostErrorSchema.safeParse(reply);
  return parsed.success ? parsed.data.detail : null;
}
