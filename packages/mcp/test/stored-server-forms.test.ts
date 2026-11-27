// SPDX-License-Identifier: MIT
/** packages/mcp/test/stored-server-forms.test.ts — how a personal MCP server stored in the account settings is read: each field form, whole shapes, the settings that carry the list, and the agents' list. */
import "./environnement";

import type { Base } from "@elpis/db";
import { afterEach, describe, expect, it } from "vitest";

import {
  brancherCoffreMcp,
  drapeauSecret,
  oublierVerdictsUrl,
  personalToConfig,
  resolveForAgents,
  resolvePersonal,
} from "../src";
import { capturerJournal, coffreSimule } from "./aides";

type Dict = Record<string, unknown>;

capturerJournal();

const BASE = {} as Base;
const ABSENT = Symbol("absent");
const BASE_ENTRY: Dict = {
  id: "p1",
  name: "Srv",
  type: "http",
  url: "https://x/mcp",
  visible: true,
  auth_mode: "",
  auth_user: "",
};

/** Row builder: keeps each row on its own line. */
const r = <T extends unknown[]>(...row: T): T => row;

afterEach(() => brancherCoffreMcp(null));

/** Plain JSON copy, so a `thrown` text and a config compare by value. */
function plain(v: unknown): unknown {
  return JSON.parse(JSON.stringify(v ?? null));
}

async function attempt<T>(run: () => Promise<T>): Promise<unknown> {
  try {
    return plain(await run());
  } catch (e) {
    return { thrown: String(e) };
  }
}

/** The flag, the config and the resolved config of one stored entry (the resolved one is "same" when it equals the config). */
async function outcome(entry: unknown): Promise<unknown> {
  oublierVerdictsUrl();
  brancherCoffreMcp(coffreSimule().coffre);
  const config = await attempt(() => personalToConfig(entry, { confiance: true }));
  const id = typeof entry === "object" && entry !== null ? (entry as Dict)["id"] : undefined;
  const resolved = await attempt(() =>
    resolvePersonal(BASE, 1, { mcp_servers: [entry] }, id, { confiance: true }),
  );
  return {
    flag: drapeauSecret(entry),
    config,
    resolved: JSON.stringify(config) === JSON.stringify(resolved) ? "same" : resolved,
  };
}

