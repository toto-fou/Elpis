// SPDX-License-Identifier: MIT
/** apps/core/test/accounts/stored-settings-characterization.test.ts — pins how `users.settings_json` is read and written today: the decode of the column, the boolean readings of each gate, GET and PUT of /api/settings. */
import { getUserSettings, mergeUserSettings, readUserSettings, reglagesEnJson } from "@elpis/auth";
import { surchargerConfig } from "@elpis/config";
import { schemaCorpsReglages } from "@elpis/contracts";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ecrireReglages, lireReglages } from "../../src/accounts/reglages";
import { compactionActive, resolveMaxRounds, resolveThreshold } from "../../src/context/porte-compaction";
import { enabledIn, toolEnabledIn } from "../../src/images/acces";
import { profilReseauDesReglages } from "../../src/relay/identite";
import { surchargeQuotaRag } from "../../src/rag/quotas";
import { journalMuet } from "../aides";
import { creerBanc } from "../jobs/aides";
import type { Banc } from "../jobs/aides";

let t: BaseDeTest;
let restaurer: () => void;
let n = 0;

beforeAll(async () => {
  t = ouvrirBaseDeTest("sqlite");
  await initialiserBase(t.base);
  restaurer = surchargerConfig({ COMPRESSION_ENABLED: true });
});
afterAll(async () => {
  restaurer();
  await t.fermer();
});

/** A row holding exactly this column text; null stores SQL NULL. */
async function row(text: string | null): Promise<number> {
  n += 1;
  return t.base.insertId(
    "INSERT INTO users(username, pass_salt, pass_hash, created_at, settings_json) VALUES (?, 's', 'h', 0, ?)",
    [`u${n}`, text],
  );
}
const stored = async (uid: number): Promise<unknown> =>
  (await t.base.get("SELECT settings_json AS s FROM users WHERE id=?", [uid]))?.s;

/** The forms a boolean key may hold in a stored object, as JSON text of `{"k": form}`; `absent` is `{}`. */
const BOOLEAN_FORMS: [string, string][] = [
  ["absent", "{}"],
  ["true", '{"k": true}'],
  ["false", '{"k": false}'],
  ["null", '{"k": null}'],
  ["0", '{"k": 0}'],
  ["1", '{"k": 1}'],
  ["0.0", '{"k": 0.0}'],
  ['"false"', '{"k": "false"}'],
  ['"true"', '{"k": "true"}'],
  ['""', '{"k": ""}'],
  ["[]", '{"k": []}'],
  ["{}", '{"k": {}}'],
  ["NaN", '{"k": NaN}'],
];
const withKey = (text: string, key: string): string => text.replace('"k"', `"${key}"`);

describe("decode of the column (getUserSettings: plain JSON values)", () => {
  const TEXTS: [string, string | null][] = [
    ["SQL NULL", null],
    ["empty text", ""],
    ["{}", "{}"],
    ["array", "[1]"],
    ["json null", "null"],
    ["json string", '"x"'],
    ["not json", "pas du json"],
    ["float 1.0 and 1.5", '{"a": 1.0, "b": 1.5}'],
    ["exponent", '{"a": 1e3, "b": 1e400}'],
    ["unsafe integer", '{"a": 9007199254740993}'],
    ["NaN, Infinity literals", '{"a": NaN, "b": Infinity, "c": -Infinity}'],
    ["own __proto__ key", '{"__proto__": {"x": 1}}'],
    ["own constructor key", '{"constructor": 1, "toString": "t"}'],
    ["integer-like keys", '{"b": 1, "2": 2, "1": 3}'],
    ["duplicate key", '{"a": 1, "a": 2}'],
    ["nested unknown", '{"mcp_servers": [{"id": "a", "n": 1.0}], "zz": {"y": [1.0]}}'],
  ];

  it("outcome per stored text, rendered as the JSON the writer would produce", async () => {
    const out: string[] = [];
    for (const [label, text] of TEXTS) {
      const warnings: string[] = [];
      const uid = await row(text);
      const read = await getUserSettings(t.base, uid, (m) => warnings.push(m));
      out.push(`${label} -> ${reglagesEnJson(read)} warned=${warnings.length}`);
    }
    expect(out).toMatchInlineSnapshot(`
      [
        "SQL NULL -> {} warned=0",
        "empty text -> {} warned=0",
        "{} -> {} warned=0",
        "array -> {} warned=0",
        "json null -> {} warned=0",
        "json string -> {} warned=0",
        "not json -> {} warned=1",
        "float 1.0 and 1.5 -> {"a": 1, "b": 1.5} warned=0",
        "exponent -> {"a": 1000, "b": Infinity} warned=0",
        "unsafe integer -> {"a": 9007199254740992} warned=0",
        "NaN, Infinity literals -> {"a": null, "b": null, "c": null} warned=0",
        "own __proto__ key -> {"__proto__": {"x": 1}} warned=0",
        "own constructor key -> {"constructor": 1, "toString": "t"} warned=0",
        "integer-like keys -> {"1": 3, "2": 2, "b": 1} warned=0",
        "duplicate key -> {"a": 2} warned=0",
        "nested unknown -> {"mcp_servers": [{"id": "a", "n": 1}], "zz": {"y": [1]}} warned=0",
      ]
    `);
  });

  it("a missing row gives {} without a warning", async () => {
    const warnings: string[] = [];
    expect(await getUserSettings(t.base, 987_654, (m) => warnings.push(m))).toEqual({});
    expect(warnings).toEqual([]);
  });
});

