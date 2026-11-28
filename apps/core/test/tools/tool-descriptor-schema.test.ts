// SPDX-License-Identifier: MIT
/** apps/core/test/tools/tool-descriptor-schema.test.ts — the descriptors an MCP server lists are read item by item: a descriptor that does not read is skipped with one trace, the others stay, and what is forwarded is the server's own object. */
import "../moteur-environnement";

import { brancherJournal, resetWarnThrottle } from "@elpis/common";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { readToolDescriptors, toolAnnotationsOf, toolMeta } from "../../src/tools/tool-descriptor-schema";
import type { ToolDescriptor } from "../../src/tools/tool-descriptor-schema";

const warn = vi.fn();
brancherJournal(() => ({ debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() }));

afterEach(() => {
  warn.mockClear();
  resetWarnThrottle();
});

describe("reading the descriptors of a server", () => {
  it("accepts what the SDK types as a tool", () => {
    const sdk: Tool = {
      name: "read_file",
      title: "Read",
      description: "d",
      inputSchema: { type: "object", properties: { p: { type: "string" } } },
      annotations: { readOnlyHint: true },
      _meta: { category: "fs" },
    };
    const kept: ToolDescriptor = sdk;
    expect(readToolDescriptors([sdk], "s")).toEqual([kept]);
  });

  it("skips the descriptors that do not read, keeps the others in order, and traces each skip without its content", () => {
    const secret = "sk-secret-value-123456789";
    const list = [
      { name: "a", inputSchema: {} },
      { name: 5, description: secret },
      "text",
      null,
      { name: "", description: secret },
      { name: "b", description: 5 },
      { name: "c", description: null },
      { name: "d", title: secret, annotations: [1] },
    ];
    const read = readToolDescriptors(list, "files");
    expect(read.map((t) => t.name)).toEqual(["a", "c", "d"]);
    const lines = warn.mock.calls.map((c) => String(c[0]));
    expect(lines).toHaveLength(5);
    expect(lines.every((l) => l.includes("'files'") && !l.includes(secret))).toBe(true);
    expect(lines.map((l) => /position (\d+)/u.exec(l)?.[1])).toEqual(["1", "2", "3", "4", "5"]);
  });

  it("forwards the server's own schema object, key for key", () => {
    const schema = JSON.parse('{"type":"object","properties":{"__proto__":{"type":"string"}}}') as object;
    const [tool] = readToolDescriptors([{ name: "x", inputSchema: schema }], "s");
    expect(tool?.inputSchema).toBe(schema);
  });

  it("reads `_meta` and `annotations` only when they are objects", () => {
    const [tool] = readToolDescriptors([{ name: "x", _meta: "text", annotations: [1] }], "s");
    if (tool === undefined) throw new Error("the descriptor does not read");
    expect(toolMeta(tool)).toBeNull();
    expect(toolAnnotationsOf(tool)).toBeNull();
    const [fastmcp] = readToolDescriptors(
      [{ name: "x", meta: {}, _meta: { category: "fs" }, annotations: {} }],
      "s",
    );
    if (fastmcp === undefined) throw new Error("the descriptor does not read");
    expect(toolMeta(fastmcp)).toEqual({});
    expect(toolAnnotationsOf(fastmcp)).toEqual({});
  });

  it("reads 10,000 arbitrary values without throwing or touching them", () => {
    let seed = 20261128;
    const next = (): number => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    const scalars: unknown[] = [
      null,
      undefined,
      true,
      false,
      0,
      1,
      -1.5,
      1e21,
      "",
      "x",
      "fs",
      [],
      {},
      [1, "a"],
      { a: 1 },
    ];
    const pick = (): unknown => scalars[Math.floor(next() * scalars.length)];
    const keys = [
      "name",
      "title",
      "description",
      "inputSchema",
      "input_schema",
      "outputSchema",
      "annotations",
      "_meta",
      "meta",
      "tags",
      "other",
    ];
    for (let i = 0; i < 10_000; i++) {
      const item: Record<string, unknown> = {};
      for (const k of keys) if (next() < 0.6) item[k] = next() < 0.4 && k === "name" ? "tool" : pick();
      const before = JSON.stringify(item);
      const read = readToolDescriptors([item], "s");
      expect(JSON.stringify(item)).toBe(before);
      if (read.length === 1) {
        const [tool] = read;
        expect(typeof tool?.name === "string" && tool.name !== "").toBe(true);
        expect(
          [undefined, null].includes(tool?.description as never) || typeof tool?.description === "string",
        ).toBe(true);
      }
    }
  });
});
