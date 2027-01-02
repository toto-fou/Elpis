// SPDX-License-Identifier: MIT
/** apps/toolhost/test/office/previews/routes.test.ts — the tool host's Office and PDF previews with the real agent, without a container, and an engine that draws nothing. */
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

import { ecrireZip } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { invalidateConfigCache, overrideConfig } from "@elpis/config";
import { AgentClient } from "../../../src/files";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { BacTest, dossierTemporaire, PYTHON } from "../../files/aides";
import { creerAppToolhost } from "../../../src/app";
import { engine } from "../../../src/office/engine/pool";
import { cacheRoot } from "../../../src/office/previews/cache";
import { resetPruneTimes } from "../../../src/office/previews/prune";
import { officeRoutes } from "../../../src/office/previews/routes";
import { drainSheetBuilds } from "../../../src/office/previews/sheets";
import type { EngineCall, Made } from "../../../src/office/engine/calls";
import { OfficeError } from "@elpis/office";
import { AnalyseurXml, analyserTout, parcourir } from "../../../src/office/xml";
import { configTest, entetes, journalMuet } from "../../aides";
import { NO_CALLBACK } from "../../no-callback";

const CT_DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml";
const CT_XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml";
const DATE: [number, number, number, number, number, number] = [2020, 1, 1, 0, 0, 0];

function ooxml(ct: string, extra: Record<string, string> = {}): Buffer {
  return ecrireZip(
    Object.entries({ "[Content_Types].xml": `<Types><Override ContentType="${ct}"/></Types>`, ...extra }).map(
      ([name, content]) => ({
        nom: name,
        donnees: Buffer.from(content),
        dateHeure: DATE,
        attributsExternes: 0o600 << 16,
      }),
    ),
  );
}

const XLSX = ooxml(CT_XLSX, {
  "xl/workbook.xml":
    '<workbook><sheets><sheet name="A"/><sheet name="B" state="hidden"/></sheets></workbook>',
  "xl/worksheets/sheet1.xml":
    '<worksheet><dimension ref="A1:B2"/><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>x</t></is></c>' +
    '<c r="B1" t="inlineStr"><is><t>y</t></is></c></row><row r="2"><c r="A2"><v>1</v></c><c r="B2"><v>2</v></c></row>' +
    "</sheetData></worksheet>",
  "xl/worksheets/sheet2.xml":
    '<worksheet><dimension ref="A1:A1"/><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>secret</t></is></c></row>' +
    "</sheetData></worksheet>",
  "_rels/.rels":
    '<Relationships><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
});

/** What the engine was asked to draw, and what it does: three pages, late or refused. */
const state: { calls: EngineCall[]; delayMs: number; refusal: Error | null; isCut: boolean } = {
  calls: [],
  delayMs: 0,
  refusal: null,
  isCut: false,
};

async function drawThree(call: EngineCall): Promise<Made> {
  state.calls.push(call);
  await new Promise((done) => setTimeout(done, state.delayMs));
  if (state.refusal) throw state.refusal;
  return { answer: { pages: 3, cut: state.isCut }, bytes: Buffer.from("%PDF-1.7\n") };
}

/** What the sandbox writes when it draws pages: the sizes, the words, the pictures, the drawing. */
const WORDS =
  '<page width="600" height="800"><line xMin="50" yMin="90" xMax="90" yMax="100"><word>Alone</word></line></page>' +
  '<page width="600" height="800"><line xMin="50" yMin="90" xMax="700" yMax="100"><word>Too</word> <word>wide</word></line></page>';
const drawn = { code: 0, out: Buffer.from(`${WORDS.length} 0 5 \n${WORDS}IMAGE`) };

/** For each agent asked for, whether it is the assistant's. */
const askedFor: boolean[] = [];
let folder: string;
let cleanUp: () => void;
let sandbox: BacTest;
let work: string;
let app: FastifyInstance;
let accountRoot: string;
let restore: () => void;
const envBefore = { ...process.env };

function config(value: Dict): void {
  writeFileSync(path.join(folder, "config.json"), JSON.stringify(value));
  invalidateConfigCache();
}

