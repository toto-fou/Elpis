// SPDX-License-Identifier: MIT
/** apps/toolhost/test/aides-skill-run.ts — helpers of the skill_run tests: call context noting its notifications, members of a tar archive as `tarfile` reads them back, sandbox printing a given output. */
import { createHash } from "node:crypto";

import { trimEndChars } from "@elpis/common";
import type { Dict } from "@elpis/common";
import type { ContexteAppel } from "@elpis/mcp-tools";

import { AgentClient } from "../src/files";
import type { BacShell } from "../src/mcp/shell/pont";
import type { BacTest } from "./files/aides";

/** Sandbox whose command prints `stdout` and exits 0; its agent is the real Python one on `P/work`, where spill files land. */
export function printingSandbox(test: BacTest, stdout: Buffer): BacShell {
  return {
    containerName: "elpis-sb-test",
    sandboxPath: test.sandboxPath,
    networkProfileId: null,
    agent: new AgentClient(test),
    exec: async (_cmd, o = {}) => {
      o.onChunk?.("stdout", stdout);
      return {
        returncode: 0,
        stdout,
        stderr: Buffer.alloc(0),
        duration_s: 0.01,
        timed_out: false,
        executor_tag: "docker.user.test",
        container_id: null,
      };
    },
  };
}

/** Contexte d'appel de test : `ctx.info` noté dans l'ordre, comme la doublure Python. */
export function ctxTest(meta: Dict | null, appels: unknown[] = []): ContexteAppel {
  const noter = async (...x: unknown[]): Promise<void> => void appels.push(x);
  return {
    nomOutil: "skill_run_script",
    meta,
    famille: "skill_run",
    signal: new AbortController().signal,
    log: async (m) => noter("log", m),
    debug: async (m) => noter("debug", m),
    info: async (m) => noter("info", m),
    warning: async (m) => noter("warning", m),
    error: async (m) => noter("error", m),
    reportProgress: async (p, t, m) => noter("progress", p, t ?? null, m ?? null),
  };
}

/** Membres d'une archive tar (ustar + pax `path`/`linkpath`) comme `tarfile` les relit : nom sans `/` final, nature, mode, empreinte. */
export function membresTar(archive: Buffer): Dict[] {
  const sortie: Dict[] = [];
  let pos = 0;
  let pax: Record<string, string> = {};
  const texte = (b: Buffer): string =>
    b.subarray(0, b.indexOf(0) < 0 ? b.length : b.indexOf(0)).toString("utf8");
  while (pos + 512 <= archive.length) {
    const h = archive.subarray(pos, pos + 512);
    if (h.every((x) => x === 0)) break;
    const taille = parseInt(texte(h.subarray(124, 136)) || "0", 8);
    const type = String.fromCharCode(h[156] ?? 0x30);
    const donnees = archive.subarray(pos + 512, pos + 512 + taille);
    pos += 512 + Math.ceil(taille / 512) * 512;
    if (type === "x") {
      pax = {};
      for (let i = 0; i < donnees.length;) {
        const espace = donnees.indexOf(0x20, i);
        const longueur = parseInt(donnees.subarray(i, espace).toString("latin1"), 10);
        const record = donnees.subarray(espace + 1, i + longueur - 1).toString("utf8");
        const egal = record.indexOf("=");
        pax[record.slice(0, egal)] = record.slice(egal + 1);
        i += longueur;
      }
      continue;
    }
    const nom = trimEndChars(pax["path"] ?? texte(h.subarray(0, 100)), "/");
    const e: Dict = {
      nom,
      nature: type === "5" ? "d" : type === "2" ? "l" : type === "0" ? "f" : type,
      mode: parseInt(texte(h.subarray(100, 108)), 8),
    };
    if (type === "0") {
      e["sha256"] = createHash("sha256").update(donnees).digest("hex");
      e["taille"] = taille;
    }
    if (type === "2") e["cible"] = pax["linkpath"] ?? texte(h.subarray(157, 257));
    sortie.push(e);
    pax = {};
  }
  return sortie;
}
