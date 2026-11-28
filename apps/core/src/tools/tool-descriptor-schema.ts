// SPDX-License-Identifier: MIT
/** apps/core/src/tools/tool-descriptor-schema.ts — a tool descriptor as an MCP server lists it (RELAYED: servers can be third-party): the fields that make a tool, read item by item. */
import { estDict, warnThrottled } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { z } from "zod";

/** What the code reads of an SDK `Tool`: a name makes a tool; every other field is narrowed by the readers below and never fails the descriptor. */
const toolDescriptorSchema = z.looseObject({
  name: z.string().min(1),
  title: z.unknown().optional(),
  description: z.unknown().optional(),
  inputSchema: z.unknown().optional(),
  outputSchema: z.unknown().optional(),
  annotations: z.unknown().optional(),
  _meta: z.unknown().optional(),
});
export type ToolDescriptor = z.output<typeof toolDescriptorSchema>;

/** The descriptors of one server that read, in order; each other one is skipped, the warning (one per server per minute) names the server and the position, never a descriptor's content. */
export function readToolDescriptors(raw: Iterable<unknown>, server: string): ToolDescriptor[] {
  const out: ToolDescriptor[] = [];
  let position = 0;
  for (const item of raw) {
    const r = toolDescriptorSchema.safeParse(item);
    if (r.success) out.push(r.data);
    else
      warnThrottled(
        `[tools] tool descriptor of '${server}' skipped`,
        new Error(`position ${position}, unreadable at ${r.error.issues[0]?.path.join(".") || "(root)"}`),
      );
    position++;
  }
  return out;
}

/** `_meta` of a descriptor; null when it is no object. */
export function toolMeta(tool: ToolDescriptor): Dict | null {
  return estDict(tool._meta) ? tool._meta : null;
}

/** `annotations` of a descriptor; null when it is no object. */
export function toolAnnotationsOf(tool: ToolDescriptor): Dict | null {
  return estDict(tool.annotations) ? tool.annotations : null;
}

/** A text field of a descriptor (`title`, `description`): null when absent, `null` or not text (traced, without the value). */
export function toolText(tool: ToolDescriptor, field: "title" | "description"): string | null {
  const v = tool[field];
  if (v === undefined || v === null) return null;
  if (typeof v === "string") return v;
  warnThrottled(
    "[tools] a tool descriptor field is not text and is read as absent",
    new Error(`field '${field}'`),
  );
  return null;
}