describe("boolean readings of each gate, per stored form", () => {
  it("image_enabled / image_tool_enabled: enabledIn, toolEnabledIn (`!== false`)", async () => {
    const out: string[] = [];
    for (const [label, text] of BOOLEAN_FORMS) {
      const a = await readUserSettings(t.base, await row(withKey(text, "image_enabled")));
      const b = await readUserSettings(t.base, await row(withKey(text, "image_tool_enabled")));
      out.push(`${label}: image_enabled=${enabledIn(a)} image_tool_enabled(tool only)=${toolEnabledIn(b)}`);
    }
    expect(out).toMatchInlineSnapshot(`
      [
        "absent: image_enabled=true image_tool_enabled(tool only)=true",
        "true: image_enabled=true image_tool_enabled(tool only)=true",
        "false: image_enabled=false image_tool_enabled(tool only)=false",
        "null: image_enabled=true image_tool_enabled(tool only)=true",
        "0: image_enabled=false image_tool_enabled(tool only)=false",
        "1: image_enabled=true image_tool_enabled(tool only)=true",
        "0.0: image_enabled=false image_tool_enabled(tool only)=false",
        ""false": image_enabled=false image_tool_enabled(tool only)=false",
        ""true": image_enabled=false image_tool_enabled(tool only)=false",
        """: image_enabled=false image_tool_enabled(tool only)=false",
        "[]: image_enabled=false image_tool_enabled(tool only)=false",
        "{}: image_enabled=false image_tool_enabled(tool only)=false",
        "NaN: image_enabled=true image_tool_enabled(tool only)=true",
      ]
    `);
  });

  it("compression_enabled: compactionActive (`veritePy`, default false)", async () => {
    const out: string[] = [];
    for (const [label, text] of BOOLEAN_FORMS)
      out.push(
        `${label}: ${compactionActive(await readUserSettings(t.base, await row(withKey(text, "compression_enabled"))))}`,
      );
    expect(out).toMatchInlineSnapshot(`
      [
        "absent: false",
        "true: true",
        "false: false",
        "null: false",
        "0: false",
        "1: true",
        "0.0: false",
        ""false": false",
        ""true": false",
        """: false",
        "[]: false",
        "{}: false",
        "NaN: false",
      ]
    `);
  });

  it("jobs_wake: ServiceJobs.reveilCoupe (`=== false`, absent = wake)", async () => {
    const b: Banc = await creerBanc();
    try {
      const out: string[] = [];
      for (const [label, text] of BOOLEAN_FORMS) {
        await b.t.base.run("UPDATE users SET settings_json=? WHERE id=1", [withKey(text, "jobs_wake")]);
        out.push(`${label}: wake off=${await b.service.reveilCoupe(1, {})}`);
      }
      expect(out).toMatchInlineSnapshot(`
        [
          "absent: wake off=false",
          "true: wake off=false",
          "false: wake off=true",
          "null: wake off=false",
          "0: wake off=true",
          "1: wake off=false",
          "0.0: wake off=true",
          ""false": wake off=true",
          ""true": wake off=true",
          """: wake off=true",
          "[]: wake off=true",
          "{}: wake off=true",
          "NaN: wake off=false",
        ]
      `);
    } finally {
      await b.fermer();
    }
  });
});

