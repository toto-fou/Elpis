// SPDX-License-Identifier: MIT
/** apps/toolhost/src/preview-tunnel.ts — editor web preview, host side: `CONNECT localhost:PORT` opens a raw connection to a server of the account's sandbox (never to another machine), and the list of its running servers. */
import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";

import { warnThrottled } from "@elpis/common";
import { agentFor, bacDuCompte, estErreurAgent } from "@elpis/sandbox";
import { auditRafale, avecIdentite, IDENTITY_HEADER, verify } from "@elpis/security";

import type { Famille } from "./app";
import { routesOf } from "./routes";
import { jsonReply } from "./base";
import type { AgentClient } from "./files";
import { bearerMatches } from "./porte";
import type { ReglagesPorte } from "./porte";
import { redactedCause } from "./redacted-cause";
import { uidDe } from "./sandbox/routes-me";

export type OpenTunnel = (uid: number, port: number) => Promise<Duplex>;

/** Tunnels of one account; its own agent, which runs in its sandbox, is not trusted to count them. */
const MAX_PER_ACCOUNT = 96;
const TARGET = /^localhost:([1-9][0-9]{0,4})$/u;

const sandboxTunnel: OpenTunnel = async (uid, port) => ((await agentFor(uid)) as AgentClient).tunnel(port);

function refuse(socket: Duplex, status: 400 | 401 | 502 | 503): void {
  socket.end(`HTTP/1.1 ${status} Refused\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`, () =>
    socket.destroy(),
  );
}

/** Same two proofs as the sandbox API: the service token, then the signed identity whose sandbox is reached. Returns what cuts the tunnels, which the HTTP server no longer knows. */
export function installPreviewTunnel(server: Server, gate: ReglagesPorte, open = sandboxTunnel): () => void {
  const tunnels = new Map<number, number>();
  const sockets = new Set<Duplex>();
  server.on("connect", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on("error", () => socket.destroy());
    const signed = req.headers[IDENTITY_HEADER];
    const identity =
      gate.jeton && bearerMatches(req.headers.authorization, gate.jeton) && typeof signed === "string"
        ? verify(signed, gate.jeton, { maxSkewS: gate.decalageMaxS })
        : null;
    if (identity === null) {
      const ip = req.socket.remoteAddress ?? "";
      auditRafale(`${ip}|token|CONNECT`, {
        userId: null,
        username: null,
        action: "toolhost.gate.denied",
        outcome: "failure",
        ip,
        details: { reason: "token", method: "CONNECT", route: "" },
      });
      return refuse(socket, 401);
    }
    const port = Number(TARGET.exec(req.url ?? "")?.[1]);
    if (!(port <= 65535)) return refuse(socket, 400);
    const uid = identity.user_id;
    const held = tunnels.get(uid) ?? 0;
    if (held >= MAX_PER_ACCOUNT) return refuse(socket, 503);
    tunnels.set(uid, held + 1);
    sockets.add(socket);
    socket.once("close", () => {
      sockets.delete(socket);
      const left = (tunnels.get(uid) ?? 1) - 1;
      if (left > 0) tunnels.set(uid, left);
      else tunnels.delete(uid);
    });
    void avecIdentite(identity, () => open(uid, port)).then(
      (upstream) => {
        upstream.on("error", () => upstream.destroy());
        // After a normal end, the pipe closes the socket once everything is sent.
        upstream.once("close", () => void (upstream.readableEnded || socket.destroy()));
        socket.once("close", () => upstream.destroy());
        // Half closed by the core: the browser is gone, a server that does not notice must not keep the tunnel.
        socket.once("end", () => upstream.destroy());
        if (socket.destroyed) return void upstream.destroy();
        socket.write("HTTP/1.1 200 Connection established\r\n\r\n");
        if (head.length > 0) upstream.write(head);
        socket.pipe(upstream).pipe(socket);
      },
      (e: unknown) => {
        if (estErreurAgent(e) && e.code === "no_server") return refuse(socket, 502);
        warnThrottled("[preview] sandbox unreachable", redactedCause(e));
        refuse(socket, 503);
      },
    );
  });
  return () => {
    for (const s of sockets) s.destroy();
  };
}

const route = routesOf("enveloppe");

export function createWebServersFamily(): Famille {
  return {
    nom: "web-servers",
    routes: [
      // A stopped sandbox runs no server: an empty list, not an error. Only the assistant's agent may name its programs.
      route("GET", "/api/sandbox/web-servers", async (req, reply) => {
        try {
          const agent = (await bacDuCompte(uidDe(req))).agent as AgentClient;
          return jsonReply(reply, { servers: await agent.ports() });
        } catch (e) {
          if (!estErreurAgent(e)) throw e;
          warnThrottled("[preview] sandbox servers not listed", redactedCause(e));
          return jsonReply(reply, { servers: [] });
        }
      }),
    ],
  };
}
