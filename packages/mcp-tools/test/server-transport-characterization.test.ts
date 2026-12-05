// SPDX-License-Identifier: MIT
/** packages/mcp-tools/test/server-transport-characterization.test.ts — what the MCP service reads and writes, form by form: message bodies, SSE session ids, page cursors, tool result texts, error texts, titles, tool value texts. */
import { request } from "node:http";
import type { IncomingHttpHeaders } from "node:http";

import type { Dict } from "@elpis/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { asStr, err, foldConfusable, ok, unquote } from "../src/boite";
import type { ContexteAppel } from "../src/contexte";
import { contenuElide } from "../src/contenu-elide";
import { ouvrirEnMemoire } from "../src/memoire";
import type { ConnexionEnMemoire } from "../src/memoire";
import { decoderCurseur, encoderCurseur, ServeurOutils } from "../src/serveur";
import type { TypedToolDefinition } from "../src/serveur";
import { forwarded, text } from "../src/tool-arguments-schema";
import type { ToolArgumentsSchema } from "../src/tool-arguments-schema";
import { ClientBrut } from "./aides";
import { demarrerTs } from "./differentiel";
import type { Cible } from "./differentiel";
import { detaguer, taguer } from "./vecteurs";

const definition = (name: string): Dict => ({
  name,
  description: "d",
  inputSchema: { type: "object", properties: {}, additionalProperties: true },
});

/** Arguments as the `raw` tool received them (float wrappers and long integers tagged `$f` and `$i`). */
const received: unknown[] = [];
const tag = (v: unknown): string => JSON.stringify(taguer(v));

class Shown {
  toString(): string {
    return "shown!";
  }
}

/** Values a handler returns, by name (`$f`: float wrapper of the "valeurs" decoding, `$i`: long integer). */
const RESULTS: Readonly<Record<string, unknown>> = {
  undefinedMember: { ok: true, a: undefined, b: [undefined, 1] },
  bigint: { n: 2n ** 70n, m: -(2n ** 64n) },
  floatWrapper: detaguer({ a: { $f: "1.0" }, b: { $f: "1e+16" }, c: { $f: "-0.0" } }),
  nonFinite: { nan: NaN, inf: Infinity, w: detaguer({ $f: "-inf" }) },
  smallFractions: [0.00001, 0.000015, 1e-7, 0.0001, 0.5, 1e21, 123456789.125],
  loneSurrogate: { t: "a\ud800b" },
  controls: { t: '\u0000\u001f\u007f\u2028é"\\' },
  classInstance: { x: new Shown() },
  map: { m: new Map([["a", 1]]) },
  nestedBuffer: { b: Buffer.from("abc") },
  text: "plain text",
  topBigint: 12345678901234567890n,
  envelope: err("bad_path", "chemin — é", { fix: "relatif" }),
  envelopeNumbers: err("bad", "m", { n: detaguer({ $f: "2.0" }), big: 2n ** 60n, nan: NaN }),
};

function tool<S extends ToolArgumentsSchema>(
  nom: string,
  args: S,
  traiter: (args: z.output<S>, ctx: ContexteAppel, raw: Dict) => unknown,
): TypedToolDefinition<S> {
  return { nom, famille: "todo", definition: definition(nom), arguments: args, traiter };
}

function server(): ServeurOutils {
  const s = new ServeurOutils({ version: "1", limiteDebit: null, limiteConcurrence: null, taillePage: 2 });
  const none = z.object({});
  s.enregistrerFamille("todo", [
    tool("form", z.object({ name: text() }), (a) => RESULTS[a.name]),
    tool("raw", z.object({ a: forwarded() }), (_a, _ctx, raw) => {
      received.push(raw);
      return ok();
    }),
    tool("echo", z.object({ a: forwarded() }), (_a, _ctx, raw) => raw["a"]),
    tool("boom", none, () => {
      throw new Error("boum");
    }),
    tool("pw_a11y", none, () => ok()),
    tool("x__y", none, () => ok()),
    tool("3d_view", none, () => ok()),
  ]);
  s.enregistrerFamille(
    "memory",
    [],
    [
      {
        nom: "r",
        modele: "demo://{a}/{b}",
        description: "d",
        mimeType: "text/plain",
        tags: [],
        lire: () => {
          throw new Error("nope");
        },
      },
    ],
  );
  return s;
}

