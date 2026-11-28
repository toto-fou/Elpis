// SPDX-License-Identifier: MIT
/** apps/core/test/tools/tool-descriptor-schema.test.ts — the descriptors an MCP server lists are read item by item: a descriptor that does not read is skipped with one trace, the others stay, and what is forwarded is the server's own object. */
import "../moteur-environnement";

import { brancherJournal, resetWarnThrottle } from "@elpis/common";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { extractAnnotations, extractPolicy } from "../../src/tools/categories";
import {
  readToolDescriptors,
  toolAnnotationsOf,
  toolMeta,
  toolText,
} from "../../src/tools/tool-descriptor-schema";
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

  it("skips the descriptors with no usable name, keeps the others in order, and traces without content", () => {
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
    expect(read.map((t) => t.name)).toEqual(["a", "b", "c", "d"]);
    const lines = warn.mock.calls.map((c) => String(c[0]));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("'files'");
    expect(lines[0]).toContain("item 1 skipped");
    expect(lines.join("\n")).not.toContain(secret);
  });

  it("reads a title or description that is not text as absent, with one trace that names the field only", () => {
    const marker = "sk-marker-tool-name-987654";
    const [tool] = readToolDescriptors([{ name: marker, description: 5, title: ["x"] }], "s");
    if (tool === undefined) throw new Error("the descriptor does not read");
    expect(toolText(tool, "description")).toBeNull();
    expect(toolText(tool, "title")).toBeNull();
    const lines = warn.mock.calls.map((c) => String(c[0]));
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join("\n")).not.toContain(marker);
    expect(lines.join("\n")).toContain("field 'description'");
  });

  it("traces an unreadable flag without the tool's name or the value", () => {
    const secret = "sk-secret-tool-name-123456";
    const [tool] = readToolDescriptors(
      [
        {
          name: secret,
          annotations: { readOnlyHint: 1 },
          _meta: { policy: { serial: 0, replay_safe: "yes" } },
        },
      ],
      "s",
    );
    if (tool === undefined) throw new Error("the descriptor does not read");
    expect(extractAnnotations(tool)).toEqual({ read_only: false });
    expect(extractPolicy(tool)).toEqual({ serial: true, replay_safe: false });
    const lines = warn.mock.calls.map((c) => String(c[0]));
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join("\n")).not.toContain(secret);
  });

  it("logs a bounded number of lines for 600 bad items over three listings", () => {
    const bad = Array.from({ length: 200 }, (_, i) => ({ name: i }));
    for (let listing = 0; listing < 3; listing++) readToolDescriptors(bad, "files");
    expect(warn.mock.calls.length).toBeLessThanOrEqual(1);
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
    const [spec] = readToolDescriptors([{ name: "x", _meta: { category: "fs" }, annotations: {} }], "s");
    if (spec === undefined) throw new Error("the descriptor does not read");
    expect(toolMeta(spec)).toEqual({ category: "fs" });
    expect(toolAnnotationsOf(spec)).toEqual({});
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
      "outputSchema",
      "annotations",
      "_meta",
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
      }
    }
  });
});