const ENTRY_TABLES: { field: string; rows: [string, unknown, unknown][] }[] = [
  {
    field: "id",
    rows: [
      r("'p1'", "p1", {
        flag: null,
        config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("5", 5, {
        flag: null,
        config: { id: 5, name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("''", "", {
        flag: null,
        config: { id: "", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("null", null, {
        flag: null,
        config: { id: null, name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("true", true, {
        flag: null,
        config: { id: true, name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("['p1']", ["p1"], {
        flag: null,
        config: { id: ["p1"], name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("absent", ABSENT, {
        flag: null,
        config: { name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
    ],
  },
  {
    field: "name",
    rows: [
      r("'Srv'", "Srv", {
        flag: null,
        config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("''", "", {
        flag: null,
        config: { id: "p1", name: "", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r(
        "'xxxxxxxxxxxxxxxxxxxxxxx",
        "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
        {
          flag: null,
          config: {
            id: "p1",
            name: "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
            type: "http",
            url: "https://x/mcp",
            auth_mode: "",
            auth_user: "",
          },
          resolved: "same",
        },
      ),
      r("5", 5, {
        flag: null,
        config: { id: "p1", name: 5, type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("null", null, {
        flag: null,
        config: { id: "p1", name: null, type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("true", true, {
        flag: null,
        config: { id: "p1", name: true, type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("absent", ABSENT, {
        flag: null,
        config: { id: "p1", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
    ],
  },
  {
    field: "type",
    rows: [
      r("'http'", "http", {
        flag: null,
        config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("'sse'", "sse", {
        flag: null,
        config: { id: "p1", name: "Srv", type: "sse", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("'SSE'", "SSE", {
        flag: null,
        config: { id: "p1", name: "Srv", type: "SSE", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("' http '", " http ", {
        flag: null,
        config: { id: "p1", name: "Srv", type: " http ", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("'stdio'", "stdio", {
        flag: null,
        config: { id: "p1", name: "Srv", type: "stdio", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("'STDIO'", "STDIO", {
        flag: null,
        config: { id: "p1", name: "Srv", type: "STDIO", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("'ws'", "ws", {
        flag: null,
        config: { id: "p1", name: "Srv", type: "ws", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("''", "", {
        flag: null,
        config: { id: "p1", name: "Srv", type: "", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("5", 5, {
        flag: null,
        config: { id: "p1", name: "Srv", type: 5, url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("null", null, {
        flag: null,
        config: { id: "p1", name: "Srv", type: null, url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("true", true, {
        flag: null,
        config: { id: "p1", name: "Srv", type: true, url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("absent", ABSENT, {
        flag: null,
        config: { id: "p1", name: "Srv", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
    ],
  },
  {
    field: "url",
    rows: [
      r("'https://x/mcp'", "https://x/mcp", {
        flag: null,
        config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("'  https://x/mcp '", "  https://x/mcp ", {
        flag: null,
        config: {
          id: "p1",
          name: "Srv",
          type: "http",
          url: "  https://x/mcp ",
          auth_mode: "",
          auth_user: "",
        },
        resolved: "same",
      }),
      r("''", "", {
        flag: null,
        config: { id: "p1", name: "Srv", type: "http", url: "", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("5", 5, {
        flag: null,
        config: { id: "p1", name: "Srv", type: "http", url: 5, auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("null", null, {
        flag: null,
        config: { id: "p1", name: "Srv", type: "http", url: null, auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("true", true, {
        flag: null,
        config: { id: "p1", name: "Srv", type: "http", url: true, auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("['u']", ["u"], {
        flag: null,
        config: { id: "p1", name: "Srv", type: "http", url: ["u"], auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("absent", ABSENT, {
        flag: null,
        config: { id: "p1", name: "Srv", type: "http", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
    ],
  },
  {
    field: "command",
    rows: [
      r("'c'", "c", {
        flag: null,
        config: {
          id: "p1",
          name: "Srv",
          type: "http",
          url: "https://x/mcp",
          auth_mode: "",
          auth_user: "",
          command: "c",
        },
        resolved: "same",
      }),
      r("' c '", " c ", {
        flag: null,
        config: {
          id: "p1",
          name: "Srv",
          type: "http",
          url: "https://x/mcp",
          auth_mode: "",
          auth_user: "",
          command: " c ",
        },
        resolved: "same",
      }),
      r("''", "", {
        flag: null,
        config: {
          id: "p1",
          name: "Srv",
          type: "http",
          url: "https://x/mcp",
          auth_mode: "",
          auth_user: "",
          command: "",
        },
        resolved: "same",
      }),
      r("5", 5, {
        flag: null,
        config: {
          id: "p1",
          name: "Srv",
          type: "http",
          url: "https://x/mcp",
          auth_mode: "",
          auth_user: "",
          command: 5,
        },
        resolved: "same",
      }),
      r("null", null, {
        flag: null,
        config: {
          id: "p1",
          name: "Srv",
          type: "http",
          url: "https://x/mcp",
          auth_mode: "",
          auth_user: "",
          command: null,
        },
        resolved: "same",
      }),
      r("absent", ABSENT, {
        flag: null,
        config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
    ],
  },
  {
    field: "visible",
    rows: [
      r("true", true, {
        flag: null,
        config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("false", false, {
        flag: null,
        config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("0", 0, {
        flag: null,
        config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("1", 1, {
        flag: null,
        config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("'false'", "false", {
        flag: null,
        config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("null", null, {
        flag: null,
        config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("absent", ABSENT, {
        flag: null,
        config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
    ],
  },
  {
    field: "auth_mode",
    rows: [
      r("''", "", {
        flag: null,
        config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("'bearer'", "bearer", {
        flag: null,
        config: {
          id: "p1",
          name: "Srv",
          type: "http",
          url: "https://x/mcp",
          auth_mode: "bearer",
          auth_user: "",
        },
        resolved: "same",
      }),
      r("'BEARER'", "BEARER", {
        flag: null,
        config: {
          id: "p1",
          name: "Srv",
          type: "http",
          url: "https://x/mcp",
          auth_mode: "BEARER",
          auth_user: "",
        },
        resolved: "same",
      }),
      r("'basic'", "basic", {
        flag: null,
        config: {
          id: "p1",
          name: "Srv",
          type: "http",
          url: "https://x/mcp",
          auth_mode: "basic",
          auth_user: "",
        },
        resolved: "same",
      }),
      r("'raw'", "raw", {
        flag: null,
        config: {
          id: "p1",
          name: "Srv",
          type: "http",
          url: "https://x/mcp",
          auth_mode: "raw",
          auth_user: "",
        },
        resolved: "same",
      }),
      r("'header'", "header", {
        flag: null,
        config: {
          id: "p1",
          name: "Srv",
          type: "http",
          url: "https://x/mcp",
          auth_mode: "header",
          auth_user: "",
        },
        resolved: "same",
      }),
      r("'bogus'", "bogus", {
        flag: null,
        config: {
          id: "p1",
          name: "Srv",
          type: "http",
          url: "https://x/mcp",
          auth_mode: "bogus",
          auth_user: "",
        },
        resolved: "same",
      }),
      r("5", 5, {
        flag: null,
        config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: 5, auth_user: "" },
        resolved: "same",
      }),
      r("null", null, {
        flag: null,
        config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: null, auth_user: "" },
        resolved: "same",
      }),
      r("absent", ABSENT, {
        flag: null,
        config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_user: "" },
        resolved: "same",
      }),
    ],
  },
  {
    field: "auth_user",
    rows: [
      r("'u'", "u", {
        flag: null,
        config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "u" },
        resolved: "same",
      }),
      r("''", "", {
        flag: null,
        config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("5", 5, {
        flag: null,
        config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: 5 },
        resolved: "same",
      }),
      r("null", null, {
        flag: null,
        config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: null },
        resolved: "same",
      }),
      r("absent", ABSENT, {
        flag: null,
        config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "" },
        resolved: "same",
      }),
    ],
  },
  {
    field: "secret_id",
    rows: [
      r("5", 5, {
        flag: null,
        config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: null,
      }),
      r("'5'", "5", {
        flag: null,
        config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: null,
      }),
      r("'0'", "0", {
        flag: null,
        config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("0", 0, {
        flag: null,
        config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("-1", -1, {
        flag: null,
        config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("1.5", 1.5, {
        flag: null,
        config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("true", true, {
        flag: null,
        config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("null", null, {
        flag: null,
        config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("absent", ABSENT, {
        flag: null,
        config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
    ],
  },
  {
    field: "secret_error",
    rows: [
      r("'not_migrated'", "not_migrated", {
        flag: "not_migrated",
        config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: null,
      }),
      r("'x'", "x", {
        flag: "undecryptable",
        config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: null,
      }),
      r("''", "", {
        flag: null,
        config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
      r("5", 5, {
        flag: "undecryptable",
        config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: null,
      }),
      r("null", null, {
        flag: null,
        config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
        resolved: "same",
      }),
    ],
  },
  {
    field: "extra",
    rows: [
      r("1", 1, {
        flag: null,
        config: {
          id: "p1",
          name: "Srv",
          type: "http",
          url: "https://x/mcp",
          auth_mode: "",
          auth_user: "",
          extra: 1,
        },
        resolved: "same",
      }),
      r("'x'", "x", {
        flag: null,
        config: {
          id: "p1",
          name: "Srv",
          type: "http",
          url: "https://x/mcp",
          auth_mode: "",
          auth_user: "",
          extra: "x",
        },
        resolved: "same",
      }),
      r("null", null, {
        flag: null,
        config: {
          id: "p1",
          name: "Srv",
          type: "http",
          url: "https://x/mcp",
          auth_mode: "",
          auth_user: "",
          extra: null,
        },
        resolved: "same",
      }),
    ],
  },
];

const SHAPE_ROWS = [
  r("text", "x", { flag: null, config: {}, resolved: null }),
  r("integer", 5, { flag: null, config: {}, resolved: null }),
  r("null", null, { flag: null, config: {}, resolved: null }),
  r("list", [1], { flag: null, config: {}, resolved: null }),
  r("empty object", {}, { flag: null, config: {}, resolved: null }),
  r(
    "legacy leftover authorization",
    {
      id: "p1",
      name: "Srv",
      type: "http",
      url: "https://x/mcp",
      visible: true,
      auth_mode: "",
      auth_user: "",
      authorization: "Bearer x",
    },
    {
      flag: "not_migrated",
      config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
      resolved: null,
    },
  ),
  r(
    "legacy leftover headers object",
    {
      id: "p1",
      name: "Srv",
      type: "http",
      url: "https://x/mcp",
      visible: true,
      auth_mode: "",
      auth_user: "",
      headers: { A: "b" },
    },
    {
      flag: "not_migrated",
      config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
      resolved: null,
    },
  ),
  r(
    "legacy leftover empty headers",
    {
      id: "p1",
      name: "Srv",
      type: "http",
      url: "https://x/mcp",
      visible: true,
      auth_mode: "",
      auth_user: "",
      headers: {},
    },
    {
      flag: null,
      config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
      resolved: "same",
    },
  ),
  r(
    "legacy key_scheme only",
    {
      id: "p1",
      name: "Srv",
      type: "http",
      url: "https://x/mcp",
      visible: true,
      auth_mode: "",
      auth_user: "",
      key_scheme: "fernet",
    },
    {
      flag: null,
      config: { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
      resolved: "same",
    },
  ),
  r(
    "stdio with confiance",
    {
      id: "p1",
      name: "Srv",
      type: "stdio",
      url: "https://x/mcp",
      visible: true,
      auth_mode: "",
      auth_user: "",
      command: "c",
    },
    {
      flag: null,
      config: {
        id: "p1",
        name: "Srv",
        type: "stdio",
        url: "https://x/mcp",
        auth_mode: "",
        auth_user: "",
        command: "c",
      },
      resolved: "same",
    },
  ),
];

const SETTINGS_ROWS = [
  r(
    "list",
    [
      {
        id: "p1",
        name: "Srv",
        type: "http",
        url: "https://x/mcp",
        visible: true,
        auth_mode: "",
        auth_user: "",
      },
    ],
    "p1",
    { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
  ),
  r("null", null, "p1", null),
  r("text", "x", "p1", null),
  r("object", { a: 1 }, "p1", null),
  r(
    "list with non-objects",
    [
      1,
      null,
      "x",
      {
        id: "p1",
        name: "Srv",
        type: "http",
        url: "https://x/mcp",
        visible: true,
        auth_mode: "",
        auth_user: "",
      },
    ],
    "p1",
    { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
  ),
  r(
    "duplicate ids first wins",
    [
      {
        id: "p1",
        name: "A",
        type: "http",
        url: "https://x/mcp",
        visible: true,
        auth_mode: "",
        auth_user: "",
      },
      {
        id: "p1",
        name: "B",
        type: "http",
        url: "https://x/mcp",
        visible: true,
        auth_mode: "",
        auth_user: "",
      },
    ],
    "p1",
    { id: "p1", name: "A", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
  ),
  r(
    "id asked as number",
    [{ id: 5, name: "Srv", type: "http", url: "https://x/mcp", visible: true, auth_mode: "", auth_user: "" }],
    5,
    { id: 5, name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
  ),
  r(
    "id asked as text of a number",
    [{ id: 5, name: "Srv", type: "http", url: "https://x/mcp", visible: true, auth_mode: "", auth_user: "" }],
    "5",
    { id: 5, name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
  ),
  r(
    "id asked null",
    [
      {
        id: null,
        name: "Srv",
        type: "http",
        url: "https://x/mcp",
        visible: true,
        auth_mode: "",
        auth_user: "",
      },
    ],
    null,
    { id: null, name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
  ),
  r(
    "id asked absent entry id",
    [
      {
        id: undefined,
        name: "Srv",
        type: "http",
        url: "https://x/mcp",
        visible: true,
        auth_mode: "",
        auth_user: "",
      },
    ],
    undefined,
    { name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
  ),
  r(
    "unknown id",
    [
      {
        id: "p1",
        name: "Srv",
        type: "http",
        url: "https://x/mcp",
        visible: true,
        auth_mode: "",
        auth_user: "",
      },
    ],
    "nope",
    null,
  ),
];

const AGENT_ROWS = [
  r(
    "own servers",
    [
      {
        id: "p1",
        name: "Srv",
        type: "http",
        url: "https://x/mcp",
        visible: true,
        auth_mode: "",
        auth_user: "",
      },
      {
        id: "p2",
        name: "Srv",
        type: "http",
        url: "https://x/mcp",
        visible: false,
        auth_mode: "",
        auth_user: "",
      },
    ],
    [],
    [
      { id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
      { id: "p2", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" },
    ],
  ),
  r("mcp_servers not a list", "x", [], []),
  r("visible text", [], "x", []),
  r("visible null", [], null, []),
  r("visible object", [], { a: 1 }, []),
  r(
    "non-object entries skipped",
    [
      1,
      null,
      {
        id: "p1",
        name: "Srv",
        type: "http",
        url: "https://x/mcp",
        visible: true,
        auth_mode: "",
        auth_user: "",
      },
    ],
    [],
    [{ id: "p1", name: "Srv", type: "http", url: "https://x/mcp", auth_mode: "", auth_user: "" }],
  ),
];

describe("stored personal server: one field at a time", () => {
  for (const t of ENTRY_TABLES)
    it(t.field, async () => {
      for (const [label, form, expected] of t.rows) {
        const entry: Dict = { ...BASE_ENTRY };
        if (form === ABSENT) delete entry[t.field];
        else entry[t.field] = form;
        expect(await outcome(entry), `${t.field} / ${label}`).toEqual(expected);
      }
    });
});

describe("stored personal server: whole shapes", () => {
  it("shapes and legacy leftovers", async () => {
    for (const [label, entry, expected] of SHAPE_ROWS) expect(await outcome(entry), label).toEqual(expected);
  });
});

describe("settings that carry the servers", () => {
  it("resolvePersonal over the stored list", async () => {
    for (const [label, list, id, expected] of SETTINGS_ROWS) {
      oublierVerdictsUrl();
      brancherCoffreMcp(coffreSimule().coffre);
      const out = await attempt(() =>
        resolvePersonal(BASE, 1, { mcp_servers: list }, id, { confiance: true }),
      );
      expect(out, label).toEqual(expected);
    }
  });

  it("resolveForAgents over the stored lists", async () => {
    for (const [label, list, visible, expected] of AGENT_ROWS) {
      oublierVerdictsUrl();
      brancherCoffreMcp(coffreSimule().coffre);
      const out = await attempt(() =>
        resolveForAgents(
          BASE,
          { mcp_servers: list, shared_mcp_visible: visible },
          { confiance: true, proprietaire: 1 },
        ),
      );
      expect(out, label).toEqual(expected);
    }
  });
});