interface Answer {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly text: string;
}

function send(
  base: string,
  method: string,
  path: string,
  headers: Record<string, string>,
  body?: Buffer | string,
): Promise<Answer> {
  const u = new URL(base);
  return new Promise((done, fail) => {
    const r = request(
      {
        host: u.hostname,
        port: u.port,
        method,
        path,
        headers: { connection: "close", ...headers },
        agent: false,
      },
      (res) => {
        const parts: Buffer[] = [];
        res.on("data", (m: Buffer) => parts.push(m));
        res.on("end", () =>
          done({
            status: res.statusCode ?? 0,
            headers: res.headers,
            text: Buffer.concat(parts).toString("utf8"),
          }),
        );
        res.on("error", fail);
      },
    );
    r.on("error", fail);
    r.end(body);
  });
}

const PING = '{"jsonrpc":"2.0","id":7,"method":"ping"}';
const call = (args: string): string =>
  `{"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"raw","arguments":${args}}}`;
const JSON_TYPES = { "content-type": "application/json", accept: "application/json, text/event-stream" };
const INIT = JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } },
});
const pingEvent = (id: number): string =>
  `event: message\r\ndata: {"jsonrpc":"2.0","id":${id},"result":{}}\r\n\r\n`;
const OK_EVENT =
  'event: message\r\ndata: {"jsonrpc":"2.0","id":8,"result":{"content":[{"type":"text","text":"{\\"ok\\":true}"}],"structuredContent":{"ok":true},"isError":false}}\r\n\r\n';
const transportError = (code: number, message: string): string =>
  JSON.stringify({ jsonrpc: "2.0", id: "server-error", error: { code, message } });