describe("other keys read through public functions", () => {
  it("network profile: network_profile_id and forced_network_profile_id (text, trimmed, `texteOu`)", async () => {
    const forms = ['"x"', '" y "', '""', "null", "0", "1", "true", "[]", "{}", "1.5", "NaN"];
    const out: string[] = [];
    for (const f of forms) {
      const own = profilReseauDesReglages(
        await readUserSettings(t.base, await row(`{"network_profile_id": ${f}}`)),
      );
      const forced = profilReseauDesReglages(
        await readUserSettings(
          t.base,
          await row(`{"forced_network_profile_id": ${f}, "network_profile_id": "own"}`),
        ),
      );
      out.push(`${f}: own=${JSON.stringify(own)} forced=${JSON.stringify(forced)}`);
    }
    expect(profilReseauDesReglages({ network_profile_id: "", forced_network_profile_id: "" })).toBe(
      "isolated",
    );
    expect(out).toMatchInlineSnapshot(`
      [
        ""x": own="x" forced="x"",
        "" y ": own="y" forced="y"",
        """: own="isolated" forced="own"",
        "null: own="isolated" forced="isolated"",
        "0: own="isolated" forced="isolated"",
        "1: own="isolated" forced="isolated"",
        "true: own="isolated" forced="isolated"",
        "[]: own="isolated" forced="isolated"",
        "{}: own="isolated" forced="isolated"",
        "1.5: own="isolated" forced="isolated"",
        "NaN: own="isolated" forced="isolated"",
      ]
    `);
  });

  it("compression thresholds and rounds: resolveThreshold, resolveMaxRounds", async () => {
    const forms = [
      "50",
      "0",
      "-3",
      "1.0",
      "1.5",
      '"50"',
      '"x"',
      "null",
      "true",
      "[]",
      "NaN",
      "9007199254740993",
    ];
    const out: string[] = [];
    for (const f of forms) {
      const s = await readUserSettings(
        t.base,
        await row(
          `{"compression_threshold_pct": ${f}, "compression_threshold_tokens": ${f}, "compression_max_rounds": ${f}}`,
        ),
      );
      const pct = resolveThreshold({
        ...s,
        compression_threshold_tokens: 0,
      });
      const tok = resolveThreshold({
        ...s,
        compression_threshold_pct: 0,
      });
      out.push(
        `${f}: pct=${pct.pct}/${pct.mode} tokens=${tok.tokens}/${tok.mode} rounds=${resolveMaxRounds(s)}`,
      );
    }
    expect(out).toMatchInlineSnapshot(`
      [
        "50: pct=50/pct tokens=2048/tokens rounds=50",
        "0: pct=0/auto tokens=0/auto rounds=null",
        "-3: pct=0/auto tokens=0/auto rounds=0",
        "1.0: pct=30/pct tokens=2048/tokens rounds=1",
        "1.5: pct=30/pct tokens=2048/tokens rounds=1",
        ""50": pct=0/auto tokens=0/auto rounds=null",
        ""x": pct=0/auto tokens=0/auto rounds=null",
        "null: pct=0/auto tokens=0/auto rounds=null",
        "true: pct=0/auto tokens=0/auto rounds=null",
        "[]: pct=0/auto tokens=0/auto rounds=null",
        "NaN: pct=0/auto tokens=0/auto rounds=null",
        "9007199254740993: pct=100/pct tokens=4000000/tokens rounds=200",
      ]
    `);
  });

  it("rag_quota override: surchargeQuotaRag keeps the valid keys only", async () => {
    const forms = [
      '{"storage_mb": 10, "collections": 2}',
      '{"storage_mb": 10.0}',
      '{"storage_mb": "10"}',
      '{"storage_mb": -1}',
      '{"storage_mb": 1e9}',
      "[]",
      "null",
      "5",
    ];
    const out: string[] = [];
    for (const f of forms)
      out.push(
        `${f}: ${JSON.stringify(surchargeQuotaRag(await getUserSettings(t.base, await row(`{"rag_quota": ${f}}`))))}`,
      );
    expect(out).toMatchInlineSnapshot(`
      [
        "{"storage_mb": 10, "collections": 2}: {"storage_mb":10,"collections":2}",
        "{"storage_mb": 10.0}: {"storage_mb":10}",
        "{"storage_mb": "10"}: null",
        "{"storage_mb": -1}: null",
        "{"storage_mb": 1e9}: null",
        "[]: null",
        "null: null",
        "5: null",
      ]
    `);
  });
});

