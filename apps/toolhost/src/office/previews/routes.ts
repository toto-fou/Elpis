// SPDX-License-Identifier: MIT
/** apps/toolhost/src/office/previews/routes.ts — Office and PDF previews of the editor: made on demand (POST, under the CSRF check of main), then their PDF and grid chunks served from the cache. */
import { estErreurAgent } from "@elpis/sandbox";
import { HttpError } from "@elpis/common";
import { schemaCorpsPreparerApercu } from "@elpis/contracts";
import { intParam, parseBody, parseParams, reponseFichier, textParam } from "@elpis/http";
import type { FastifyReply, FastifyRequest } from "fastify";
import path from "node:path";

import type { DefinitionRoute } from "../../app";
import { routesOf } from "../../routes";
import { jsonReply, uidDe } from "../../files/common";
import type { FilesContext } from "../../files/common";
import { PreviewError } from "./error";
import { lookAt } from "./look";
import { pdfFile, prepare } from "./prepare";
import { sheetChunk } from "./sheets";
import { agentRefusal, kindOf } from "./source";

const CACHE_HEADERS = {
  "cache-control": "private, max-age=86400, immutable",
  "x-content-type-options": "nosniff",
  "referrer-policy": "same-origin",
};

function http(e: PreviewError): HttpError {
  return new HttpError(e.status, { code: e.code, message: e.message });
}

/** Tells the refusal of a preview as an HTTP error. */
async function translated<T>(f: () => Promise<T>): Promise<T> {
  try {
    return await f();
  } catch (e) {
    if (e instanceof PreviewError) throw http(e);
    throw e;
  }
}

const invalid = (message: string): HttpError => new HttpError(400, { code: "invalid", message });

/** Sends a file; a stream that fails after its headers closes the connection, and the envelope sends nothing more. */
async function send(...args: Parameters<typeof reponseFichier>): Promise<FastifyReply> {
  const reply = args[1];
  try {
    await reponseFichier(...args);
  } catch (e) {
    if (!reply.raw.headersSent) throw e;
    reply.raw.destroy(e instanceof Error ? e : undefined);
  }
  if (!reply.sent && reply.raw.headersSent) reply.hijack();
  return reply;
}

/** What a model is told when the pages of a file cannot be shown; what is wrong in its request is told as it is. */
const TOLD: Readonly<Record<string, string>> = {
  disabled: "the previews of Office files are turned off for this account",
  unsupported: "this format has no pages to show",
  not_found: "file not found",
  too_large: "the file is too large to be shown",
  changed: "the file is being written: try again",
  unavailable: "the sandbox is not running",
  invalid: "the file cannot be read",
  encrypted: "the file is protected by a password, or in a format older than 2007",
  timeout: "drawing its pages takes too long now: try again later",
  fonts_missing: "the server has no fonts to draw pages with: only its administrator can add them",
  failed: "its pages could not be drawn",
};

/** Name of the folder of an account, the one that holds its /work. */
async function accountDir(ctx: FilesContext, uid: number): Promise<string> {
  return path.basename(path.dirname(await ctx.bac.racine(uid)));
}

/** Refuses Office files to an account whose rights do not open them, or are not known now. */
async function requireOffice(ctx: FilesContext, uid: number): Promise<void> {
  const account = await ctx.rappel.accountOf(uid);
  if (account === undefined) throw new PreviewError("timeout", 503, "The core does not answer");
  if (!account?.office_preview) throw new PreviewError("disabled", 403, "Office preview turned off");
}

/** The preview of a file of an account, made when the cache does not hold it; `assistant`: for it, within what it can read. */
async function previewOf(
  ctx: FilesContext,
  uid: number,
  file: string,
  view: string | null,
  assistant = false,
) {
  const kind = kindOf(file);
  if (kind === null) throw new PreviewError("unsupported", 415, "Format not supported");
  if (kind !== "pdf") await requireOffice(ctx, uid);
  const root = await ctx.bac.racine(uid);
  const agent = await ctx.bac.agent(uid, { assistant }).catch((e: unknown) => {
    throw estErreurAgent(e) ? agentRefusal(e) : e;
  });
  return prepare({ uid, userDir: path.basename(path.dirname(root)), root, path: file, view, agent });
}

