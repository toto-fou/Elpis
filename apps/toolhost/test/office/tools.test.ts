// SPDX-License-Identifier: MIT
/** apps/toolhost/test/office/tools.test.ts — the Office tools in a sandbox: files found, written and kept, and what is told when a call cannot be done. */
import { OfficePackage } from "@elpis/office";
import { erreurAgent } from "@elpis/sandbox";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { AGENT_OUTDATED } from "../../src/mcp/agent-errors";
import { sha256 } from "../../src/mcp/fs/acces";
import { Space } from "../../src/mcp/space";
import { engine } from "../../src/office/engine/pool";
import { HAS_AGENT, openWorkspace } from "./workspace";
import type { Answer, Workspace } from "./workspace";

const BAR = {
  title: { text: "Revenue" },
  xAxis: { type: "category", data: ["Q1", "Q2"] },
  yAxis: { type: "value" },
  series: [{ type: "bar", name: "2026", data: [11, 15] }],
  _elpis: { kind: "bar" },
};
const MB = 1024 * 1024;

describe.skipIf(!HAS_AGENT)("the Office tools", () => {
  let work: Workspace;
  beforeAll(async () => {
    work = await openWorkspace();
  });
  afterAll(() => work.close());
  afterEach(() => vi.restoreAllMocks());

  const note = (name: string, content = "# Note\n\nFirst words."): Promise<Answer> =>
    work.call("docx_create", { path: name, content, lang: "en" });

  it.each([
    ["docx", { content: "# Plan\n\nFirst words." }, { op: "replace", find: "First", replace: "Last" }],
    ["pptx", { slides: [{ layout: "title", title: "Plan" }] }, { op: "notes", slide: 1, text: "Hello" }],
    [
      "xlsx",
      { sheets: [{ name: "Sales", data: [{ Month: "Jan", Revenue: 12 }] }] },
      { op: "set", cell: "B2", value: 13 },
    ],
  ])("makes, reads and changes a .%s", async (kind, given, op) => {
    const name = `reports/plan.${kind}`;
    const file = { path: `/work/${name}` };
    const made = await work.call(`${kind}_create`, { path: name, ...given });
    const first = sha256(work.read(name));
    expect(made).toMatchObject({
      ok: true,
      summary: `Created /work/${name}`,
      files_changed: [{ ...file, change: "created", old_sha256: null, new_sha256: first }],
    });
    const read = await work.call(`${kind}_read`, { path: name });
    expect(read).toMatchObject({ ok: true, path: `/work/${name}` });
    expect(read["files_changed"]).toBeUndefined();
    const changed = await work.call(`${kind}_edit`, { path: name, ops: [op] });
    const second = sha256(work.read(name));
    expect(changed).toMatchObject({
      ok: true,
      summary: `Saved /work/${name}`,
      files_changed: [{ ...file, change: "modified", old_sha256: first, new_sha256: second }],
    });
    const again = await work.call(`${kind}_create`, { path: name, ...given });
    expect(again).toMatchObject({
      summary: `Replaced /work/${name}`,
      files_changed: [{ old_sha256: second }],
    });
  });

  it("writes a copy when it is asked, and leaves the file as it was", async () => {
    await note("letter.docx");
    const before = work.read("letter.docx");
    const ops = [{ op: "append", content: "More." }];
    const copy = await work.call("docx_edit", { path: "letter.docx", ops, save_as: "copies/letter 2" });
    expect(copy).toMatchObject({
      files_changed: [{ path: "/work/copies/letter 2.docx", change: "created" }],
    });
    expect(copy["fixes"]).toEqual(["'letter 2' saved as 'letter 2.docx'"]);
    expect(work.read("letter.docx").equals(before)).toBe(true);
  });

  it("writes nothing once the call is given up", async () => {
    const stop = new AbortController();
    const run = engine.run.bind(engine);
    vi.spyOn(engine, "run").mockImplementationOnce(async (call, terms) => {
      const made = await run(call, terms);
      stop.abort();
      await vi.waitFor(() => expect(terms.signal.aborted).toBe(true));
      return made;
    });
    const given = { path: "late.docx", content: "Words." };
    await expect(work.call("docx_create", given, "c1", stop.signal)).rejects.toThrow("aborted");
    await note("next.docx");
    expect(work.has("late.docx")).toBe(false);
  });

  it("takes an argument left empty as one that was not given", async () => {
    const empty = { title: null, theme: null, toc: null, page: null, template: "", footer: null };
    const given = await work.call("docx_create", { path: "empty.docx", content: "Words.", ...empty });
    const alone = await work.call("docx_create", { path: "alone.docx", content: "Words." });
    expect(Object.keys(given)).toEqual(Object.keys(alone));
    expect(given["warnings"]).toBeUndefined();
  });

  it("keeps every digit of a whole number a double cannot hold", async () => {
    const data = [{ Account: 12345678901234567890n, Balance: 5 }];
    await work.call("xlsx_create", { path: "accounts.xlsx", sheets: [{ name: "Accounts", data }] });
    const read = await work.call("xlsx_read", { path: "accounts.xlsx" });
    expect(JSON.stringify(read)).toContain("12345678901234567890");
  });

  describe("the path of a file", () => {
    beforeAll(() => note("reports/summary.docx"));

    it.each([
      "/work/reports/summary.docx",
      "~/reports/summary.docx",
      "$HOME/reports/summary.docx",
      "file:///work/reports/summary.docx",
      String.raw`\work\reports\summary.docx`,
      "`reports/summary.docx`",
      '"reports/./summary.docx" ',
      "reports/summary",
    ])("is understood as %s", async (name) => {
      expect(await work.call("docx_read", { path: name })).toMatchObject({
        ok: true,
        path: "/work/reports/summary.docx",
      });
    });

    it.each([
      ["../bob/summary.docx", "bad_path"],
      ["reports/", "bad_path"],
      [" ", "missing_path"],
      ["reports/summary.pptx", "wrong_format"],
      ["reports/data.csv", "wrong_format"],
    ])("is refused as %j: %s", async (name, error) => {
      expect(await work.call("docx_read", { path: name })).toMatchObject({ ok: false, error });
    });

    it("is one Windows takes, with the extension of what the file is", async () => {
      expect(await note("a:b* .md")).toMatchObject({
        files_changed: [{ path: "/work/ab.docx" }],
        fixes: ["'a:b* .md' saved as 'ab.docx'"],
      });
      expect(await note("deck.pptx")).toMatchObject({ ok: false, error: "wrong_format" });
      expect(work.has("deck.pptx")).toBe(false);
    });

    it("is guessed from its folder when no file has it", async () => {
      const refused = await work.call("docx_read", { path: "reports/sumary.docx" });
      expect(refused).toMatchObject({
        error: "not_found",
        message: "file not found: /work/reports/sumary.docx",
      });
      expect(refused["fix"]).toMatch(
        /^did you mean \/work\/reports\/summary\.docx\? \/work\/reports holds: /u,
      );
      const lost = await work.call("docx_read", { path: "report/summary.docx" });
      expect(lost["fix"]).toMatch(/^the folder \/work\/report does not exist; \/work holds: .*reports\//u);
    });
  });

  it("says louder that a call was already refused, in the same conversation only", async () => {
    const send = (chat: string): Promise<Answer> => work.call("docx_read", { path: "nowhere.docx" }, chat);
    expect(await send("one")).toMatchObject({ error: "not_found" });
    expect(await send("one")).toMatchObject({
      error: "repeated_call",
      fix: expect.stringContaining("/work holds"),
    });
    expect(await send("two")).toMatchObject({ error: "not_found" });
  });

  describe("a sandbox that does not answer", () => {
    beforeEach(() => note("there.docx"));
    const read = (): Promise<Answer> => work.call("docx_read", { path: "there.docx" });

    it("is told as such, and the same call may be sent again", async () => {
      vi.spyOn(Space.prototype, "stat").mockRejectedValue(erreurAgent("agent_unavailable"));
      for (const answer of [await read(), await read()])
        expect(answer).toMatchObject({ ok: false, error: "sandbox_unavailable" });
    });

    it("is told as such when it cannot even be opened", async () => {
      vi.spyOn(Space, "forUser").mockRejectedValue(erreurAgent("container_down"));
      expect(await read()).toMatchObject({ error: "sandbox_unavailable" });
    });

    it("is named when it is too old for this server", async () => {
      vi.spyOn(Space.prototype, "stat").mockRejectedValue(erreurAgent("agent_outdated", "stat"));
      expect(await read()).toMatchObject({ error: "sandbox_outdated", fix: AGENT_OUTDATED });
    });

    it("may have written what it did not confirm", async () => {
      vi.spyOn(Space.prototype, "write").mockRejectedValue(erreurAgent("timeout"));
      expect(await note("slow.docx")).toMatchObject({ error: "write_uncertain" });
    });
  });

  describe("the version before", () => {
    it("is not written over when it changed meanwhile", async () => {
      await note("shared.docx");
      const theirs = Buffer.from("changed by someone else");
      const write = vi.spyOn(Space.prototype, "write");
      write.mockImplementationOnce(function (this: Space, ...given) {
        work.put("shared.docx", theirs);
        return this.write(...given);
      });
      const ops = [{ op: "append", content: "Mine." }];
      expect(await work.call("docx_edit", { path: "shared.docx", ops })).toMatchObject({
        error: "concurrent_modification",
      });
      expect(work.read("shared.docx").equals(theirs)).toBe(true);
    });

    it("is kept beside when it is too large for the file history", async () => {
      const large = Buffer.alloc(6 * MB, "large");
      work.put("large.docx", large);
      expect(await note("large.docx")).toMatchObject({
        ok: true,
        warnings: ["the version before, too large for the file history, is kept as /work/large.docx.bak"],
      });
      expect(work.read("large.docx.bak").equals(large)).toBe(true);
    });

    it("stays when its copy cannot be kept", async () => {
      const large = Buffer.alloc(6 * MB, "large");
      work.put("stuck.docx", large);
      work.put("stuck.docx.bak/file.txt", "in the way");
      expect(await note("stuck.docx")).toMatchObject({ ok: false, error: "backup_failed" });
      expect(work.read("stuck.docx").equals(large)).toBe(true);
    });

    it("over 32 MB is not read", async () => {
      work.put("huge.docx", Buffer.alloc(33 * MB));
      expect(await work.call("docx_read", { path: "huge.docx" })).toMatchObject({ error: "too_large" });
    });
  });

  it("keeps a template a template, and makes a plain file of it under a plain name", async () => {
    await note("model.docx");
    const main = "word/document.xml";
    const typeOf = (name: string): string => OfficePackage.open(work.read(name)).contentType(main);
    const template = OfficePackage.open(work.read("model.docx"));
    template.retype(main, typeOf("model.docx").replace("document.main", "template.main"));
    work.put("model.dotx", await template.write());
    const ops = [{ op: "append", content: "More." }];
    await work.call("docx_edit", { path: "model.dotx", ops });
    expect(typeOf("model.dotx")).toContain("template.main");
    const copy = await work.call("docx_edit", { path: "model.dotx", ops, save_as: "letter.docx" });
    expect(copy).toMatchObject({ ok: true, files_changed: [{ path: "/work/letter.docx" }] });
    expect(typeOf("letter.docx")).toContain("document.main");
    const made = await work.call("docx_create", {
      path: "new.dotx",
      content: "Words.",
      template: "model.dotx",
      lang: "en",
    });
    expect(made).toMatchObject({
      files_changed: [{ path: "/work/new.docx" }],
      fixes: ["'new.dotx' saved as 'new.docx'"],
    });
    expect(typeOf("new.docx")).toContain("document.main");
  });

  describe("a chart", () => {
    const show = (id: string): Promise<Answer> => note("chart.docx", `# Sales\n\n!${id}`);

    it("made by the chart tools is placed as one Word can change", async () => {
      work.chart("a1b2c3d4e5f0", BAR);
      expect(await show("a1b2c3d4e5f0")).toMatchObject({ ok: true });
      expect(OfficePackage.open(work.read("chart.docx")).names()).toContain("word/charts/chart1.xml");
    });

    it("that does not exist, or cannot be read, is refused before anything is written", async () => {
      const before = work.read("chart.docx");
      expect(await show("0123456789ab")).toMatchObject({ error: "chart_not_found" });
      work.chart("a1b2c3d4e5f1", "{ cut");
      expect(await show("a1b2c3d4e5f1")).toMatchObject({ error: "chart_unreadable" });
      expect(work.read("chart.docx").equals(before)).toBe(true);
    });
  });
});
