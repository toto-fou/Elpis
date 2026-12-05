// SPDX-License-Identifier: MIT
/** apps/core/test/tools/mcp/long-integers-forwarding.test.ts — a tool call of the core with an integer beyond 2^53 (a `bigint`), forwarded over HTTP to a tool server or handed to the server of this process: what each kind of argument gets. */
import "../../moteur-environnement";

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import type { Dict } from "@elpis/common";
import type { ClientMcp } from "@elpis/mcp";
import { forwarded, integer, ok, ServeurOutils, ServiceMcpHttp, text } from "@elpis/mcp-tools";
import type { TypedToolDefinition } from "@elpis/mcp-tools";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { ClientMcpEnProcessus, ClientMcpHttp } from "../../../src/tools/mcp/clients";
import {
  creerServeurEnProcessus,
  enregistrerFamilleEnProcessus,
  oublierServeurEnProcessus,
} from "../../../src/tools/mcp/en-processus";

const LONG = 12345678901234567890n;
const received: unknown[] = [];
const schema = z.strictObject({ n: forwarded(), count: integer().optional(), label: text().optional() });
const tool: TypedToolDefinition<typeof schema> = {
  nom: "forme",
  famille: "todo",
  definition: {
    name: "forme",
    description: "Records its argument.",
    inputSchema: {
      type: "object",
      properties: { n: {}, count: { type: "integer" }, label: { type: "string" } },
      required: ["n"],
      additionalProperties: false,
    },
    _meta: {
      category: { name: "task", label: "Tâches", icon: "ph-list-checks", color: "blue" },
      fastmcp: { tags: ["task"] },
    },
  },
  arguments: schema,
  traiter(args: z.output<typeof schema>): Dict {
    received.push(args.n);
    return ok();
  },
};

const serveur = new ServeurOutils({ limiteDebit: null, limiteConcurrence: null });
serveur.enregistrerFamille("todo", [tool]);
const service = new ServiceMcpHttp({ serveur, verificateur: null, http: "/mcp", pingMs: 0 });
const target = createServer((req, res) => void service.traiter(req, res));
let http: ClientMcpHttp;
let inProcess: ClientMcpEnProcessus;

beforeAll(async () => {
  await new Promise<void>((fin) => target.listen(0, "127.0.0.1", () => fin()));
  http = new ClientMcpHttp(`http://127.0.0.1:${(target.address() as AddressInfo).port}/mcp`);
  await http.connecter(new AbortController().signal);
  creerServeurEnProcessus({ limiteDebit: null, limiteConcurrence: null });
  enregistrerFamilleEnProcessus("todo", [tool]);
  inProcess = new ClientMcpEnProcessus({ name: "t", families: ["todo"] });
  await inProcess.connecter(new AbortController().signal);
});

afterAll(async () => {
  await http.fermer();
  await inProcess.fermer();
  oublierServeurEnProcessus();
  await service.fermer();
  target.closeAllConnections();
  await new Promise<void>((fin) => target.close(() => fin()));
});

/** What the tool got and the refusal text, if any, for one call of `client`. */
async function call(client: ClientMcp, args: Dict): Promise<{ received: unknown[]; refusal: string | null }> {
  received.length = 0;
  const r = await client.appelerOutil("forme", args, {
    meta: { username: "alice" },
    signal: new AbortController().signal,
  });
  const content = (r["content"] as Dict[] | undefined)?.[0]?.["text"];
  return { received: [...received], refusal: r["isError"] === true ? String(content) : null };
}

describe.each([
  ["forwarded over HTTP", () => http],
  ["handed to the server of this process", () => inProcess],
] as const)("a call %s", (_label, client) => {
  it("a forwarded argument keeps the digits", async () => {
    expect(await call(client(), { n: LONG })).toEqual({ received: [LONG], refusal: null });
  });

  it("an integer argument beyond 2^53 is refused, naming the argument; text keeps its digits", async () => {
    const refused = await call(client(), { n: 1, count: LONG });
    expect(refused.received).toEqual([]);
    expect(refused.refusal).toContain(`count: expected an integer, got ${LONG}`);
    expect(await call(client(), { n: 1, label: String(LONG) })).toEqual({ received: [1], refusal: null });
    expect((await call(client(), { n: 1, label: LONG })).refusal).toContain(
      `label: expected text, got ${LONG}`,
    );
  });
});
