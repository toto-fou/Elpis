import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

import { vi } from "vitest";

import { ClientRappel } from "../src/rappel";
import { journalMuet, SVC } from "./aides";

export interface RappelRow {
  name: string;
  call: string;
  path: string;
  status: number;
  text: string;
  result?: unknown;
  hits?: number;
}

const ACCOUNT = { user_id: 1, username: "u" };
const SIGNED = { ...ACCOUNT, chat_id: "c" };
const URL_GIT = "https://h/r.git";

const CALLS: Record<string, (c: ClientRappel) => Promise<unknown>> = {
  introspect: (c) => c.introspectToken("ept_x"),
  identity: async (c) => [await c.identityForUsername("u"), await c.compteRefuse("u")],
  compteParNom: (c) => c.compteParNom("u"),
  hosts: (c) => c.connectorHosts(ACCOUNT),
  scopes: (c) => c.connectorScopes(ACCOUNT),
  available: (c) => c.identifiantGitDisponible(ACCOUNT, URL_GIT),
  saveCredential: (c) => c.enregistrerIdentifiantGit(ACCOUNT, URL_GIT, "u", "tok"),
  importAncien: (c) => c.importAncien(ACCOUNT, Buffer.from("x")),
  ouvrirPr: (c) =>
    c.ouvrirPr(ACCOUNT, { remote_url: URL_GIT, head: "h", base: "b", title: "t", body: "b", draft: false }),
  jobs: (c) => c.jobsDuCompte(ACCOUNT, null),
  resolveSecret: (c) => c.resoudreSecret(SIGNED, { usage: "web-login", origin: "https://o" }),
  matchSecrets: (c) => c.secretsApplicables(SIGNED, { origin: "https://o" }),
  tripwire: (c) => c.declencheur(SIGNED, "n"),
  importAx: (c) =>
    c.importerAx(ACCOUNT, [
      { site: "a", username: "u", password: "p" },
      { site: "b", username: "u", password: "p" },
    ]),
  anchor: (c) => c.ancre(ACCOUNT, "t", "q"),
};

/** One core on a free port answering `path` with the row's reply; the client calls twice, 6 s apart (the short cache keeps a found value, not an empty one). */
export async function playRow(row: RappelRow): Promise<{ result: unknown; hits: number }> {
  let hits = 0;
  const server: Server = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      const same = (req.url ?? "").split("?")[0] === row.path;
      if (same) hits += 1;
      res
        .writeHead(same ? row.status : 404, { "content-type": "application/json" })
        .end(same ? row.text : "{}");
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const client = new ClientRappel({
    appUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    jeton: SVC,
    journal: journalMuet,
  });
  const real = performance.now.bind(performance);
  let offset = 0;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => real() + offset);
  try {
    const call = CALLS[row.call];
    if (call === undefined) throw new Error(`no call ${row.call}`);
    const outcome = () => call(client).catch((e: Error) => ({ thrown: e.message }));
    const result = await outcome();
    offset = 6000;
    await outcome();
    return { result, hits };
  } finally {
    clock.mockRestore();
    server.closeAllConnections();
    await new Promise((ok) => server.close(ok));
  }
}