describe("GET /api/settings document (lireReglages)", () => {
  it("defaults of an empty row, in order, with the computed keys", async () => {
    const uid = await row("{}");
    const doc = await lireReglages(t.base, uid, journalMuet, "main");
    const keys = Object.keys(doc);
    const defaults = Object.fromEntries(
      Object.entries(doc).filter(([k]) => !["sandbox_path_display", "mascottes_catalogue"].includes(k)),
    );
    expect(keys).toMatchInlineSnapshot(`
      [
        "mcp_servers",
        "shared_mcp_visible",
        "active_mcp_url",
        "system_prompt",
        "assistant_name",
        "editor_dark_mode",
        "dark_mode",
        "dark_mode_auto",
        "skin",
        "welcome_mascot",
        "welcome_mascot_anime",
        "auto_open_editor_on_write",
        "editor_font_size",
        "editor_font_family",
        "editor_tab_size",
        "editor_insert_spaces",
        "editor_word_wrap",
        "editor_minimap",
        "editor_line_numbers",
        "editor_edit_highlight",
        "editor_auto_save",
        "editor_persist_tabs",
        "editor_follow_active",
        "memory_enabled",
        "hide_thinking",
        "agents_enabled",
        "custom_agents",
        "live_shell_enabled",
        "compression_enabled",
        "compression_threshold_pct",
        "compression_threshold_tokens",
        "compression_max_rounds",
        "enable_mcp",
        "voice_input_enabled",
        "voice_reply_enabled",
        "voice_reply_tools_enabled",
        "image_enabled",
        "image_tool_enabled",
        "mascottes_actives",
        "mascottes_catalogue",
        "skin_palette",
        "mascottes_on",
        "sandbox_path_display",
        "enable_model_selector",
        "image_ready",
        "image_available",
        "image_prefs",
      ]
    `);
    expect(defaults).toMatchInlineSnapshot(`
      {
        "active_mcp_url": "",
        "agents_enabled": false,
        "assistant_name": "Elpis",
        "auto_open_editor_on_write": true,
        "compression_enabled": false,
        "compression_max_rounds": 0,
        "compression_threshold_pct": 0,
        "compression_threshold_tokens": 0,
        "custom_agents": [],
        "dark_mode": false,
        "dark_mode_auto": false,
        "editor_auto_save": "off",
        "editor_dark_mode": true,
        "editor_edit_highlight": true,
        "editor_follow_active": false,
        "editor_font_family": "JetBrains Mono",
        "editor_font_size": 14,
        "editor_insert_spaces": true,
        "editor_line_numbers": true,
        "editor_minimap": false,
        "editor_persist_tabs": true,
        "editor_tab_size": 4,
        "editor_word_wrap": "off",
        "enable_mcp": true,
        "enable_model_selector": false,
        "hide_thinking": false,
        "image_available": false,
        "image_enabled": true,
        "image_prefs": {
          "enhance": false,
          "n": 1,
          "ratio": "1:1",
          "side": 1024,
        },
        "image_ready": false,
        "image_tool_enabled": true,
        "live_shell_enabled": true,
        "mascottes_actives": [
          "boite_or",
          "flamme",
          "flamme_bleue",
          "fantome",
          "elpis",
        ],
        "mascottes_on": true,
        "mcp_servers": [],
        "memory_enabled": false,
        "shared_mcp_visible": [],
        "skin": "elpis",
        "skin_palette": "",
        "system_prompt": "",
        "voice_input_enabled": false,
        "voice_reply_enabled": false,
        "voice_reply_tools_enabled": false,
        "welcome_mascot": "boite_or",
        "welcome_mascot_anime": true,
      }
    `);
  });

  it("stored forms come back as stored (no typing), unknown keys of older versions included", async () => {
    const uid = await row(
      '{"dark_mode": "yes", "editor_font_size": "14", "editor_tab_size": 2.0, "enable_mcp": 0, "hide_thinking": null, "old_key": {"a": [1.0, NaN]}, "__proto__": {"p": 1}, "assistant_icon": "x"}',
    );
    const doc = await lireReglages(t.base, uid, journalMuet, "main");
    const picked = Object.fromEntries(
      [
        "dark_mode",
        "editor_font_size",
        "editor_tab_size",
        "enable_mcp",
        "hide_thinking",
        "old_key",
        "assistant_icon",
      ].map((k) => [k, Object.hasOwn(doc, k) ? reglagesEnJson({ v: doc[k] }) : "(absent)"]),
    );
    expect(picked).toMatchInlineSnapshot(`
      {
        "assistant_icon": "(absent)",
        "dark_mode": "{"v": "yes"}",
        "editor_font_size": "{"v": "14"}",
        "editor_tab_size": "{"v": 2}",
        "enable_mcp": "{"v": 0}",
        "hide_thinking": "{"v": null}",
        "old_key": "{"v": {"a": [1, null]}}",
      }
    `);
    expect(Object.hasOwn(doc, "__proto__")).toBe(true);
  });
});

