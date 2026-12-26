// SPDX-License-Identifier: MIT
/** apps/toolhost/src/office/previews/routes.ts — Office and PDF previews of the editor: made on demand (POST, under the CSRF check of main), then their PDF and grid chunks served from the cache. */
import { estErreurAgent } from "@elpis/sandbox";
import { HttpError } from "@elpis/common";
import { featureEnabled } from "@elpis/config";
import { schemaCorpsPreparerApercu } from "@elpis/contracts";
import { intParam, parseBody, parseParams, reponseFichier, textParam } from "@elpis/http";
import type { FastifyReply, FastifyRequest } from "fastify";
import path from "node:path";

import type { DefinitionRoute } from "../../app";
import { jsonReply, uidDe } from "../../files/common";
import type { FilesContext } from "../../files/common";
import { PreviewError } from "./error";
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

/** Name of the folder of an account, the one that holds its /work. */
async function accountDir(ctx: FilesContext, uid: number): Promise<string> {
  return path.basename(path.dirname(await ctx.bac.racine(uid)));
}

/** The preview of a file of an account, made when the cache does not hold it. */
async function previewOf(ctx: FilesContext, uid: number, file: string, view: string | null) {
  const kind = kindOf(file);
  if (kind === null) throw new PreviewError("unsupported", 415, "Format non pris en charge");
  if (kind !== "pdf" && !featureEnabled("office_preview"))
    throw new PreviewError("disabled", 403, "Aperçu Office désactivé");
  const root = await ctx.bac.racine(uid);
  const agent = await ctx.bac.agent(uid).catch((e: unknown) => {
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
  if (!asked || Array.from(asked).length > 1024) throw invalid("Chemin invalide");
  return jsonReply(reply, await translated(() => previewOf(ctx, uid, asked, view)));
}

async function pdf(ctx: FilesContext, request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
  const uid = uidDe(request);
  const p = parseParams(request, { path: { key: textParam(), name: textParam() } }).path;
  const file = await translated(async () => pdfFile(await accountDir(ctx, uid), p.key));
  if (file === null) throw http(new PreviewError("expired", 404, "Aperçu expiré"));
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
  const made = await translated(async () => sheetChunk(await accountDir(ctx, uid), p.key, p.sheet, p.chunk));
  if (made === null) throw http(new PreviewError("expired", 404, "Aperçu expiré"));
  const headers = {
    ...CACHE_HEADERS,
    "x-office-rows": String(made.rows),
    "x-office-cols": String(made.cols),
    "x-office-complete": made.complete ? "1" : "0",
  };
  return send(request, reply, made.file, { mediaType: "application/json", headers });
}

export function officeRoutes(ctx: FilesContext): DefinitionRoute[] {
  const route = (
    methode: "GET" | "POST",
    chemin: string,
    f: (ctx: FilesContext, q: FastifyRequest, r: FastifyReply) => Promise<FastifyReply>,
  ): DefinitionRoute => ({
    methode,
    chemin,
    processus: ["toolhost"],
    acces: "enveloppe",
    traiter: (q, r) => f(ctx, q, r),
  });
  return [
    route("POST", "/api/sandbox/office/prepare", makeReady),
    route("GET", "/api/sandbox/office/pdf/:key/:name", pdf),
    route("GET", "/api/sandbox/office/sheet/:key/:sheet/:chunk", sheetPart),
  ];
}
