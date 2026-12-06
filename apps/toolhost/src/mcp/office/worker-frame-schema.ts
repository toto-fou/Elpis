// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/office/worker-frame-schema.ts — what the host reads of the frames of its Office worker (a Python process of ours that announces the version of its channel): the kind of each frame and the arguments of each callback it asks for (MESSAGE: what does not read is refused, never repaired). A tool's result and the chart options are relayed as decoded. */
import { readOne } from "@elpis/common";
import { z } from "zod";

const count = z.int().nonnegative();

const workerFrameSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("pret"), version: z.unknown() }),
  z.object({ type: z.literal("resultat"), id: count, valeur: z.unknown() }),
  z.object({ type: z.literal("echec"), id: count, message: z.string() }),
  z.object({ type: z.literal("rappel"), id: count, rid: count, op: z.string(), args: z.unknown() }),
]);
export type WorkerFrame = z.output<typeof workerFrameSchema>;

/** The header of a frame of the worker; `null`, traced, when it is none of the four kinds. */
export function parseWorkerFrame(header: Record<string, unknown>): WorkerFrame | null {
  return readOne(workerFrameSchema, header, "[office] worker frame");
}

const callbackSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("lire"), args: z.object({ chemin: z.string(), max_octets: count }) }),
  z.object({ op: z.literal("lister"), args: z.object({ chemin: z.string() }) }),
  z.object({
    op: z.literal("ecrire"),
    args: z.object({ chemin: z.string(), attendu: z.string().nullable() }),
  }),
  z.object({ op: z.literal("graphique"), args: z.object({ id: z.string() }) }),
  z.object({ op: z.literal("convertir"), args: z.object({ ext: z.string(), fmt: z.string() }) }),
  z.object({ op: z.literal("svg_png"), args: z.object({ svgs: z.array(z.string()) }) }),
  z.object({ op: z.literal("echarts_svg"), args: z.object({ options: z.array(z.unknown()) }) }),
]);
export type Callback = z.output<typeof callbackSchema>;

/** The callbacks the worker may ask for. */
export const CALLBACKS: ReadonlySet<string> = new Set(callbackSchema.options.map((o) => o.shape.op.value));

/** A callback the worker asks for, with its arguments; `null`, traced, when they do not read. */
export function parseCallback(op: string, args: unknown): Callback | null {
  return readOne(callbackSchema, { op, args }, `[office] arguments of the ${op} callback`);
}