describe("PUT /api/settings (ecrireReglages)", () => {
  const BOOLEENS = [
    "agents_enabled",
    "dark_mode_auto",
    "live_shell_enabled",
    "image_enabled",
    "image_tool_enabled",
    "routine_tool_enabled",
    "voice_input_enabled",
    "voice_reply_enabled",
    "voice_reply_tools_enabled",
    "compression_enabled",
    "welcome_mascot_on",
    "welcome_mascot_anime",
    "jobs_wake",
    "web_step_screenshots",
  ];
  const SENT: [string, unknown][] = [
    ["true", true],
    ["false", false],
    ["1", 1],
    ["0", 0],
    ["null", null],
    ['"false"', "false"],
    ['"0"', "0"],
    ['""', ""],
    ["[]", []],
    ["[0]", [0]],
    ["{}", {}],
    ["NaN", Number.NaN],
  ];

  /** The body schema's reading, then the writer: `refused` when the schema refuses the body. */
  async function write(uid: number, body: unknown): Promise<"refused" | "written"> {
    const parsed = schemaCorpsReglages.safeParse(body);
    if (!parsed.success) return "refused";
    await ecrireReglages(t.base, uid, parsed.data, "main", journalMuet);
    return "written";
  }

  it("a boolean key is written only as a JSON boolean; any other form is refused by the body schema", async () => {
    const uid = await row("{}");
    const out: string[] = [];
    for (const [label, v] of SENT) {
      const outcome = await write(uid, { jobs_wake: v });
      out.push(
        `${label} -> ${outcome === "refused" ? outcome : JSON.stringify((await getUserSettings(t.base, uid))["jobs_wake"])}`,
      );
    }
    expect(out).toEqual([
      "true -> true",
      "false -> false",
      "1 -> refused",
      "0 -> refused",
      "null -> refused",
      '"false" -> refused',
      '"0" -> refused',
      '"" -> refused',
      "[] -> refused",
      "[0] -> refused",
      "{} -> refused",
      "NaN -> refused",
    ]);
    for (const k of BOOLEENS) expect(await write(uid, { [k]: "x" }), k).toBe("refused");
  });

  it("boolean keys sent as another type are refused, nothing is stored", async () => {
    const uid = await row("{}");
    expect(await write(uid, { memory_enabled: 1, enable_mcp: 0, hide_thinking: "x", dark_mode: [] })).toBe(
      "refused",
    );
    expect(await stored(uid)).toBe("{}");
  });

  it("numeric keys: compression thresholds and rounds are clamped before storage; a non-number is refused", async () => {
    const uid = await row("{}");
    const out: string[] = [];
    for (const v of [50, "50", 1.5, -3, "x", null, 9_999_999_999, true]) {
      if ((await write(uid, { compression_threshold_pct: v, compression_max_rounds: v })) === "refused") {
        out.push(`${JSON.stringify(v)} -> refused`);
        continue;
      }
      const s = await getUserSettings(t.base, uid);
      out.push(
        `${JSON.stringify(v)} -> pct=${JSON.stringify(s["compression_threshold_pct"])} rounds=${JSON.stringify(s["compression_max_rounds"])}`,
      );
    }
    expect(out).toEqual([
      "50 -> pct=50 rounds=50",
      '"50" -> refused',
      "1.5 -> pct=30 rounds=1",
      "-3 -> pct=0 rounds=-1",
      '"x" -> refused',
      "null -> refused",
      "9999999999 -> pct=100 rounds=200",
      "true -> refused",
    ]);
  });

  it("unknown keys already stored survive a save; a float written 1.0 is rewritten 1, a bare NaN null", async () => {
    const before =
      '{"old_key": {"a": [1.0, 2.50]}, "nan": NaN, "big": 18446744073709551616, "enable_mcp": false, "assistant_icon": "i"}';
    const uid = await row(before);
    await ecrireReglages(t.base, uid, { dark_mode: true }, "main", journalMuet);
    expect(await stored(uid)).toBe(
      '{"old_key": {"a": [1, 2.5]}, "nan": null, "big": 18446744073709551616, "enable_mcp": false, "assistant_icon": "i", "dark_mode": true}',
    );
    await mergeUserSettings(t.base, uid, (s) => void (s["x"] = 1));
    expect(await stored(uid)).toBe(
      '{"old_key": {"a": [1, 2.5]}, "nan": null, "big": 18446744073709551616, "enable_mcp": false, "assistant_icon": "i", "dark_mode": true, "x": 1}',
    );
  });
});