describe("message bodies posted to the streamable HTTP transport", () => {
  let target: Cible;
  let session: Record<string, string>;

  beforeAll(async () => {
    target = await demarrerTs({ serveur: server(), verificateur: null, transport: "http" });
    const opened = await send(target.base, "POST", "/mcp", JSON_TYPES, INIT);
    session = {
      ...JSON_TYPES,
      "mcp-session-id": String(opened.headers["mcp-session-id"]),
      "mcp-protocol-version": "2025-06-18",
    };
    await send(
      target.base,
      "POST",
      "/mcp",
      session,
      '{"jsonrpc":"2.0","method":"notifications/initialized"}',
    );
  });

  afterAll(async () => {
    await target.arreter();
  });

  const deep = `{"jsonrpc":"2.0","id":9,"method":"ping","params":{"a":${"[".repeat(10_000)}${"]".repeat(10_000)}}}`;
  const rows: readonly (readonly [string, Buffer | string, number, string, string | null])[] = [
    ["plain message", PING, 200, pingEvent(7), null],
    ["byte order mark", "\ufeff" + PING, 200, pingEvent(7), null],
    [
      "UTF-16 with its mark",
      Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(PING, "utf16le")]),
      200,
      pingEvent(7),
      null,
    ],
    [
      "invalid UTF-8",
      Buffer.from([0x7b, 0xff, 0x7d]),
      500,
      transportError(-32603, "Error handling POST request: codec can't decode bytes: invalid start byte"),
      null,
    ],
    [
      "not JSON",
      "{pas json",
      400,
      transportError(
        -32700,
        "Parse error: Expecting property name enclosed in double quotes: line 1 column 2 (char 1)",
      ),
      null,
    ],
    [
      "truncated JSON",
      "[1, 2",
      400,
      transportError(-32700, "Parse error: Expecting ',' delimiter: line 1 column 6 (char 5)"),
      null,
    ],
    ["batch", `[${PING}]`, 400, transportError(-32602, "Validation error: invalid JSON-RPC message"), null],
    [
      "nesting deeper than 9,994 levels",
      deep,
      500,
      transportError(
        -32603,
        "Error handling POST request: maximum recursion depth exceeded while decoding a JSON document",
      ),
      null,
    ],
    [
      "integer of 4,301 digits",
      call(`{"a":${"9".repeat(4301)}}`),
      500,
      transportError(
        -32603,
        "Error handling POST request: Exceeds the limit (4300 digits) for integer string conversion",
      ),
      null,
    ],
    ["NaN token in the arguments", call('{"a":NaN}'), 200, OK_EVENT, '{"a":null}'],
    ["Infinity token in the arguments", call('{"a":Infinity}'), 200, OK_EVENT, '{"a":null}'],
    ["number beyond the doubles", call('{"a":1e999}'), 200, OK_EVENT, '{"a":null}'],
    ["lone surrogate escape", call('{"a":"x\\ud800"}'), 200, OK_EVENT, '{"a":"x\\ud800"}'],
    ["duplicate key", call('{"a":1,"a":2}'), 200, OK_EVENT, '{"a":2}'],
    ["minus zero", call('{"a":-0}'), 200, OK_EVENT, '{"a":0}'],
    [
      "float and long integer forms",
      call('{"a":[1.0,12345678901234567890,2.5,100.0]}'),
      200,
      OK_EVENT,
      '{"a":[{"$f":1},{"$i":"12345678901234567890"},2.5,{"$f":100}]}',
    ],
  ];
  it.each(rows)("%s", async (_name, body, status, text, args) => {
    received.length = 0;
    const r = await send(target.base, "POST", "/mcp", session, body);
    expect([r.status, r.text]).toEqual([status, text]);
    expect(received.length === 0 ? null : tag(received[0])).toBe(args);
  });

  it("a handler echoing forwarded values: integer keys in the order they were sent", async () => {
    const r = await send(
      target.base,
      "POST",
      "/mcp",
      session,
      '{"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"echo","arguments":{"a":{"b":1,"2":2,"1":3}}}}',
    );
    const data = JSON.parse(r.text.split("\r\ndata: ")[1] ?? "null") as Dict;
    const content = ((data["result"] as Dict)["content"] as Dict[])[0];
    expect(content?.["text"]).toBe('{"b":1,"2":2,"1":3}');
  });

  it("the first event of a response carries jsonrpc, id, then result", async () => {
    const r = await send(target.base, "POST", "/mcp", JSON_TYPES, INIT);
    expect(
      r.text.startsWith('event: message\r\ndata: {"jsonrpc":"2.0","id":1,"result":{"protocolVersion"'),
    ).toBe(true);
  });

  it("an unknown family and a refused origin are answered in json.dumps form", async () => {
    const family = await send(target.base, "POST", "/mcp/Zzz", JSON_TYPES, INIT);
    expect([family.status, family.text]).toEqual([404, '{"error": "famille d\'outils inconnue : zzz"}']);
    const origin = await send(
      target.base,
      "POST",
      "/mcp",
      { ...JSON_TYPES, origin: "https://evil.example" },
      INIT,
    );
    expect([origin.status, origin.text]).toEqual([403, '{"error": "origine non autorisée"}']);
  });
});

