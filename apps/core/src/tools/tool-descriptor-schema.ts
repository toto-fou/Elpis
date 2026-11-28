// SPDX-License-Identifier: MIT
/** apps/core/src/tools/tool-descriptor-schema.ts — a tool descriptor as an MCP server lists it (RELAYED: servers can be third-party): the fields that make a tool, read item by item. */
import { estDict, warnThrottled } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { z } from "zod";

/**
 * What the code reads of an SDK `Tool`. A descriptor that does not read is not a tool.
 * The other fields are read by the narrow readers below: JSON Schemas stay opaque (walked where they are
 * used), `_meta`, `annotations` and the FastMCP spellings (`meta`, `tags`, `input_schema`, which recorded
 * vectors pin) are narrowed there and never fail the descriptor.
 */
export const toolDescriptorSchema = z.looseObject({
  name: z.string().min(1),
  title: z.string().nullish(),
  description: z.string().nullish(),
  inputSchema: z.unknown().optional(),
  input_schema: z.unknown().optional(),
  outputSchema: z.unknown().optional(),
  annotations: z.unknown().optional(),
  _meta: z.unknown().optional(),
  meta: z.unknown().optional(),
  tags: z.unknown().optional(),
});
export type ToolDescriptor = z.output<typeof toolDescriptorSchema>;

/** The descriptors of one server that read, in order; each other one is skipped with one throttled warning naming the server and the position (never its content). */
export function readToolDescriptors(raw: Iterable<unknown>, server: string): ToolDescriptor[] {
  const out: ToolDescriptor[] = [];
  let position = 0;
  for (const item of raw) {
    const r = toolDescriptorSchema.safeParse(item);
    if (r.success) out.push(r.data);
    else
      warnThrottled(
        `[tools] tool descriptor of '${server}' skipped (position ${position})`,
        new Error(`unreadable at ${r.error.issues[0]?.path.join(".") || "(root)"}`),
      );
    position++;
  }
  return out;
}

/** `_meta` of a descriptor (`meta` is the spelling of FastMCP's own tool objects); null when it is no object. */
export function toolMeta(tool: ToolDescriptor): Dict | null {
  const meta = tool.meta ?? tool._meta;
  return estDict(meta) ? meta : null;
}

/** `annotations` of a descriptor; null when it is no object. */
export function toolAnnotationsOf(tool: ToolDescriptor): Dict | null {
  return estDict(tool.annotations) ? tool.annotations : null;
}
