// SPDX-License-Identifier: MIT
/** apps/toolhost/src/terminal/control-frame-schema.ts — the control frames the terminal page sends on its WebSocket (MESSAGE: a frame that does not read is ignored, with a trace) and the size a resize asks for, read the same way by the HTTP route. */
import { readOne } from "@elpis/common";
import { schemaCorpsTailleTerminal } from "@elpis/contracts";
import { z } from "zod";

const controlFrameSchema = z.discriminatedUnion("op", [
  schemaCorpsTailleTerminal.extend({ op: z.literal("resize") }),
  z.object({ op: z.literal("ping") }),
]);
export type ControlFrame = z.output<typeof controlFrameSchema>;

/** A decoded JSON object as a control frame, the verb in `op` or, when `op` is absent, `null` or empty, in `type` (an older name the server keeps); `null`, traced, for a frame the server does not know. */
export function parseControlFrame(decoded: Record<string, unknown>): ControlFrame | null {
  const op = decoded["op"] ?? "";
  return readOne(
    controlFrameSchema,
    op === "" ? { ...decoded, op: decoded["type"] } : decoded,
    "[PTY-WS] control frame",
  );
}

/** Rows and columns asked for, at least 1 each (24 × 80 when absent). */
export function lireTaille(data: z.output<typeof schemaCorpsTailleTerminal>): [number, number] {
  return [Math.max(1, data.rows ?? 24), Math.max(1, data.cols ?? 80)];
}