beforeAll(async () => {
  [folder, cleanUp] = dossierTemporaire("elpis-office-");
  sandbox = new BacTest(folder, "alice");
  work = sandbox.sandboxPath;
  await sandbox.startAgent(false);
});

afterAll(async () => {
  await sandbox.arreter();
  cleanUp();
});

beforeEach(async () => {
  rmSync(path.join(folder, "cache"), { recursive: true, force: true });
  rmSync(work, { recursive: true, force: true });
  mkdirSync(path.join(work, "docs"), { recursive: true });
  writeFileSync(path.join(work, "docs", "Rapport final.docx"), ooxml(CT_DOCX));
  writeFileSync(path.join(work, "docs", "t.xlsx"), XLSX);
  writeFileSync(path.join(work, "docs", "doc.pdf"), "%PDF-1.7\n1 0 obj<</Type/Page>>endobj\n%%EOF");
  writeFileSync(path.join(work, "docs", "faux.pdf"), "<html><script>alert(1)</script></html>");
  writeFileSync(path.join(work, "docs", "note.txt"), "x");
  process.env["APP_OFFICE_CACHE_DIR"] = path.join(folder, "cache");
  restore = overrideConfig({ CONFIG_JSON_PATH: path.join(folder, "config.json") });
  config({});
  vi.spyOn(engine, "run").mockImplementation(drawThree);
  resetPruneTimes();
  Object.assign(state, { calls: [], delayMs: 0, refusal: null, isCut: false });
  accountRoot = work;
  const agent = new AgentClient(sandbox);
  app = await creerAppToolhost({
    tc: configTest(),
    familles: [
      {
        nom: "office",
        routes: officeRoutes({
          bac: {
            racine: async () => accountRoot,
            agent: async (_uid, o) => {
              askedFor.push(o?.assistant === true);
              return agent;
            },
            run: async () => drawn,
          },
          rappel: NO_CALLBACK,
          journal: journalMuet,
        }),
      },
    ],
    journal: journalMuet,
  });
});

afterEach(async () => {
  await drainSheetBuilds();
  await app.close();
  vi.restoreAllMocks();
  restore();
  invalidateConfigCache();
  for (const k of ["APP_OFFICE_CACHE_DIR"]) {
    if (envBefore[k] === undefined) delete process.env[k];
    else process.env[k] = envBefore[k];
  }
});

async function prepare(filePath: string, view?: string): Promise<{ status: number; body: Dict }> {
  const r = await app.inject({
    method: "POST",
    url: "/api/sandbox/office/prepare",
    headers: { ...entetes(7, "alice"), "content-type": "application/json" },
    payload: JSON.stringify(view === undefined ? { path: filePath } : { path: filePath, view }),
  });
  return { status: r.statusCode, body: r.json() as Dict };
}

function read(url: string, h: Record<string, string> = {}) {
  return app.inject({ method: "GET", url, headers: { ...entetes(7, "alice"), ...h } });
}

const detail = (c: Dict): Dict => c["detail"] as Dict;

