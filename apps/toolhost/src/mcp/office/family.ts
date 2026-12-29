// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/office/family.ts — `office` family: the Word, PowerPoint and Excel files of the account of the call, made, read and changed by the engine in its threads. */
import { tmpdir } from "node:os";
import path from "node:path";

import { safeSlice } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { safeSandboxName } from "@elpis/config";
import { forwardedArguments, getChatId, getUsername } from "@elpis/mcp-tools";
import type { ContexteAppel } from "@elpis/mcp-tools";
import { isEmpty, isFields, Notes, OfficeError } from "@elpis/office";
import type { Fields } from "@elpis/office";
import { toContainer } from "@elpis/security";

import type { Journal } from "../../journal";
import type { EngineCall, EngineTool, Made } from "../../office/engine/calls";
import { engine } from "../../office/engine/pool";
import type { FabriqueNative } from "../natives";
import { Space } from "../space";
import { done, refusal } from "./answers";
import { extensionOf, guarded, kindOf, WorkFiles } from "./files";
import type { Kind } from "./files";
import golden from "./office.golden.json" with { type: "json" };

/** Characters of a PDF given at once. */
const PDF_SHOWN = 20_000;
/** Exit codes of `pdftotext` for a file it cannot open, or may not read. */
const PDF_REFUSALS = [1, 3];

/** A text as `find` compares it: the layout of the page spaces words out and breaks lines anywhere. */
const flat = (text: string): string => text.toLowerCase().replace(/\s+/gu, " ").trim();

/** Where the chart tools of the core store the charts of an account. */
export function chartsOf(username: string): string {
  const folder = [...username].filter((letter) => /[\p{L}\p{N}_-]/u.test(letter)).join("");
  return path.join(process.env["CHART_CACHE_DIR"] || path.join(tmpdir(), "elpis_charts"), folder || "guest");
}

/** A call being answered. */
interface Call {
  readonly given: Fields;
  readonly files: WorkFiles;
  readonly notes: Notes;
  readonly charts: string;
  readonly account: string;
  readonly signal: AbortSignal;
}

const run = (
  { given, charts, account, files: workspace, notes, signal }: Call,
  what: Pick<EngineCall, "tool" | "plain" | "file">,
): Promise<Made> => engine.run({ given, charts, ...what }, { account, workspace, notes, signal });

/** Makes, reads or changes a file of one of the three formats. */
async function work(call: Call, tool: EngineTool, kind: Kind): Promise<Fields> {
  const { given, files } = call;
  const old = tool.endsWith("_create") ? undefined : await files.open(given["path"], kind);
  const target =
    old && isEmpty(given["save_as"])
      ? old.rel
      : files.target(given[old ? "save_as" : "path"], kind, old?.rel);
  const plain = extensionOf(target) === kind;
  const { answer, bytes } = await run(call, { tool, plain, ...(old ? { file: old.bytes } : {}) });
  if (bytes === undefined) return { path: toContainer(target), ...answer };
  call.signal.throwIfAborted();
  return { ...(await files.write(target, bytes, target === old?.rel ? old.state : undefined)), ...answer };
}

/** Makes the PDF of an office file. */
async function exportPdf(call: Call): Promise<Fields> {
  const { given, files, signal } = call;
  const { rel, bytes } = await files.open(given["path"]);
  if (!kindOf(rel))
    throw new OfficeError(`${toContainer(rel)} is not an office file`, {
      code: "wrong_format",
      fix: "path = a .docx, .pptx or .xlsx file",
    });
  const place = isEmpty(given["save_as"]) ? rel.replace(/\.\w+$/u, ".pdf") : given["save_as"];
  const target = files.target(place, "pdf");
  const { answer, bytes: pdf } = await run({ ...call, given: {} }, { tool: "pdf", plain: true, file: bytes });
  signal.throwIfAborted();
  return { ...(await files.write(target, pdf as Uint8Array)), pages: answer["pages"] };
}

/** Reads the text of a PDF by whole pages, from `page` on or those with the words of `find`, up to `PDF_SHOWN` characters. */
async function readPdf({ given, files }: Call, space: Space): Promise<Fields> {
  const { rel } = await files.open(given["path"]);
  const path = toContainer(rel);
  if (extensionOf(rel) !== "pdf")
    throw new OfficeError(`${path} is not a PDF`, { code: "wrong_format", fix: "path = a .pdf file" });
  const text = await space.output(["pdftotext", "-layout", path, "-"], PDF_REFUSALS);
  if (!text)
    throw new OfficeError(`${path} cannot be read`, {
      code: "unreadable_pdf",
      fix: "tell the user: it is damaged, or protected by a password",
    });
  const pages = text.toString("utf8").replace(/\f$/u, "").split("\f");
  if (!pages.some((page) => page.trim()))
    throw new OfficeError(`${path} holds no text`, {
      code: "no_text",
      fix: "tell the user: its pages are pictures, without any text to read",
    });
  const words = flat(String(given["find"] ?? ""));
  const first = Math.max(1, Number(given["page"]) || 1);
  let shown = "";
  for (const [i, page] of pages.entries()) {
    if (i + 1 < first || !flat(page).includes(words)) continue;
    if (shown && shown.length + page.length > PDF_SHOWN)
      return { path, pages: pages.length, text: shown, next_page: i + 1 };
    const kept = safeSlice(page.trimEnd(), 0, PDF_SHOWN);
    const cut = page.trimEnd().length - kept.length;
    shown += `[page ${i + 1}]\n${kept}\n${cut ? `[page ${i + 1} cut: ${cut} characters more]\n` : ""}`;
  }
  return { path, pages: pages.length, text: shown };
}

/** What a model gives, a whole number too long for a double kept by its digits. */
const readable = (value: unknown): unknown =>
  typeof value === "bigint"
    ? String(value)
    : Array.isArray(value)
      ? value.map(readable)
      : isFields(value)
        ? Object.fromEntries(Object.entries(value).map(([name, one]) => [name, readable(one)]))
        : value;

async function answer(name: string, args: Fields, ctx: ContexteAppel, journal: Journal): Promise<Dict> {
  const username = getUsername(ctx);
  const notes = new Notes();
  try {
    engine.warm();
    const space = await guarded("", () => Space.forUser(username));
    const files = new WorkFiles(space, notes);
    const given = readable(args) as Fields;
    const { signal } = ctx;
    const account = safeSandboxName(username);
    const call = { given, files, notes, charts: chartsOf(username), account, signal };
    const [kind] = name.split("_");
    if (name === "pdf_read") return done(await readPdf(call, space), notes);
    const answered =
      name === "office_export" ? exportPdf(call) : work(call, name as EngineTool, kind as Kind);
    return done(await answered, notes);
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    const same = [username, getChatId(ctx), name, args];
    if (error instanceof OfficeError) return refusal(error, notes, same);
    journal.warn(
      `[office] ${name}: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
    );
    const unforeseen = new OfficeError(`${name} failed: ${String(error)}`, {
      code: "internal_error",
      fix: "tell the user the file could not be processed; do not send the same call again",
    });
    return refusal(unforeseen, notes, same);
  }
}

export const officeFamily: FabriqueNative = ({ journal }) => ({
  famille: golden.famille,
  outils: golden.outils.map((definition) => ({
    nom: definition.name,
    famille: golden.famille,
    definition,
    arguments: forwardedArguments(definition.inputSchema),
    traiter: (args, ctx) => answer(definition.name, args, ctx, journal),
  })),
});