describe("message bodies and session ids of the SSE transport", () => {
  let target: Cible;
  let endpoint = "";
  let id = "";
  let close: () => void = () => undefined;

  beforeAll(async () => {
    target = await demarrerTs({ serveur: server(), verificateur: null, transport: "sse" });
    const u = new URL(target.base);
    const first = await new Promise<string>((done) => {
      const r = request(
        {
          host: u.hostname,
          port: u.port,
          path: "/sse",
          headers: { accept: "text/event-stream" },
          agent: false,
        },
        (res) => {
          close = () => res.destroy();
          let buffer = "";
          res.on("data", (m: Buffer) => {
            buffer += m.toString("utf8");
            if (buffer.includes("\r\n\r\n")) done(buffer);
          });
        },
      );
      r.end();
    });
    endpoint = /data: (\S+)/u.exec(first)?.[1] ?? "";
    id = endpoint.split("=")[1] ?? "";
  });

  afterAll(async () => {
    close();
    await target.arreter();
  });

  const TYPE = { "content-type": "application/json" };
  const bodies: readonly (readonly [string, Buffer | string, number, string])[] = [
    ["plain message", PING, 202, "Accepted"],
    ["byte order mark", "\ufeff" + PING, 400, "Could not parse message"],
    ["invalid UTF-8", Buffer.from([0x7b, 0xff, 0x7d]), 400, "Could not parse message"],
    ["lone surrogate escape", PING.replace("ping", "x\\ud800"), 400, "Could not parse message"],
    ["NaN token in the arguments", call('{"a":NaN}'), 202, "Accepted"],
    ["not JSON", "{x", 400, "Could not parse message"],
  ];
  it.each(bodies)("%s", async (_name, body, status, text) => {
    const r = await send(target.base, "POST", endpoint, TYPE, body);
    expect([r.status, r.text]).toEqual([status, text]);
  });

  it("session_id forms", async () => {
    const hyphens = `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20)}`;
    const rows: readonly (readonly [string, number, string])[] = [
      [`session_id=${id}`, 202, "Accepted"],
      [`session_id=${id.toUpperCase()}`, 202, "Accepted"],
      [`session_id=${hyphens}`, 202, "Accepted"],
      [`session_id=urn:uuid:${hyphens}`, 202, "Accepted"],
      [`session_id=uuid:${id}`, 202, "Accepted"],
      [`session_id={${id}}`, 202, "Accepted"],
      [`session_id=%7B${id}%7D`, 202, "Accepted"],
      [`session_id={{${id}}}`, 202, "Accepted"],
      [`session_id=0123&session_id=${id}`, 202, "Accepted"],
      [`session_id=${id}&session_id=0123`, 400, "Invalid session ID"],
      [`session_id=${id.slice(0, 31)}`, 400, "Invalid session ID"],
      ["session_id=", 400, "Invalid session ID"],
      ["x=1", 400, "session_id is required"],
      [`session_id=${"0".repeat(32)}`, 404, "Could not find session"],
    ];
    for (const [query, status, text] of rows) {
      const r = await send(target.base, "POST", `/messages/?${query}`, TYPE, PING);
      expect([r.status, r.text], query).toEqual([status, text]);
    }
  });
});

describe("page cursors", () => {
  it('are base64url of {"o": <offset>} with padding', () => {
    expect([encoderCurseur(2), encoderCurseur(100)]).toEqual(["eyJvIjogMn0=", "eyJvIjogMTAwfQ=="]);
  });

  const encoded = (t: string): string => {
    const b = Buffer.from(t, "utf8").toString("base64url");
    return b + "=".repeat((4 - (b.length % 4)) % 4);
  };
  const rows: readonly (readonly [string, number | "invalid"])[] = [
    ['{"o": 2}', 2],
    ['{"o":2}', 2],
    [' {"o": 4} ', 4],
    ['{"o": -1}', -1],
    ['{"o": 2, "o": 3}', 3],
    ['{"o": 2.0}', "invalid"],
    ['{"o": 2e0}', "invalid"],
    ['{"o": true}', 1],
    ['{"o": false}', 0],
    ['{"o": "2"}', "invalid"],
    ['{"o": 1e20}', "invalid"],
    ['{"o": 99999999999999999999}', "invalid"],
    ['{"o": NaN}', "invalid"],
    ['{"o": null}', "invalid"],
    ['{"p": 2}', "invalid"],
    ["[2]", "invalid"],
  ];
  it.each(rows)("%s", (text, offset) => {
    const cursor = encoded(text);
    let read: number | "invalid";
    try {
      read = decoderCurseur(cursor);
    } catch (e) {
      expect(e).toMatchObject({ code: -32602, message: `Invalid cursor: ${cursor}` });
      read = "invalid";
    }
    expect(read).toBe(offset);
  });
});