describe.skipIf(!PYTHON)("Office preview routes (Python agent without a container)", () => {
  it("docx: prepare, then the PDF served from the cache (inline, immutable, range)", async () => {
    const r = await prepare("docs/Rapport final.docx");
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const d = r.body;
    expect([d["kind"], d["view"], d["grid"], d["rel"]]).toEqual([
      "docx",
      "pages",
      null,
      "docs/Rapport final.docx",
    ]);
    expect(typeof d["mtime"]).toBe("number");
    const pages = d["pages"] as Dict;
    expect([pages["count"], pages["truncated"]]).toEqual([3, false]);
    expect(pages["url"]).toBe(`/api/sandbox/office/pdf/${String(d["key"])}/Rapport%20final.pdf`);
    expect(state.calls).toHaveLength(1);
    expect(state.calls[0]).toMatchObject({ tool: "pdf", plain: true });
    const again = await prepare("/work/docs/Rapport final.docx");
    expect(again.body["key"]).toBe(d["key"]);
    expect(state.calls).toHaveLength(1);
    const pdf = await read(String(pages["url"]));
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers["content-type"]).toBe("application/pdf");
    expect(pdf.headers["x-content-type-options"]).toBe("nosniff");
    expect(pdf.headers["x-frame-options"]).toBe("SAMEORIGIN");
    expect(pdf.headers["content-security-policy"]).toBe("frame-ancestors 'self'");
    expect(String(pdf.headers["cache-control"])).toContain("immutable");
    expect(String(pdf.headers["content-disposition"]).startsWith("inline;")).toBe(true);
    expect(pdf.body.startsWith("%PDF-")).toBe(true);
    const part = await read(String(pages["url"]), { range: "bytes=0-3" });
    expect([part.statusCode, part.body]).toEqual([206, "%PDF"]);
  });

  it("a relative cache folder of config.json starts from the data folder", () => {
    delete process.env["APP_OFFICE_CACHE_DIR"];
    onTestFinished(overrideConfig({ DATA_DIR: folder }));
    config({ office_preview: { cache_dir: "previews" } });
    expect(cacheRoot()).toBe(path.join(folder, "previews"));
  });

  it("changing the file changes the key", async () => {
    const k1 = (await prepare("docs/Rapport final.docx")).body["key"];
    writeFileSync(
      path.join(work, "docs", "Rapport final.docx"),
      ooxml(CT_DOCX, { "word/document.xml": "<w/>" }),
    );
    const k2 = (await prepare("docs/Rapport final.docx")).body["key"];
    expect(k1).not.toBe(k2);
    expect(state.calls).toHaveLength(2);
  });

  it("native PDF without conversion, fake PDF refused", async () => {
    const r = await prepare("docs/doc.pdf");
    expect(r.status).toBe(200);
    expect(state.calls).toEqual([]);
    expect((await read(String((r.body["pages"] as Dict)["url"]))).body.startsWith("%PDF-1.7")).toBe(true);
    const fake = await prepare("docs/faux.pdf");
    expect([fake.status, detail(fake.body)["code"]]).toEqual([422, "invalid"]);
  });

  it("xlsx: grid by default (no conversion), hidden sheet on demand, then pages under the same key", async () => {
    const r = await prepare("docs/t.xlsx");
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const d = r.body;
    expect([d["view"], d["pages"]]).toEqual(["grid", null]);
    expect(state.calls).toEqual([]);
    const sheetList = (d["grid"] as Dict)["sheets"] as Dict[];
    expect(sheetList.map((s) => [s["name"], s["hidden"], s["rows"], s["cols"]])).toEqual([
      ["A", false, 2, 2],
      ["B", true, 1, 1],
    ]);
    const m = await read(`/api/sandbox/office/sheet/${String(d["key"])}/0/0`);
    expect([m.statusCode, m.json()]).toEqual([
      200,
      [
        ["x", "y"],
        ["1", "2"],
      ],
    ]);
    expect(String(m.headers["cache-control"])).toContain("immutable");
    expect([m.headers["x-office-rows"], m.headers["x-office-complete"]]).toEqual(["2", "1"]);
    const absent = await read(`/api/sandbox/office/sheet/${String(d["key"])}/0/1`);
    expect([absent.statusCode, detail(absent.json() as Dict)["code"]]).toEqual([404, "expired"]);
    const hiddenChunk = await read(`/api/sandbox/office/sheet/${String(d["key"])}/1/0`);
    expect([hiddenChunk.statusCode, hiddenChunk.json()]).toEqual([200, [["secret"]]]);
    const p = (await prepare("docs/t.xlsx", "pages")).body;
    expect(p["key"]).toBe(d["key"]);
    expect(p["has"]).toEqual({ pages: true, grid: true });
    expect(state.calls).toHaveLength(1);
  });

  it("invalid key (400), missing (404), of another account (404)", async () => {
    expect((await read("/api/sandbox/office/pdf/abc/x.pdf")).statusCode).toBe(400);
    const r = await read(`/api/sandbox/office/pdf/${"f".repeat(40)}/x.pdf`);
    expect([r.statusCode, detail(r.json() as Dict)["code"]]).toEqual([404, "expired"]);
    const key = String((await prepare("docs/doc.pdf")).body["key"]);
    accountRoot = path.join(folder, "sb", "bob", "work");
    mkdirSync(accountRoot, { recursive: true });
    expect((await read(`/api/sandbox/office/pdf/${key}/doc.pdf`)).statusCode).toBe(404);
    expect((await read(`/api/sandbox/office/sheet/${key}/x/0`)).statusCode).toBe(422);
  });

  it.each([
    ["../../bob/work/x.docx", 404, "not_found"],
    ["docs/absent.docx", 404, "not_found"],
    ["docs/note.txt", 415, "unsupported"],
  ])("path %s → %i %s", async (filePath, status, code) => {
    const r = await prepare(filePath);
    expect([r.status, detail(r.body)["code"]]).toEqual([status, code]);
  });

  it("invalid request", async () => {
    const raw = await app.inject({
      method: "POST",
      url: "/api/sandbox/office/prepare",
      headers: { ...entetes(7, "alice"), "content-type": "application/json" },
      payload: "pas du json",
    });
    expect([raw.statusCode, raw.json()]).toEqual([400, { detail: "Invalid JSON body." }]);
    expect((await prepare("")).status).toBe(400);
    expect((await prepare("a.docx", "html")).status).toBe(422);
  });

  it("the pages as one picture, with what is wrong on them; refusals told in words", async () => {
    writeFileSync(path.join(work, "seen.docx"), ooxml(CT_DOCX));
    const look = async (query: string): Promise<Dict> =>
      (await read(`/api/sandbox/office/look?${query}`)).json<Dict>();
    askedFor.length = 0;
    expect(await look("path=seen.docx")).toEqual({
      ok: true,
      image: Buffer.from("IMAGE").toString("base64"),
      pages: 3,
      shown: "1-3",
      alerts: [
        "page 1 holds only 1 line(s)",
        "page 2 'Too wide' goes out of the page",
        "page 2 holds only 1 line(s): shorten the text to save it",
      ],
    });
    await prepare("seen.docx");
    expect(askedFor).toEqual([true, false]);
    expect(await look("path=seen.docx&pages=2")).toMatchObject({ shown: "2" });
    expect(await look("path=seen.docx&pages=9")).toEqual({ ok: false, error: "the document has 3 page(s)" });
    expect(await look("path=none.docx")).toEqual({ ok: false, error: "file not found" });
    expect(await look("path=notes.txt")).toMatchObject({ ok: false });
    state.isCut = true;
    writeFileSync(path.join(work, "long.xlsx"), XLSX);
    expect((await look("path=long.xlsx"))["alerts"]).toContain(
      "only the first rows of the workbook are drawn: it is too long",
    );
    state.refusal = new OfficeError("no", { code: "fonts_missing", fix: "none" });
    writeFileSync(path.join(work, "other.docx"), ooxml(CT_DOCX, { "word/x.xml": "<x/>" }));
    expect((await look("path=other.docx"))["error"]).toMatch(/^the server has no fonts/u);
    config({ features: { office_preview: false } });
    expect((await look("path=seen.docx"))["error"]).toMatch(/turned off on this server$/u);
  });

  it("flag off: Office refused, PDF served", async () => {
    config({ features: { office_preview: false } });
    const r = await prepare("docs/Rapport final.docx");
    expect([r.status, detail(r.body)["code"]]).toEqual([403, "disabled"]);
    expect((await prepare("docs/doc.pdf")).status).toBe(200);
  });

  it("what the engine refuses is told by a code of the interface, and nothing is left behind", async () => {
    const refused = async (refusal: Error): Promise<unknown[]> => {
      state.refusal = refusal;
      const { status, body } = await prepare("docs/Rapport final.docx");
      return [status, detail(body)["code"]];
    };
    const office = (code: string): Error => new OfficeError("no", { code, fix: "none" });
    expect(await refused(office("fonts_missing"))).toEqual([503, "fonts_missing"]);
    expect(await refused(office("too_large"))).toEqual([413, "too_large"]);
    expect(await refused(office("timeout"))).toEqual([504, "timeout"]);
    expect(await refused(office("bad_file"))).toEqual([422, "invalid"]);
    expect(await refused(office("conversion_failed"))).toEqual([500, "failed"]);
    expect(readdirSync(path.join(folder, "cache", "u", "alice"))).toEqual([]);
  });

  it("simultaneous requests: a single conversion", async () => {
    state.delayMs = 300;
    const rs = await Promise.all([1, 2, 3].map(() => prepare("docs/Rapport final.docx")));
    expect(rs.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(new Set(rs.map((r) => r.body["key"])).size).toBe(1);
    expect(state.calls).toHaveLength(1);
  });

  it("workbook: copied into the cache, chunks built on demand, workbook without a sheet refused", async () => {
    const rows = Array.from(
      { length: 1500 },
      (_, i) => `<row r="${i + 1}"><c r="A${i + 1}"><v>${i}</v></c></row>`,
    );
    writeFileSync(
      path.join(work, "docs", "gros.xlsx"),
      ooxml(CT_XLSX, {
        "xl/workbook.xml": '<workbook><sheets><sheet name="G"/></sheets></workbook>',
        "xl/worksheets/sheet1.xml": `<worksheet><dimension ref="A1:A1500"/><sheetData>${rows.join("")}</sheetData></worksheet>`,
      }),
    );
    const d = (await prepare("docs/gros.xlsx")).body;
    const f = ((d["grid"] as Dict)["sheets"] as Dict[])[0] as Dict;
    expect([f["rows"], f["chunks"], f["complete"]]).toEqual([1500, 5, false]);
    rmSync(path.join(work, "docs", "gros.xlsx"));
    const m = await read(`/api/sandbox/office/sheet/${String(d["key"])}/0/7`);
    expect(m.statusCode).toBe(200);
    expect((m.json() as string[][])[0]).toEqual(["1400"]);
    expect(m.headers["x-office-complete"]).toBe("1");
    expect((await read(`/api/sandbox/office/sheet/${String(d["key"])}/3/0`)).statusCode).toBe(404);
    const sheetXml = `<worksheet><dimension ref="A1:A2900"/><sheetData>${rows.slice(0, 5).join("")}<row r="2900"><c r="A2900" t="inlineStr"><is><t>${"x".repeat(1200)}</t></is></c></row></sheetData></worksheet>`;
    const parts = {
      "xl/workbook.xml": '<workbook><sheets><sheet name="H"/></sheets></workbook>',
      "xl/worksheets/sheet1.xml": sheetXml,
    };
    writeFileSync(path.join(work, "docs", "trou.xlsx"), ooxml(CT_XLSX, parts));
    const holed = (await prepare("docs/trou.xlsx")).body;
    expect(((holed["grid"] as Dict)["sheets"] as Dict[])[0]).toMatchObject({ rows: 2900, complete: false });
    const last = await read(`/api/sandbox/office/sheet/${String(holed["key"])}/0/14`);
    expect([last.statusCode, last.headers["x-office-complete"]]).toEqual([200, "1"]);
    writeFileSync(path.join(work, "docs", "vide.xlsx"), ooxml(CT_XLSX, { "xl/workbook.xml": "<workbook/>" }));
    const v = await prepare("docs/vide.xlsx");
    expect([v.status, detail(v.body)["message"]]).toEqual([422, "Workbook without a readable sheet"]);
  });

  it("a manifest with a part our writer does not write is rebuilt once, then read as it is, and the source file is untouched", async () => {
    const d = (await prepare("docs/doc.pdf")).body;
    const keyFolder = path.join(folder, "cache", "u", "alice", String(d["key"]));
    const filePath = path.join(keyFolder, "manifest.json");
    const source = readFileSync(path.join(work, "docs", "doc.pdf"));
    const m = JSON.parse(readFileSync(filePath, "utf-8")) as Dict;
    writeFileSync(filePath, JSON.stringify({ ...m, pages: { count: 1, truncated: "2" }, extra: 1 }));
    const rebuilt = await prepare("docs/doc.pdf");
    expect(rebuilt.status).toBe(200);
    const after = JSON.parse(readFileSync(filePath, "utf-8")) as Dict;
    expect(after["pages"]).toEqual({ count: null, truncated: false });
    const again = readFileSync(filePath, "utf-8");
    expect((await prepare("docs/doc.pdf")).status).toBe(200);
    expect(readFileSync(filePath, "utf-8")).toBe(again);
    expect(readFileSync(path.join(work, "docs", "doc.pdf")).equals(source)).toBe(true);
  });

  it("a grid with an unreadable sheet entry is rebuilt once, then stable; cells without a usable value show what they can", async () => {
    const rows =
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"/><c r="C1" t="s"><v>x</v></c><c r="D1"><v>nan</v></c><c r="E1"><v>2</v></c></row>' +
      '<row r="x"><c r="A1"><v>9</v></c></row><row r="3"><c r="A3" t="s"><v>7</v></c></row>';
    const workbook = ooxml(CT_XLSX, {
      "xl/workbook.xml": '<workbook><sheets><sheet name="A"/></sheets></workbook>',
      "xl/sharedStrings.xml": "<sst><si><t>first</t></si></sst>",
      "xl/worksheets/sheet1.xml": `<worksheet><dimension ref="A1:E3"/><sheetData>${rows}</sheetData></worksheet>`,
      "_rels/.rels":
        '<Relationships><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    });
    writeFileSync(path.join(work, "docs", "s.xlsx"), workbook);
    const d = (await prepare("docs/s.xlsx")).body;
    const key = String(d["key"]);
    const chunk = await read(`/api/sandbox/office/sheet/${key}/0/0`);
    expect(chunk.json()).toEqual([["first", "", "", "nan", "2"], [], []]);
    const filePath = path.join(folder, "cache", "u", "alice", key, "manifest.json");
    const m = JSON.parse(readFileSync(filePath, "utf-8")) as { grid: { sheets: Dict[] } };
    m.grid.sheets[0] = { rows: "x" };
    writeFileSync(filePath, JSON.stringify(m));
    expect((await prepare("docs/s.xlsx")).status).toBe(200);
    const after = readFileSync(filePath, "utf-8");
    expect((JSON.parse(after) as { grid: { sheets: Dict[] } }).grid.sheets[0]?.["complete"]).toBe(true);
    expect((await prepare("docs/s.xlsx")).status).toBe(200);
    expect(readFileSync(filePath, "utf-8")).toBe(after);
    expect(readFileSync(path.join(work, "docs", "s.xlsx")).equals(workbook)).toBe(true);
  });

  it("the manifest is JSON Python reads too, its date a float", async () => {
    const d = (await prepare("docs/t.xlsx")).body;
    const raw = readFileSync(
      path.join(folder, "cache", "u", "alice", String(d["key"]), "manifest.json"),
      "utf-8",
    );
    expect(raw.startsWith('{"v":1,"key":')).toBe(true);
    const reread = runPython(
      "import json,sys; m=json.load(open(sys.argv[1])); print(m['v'], m['kind'], type(m['mtime']).__name__, m['grid']['sheets'][0]['rows'])",
      path.join(folder, "cache", "u", "alice", String(d["key"]), "manifest.json"),
    );
    expect(reread.trim()).toBe("1 xlsx float 2");
    expect(statSync(path.join(folder, "cache")).mode & 0o777).toBe(0o700);
  });
});

function runPython(code: string, ...args: string[]): string {
  return spawnSync(PYTHON as string, ["-c", code, ...args], { encoding: "utf8" }).stdout;
}

describe("XML parser", () => {
  it("large tags received in blocks: each character read once; deep nesting walked", () => {
    const MB = 1 << 20;
    for (const doc of [
      `<r a="${">".repeat(4 * MB)}"/>`,
      `<r>${"x".repeat(4 * MB)}</r>`,
      `<r><![CDATA[${"]".repeat(4 * MB)}x]]></r>`,
      `<r><?pi ${"?".repeat(4 * MB)}x?><!--${"x".repeat(4 * MB)}--></r>`,
    ]) {
      const bytes = Buffer.from(doc);
      const start = performance.now();
      const a = new AnalyseurXml();
      for (let i = 0; i < bytes.length; i += 16384) a.nourrir(bytes.subarray(i, i + 16384));
      expect(a.terminer().tag).toBe("r");
      expect(performance.now() - start).toBeLessThan(3000);
    }
    const deep = analyserTout(Buffer.from("<a>".repeat(20_000) + "<b/>" + "</a>".repeat(20_000)));
    expect([...parcourir(deep)].length).toBe(20_001);
    expect([...parcourir(deep, "b")].map((e) => e.tag)).toEqual(["b"]);
  });
});
