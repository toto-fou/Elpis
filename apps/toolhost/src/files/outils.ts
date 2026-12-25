// SPDX-License-Identifier: MIT
/** apps/toolhost/src/files/outils.ts — editor lint and format of Python files with `ruff` (`/lint`, `/format`), run on the host with the text on standard input. */
import { spawn } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import path from "node:path";

import { which } from "@elpis/sandbox";
import { encodeUtf8Strict, HttpError, isErrno } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { schemaCorpsDiagnostics } from "@elpis/contracts";
import { parseBody } from "@elpis/http";
import { pythonInterpreter } from "@elpis/mcp";
import type { FastifyReply, FastifyRequest } from "fastify";

import type { DefinitionRoute } from "../app";
import { jsonReply } from "./common";
import { nomDe } from "./lecture";
import { parseRuffDiagnostics } from "./ruff-schema";
import { warnUnlessAbsent } from "../redacted-cause";

const FORMAT_MAX_BYTES = 2 * 1024 * 1024;

/** `ruff` from the PATH, otherwise the one next to the services' Python interpreter. */
export function trouverRuff(): string | null {
  const trouve = which("ruff");
  if (trouve !== null) return trouve;
  const candidat = path.join(path.dirname(pythonInterpreter()), "ruff");
  try {
    if (!statSync(candidat).isFile()) return null;
    accessSync(candidat, constants.X_OK);
    return candidat;
  } catch (e) {
    if (!isErrno(e, "EACCES")) warnUnlessAbsent("files: locating ruff", e);
    return null;
  }
}

/** Fin d'un sous-processus : code, sorties, ou échéance dépassée. */
interface Sortie {
  code: number | null;
  stdout: Buffer;
  stderr: Buffer;
  delaiDepasse: boolean;
}

/** `subprocess.run(argv, input=…, capture_output=True, timeout=…)`. */
function executer(argv: readonly string[], entree: Buffer, delaiS: number): Promise<Sortie> {
  return new Promise((fin, echec) => {
    const p = spawn(argv[0] as string, argv.slice(1), { stdio: ["pipe", "pipe", "pipe"] });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let depasse = false;
    const minuterie = setTimeout(() => {
      depasse = true;
      p.kill("SIGKILL");
    }, delaiS * 1000);
    p.stdout.on("data", (b: Buffer) => out.push(b));
    p.stderr.on("data", (b: Buffer) => err.push(b));
    p.once("error", (e) => {
      clearTimeout(minuterie);
      echec(e);
    });
    p.once("close", (code) => {
      clearTimeout(minuterie);
      fin({ code, stdout: Buffer.concat(out), stderr: Buffer.concat(err), delaiDepasse: depasse });
    });
    p.stdin.on("error", () => undefined);
    p.stdin.end(entree);
  });
}

function route(
  chemin: string,
  traiter: (q: FastifyRequest, r: FastifyReply) => Promise<unknown>,
): DefinitionRoute {
  return { methode: "POST", chemin, processus: ["toolhost"], acces: "enveloppe", traiter };
}

/** `api_sandbox_lint` : diagnostics de `ruff check` au format de Monaco ; toute panne rendue dans `error`. */
async function analyser(q: FastifyRequest): Promise<Dict> {
  const d = parseBody(q, schemaCorpsDiagnostics);
  const nom = d.filename ?? "file.py";
  if (!nom.endsWith(".py")) return { diagnostics: [] };
  const ruff = trouverRuff();
  if (ruff === null) return { diagnostics: [], error: "ruff not found on server" };
  try {
    const stdin = encodeUtf8Strict(d.content);
    const p = await executer(
      [
        ruff,
        "check",
        "--isolated",
        "--stdin-filename",
        nomDe(nom),
        "--output-format",
        "json",
        "--select",
        "E,F,W,I",
        "-",
      ],
      stdin,
      10,
    );
    if (p.delaiDepasse) throw new Error(`Command '${ruff}' timed out after 10 seconds`);
    const brut: unknown = JSON.parse(p.stdout.length ? p.stdout.toString("utf-8") : "[]");
    if (!Array.isArray(brut)) throw new Error("diagnostics illisibles");
    const diagnostics = parseRuffDiagnostics(brut).map((x) => ({
      row: x.location.row,
      col: x.location.column,
      end_row: x.end_location?.row ?? x.location.row,
      end_col: x.end_location?.column ?? x.location.column + 1,
      code: x.code ?? null,
      message: x.message,
      severity: x.code?.startsWith("E") || x.code?.startsWith("F") ? 8 : 4,
    }));
    return { diagnostics };
  } catch (e) {
    return { diagnostics: [], error: e instanceof Error ? e.message : String(e) };
  }
}

/** `ruff format` of a Python file; a syntax error gives 422 with ruff's message. */
async function formater(q: FastifyRequest): Promise<Dict> {
  const d = parseBody(q, schemaCorpsDiagnostics);
  const code = d.content;
  const nom = d.filename || "file.py";
  if (!nom.endsWith(".py") && !nom.endsWith(".pyi"))
    throw new HttpError(400, "Formatage disponible pour Python seulement");
  const octets = encodeUtf8Strict(code);
  if (octets.length > FORMAT_MAX_BYTES)
    throw new HttpError(413, "Fichier trop gros pour le formatage (2 Mo max)");
  const ruff = trouverRuff();
  if (ruff === null) throw new HttpError(501, "ruff absent du serveur");
  const p = await executer([ruff, "format", "--stdin-filename", nomDe(nom), "-"], octets, 15);
  if (p.delaiDepasse) throw new HttpError(504, "Formatage trop long");
  if (p.code !== 0) {
    const msg = new TextDecoder("utf-8").decode(p.stderr).trim();
    const premiere = msg.split(/\r\n|\r|\n/u, 1)[0] || "Formatage impossible";
    throw new HttpError(422, Array.from(premiere).slice(0, 300).join(""));
  }
  return { content: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(p.stdout) };
}

export function routesOutils(): DefinitionRoute[] {
  return [
    route("/api/sandbox/lint", async (q, r) => jsonReply(r, await analyser(q))),
    route("/api/sandbox/format", async (q, r) => jsonReply(r, await formater(q))),
  ];
}
