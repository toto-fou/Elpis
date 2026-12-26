// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/office/family.ts — `office` family: the Word, PowerPoint and Excel files of the account of the call, made, read and changed by the engine in its threads. */
import { tmpdir } from "node:os";
import path from "node:path";

import type { Dict } from "@elpis/common";
import { safeSandboxName } from "@elpis/config";
import { forwardedArguments, getChatId, getUsername, typedToolFromGolden } from "@elpis/mcp-tools";
import type { ContexteAppel, Golden } from "@elpis/mcp-tools";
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
import goldenOffice from "./office.golden.json" with { type: "json" };

const GOLDEN = goldenOffice as Golden;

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
  const isExport = name === "office_export";
  try {
    engine.warm();
    const space = await guarded("", () => Space.forUser(username));
    const files = new WorkFiles(space, notes);
    const given = readable(args) as Fields;
    const { signal } = ctx;
    const account = safeSandboxName(username);
    const call = { given, files, notes, charts: chartsOf(username), account, signal };
    const [kind] = name.split("_");
    const answered = isExport ? exportPdf(call) : work(call, name as EngineTool, kind as Kind);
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
  famille: GOLDEN.famille,
  outils: GOLDEN.outils.map((definition) => {
    const name = String(definition["name"]);
    return typedToolFromGolden(GOLDEN, name, {
      arguments: forwardedArguments(definition["inputSchema"]),
      traiter: (args, ctx) => answer(name, args, ctx, journal),
    });
  }),
});