async function makeReady(
  ctx: FilesContext,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<FastifyReply> {
  const uid = uidDe(request);
  const data = parseBody(request, schemaCorpsPreparerApercu);
  const asked = data.path;
  const view = data.view ?? null;
  if (!asked || Array.from(asked).length > 1024) throw invalid("Invalid path");
  return jsonReply(reply, await translated(() => previewOf(ctx, uid, asked, view)));
}

async function pdf(ctx: FilesContext, request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
  const uid = uidDe(request);
  const p = parseParams(request, { path: { key: textParam(), name: textParam() } }).path;
  const file = await translated(async () => pdfFile(await accountDir(ctx, uid), p.key));
  if (file === null) throw http(new PreviewError("expired", 404, "Preview expired"));
  const name = p.name.toLowerCase().endsWith(".pdf") && !p.name.includes("/") ? p.name : "document.pdf";
  return send(request, reply, file, {
    mediaType: "application/pdf",
    headers: {
      ...CACHE_HEADERS,
      "x-frame-options": "SAMEORIGIN",
      "content-security-policy": "frame-ancestors 'self'",
    },
    filename: name,
    contentDispositionType: "inline",
  });
}

async function sheetPart(
  ctx: FilesContext,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<FastifyReply> {
  const uid = uidDe(request);
  const p = parseParams(request, { path: { key: textParam(), sheet: intParam(), chunk: intParam() } }).path;
  const made = await translated(async () => {
    await requireOffice(ctx, uid);
    return sheetChunk(await accountDir(ctx, uid), p.key, p.sheet, p.chunk);
  });
  if (made === null) throw http(new PreviewError("expired", 404, "Preview expired"));
  const headers = {
    ...CACHE_HEADERS,
    "x-office-rows": String(made.rows),
    "x-office-cols": String(made.cols),
    "x-office-complete": made.complete ? "1" : "0",
  };
  return send(request, reply, made.file, { mediaType: "application/json", headers });
}

/** The pages of a file as one picture, for the model of the account; a refusal is told, not thrown. */
async function look(ctx: FilesContext, request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
  const uid = uidDe(request);
  const { query: asked } = parseParams(request, {
    query: { path: textParam({ min: 1, max: 1024 }), pages: textParam({ max: 200 }).optional() },
  });
  try {
    const { run } = ctx.bac;
    if (!run) throw new PreviewError("unavailable", 503, "no sandbox");
    const { key, kind, pages } = await previewOf(ctx, uid, asked.path, "pages", true);
    const file = pdfFile(await accountDir(ctx, uid), key);
    if (file === null) throw new PreviewError("changed", 409, "gone");
    const made = await lookAt(file, {
      count: pages?.count ?? null,
      asked: asked.pages ?? "",
      isWord: kind === "docx",
      run: (argv, pdf) => run(uid, argv, pdf),
    });
    const cut = pages?.truncated ? ["only the first rows of the workbook are drawn: it is too long"] : [];
    return jsonReply(reply, { ok: true, ...made, alerts: [...cut, ...made.alerts] });
  } catch (e) {
    if (!(e instanceof PreviewError)) throw e;
    return jsonReply(reply, { ok: false, error: TOLD[e.code] ?? e.message });
  }
}

export function officeRoutes(ctx: FilesContext): DefinitionRoute[] {
  const route = (
    methode: "GET" | "POST",
    chemin: string,
    f: (ctx: FilesContext, q: FastifyRequest, r: FastifyReply) => Promise<FastifyReply>,
  ): DefinitionRoute => routesOf("enveloppe")(methode, chemin, (q, r) => f(ctx, q, r));
  return [
    route("POST", "/api/sandbox/office/prepare", makeReady),
    route("GET", "/api/sandbox/office/look", look),
    route("GET", "/api/sandbox/office/pdf/:key/:name", pdf),
    route("GET", "/api/sandbox/office/sheet/:key/:sheet/:chunk", sheetPart),
  ];
}