describe("tool results and errors as the client reads them", () => {
  let connection: ConnexionEnMemoire;
  let client: ClientBrut;

  beforeAll(async () => {
    connection = await ouvrirEnMemoire(server(), {});
    client = new ClientBrut(connection.transport);
    await client.demarrer();
    await client.initialiser();
  });

  afterAll(async () => {
    await connection.fermer();
  });

  const rows: readonly (readonly [string, string, boolean, string | undefined])[] = [
    ["undefinedMember", '{"ok":true,"a":null,"b":[null,1]}', false, '{"ok":true,"b":[null,1]}'],
    [
      "bigint",
      '{"n":1180591620717411303424,"m":-18446744073709551616}',
      false,
      '{"n":1.1805916207174113e+21,"m":-18446744073709552000}',
    ],
    ["floatWrapper", '{"a":1.0,"b":1e+16,"c":-0.0}', false, '{"a":1,"b":10000000000000000,"c":0}'],
    ["nonFinite", '{"nan":NaN,"inf":Infinity,"w":-Infinity}', false, '{"nan":null,"inf":null,"w":null}'],
    ["smallFractions", "[1e-5,1.5e-5,1e-7,0.0001,0.5,1e+21,123456789.125]", false, undefined],
    ["loneSurrogate", "'utf-8' codec can't encode character: surrogates not allowed", true, undefined],
    [
      "controls",
      '{"t":"\\u0000\\u001f\u007f\u2028é\\"\\\\"}',
      false,
      '{"t":"\\u0000\\u001f\u007f\u2028é\\"\\\\"}',
    ],
    ["classInstance", '{"x":"shown!"}', false, '{"x":{}}'],
    ["map", '{"m":"[object Map]"}', false, '{"m":{}}'],
    ["nestedBuffer", '{"b":"abc"}', false, '{"b":{"type":"Buffer","data":[97,98,99]}}'],
    ["text", "plain text", false, undefined],
    ["topBigint", "12345678901234567890", false, undefined],
    [
      "envelope",
      '{"ok": false, "error": "bad_path", "message": "chemin — é", "fix": "relatif"}',
      true,
      undefined,
    ],
    [
      "envelopeNumbers",
      '{"ok": false, "error": "bad", "message": "m", "n": 2.0, "big": 1152921504606846976, "nan": NaN}',
      true,
      undefined,
    ],
  ];
  it.each(rows)("result %s", async (name, text, isError, structured) => {
    const r = await client.appeler("form", { name });
    const wire = r["structuredContent"] === undefined ? undefined : JSON.stringify(r["structuredContent"]);
    expect([(r["content"] as Dict[])[0]?.["text"], r["isError"], wire]).toEqual([text, isError, structured]);
  });

  it("a handler's failure names the tool between quotes", async () => {
    expect(await client.appeler("boom")).toEqual({
      content: [{ type: "text", text: "Error calling tool 'boom': boum" }],
      isError: true,
    });
  });

  const names: readonly (readonly [string, string, unknown, string])[] = [
    ["tools/call", "o'k", { name: "o'k", arguments: {} }, 'Unknown tool: "o\'k"'],
    ["tools/call", 'a"b', { name: 'a"b', arguments: {} }, "Unknown tool: 'a\"b'"],
    ["tools/call", "a\nb", { name: "a\nb", arguments: {} }, "Unknown tool: 'a\\nb'"],
    ["tools/call", "back\\slash", { name: "back\\slash", arguments: {} }, "Unknown tool: 'back\\\\slash'"],
    ["tools/call", "both'\"", { name: "both'\"", arguments: {} }, "Unknown tool: 'both\\'\"'"],
    ["tools/call", "é", { name: "é", arguments: {} }, "Unknown tool: 'é'"],
    ["prompts/get", "p'q", { name: "p'q" }, 'Unknown prompt: "p\'q"'],
    ["prompts/get", "plain", { name: "plain" }, "Unknown prompt: 'plain'"],
    [
      "resources/read",
      "demo://a'b",
      { uri: "demo://a'b" },
      'Resource not found: Unknown resource: "demo://a\'b"',
    ],
    [
      "resources/read",
      "zzz://x/y",
      { uri: "zzz://x/y" },
      "Resource not found: Unknown resource: 'zzz://x/y'",
    ],
    ["resources/read", "demo://a/b", { uri: "demo://a/b" }, "Error reading resource 'demo://a/b': nope"],
  ];
  it.each(names)("%s %j", async (method, _name, params, message) => {
    const r = await client.requete(method, params as Dict);
    expect((r["error"] as Dict)["message"]).toBe(message);
  });

  it("titles filled from the tool name, page by page", async () => {
    const titles: unknown[] = [];
    let cursor: unknown = undefined;
    do {
      const page = (await client.requete("tools/list", cursor === undefined ? {} : { cursor }))[
        "result"
      ] as Dict;
      titles.push(...(page["tools"] as Dict[]).map((t) => t["title"]));
      cursor = page["nextCursor"];
    } while (cursor !== undefined);
    expect(titles).toEqual(["Form", "Raw", "Echo", "Boom", "Pw A11Y", "X  Y", "3D View"]);
  });
});

