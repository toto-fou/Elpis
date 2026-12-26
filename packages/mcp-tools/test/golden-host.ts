// SPDX-License-Identifier: MIT
/** packages/mcp-tools/test/golden-host.ts — test MCP service that serves families as their goldens freeze them (`/mcp`, `/mcp/<family>`, SSE), answers given by the test, families put out of order on demand. */
import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

import type { Dict } from "@elpis/common";

import { getUsername } from "../src/boite";
import type { ContexteAppel } from "../src/contexte";
import { typedToolFromGolden } from "../src/goldens";
import type { Golden } from "../src/goldens";
import { ServiceMcpHttp } from "../src/http";
import { creerVerificateur } from "../src/jetons";
import { ServeurOutils } from "../src/serveur";
import { forwardedArguments } from "../src/tool-arguments-schema";
import { lireGolden } from "./familles-test";

export type Answer = (name: string, family: string, args: Dict, ctx: ContexteAppel) => Promise<Dict> | Dict;

export interface GoldenHost {
  readonly base: string;
  /** Paths received, in order (query included). */
  readonly paths: string[];
  /** Families that answer 503 on `/mcp/<f>` and `/sse/<f>`. */
  readonly down: Set<string>;
  /** Families that never answer (request kept open). */
  readonly silent: Set<string>;
  /** Open HTTP sessions of a family forgotten, as after a restart: 404 at their next request. */
  forgetSessions(family: string): void;
  stop(): Promise<void>;
}

const byDefault: Answer = (name, family, _args, ctx) => ({
  ok: true,
  outil: name,
  famille: family,
  compte: getUsername(ctx),
});

/** Smallest arguments of a tool: each required parameter of the golden gets `"x"`. */
export function requiredArguments(golden: Golden, name: string): Dict {
  const definition = golden.outils.find((d) => d["name"] === name);
  const { required = [] } = (definition?.["inputSchema"] ?? {}) as { readonly required?: readonly string[] };
  return Object.fromEntries(required.map((name) => [name, "x"]));
}

/** Service on a free port: each family of `families` with the definitions of its golden. */
export async function goldenHost(o: {
  families: readonly string[];
  answer?: Answer;
  /** Service token required (Bearer); without it, every call is accepted. */
  token?: string;
}): Promise<GoldenHost> {
  const answer = o.answer ?? byDefault;
  const server = new ServeurOutils();
  for (const f of o.families) {
    const golden = lireGolden(f);
    server.enregistrerFamille(
      f,
      golden.outils.map((d) =>
        typedToolFromGolden(golden, String(d["name"]), {
          arguments: forwardedArguments(d["inputSchema"]),
          traiter: (args, ctx) => answer(String(d["name"]), f, args, ctx),
        }),
      ),
    );
  }
  const service = new ServiceMcpHttp({
    serveur: server,
    verificateur: o.token
      ? creerVerificateur({ jetons: { service: o.token, clients: {}, familles: {} } })
      : null,
    http: "/mcp",
    sse: "/sse",
    porteSurTout: true,
    pingMs: 0,
  });
  const paths: string[] = [];
  const down = new Set<string>();
  const silent = new Set<string>();
  const sessions = new Map<string, string>();
  const forgotten = new Set<string>();
  const srv: Server = createServer((req, res) => {
    paths.push(req.url ?? "");
    const [, mount, family] = (req.url ?? "").split("?")[0]?.split("/") ?? [];
    if ((mount === "mcp" || mount === "sse") && family !== undefined && silent.has(family)) return;
    if ((mount === "mcp" || mount === "sse") && family !== undefined && down.has(family)) {
      res.writeHead(503, { "content-type": "text/plain" }).end("out of order");
      return;
    }
    const sid = req.headers["mcp-session-id"];
    if (typeof sid === "string" && forgotten.has(sid)) {
      res
        .writeHead(404, { "content-type": "application/json" })
        .end('{"jsonrpc":"2.0","error":{"code":-32001,"message":"Session not found"},"id":null}');
      return;
    }
    if (typeof sid === "string" && family !== undefined) sessions.set(sid, family);
    void service.traiter(req, res).then((taken) => {
      if (!taken) res.writeHead(404, { "content-type": "text/plain" }).end("Not Found");
    });
  });
  await new Promise<void>((done) => srv.listen(0, "127.0.0.1", () => done()));
  return {
    base: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`,
    paths: paths,
    down: down,
    silent: silent,
    forgetSessions: (family) => {
      for (const [sid, f] of sessions) if (f === family) forgotten.add(sid);
    },
    stop: async () => {
      await service.fermer();
      srv.closeAllConnections();
      await new Promise<void>((done) => srv.close(() => done()));
    },
  };
}
