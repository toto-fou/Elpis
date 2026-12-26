// SPDX-License-Identifier: MIT
/** apps/toolhost/test/office/engine.test.ts — the threads of the Office engine: what goes in and out of them, and how a call ends before its time. */
import { writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import path from "node:path";

import { Notes, OfficeError, OfficePackage } from "@elpis/office";
import type { Fields } from "@elpis/office";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { EngineCall } from "../../src/office/engine/calls";
import { EnginePool } from "../../src/office/engine/pool";
import type { Terms } from "../../src/office/engine/pool";
import { dossierTemporaire } from "../aides";

const FLOWS = "a1b2c3d4e5f0";
const DOT = { bytes: new Uint8Array([1, 2, 3]), extension: "png", width: 4, height: 3 };

let charts: string;
let clean: () => void;
let pool: EnginePool;
beforeAll(() => {
  [charts, clean] = dossierTemporaire("elpis-engine-");
  const option = { title: { text: "Flows" }, series: [{ type: "sankey" }], _elpis: { kind: "sankey" } };
  writeFileSync(path.join(charts, `${FLOWS}.json`), JSON.stringify(option));
  const library = path.join(charts, "draws.cjs");
  writeFileSync(
    library,
    `exports.renderOne = ({ tokens }) => ({ svg: '<svg width="200" height="100"><path d="M0 0h20v60h-20Z" fill="' + tokens.palette[0] + '"/></svg>' });`,
  );
  pool = new EnginePool(library);
});
afterAll(() => {
  pool.close();
  clean();
});

const documentOf = (content: string): EngineCall => ({
  tool: "docx_create",
  given: { content },
  plain: true,
  charts,
});
const terms = (some: Partial<Terms> = {}): Terms => ({
  account: "alice",
  workspace: {
    file: () => Promise.reject(new OfficeError("file not found", { code: "not_found", fix: "look again" })),
    picture: () => Promise.resolve(DOT),
  },
  notes: new Notes(),
  signal: new AbortController().signal,
  ...some,
});

describe("a call of the engine", () => {
  it("gives a file, an answer and what was understood", async () => {
    const notes = new Notes();
    const given: Fields = { sheets: [{ name: "Sales", data: [{ A: 1 }], colour: "red" }] };
    const made = await pool.run({ tool: "xlsx_create", given, plain: true, charts }, terms({ notes }));
    expect(OfficePackage.open(made.bytes ?? new Uint8Array()).has("xl/workbook.xml")).toBe(true);
    expect(notes.warnings.join()).toContain("colour");
    const read = await pool.run(
      { tool: "xlsx_read", given: {}, file: made.bytes, plain: true, charts },
      terms(),
    );
    expect(read.bytes).toBeUndefined();
    expect(JSON.stringify(read.answer)).toContain("Sales");
  });

  it("refuses in the same words as the engine, with what was understood before", async () => {
    const refused = pool.run({ ...documentOf(""), given: {} }, terms());
    await expect(refused).rejects.toBeInstanceOf(OfficeError);
    await expect(refused).rejects.toMatchObject({
      code: "empty_content",
      example: expect.anything() as unknown,
    });
  });

  it("asks the host for the files and the pictures it names", async () => {
    const asked: string[] = [];
    const picture = (name: string) => {
      asked.push(name);
      return Promise.resolve(name === "site.png" ? DOT : "is not found");
    };
    const notes = new Notes();
    const { file } = terms().workspace;
    const call = documentOf("![Site](site.png)\n\n![Map](map.png)");
    const { bytes } = await pool.run(call, terms({ notes, workspace: { file, picture } }));
    expect(asked).toEqual(["site.png", "map.png"]);
    expect(notes.warnings).toEqual(["picture 'map.png' is not found: a grey frame marks its place"]);
    expect(OfficePackage.open(bytes ?? new Uint8Array()).names()).toContain("word/media/image1.png");
    const model = pool.run({ ...call, given: { content: "Words.", template: "model.dotx" } }, terms());
    await expect(model).rejects.toMatchObject({ code: "not_found", fix: "look again" });
  });

  it("draws with the library of the chat, or leaves a frame when it is not there", async () => {
    const shown = async (engine: EnginePool): Promise<[string, string[]]> => {
      const notes = new Notes();
      const { bytes } = await engine.run(documentOf(`!${FLOWS}`), terms({ notes }));
      return [OfficePackage.open(bytes ?? new Uint8Array()).text("word/document.xml"), notes.warnings];
    };
    const [drawn, said] = await shown(pool);
    expect(drawn).toContain("<wpg:wgp>");
    expect(said.join()).toContain("is drawn as shapes: Office has no chart of this kind");
    const without = new EnginePool(path.join(charts, "missing.cjs"));
    const [framed, warnings] = await shown(without);
    without.close();
    expect(framed).not.toContain("<wpg:wgp>");
    expect(warnings.join()).toContain("the library that draws it is missing on the server");
  });

  it("given up ends at once, and the next one is served", async () => {
    const stop = new AbortController();
    const { file } = terms().workspace;
    const picture = () => {
      stop.abort(new Error("the user stopped"));
      return new Promise<never>(() => undefined);
    };
    const call = pool.run(
      documentOf("![Site](site.png)"),
      terms({ signal: stop.signal, workspace: { file, picture } }),
    );
    await expect(call).rejects.toThrow("the user stopped");
    await expect(pool.run(documentOf("Words."), terms({ signal: stop.signal }))).rejects.toThrow(
      "the user stopped",
    );
    expect(await pool.run(documentOf("Words."), terms())).toHaveProperty("bytes");
  });

  it("waits for its turn when all the threads are busy", async () => {
    const all = await Promise.all(
      Array.from({ length: 9 }, (_, i) => pool.run(documentOf(`Words ${i}.`), terms())),
    );
    expect(all.map(({ bytes }) => bytes && bytes.length > 0)).toEqual(Array(9).fill(true));
  });

  it.skipIf(availableParallelism() < 3)(
    "of another account finds a thread, however many one has",
    async () => {
      const busy = new EnginePool("");
      const { file } = terms().workspace;
      const stuck = terms({ workspace: { file, picture: () => new Promise<never>(() => undefined) } });
      const calls = Array.from({ length: 8 }, () => busy.run(documentOf("![Site](site.png)"), stuck));
      expect(await busy.run(documentOf("Words."), terms({ account: "bob" }))).toHaveProperty("bytes");
      busy.close();
      for (const { status } of await Promise.allSettled(calls)) expect(status).toBe("rejected");
    },
  );

  it("is refused when no thread can start, not left waiting", async () => {
    const broken = new EnginePool("");
    vi.spyOn(broken as unknown as { start: () => never }, "start").mockImplementation(() => {
      throw new Error("no thread can start");
    });
    await expect(broken.run(documentOf("Words."), terms())).rejects.toThrow("no thread can start");
  });

  it("fails when the host stops, in progress or waiting", async () => {
    const stopping = new EnginePool("");
    const { file } = terms().workspace;
    const picture = () => new Promise<never>(() => undefined);
    const calls = Array.from({ length: 6 }, () =>
      stopping.run(documentOf("![Site](site.png)"), terms({ workspace: { file, picture } })),
    );
    setTimeout(() => stopping.close(), 20);
    for (const end of await Promise.allSettled(calls))
      expect(end).toMatchObject({ status: "rejected", reason: { message: "the tool host is stopping" } });
  });
});