describe("text of a tool value", () => {
  const rows: readonly (readonly [string, unknown, string])[] = [
    ["true", true, "True"],
    ["false", false, "False"],
    ["zero", 0, "0"],
    ["negative integer", -3, "-3"],
    ["float wrapper 5.0", detaguer({ $f: "5.0" }), "5.0"],
    ["float wrapper 5.5", detaguer({ $f: "5.5" }), "5.5"],
    ["long integer", 2n ** 70n, "1180591620717411303424"],
    ["list", [1, "a"], "[1, 'a']"],
    ["empty list", [], "[]"],
    ["object", { a: 1 }, "{'a': 1}"],
    ["empty object", {}, "{}"],
    ["object without prototype", Object.create(null) as object, "{}"],
    ["list holding a long integer", [2n ** 70n], "[1180591620717411303424]"],
    ["null", null, ""],
    ["quoted text", "  'x' ", "x"],
  ];
  it.each(rows)("%s", (_name, value, text) => {
    expect([unquote(value), asStr(value, "def")]).toEqual([text, value === null ? "def" : text]);
  });
});

describe("accent and case fold of names", () => {
  const rows: readonly (readonly [string, string])[] = [
    ["Straße", "strasse"],
    ["ÉCOLE", "ecole"],
    ["ﬁchier", "fichier"],
    ["Ὀδυσσεύς", "οδυσσευσ"],
    ["Ⅻ", "xii"],
    ["x𝐀", "xa"],
    ["ǅ", "dz"],
    ["ไม้", "ไม"],
    ["ক্ষ", "কষ"],
    ["a͏b", "a͏b"],
  ];
  it.each(rows)("%s", (name, folded) => {
    expect(foldConfusable(name)).toBe(folded);
  });
});

describe("marker of an elided content", () => {
  const rows: readonly (readonly [string, string])[] = [
    ["abc", "[content elided: 3 chars, sha256 ba7816bf8f01 — re-read the file if needed]"],
    ["a\ud800b", "[content elided: 3 chars, sha256 c2a7b64a2d25 — re-read the file if needed]"],
    ["\udc00", "[content elided: 1 chars, sha256 8a8de823d5ed — re-read the file if needed]"],
  ];
  it.each(rows)("%j", (text, marker) => {
    expect(contenuElide(text)).toBe(marker);
  });
});
