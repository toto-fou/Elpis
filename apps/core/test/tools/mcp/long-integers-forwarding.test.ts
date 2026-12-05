// SPDX-License-Identifier: MIT
/** apps/core/test/tools/mcp/long-integers-forwarding.test.ts — a tool call of the core forwarded over HTTP to a tool server: what an argument holding an integer beyond 2^53 becomes. */
import "../../moteur-environnement";

import type { Dict } from "@elpis/common";
import { forwarded, ok, ServeurOutils } from "@elpis/mcp-tools";
import type { TypedToolDefinition } from "@elpis/mcp-tools";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { CATEGORIE_TACHES } from "../../../../../packages/mcp-tools/test/aides";
import { demarrerTs } from "../../../../../packages/mcp-tools/test/differentiel";
import { ClientMcpHttp } from "../../../src/tools/mcp/clients";

const received: unknown[] = [];
const schema = z.strictObject({ n: forwarded() });
const tool: TypedToolDefinition<typeof schema> = {
  nom: "forme",
  famille: "todo",
  definition: {
    name: "forme",
    description: "Records its argument.",
    inputSchema: { type: "object", properties: { n: {} }, required: ["n"], additionalProperties: false },
    _meta: { category: CATEGORIE_TACHES, fastmcp: { tags: ["task"] } },
  },
  arguments: schema,
  traiter(args: z.output<typeof schema>): Dict {
    received.push(args.n);
    return ok();
  },
};

let target: Awaited<ReturnType<typeof demarrerTs>>;
let client: ClientMcpHttp;

beforeAll(async () => {
  const serveur = new ServeurOutils({ limiteDebit: null, limiteConcurrence: null });
  serveur.enregistrerFamille("todo", [tool]);
  target = await demarrerTs({ serveur, verificateur: null, transport: "http" });
  client = new ClientMcpHttp(`${target.base}/mcp`);
  await client.connecter(new AbortController().signal);
});

afterAll(async () => {
  await client.fermer();
  await target.arreter();
});

describe("a call forwarded over HTTP", () => {
  it("an integer beyond 2^53 held as a bigint cannot be sent", async () => {
    received.length = 0;
    await expect(
      client.appelerOutil(
        "forme",
        { n: 12345678901234567890n },
        { meta: null, signal: new AbortController().signal },
      ),
    ).rejects.toThrow(/BigInt/u);
    expect(received).toEqual([]);
  });
});
