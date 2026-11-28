// SPDX-License-Identifier: MIT
/** apps/core/test/context/context-config-characterization.test.ts — how context_config.json is read: each key's forms and the values its readers give (budgets, texts, tool switches and timeouts, gating, error labels). */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { config, readJsonFile } from "@elpis/config";
import { afterAll, describe, expect, it, vi } from "vitest";

import { ContextBudget } from "../../src/context/budget";
import { chargerContextConfig, ContextConfig } from "../../src/context/config-contexte";

const DIR = mkdtempSync(path.join(tmpdir(), "context-config-"));
writeFileSync(path.join(DIR, "short.md"), "Hello\n");
writeFileSync(path.join(DIR, "blank.md"), "  \n");
afterAll(() => rmSync(DIR, { recursive: true, force: true }));

let fileNo = 0;

/** A file written with `text` and read the way the application reads it. */
function stored(text: string): { file: string; raw: unknown } {
  fileNo += 1;
  const file = path.join(DIR, `c${fileNo}.json`);
  writeFileSync(file, text);
  return { file, raw: readJsonFile(file) };
}

/** Lines the reader writes on stderr while `f` runs, keeping the prefix of each (never a value). */
function traced<T>(f: () => T): [T | string, string[]] {
  const lines: string[] = [];
  const spy = vi.spyOn(process.stderr, "write").mockImplementation(((t: unknown) => {
    lines.push(String(t));
    return true;
  }) as typeof process.stderr.write);
  let out: T | string;
  try {
    out = f();
  } catch (e) {
    out = `throw:${(e as { type?: string }).type ?? (e instanceof Error ? e.name : "?")}`;
  } finally {
    spy.mockRestore();
  }
  const kept = lines
    .map((l) => l.split("\n")[0] ?? "")
    .map((l) => l.split(" "))
    .filter((w) => ["WARNING", "ERROR", "CRITICAL"].includes(w[1] ?? ""))
    .map((w) => `${w[1] ?? ""} ${w[2] ?? ""}`);
  return [out, kept];
}

function attempt(f: () => unknown): unknown {
  try {
    const v = f();
    return v instanceof Set ? [...v].sort() : v;
  } catch (e) {
    return `throw:${(e as { type?: string }).type ?? (e instanceof Error ? e.name : "?")}`;
  }
}

const show = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) => (typeof x === "number" && !Number.isFinite(x) ? String(x) : x));

type Groups = [string[], string][];

function grouped(rows: readonly [string, string][]): Groups {
  const out: Groups = [];
  for (const [label, outcome] of rows) {
    const g = out.find(([, o]) => o === outcome);
    if (g) g[0].push(label);
    else out.push([[label], outcome]);
  }
  return out;
}

function pin(name: string, actual: unknown, expected: unknown): void {
  expect(actual, name).toStrictEqual(expected);
}

const FORMS: readonly [string, string][] = [
  ["absent", ""],
  ["null", "null"],
  ['""', '""'],
  ['"  "', '"  "'],
  ['"x"', '"x"'],
  ['"0.5"', '"0.5"'],
  ['"5"', '"5"'],
  ['" 12 "', '" 12 "'],
  ['"2.9"', '"2.9"'],
  ['"1_000"', '"1_000"'],
  ['"\\uFEFF5"', '"\\uFEFF5"'],
  ['"nan"', '"nan"'],
  ['"inf"', '"inf"'],
  ["2.9", "2.9"],
  ["0", "0"],
  ["1", "1"],
  ["7", "7"],
  ["-4", "-4"],
  ["NaN", "NaN"],
  ["Infinity", "Infinity"],
  ["1e400", "1e400"],
  ["2^64", "18446744073709551616"],
  ["true", "true"],
  ["false", "false"],
  ['"false"', '"false"'],
  ['"oui"', '"oui"'],
  ["[]", "[]"],
  ['["git"]', '["git"]'],
  ["{}", "{}"],
  ['{"a": 1}', '{"a": 1}'],
];

const NODE_FORMS: readonly [string, string][] = [
  ...FORMS,
  ['{"inline": "in"}', '{"inline": "in"}'],
  ['{"inline": "  "}', '{"inline": "  "}'],
  ['{"inline": 7}', '{"inline": 7}'],
  ['{"file": "short.md"}', `{"file": "${DIR}/short.md"}`],
  ['{"file": "blank.md", "inline": "in"}', `{"file": "${DIR}/blank.md", "inline": "in"}`],
  ['{"file": "missing.md", "inline": "in"}', `{"file": "${DIR}/missing.md", "inline": "in"}`],
  ['{"file": 5, "inline": "in"}', '{"file": 5, "inline": "in"}'],
  ['{"file": "", "inline": "in"}', '{"file": "", "inline": "in"}'],
];

function withForm(template: string, form: string): string {
  if (form !== "") return template.replaceAll("$F", form);
  return template
    .replace(/"[^"]*": \$F, /g, "")
    .replace(/, "[^"]*": \$F/g, "")
    .replace(/"[^"]*": \$F/g, "");
}

/** One row per form of `template`, its outcome as `read` gives it. */
function table(
  forms: readonly [string, string][],
  template: string,
  read: (raw: unknown, file: string) => unknown,
): Groups {
  return grouped(
    forms.map(([label, f]) => {
      const { file, raw } = stored(withForm(template, f));
      return [label, show(traced(() => read(raw, file)))];
    }),
  );
}

const BUDGET_KEYS = [
  "output_reserve_ratio",
  "output_reserve_min",
  "reserve_ceiling_ratio",
  "keep_recent_msgs",
  "emit_cap_min_tokens",
  "emit_cap_ratio",
  "emit_cap_max_tokens",
  "sanitize_tool_max_tokens",
  "head_split",
] as const;

/** Window budget of a file: every value, the output reserve and the prompt budget of a 32k window. */
function budgetOf(cfg: ContextConfig): unknown {
  const b = ContextBudget.depuis((key) => cfg.budgetRaw(key));
  return [
    b.outputReserveRatio,
    b.outputReserveMin,
    b.reserveCeilingRatio,
    b.keepRecentMsgs,
    b.emitCapMinTokens,
    b.emitCapRatio,
    b.emitCapMaxTokens,
    b.sanitizeToolMaxTokens,
    b.headSplit,
    attempt(() => b.reserveTokens(32_768, 4096)),
    attempt(() => b.promptBudget(32_768, 4096, 100)),
  ];
}

const TEXT_PATHS = [
  "system_prompt",
  "compression.system_prompt",
  "compression.reinjection_note",
  "context.sandbox_prefix",
  "context.compact_retry",
  "vision.image_caption",
  "result_formatting.fallback_wrapper",
  "memory.header_template",
  "skills.header",
  "assembly.separator",
] as const;

const errorLabel = (cfg: ContextConfig): unknown => attempt(() => cfg.get("errors.boom") ?? null);

/** A long text by its length and its first characters. */
const brief = (v: unknown): unknown =>
  typeof v === "string" && v.length > 60 ? `${v.length}:${v.slice(0, 40)}` : v;

/** Everything the readers give for a file. */
function summary(cfg: ContextConfig): unknown {
  return {
    tpc: cfg.tpc,
    est: attempt(() => cfg.estTokens("x".repeat(100))),
    budget: budgetOf(cfg),
    texts: TEXT_PATHS.map((p) => [
      brief(attempt(() => cfg.text(p, "DEF"))),
      brief(attempt(() => cfg.override(p, "FB"))),
    ]),
    tools: ["read_file", "execute_shell", "x"].map((n) => [
      attempt(() => cfg.toolEnabled(n)),
      attempt(() => cfg.toolDescription(n, "DOC")),
      attempt(() => cfg.toolTimeoutS(n)),
    ]),
    disabled: attempt(() => cfg.disabledTools()),
    gating: [
      attempt(() => cfg.gatingEnabled()),
      attempt(() => cfg.categoryGatedOut("git", "use git now")),
      attempt(() => cfg.categoryGatedOut("git", "nothing")),
    ],
    error: errorLabel(cfg),
    validate: traced(() => cfg.validate()),
  };
}

describe("budgets", () => {
  it("tokens per char", () => {
    pin(
      "tpc",
      table(FORMS, '{"budgets": {"tokens_per_char": $F}}', (raw) => {
        const cfg = new ContextConfig(raw);
        return [cfg.tpc, attempt(() => cfg.estTokens("x".repeat(100)))];
      }),
      EXPECTED["tpc"],
    );
  });

  for (const [key, textPath] of [
    ["warn_system_total", "system_prompt"],
    ["warn_compression_summary", "compression.system_prompt"],
  ] as const) {
    it(key, () => {
      const prompt =
        textPath === "system_prompt"
          ? '"system_prompt": "xxxxxxxx"'
          : '"compression": {"system_prompt": "xxxxxxxx"}';
      pin(
        key,
        table(FORMS, `{"budgets": {"${key}": $F, "tokens_per_char": 1}, ${prompt}}`, (raw) =>
          traced(() => new ContextConfig(raw).validate()),
        ),
        EXPECTED[key],
      );
    });
  }

  it("fail on overrun", () => {
    pin(
      "fail_on_overrun",
      table(
        FORMS,
        '{"budgets": {"warn_system_total": 1, "tokens_per_char": 1, "fail_on_overrun": $F}, "system_prompt": "xxxx"}',
        (_raw, file) => traced(() => chargerContextConfig(file).tpc),
      ),
      EXPECTED["fail_on_overrun"],
    );
  });

  for (const key of BUDGET_KEYS) {
    it(key, () => {
      pin(
        key,
        table(FORMS, `{"budgets": {"${key}": $F}}`, (raw) => budgetOf(new ContextConfig(raw))),
        EXPECTED[key],
      );
    });
  }

  it("the budgets section", () => {
    pin(
      "budgets",
      table(FORMS, '{"budgets": $F}', (raw) => budgetOf(new ContextConfig(raw))),
      EXPECTED["budgets"],
    );
  });
});

describe("texts", () => {
  it("a nested text path", () => {
    pin(
      "text.nested",
      table(NODE_FORMS, '{"context": {"sandbox_prefix": $F}}', (raw) => {
        const cfg = new ContextConfig(raw);
        return [
          attempt(() => cfg.text("context.sandbox_prefix", "DEF")),
          attempt(() => cfg.override("context.sandbox_prefix", "FB")),
        ];
      }),
      EXPECTED["text.nested"],
    );
  });

  it("the root text path", () => {
    pin(
      "text.root",
      table(NODE_FORMS, '{"system_prompt": $F}', (raw) => {
        const cfg = new ContextConfig(raw);
        return [
          attempt(() => cfg.text("system_prompt", "DEF")),
          attempt(() => cfg.override("system_prompt", "FB")),
        ];
      }),
      EXPECTED["text.root"],
    );
  });

  it("a text section", () => {
    pin(
      "text.section",
      table(FORMS, '{"context": $F}', (raw) =>
        attempt(() => new ContextConfig(raw).override("context.compact_retry", "FB")),
      ),
      EXPECTED["text.section"],
    );
  });
});

describe("tools", () => {
  const tool = (raw: unknown): unknown => {
    const cfg = new ContextConfig(raw);
    return [
      attempt(() => cfg.toolEnabled("x")),
      attempt(() => cfg.toolDescription("x", "DOC")),
      attempt(() => cfg.toolTimeoutS("x")),
      attempt(() => cfg.disabledTools()),
    ];
  };
  it("enabled", () =>
    pin("tools.enabled", table(FORMS, '{"tools": {"x": {"enabled": $F}}}', tool), EXPECTED["tools.enabled"]));
  it("description", () =>
    pin(
      "tools.description",
      table(NODE_FORMS, '{"tools": {"x": {"description": $F}}}', tool),
      EXPECTED["tools.description"],
    ));
  it("timeout", () =>
    pin(
      "tools.timeout",
      table(FORMS, '{"tools": {"x": {"timeout_s": $F}}}', tool),
      EXPECTED["tools.timeout"],
    ));
  it("an entry", () =>
    pin("tools.entry", table(FORMS, '{"tools": {"x": $F}}', tool), EXPECTED["tools.entry"]));
  it("the section", () =>
    pin("tools.section", table(FORMS, '{"tools": $F}', tool), EXPECTED["tools.section"]));
});

describe("tool gating", () => {
  const gating = (_raw: unknown, file: string): unknown => {
    const cfg = chargerContextConfig(file);
    return [
      attempt(() => cfg.gatingEnabled()),
      attempt(() => cfg.categoryGatedOut("git", "use git now")),
      attempt(() => cfg.categoryGatedOut("git", "nothing")),
    ];
  };
  it("enabled", () =>
    pin(
      "gating.enabled",
      table(FORMS, '{"tool_gating": {"enabled": $F, "gated": {"git": "keyword:git"}}}', gating),
      EXPECTED["gating.enabled"],
    ));
  it("the map", () =>
    pin(
      "gating.gated",
      table(FORMS, '{"tool_gating": {"enabled": true, "gated": $F}}', gating),
      EXPECTED["gating.gated"],
    ));
  it("a rule", () =>
    pin(
      "gating.rule",
      table(FORMS, '{"tool_gating": {"enabled": true, "gated": {"git": $F}}}', gating),
      EXPECTED["gating.rule"],
    ));
});

describe("error labels", () => {
  const label = (raw: unknown): unknown => errorLabel(new ContextConfig(raw));
  it("an entry", () =>
    pin("errors.entry", table(FORMS, '{"errors": {"boom": $F}}', label), EXPECTED["errors.entry"]));
  it("its message", () =>
    pin(
      "errors.message",
      table(FORMS, '{"errors": {"boom": {"message": $F, "fix": "do it"}}}', label),
      EXPECTED["errors.message"],
    ));
  it("the section", () =>
    pin("errors.section", table(FORMS, '{"errors": $F}', label), EXPECTED["errors.section"]));
});

describe("whole files", () => {
  it("the root of the file", () => {
    pin(
      "root",
      grouped(
        FORMS.filter(([l]) => l !== "absent").map(([label, f]) => [
          label,
          show(
            summary(
              new ContextConfig(JSON.parse(f === "NaN" || f === "Infinity" || f === "1e400" ? "null" : f)),
            ),
          ),
        ]),
      ),
      EXPECTED["root"],
    );
  });

  it("the shipped file", () => {
    const shipped = path.join(config.PROJECT_ROOT, "packages", "config", "context_config.json");
    pin(
      "shipped",
      show(summary(new ContextConfig(JSON.parse(readFileSync(shipped, "utf-8"))))),
      EXPECTED["shipped"],
    );
  });
});

const EXPECTED: Record<string, unknown> = {
  tpc: [
    [
      ["absent", '"  "', '"x"', '"\\uFEFF5"', '"false"', '"oui"', "[]", '["git"]', "{}", '{"a": 1}'],
      "[[0.30303030303030304,30],[]]",
    ],
    [["null", '""'], '[[0.30303030303030304,30],["WARNING [best-effort]"]]'],
    [['"0.5"'], "[[0.5,50],[]]"],
    [['"5"'], "[[5,500],[]]"],
    [['" 12 "'], "[[12,1200],[]]"],
    [['"2.9"', "2.9"], "[[2.9,290],[]]"],
    [['"1_000"'], "[[1000,100000],[]]"],
    [['"nan"', "NaN"], '[["NaN","throw:ValueError"],[]]'],
    [['"inf"', "Infinity", "1e400"], '[["Infinity","throw:OverflowError"],[]]'],
    [["0", "false"], "[[0,0],[]]"],
    [["1", "true"], "[[1,100],[]]"],
    [["7"], "[[7,700],[]]"],
    [["-4"], "[[-4,-400],[]]"],
    [["2^64"], "[[18446744073709552000,1.8446744073709552e+21],[]]"],
  ],
  warn_system_total: [
    [
      [
        "absent",
        "null",
        '""',
        '"  "',
        '"x"',
        '"0.5"',
        '" 12 "',
        '"2.9"',
        '"1_000"',
        '"\\uFEFF5"',
        '"nan"',
        '"inf"',
        "0",
        "-4",
        "NaN",
        "Infinity",
        "1e400",
        "2^64",
        "false",
        '"false"',
        '"oui"',
        "[]",
        '["git"]',
        "{}",
        '{"a": 1}',
      ],
      "[[null,[]],[]]",
    ],
    [['"5"', "2.9", "1", "7", "true"], '[[null,["WARNING [context_config]"]],[]]'],
  ],
  warn_compression_summary: [
    [
      [
        "absent",
        "null",
        '""',
        '"  "',
        '"x"',
        '"0.5"',
        '" 12 "',
        '"2.9"',
        '"1_000"',
        '"\\uFEFF5"',
        '"nan"',
        '"inf"',
        "0",
        "-4",
        "NaN",
        "Infinity",
        "1e400",
        "2^64",
        "false",
        '"false"',
        '"oui"',
        "[]",
        '["git"]',
        "{}",
        '{"a": 1}',
      ],
      "[[null,[]],[]]",
    ],
    [['"5"', "2.9", "1", "7", "true"], '[[null,["WARNING [context_config]"]],[]]'],
  ],
  fail_on_overrun: [
    [["absent", "null", '""', "0", "false", "[]", "{}"], '[[1,["WARNING [context_config]"]],[]]'],
    [
      [
        '"  "',
        '"x"',
        '"0.5"',
        '"5"',
        '" 12 "',
        '"2.9"',
        '"1_000"',
        '"\\uFEFF5"',
        '"nan"',
        '"inf"',
        "2.9",
        "1",
        "7",
        "-4",
        "NaN",
        "Infinity",
        "1e400",
        "2^64",
        "true",
        '"false"',
        '"oui"',
        '["git"]',
        '{"a": 1}',
      ],
      '[["throw:ValueError",[]],[]]',
    ],
  ],
  output_reserve_ratio: [
    [
      [
        "absent",
        "null",
        '""',
        '"  "',
        '"x"',
        '"\\uFEFF5"',
        '"false"',
        '"oui"',
        "[]",
        '["git"]',
        "{}",
        '{"a": 1}',
      ],
      "[[0.18,3072,0.75,16,2400,0.06,25000,50000,0.7,5898,26770],[]]",
    ],
    [['"0.5"'], "[[0.5,3072,0.75,16,2400,0.06,25000,50000,0.7,16384,16284],[]]"],
    [['"5"'], "[[5,3072,0.75,16,2400,0.06,25000,50000,0.7,24576,8092],[]]"],
    [['" 12 "'], "[[12,3072,0.75,16,2400,0.06,25000,50000,0.7,24576,8092],[]]"],
    [['"2.9"', "2.9"], "[[2.9,3072,0.75,16,2400,0.06,25000,50000,0.7,24576,8092],[]]"],
    [['"1_000"'], "[[1000,3072,0.75,16,2400,0.06,25000,50000,0.7,24576,8092],[]]"],
    [
      ['"nan"', "NaN"],
      '[["NaN",3072,0.75,16,2400,0.06,25000,50000,0.7,"throw:ValueError","throw:ValueError"],[]]',
    ],
    [
      ['"inf"', "Infinity", "1e400"],
      '[["Infinity",3072,0.75,16,2400,0.06,25000,50000,0.7,"throw:OverflowError","throw:OverflowError"],[]]',
    ],
    [["0", "false"], "[[0,3072,0.75,16,2400,0.06,25000,50000,0.7,4096,28572],[]]"],
    [["1", "true"], "[[1,3072,0.75,16,2400,0.06,25000,50000,0.7,24576,8092],[]]"],
    [["7"], "[[7,3072,0.75,16,2400,0.06,25000,50000,0.7,24576,8092],[]]"],
    [["-4"], "[[-4,3072,0.75,16,2400,0.06,25000,50000,0.7,4096,28572],[]]"],
    [["2^64"], "[[18446744073709552000,3072,0.75,16,2400,0.06,25000,50000,0.7,24576,8092],[]]"],
  ],
  output_reserve_min: [
    [
      [
        "absent",
        "null",
        '""',
        '"  "',
        '"x"',
        '"0.5"',
        '"2.9"',
        '"\\uFEFF5"',
        '"nan"',
        '"inf"',
        "NaN",
        '"false"',
        '"oui"',
        "[]",
        '["git"]',
        "{}",
        '{"a": 1}',
      ],
      "[[0.18,3072,0.75,16,2400,0.06,25000,50000,0.7,5898,26770],[]]",
    ],
    [['"5"'], "[[0.18,5,0.75,16,2400,0.06,25000,50000,0.7,5898,26770],[]]"],
    [['" 12 "'], "[[0.18,12,0.75,16,2400,0.06,25000,50000,0.7,5898,26770],[]]"],
    [['"1_000"'], "[[0.18,1000,0.75,16,2400,0.06,25000,50000,0.7,5898,26770],[]]"],
    [["2.9"], "[[0.18,2,0.75,16,2400,0.06,25000,50000,0.7,5898,26770],[]]"],
    [["0", "false"], "[[0.18,0,0.75,16,2400,0.06,25000,50000,0.7,5898,26770],[]]"],
    [["1", "true"], "[[0.18,1,0.75,16,2400,0.06,25000,50000,0.7,5898,26770],[]]"],
    [["7"], "[[0.18,7,0.75,16,2400,0.06,25000,50000,0.7,5898,26770],[]]"],
    [["-4"], "[[0.18,-4,0.75,16,2400,0.06,25000,50000,0.7,5898,26770],[]]"],
    [["Infinity", "1e400"], '["throw:OverflowError",[]]'],
    [["2^64"], "[[0.18,18446744073709552000,0.75,16,2400,0.06,25000,50000,0.7,24576,8092],[]]"],
  ],
  reserve_ceiling_ratio: [
    [
      [
        "absent",
        "null",
        '""',
        '"  "',
        '"x"',
        '"\\uFEFF5"',
        '"false"',
        '"oui"',
        "[]",
        '["git"]',
        "{}",
        '{"a": 1}',
      ],
      "[[0.18,3072,0.75,16,2400,0.06,25000,50000,0.7,5898,26770],[]]",
    ],
    [['"0.5"'], "[[0.18,3072,0.5,16,2400,0.06,25000,50000,0.7,5898,26770],[]]"],
    [['"5"'], "[[0.18,3072,5,16,2400,0.06,25000,50000,0.7,5898,26770],[]]"],
    [['" 12 "'], "[[0.18,3072,12,16,2400,0.06,25000,50000,0.7,5898,26770],[]]"],
    [['"2.9"', "2.9"], "[[0.18,3072,2.9,16,2400,0.06,25000,50000,0.7,5898,26770],[]]"],
    [['"1_000"'], "[[0.18,3072,1000,16,2400,0.06,25000,50000,0.7,5898,26770],[]]"],
    [
      ['"nan"', "NaN"],
      '[[0.18,3072,"NaN",16,2400,0.06,25000,50000,0.7,"throw:ValueError","throw:ValueError"],[]]',
    ],
    [
      ['"inf"', "Infinity", "1e400"],
      '[[0.18,3072,"Infinity",16,2400,0.06,25000,50000,0.7,"throw:OverflowError","throw:OverflowError"],[]]',
    ],
    [["0", "false"], "[[0.18,3072,0,16,2400,0.06,25000,50000,0.7,0,32668],[]]"],
    [["1", "true"], "[[0.18,3072,1,16,2400,0.06,25000,50000,0.7,5898,26770],[]]"],
    [["7"], "[[0.18,3072,7,16,2400,0.06,25000,50000,0.7,5898,26770],[]]"],
    [["-4"], "[[0.18,3072,-4,16,2400,0.06,25000,50000,0.7,-131072,163740],[]]"],
    [["2^64"], "[[0.18,3072,18446744073709552000,16,2400,0.06,25000,50000,0.7,5898,26770],[]]"],
  ],
  keep_recent_msgs: [
    [
      [
        "absent",
        "null",
        '""',
        '"  "',
        '"x"',
        '"0.5"',
        '"2.9"',
        '"\\uFEFF5"',
        '"nan"',
        '"inf"',
        "NaN",
        '"false"',
        '"oui"',
        "[]",
        '["git"]',
        "{}",
        '{"a": 1}',
      ],
      "[[0.18,3072,0.75,16,2400,0.06,25000,50000,0.7,5898,26770],[]]",
    ],
    [['"5"'], "[[0.18,3072,0.75,5,2400,0.06,25000,50000,0.7,5898,26770],[]]"],
    [['" 12 "'], "[[0.18,3072,0.75,12,2400,0.06,25000,50000,0.7,5898,26770],[]]"],
    [['"1_000"'], "[[0.18,3072,0.75,1000,2400,0.06,25000,50000,0.7,5898,26770],[]]"],
    [["2.9"], "[[0.18,3072,0.75,2,2400,0.06,25000,50000,0.7,5898,26770],[]]"],
    [["0", "false"], "[[0.18,3072,0.75,0,2400,0.06,25000,50000,0.7,5898,26770],[]]"],
    [["1", "true"], "[[0.18,3072,0.75,1,2400,0.06,25000,50000,0.7,5898,26770],[]]"],
    [["7"], "[[0.18,3072,0.75,7,2400,0.06,25000,50000,0.7,5898,26770],[]]"],
    [["-4"], "[[0.18,3072,0.75,-4,2400,0.06,25000,50000,0.7,5898,26770],[]]"],
    [["Infinity", "1e400"], '["throw:OverflowError",[]]'],
    [["2^64"], "[[0.18,3072,0.75,18446744073709552000,2400,0.06,25000,50000,0.7,5898,26770],[]]"],
  ],
  emit_cap_min_tokens: [
    [
      [
        "absent",
        "null",
        '""',
        '"  "',
        '"x"',
        '"0.5"',
        '"2.9"',
        '"\\uFEFF5"',
        '"nan"',
        '"inf"',
        "NaN",
        '"false"',
        '"oui"',
        "[]",
        '["git"]',
        "{}",
        '{"a": 1}',
      ],
      "[[0.18,3072,0.75,16,2400,0.06,25000,50000,0.7,5898,26770],[]]",
    ],
    [['"5"'], "[[0.18,3072,0.75,16,5,0.06,25000,50000,0.7,5898,26770],[]]"],
    [['" 12 "'], "[[0.18,3072,0.75,16,12,0.06,25000,50000,0.7,5898,26770],[]]"],
    [['"1_000"'], "[[0.18,3072,0.75,16,1000,0.06,25000,50000,0.7,5898,26770],[]]"],
    [["2.9"], "[[0.18,3072,0.75,16,2,0.06,25000,50000,0.7,5898,26770],[]]"],
    [["0", "false"], "[[0.18,3072,0.75,16,0,0.06,25000,50000,0.7,5898,26770],[]]"],
    [["1", "true"], "[[0.18,3072,0.75,16,1,0.06,25000,50000,0.7,5898,26770],[]]"],
    [["7"], "[[0.18,3072,0.75,16,7,0.06,25000,50000,0.7,5898,26770],[]]"],
    [["-4"], "[[0.18,3072,0.75,16,-4,0.06,25000,50000,0.7,5898,26770],[]]"],
    [["Infinity", "1e400"], '["throw:OverflowError",[]]'],
    [["2^64"], "[[0.18,3072,0.75,16,18446744073709552000,0.06,25000,50000,0.7,5898,26770],[]]"],
  ],
  emit_cap_ratio: [
    [
      [
        "absent",
        "null",
        '""',
        '"  "',
        '"x"',
        '"\\uFEFF5"',
        '"false"',
        '"oui"',
        "[]",
        '["git"]',
        "{}",
        '{"a": 1}',
      ],
      "[[0.18,3072,0.75,16,2400,0.06,25000,50000,0.7,5898,26770],[]]",
    ],
    [['"0.5"'], "[[0.18,3072,0.75,16,2400,0.5,25000,50000,0.7,5898,26770],[]]"],
    [['"5"'], "[[0.18,3072,0.75,16,2400,5,25000,50000,0.7,5898,26770],[]]"],
    [['" 12 "'], "[[0.18,3072,0.75,16,2400,12,25000,50000,0.7,5898,26770],[]]"],
    [['"2.9"', "2.9"], "[[0.18,3072,0.75,16,2400,2.9,25000,50000,0.7,5898,26770],[]]"],
    [['"1_000"'], "[[0.18,3072,0.75,16,2400,1000,25000,50000,0.7,5898,26770],[]]"],
    [['"nan"', "NaN"], '[[0.18,3072,0.75,16,2400,"NaN",25000,50000,0.7,5898,26770],[]]'],
    [['"inf"', "Infinity", "1e400"], '[[0.18,3072,0.75,16,2400,"Infinity",25000,50000,0.7,5898,26770],[]]'],
    [["0", "false"], "[[0.18,3072,0.75,16,2400,0,25000,50000,0.7,5898,26770],[]]"],
    [["1", "true"], "[[0.18,3072,0.75,16,2400,1,25000,50000,0.7,5898,26770],[]]"],
    [["7"], "[[0.18,3072,0.75,16,2400,7,25000,50000,0.7,5898,26770],[]]"],
    [["-4"], "[[0.18,3072,0.75,16,2400,-4,25000,50000,0.7,5898,26770],[]]"],
    [["2^64"], "[[0.18,3072,0.75,16,2400,18446744073709552000,25000,50000,0.7,5898,26770],[]]"],
  ],
  emit_cap_max_tokens: [
    [
      [
        "absent",
        "null",
        '""',
        '"  "',
        '"x"',
        '"0.5"',
        '"2.9"',
        '"\\uFEFF5"',
        '"nan"',
        '"inf"',
        "NaN",
        '"false"',
        '"oui"',
        "[]",
        '["git"]',
        "{}",
        '{"a": 1}',
      ],
      "[[0.18,3072,0.75,16,2400,0.06,25000,50000,0.7,5898,26770],[]]",
    ],
    [['"5"'], "[[0.18,3072,0.75,16,2400,0.06,5,50000,0.7,5898,26770],[]]"],
    [['" 12 "'], "[[0.18,3072,0.75,16,2400,0.06,12,50000,0.7,5898,26770],[]]"],
    [['"1_000"'], "[[0.18,3072,0.75,16,2400,0.06,1000,50000,0.7,5898,26770],[]]"],
    [["2.9"], "[[0.18,3072,0.75,16,2400,0.06,2,50000,0.7,5898,26770],[]]"],
    [["0", "false"], "[[0.18,3072,0.75,16,2400,0.06,0,50000,0.7,5898,26770],[]]"],
    [["1", "true"], "[[0.18,3072,0.75,16,2400,0.06,1,50000,0.7,5898,26770],[]]"],
    [["7"], "[[0.18,3072,0.75,16,2400,0.06,7,50000,0.7,5898,26770],[]]"],
    [["-4"], "[[0.18,3072,0.75,16,2400,0.06,-4,50000,0.7,5898,26770],[]]"],
    [["Infinity", "1e400"], '["throw:OverflowError",[]]'],
    [["2^64"], "[[0.18,3072,0.75,16,2400,0.06,18446744073709552000,50000,0.7,5898,26770],[]]"],
  ],
  sanitize_tool_max_tokens: [
    [
      [
        "absent",
        "null",
        '""',
        '"  "',
        '"x"',
        '"0.5"',
        '"2.9"',
        '"\\uFEFF5"',
        '"nan"',
        '"inf"',
        "NaN",
        '"false"',
        '"oui"',
        "[]",
        '["git"]',
        "{}",
        '{"a": 1}',
      ],
      "[[0.18,3072,0.75,16,2400,0.06,25000,50000,0.7,5898,26770],[]]",
    ],
    [['"5"'], "[[0.18,3072,0.75,16,2400,0.06,25000,5,0.7,5898,26770],[]]"],
    [['" 12 "'], "[[0.18,3072,0.75,16,2400,0.06,25000,12,0.7,5898,26770],[]]"],
    [['"1_000"'], "[[0.18,3072,0.75,16,2400,0.06,25000,1000,0.7,5898,26770],[]]"],
    [["2.9"], "[[0.18,3072,0.75,16,2400,0.06,25000,2,0.7,5898,26770],[]]"],
    [["0", "false"], "[[0.18,3072,0.75,16,2400,0.06,25000,0,0.7,5898,26770],[]]"],
    [["1", "true"], "[[0.18,3072,0.75,16,2400,0.06,25000,1,0.7,5898,26770],[]]"],
    [["7"], "[[0.18,3072,0.75,16,2400,0.06,25000,7,0.7,5898,26770],[]]"],
    [["-4"], "[[0.18,3072,0.75,16,2400,0.06,25000,-4,0.7,5898,26770],[]]"],
    [["Infinity", "1e400"], '["throw:OverflowError",[]]'],
    [["2^64"], "[[0.18,3072,0.75,16,2400,0.06,25000,18446744073709552000,0.7,5898,26770],[]]"],
  ],
  head_split: [
    [
      [
        "absent",
        "null",
        '""',
        '"  "',
        '"x"',
        '"\\uFEFF5"',
        '"false"',
        '"oui"',
        "[]",
        '["git"]',
        "{}",
        '{"a": 1}',
      ],
      "[[0.18,3072,0.75,16,2400,0.06,25000,50000,0.7,5898,26770],[]]",
    ],
    [['"0.5"'], "[[0.18,3072,0.75,16,2400,0.06,25000,50000,0.5,5898,26770],[]]"],
    [['"5"'], "[[0.18,3072,0.75,16,2400,0.06,25000,50000,5,5898,26770],[]]"],
    [['" 12 "'], "[[0.18,3072,0.75,16,2400,0.06,25000,50000,12,5898,26770],[]]"],
    [['"2.9"', "2.9"], "[[0.18,3072,0.75,16,2400,0.06,25000,50000,2.9,5898,26770],[]]"],
    [['"1_000"'], "[[0.18,3072,0.75,16,2400,0.06,25000,50000,1000,5898,26770],[]]"],
    [['"nan"', "NaN"], '[[0.18,3072,0.75,16,2400,0.06,25000,50000,"NaN",5898,26770],[]]'],
    [['"inf"', "Infinity", "1e400"], '[[0.18,3072,0.75,16,2400,0.06,25000,50000,"Infinity",5898,26770],[]]'],
    [["0", "false"], "[[0.18,3072,0.75,16,2400,0.06,25000,50000,0,5898,26770],[]]"],
    [["1", "true"], "[[0.18,3072,0.75,16,2400,0.06,25000,50000,1,5898,26770],[]]"],
    [["7"], "[[0.18,3072,0.75,16,2400,0.06,25000,50000,7,5898,26770],[]]"],
    [["-4"], "[[0.18,3072,0.75,16,2400,0.06,25000,50000,-4,5898,26770],[]]"],
    [["2^64"], "[[0.18,3072,0.75,16,2400,0.06,25000,50000,18446744073709552000,5898,26770],[]]"],
  ],
  budgets: [
    [
      [
        "absent",
        "null",
        '""',
        '"  "',
        '"x"',
        '"0.5"',
        '"5"',
        '" 12 "',
        '"2.9"',
        '"1_000"',
        '"\\uFEFF5"',
        '"nan"',
        '"inf"',
        "2.9",
        "0",
        "1",
        "7",
        "-4",
        "NaN",
        "Infinity",
        "1e400",
        "2^64",
        "true",
        "false",
        '"false"',
        '"oui"',
        "[]",
        '["git"]',
        "{}",
        '{"a": 1}',
      ],
      "[[0.18,3072,0.75,16,2400,0.06,25000,50000,0.7,5898,26770],[]]",
    ],
  ],
  "text.nested": [
    [
      [
        "absent",
        "null",
        "2.9",
        "0",
        "1",
        "7",
        "-4",
        "NaN",
        "Infinity",
        "1e400",
        "2^64",
        "true",
        "false",
        "[]",
        '["git"]',
        "{}",
        '{"a": 1}',
        '{"inline": "  "}',
      ],
      '[["DEF","FB"],[]]',
    ],
    [['""'], '[["","FB"],[]]'],
    [['"  "'], '[["  ","FB"],[]]'],
    [['"x"'], '[["x","x"],[]]'],
    [['"0.5"'], '[["0.5","0.5"],[]]'],
    [['"5"'], '[["5","5"],[]]'],
    [['" 12 "'], '[[" 12 "," 12 "],[]]'],
    [['"2.9"'], '[["2.9","2.9"],[]]'],
    [['"1_000"'], '[["1_000","1_000"],[]]'],
    [['"\\uFEFF5"'], '[["\uFEFF5","\uFEFF5"],[]]'],
    [['"nan"'], '[["nan","nan"],[]]'],
    [['"inf"'], '[["inf","inf"],[]]'],
    [['"false"'], '[["false","false"],[]]'],
    [['"oui"'], '[["oui","oui"],[]]'],
    [
      [
        '{"inline": "in"}',
        '{"file": "blank.md", "inline": "in"}',
        '{"file": "missing.md", "inline": "in"}',
        '{"file": 5, "inline": "in"}',
        '{"file": "", "inline": "in"}',
      ],
      '[["in","in"],[]]',
    ],
    [['{"inline": 7}'], '[["7","7"],[]]'],
    [['{"file": "short.md"}'], '[["Hello\\n","Hello\\n"],[]]'],
  ],
  "text.root": [
    [
      [
        "absent",
        "null",
        "2.9",
        "0",
        "1",
        "7",
        "-4",
        "NaN",
        "Infinity",
        "1e400",
        "2^64",
        "true",
        "false",
        "[]",
        '["git"]',
        "{}",
        '{"a": 1}',
        '{"inline": "  "}',
      ],
      '[["DEF","FB"],[]]',
    ],
    [['""'], '[["","FB"],[]]'],
    [['"  "'], '[["  ","FB"],[]]'],
    [['"x"'], '[["x","x"],[]]'],
    [['"0.5"'], '[["0.5","0.5"],[]]'],
    [['"5"'], '[["5","5"],[]]'],
    [['" 12 "'], '[[" 12 "," 12 "],[]]'],
    [['"2.9"'], '[["2.9","2.9"],[]]'],
    [['"1_000"'], '[["1_000","1_000"],[]]'],
    [['"\\uFEFF5"'], '[["\uFEFF5","\uFEFF5"],[]]'],
    [['"nan"'], '[["nan","nan"],[]]'],
    [['"inf"'], '[["inf","inf"],[]]'],
    [['"false"'], '[["false","false"],[]]'],
    [['"oui"'], '[["oui","oui"],[]]'],
    [
      [
        '{"inline": "in"}',
        '{"file": "blank.md", "inline": "in"}',
        '{"file": "missing.md", "inline": "in"}',
        '{"file": 5, "inline": "in"}',
        '{"file": "", "inline": "in"}',
      ],
      '[["in","in"],[]]',
    ],
    [['{"inline": 7}'], '[["7","7"],[]]'],
    [['{"file": "short.md"}'], '[["Hello\\n","Hello\\n"],[]]'],
  ],
  "text.section": [
    [
      [
        "absent",
        "null",
        '""',
        '"  "',
        '"x"',
        '"0.5"',
        '"5"',
        '" 12 "',
        '"2.9"',
        '"1_000"',
        '"\\uFEFF5"',
        '"nan"',
        '"inf"',
        "2.9",
        "0",
        "1",
        "7",
        "-4",
        "NaN",
        "Infinity",
        "1e400",
        "2^64",
        "true",
        "false",
        '"false"',
        '"oui"',
        "[]",
        '["git"]',
        "{}",
        '{"a": 1}',
      ],
      '["FB",[]]',
    ],
  ],
  "tools.enabled": [
    [
      [
        "absent",
        '"  "',
        '"x"',
        '"0.5"',
        '"5"',
        '" 12 "',
        '"2.9"',
        '"1_000"',
        '"\\uFEFF5"',
        '"nan"',
        '"inf"',
        "2.9",
        "1",
        "7",
        "-4",
        "NaN",
        "Infinity",
        "1e400",
        "2^64",
        "true",
        '"false"',
        '"oui"',
        '["git"]',
        '{"a": 1}',
      ],
      '[[true,"DOC",0,[]],[]]',
    ],
    [["null", '""', "0", "[]", "{}"], '[[false,"DOC",0,[]],[]]'],
    [["false"], '[[false,"DOC",0,["x"]],[]]'],
  ],
  "tools.description": [
    [
      [
        "absent",
        "null",
        '""',
        '"  "',
        "2.9",
        "0",
        "1",
        "7",
        "-4",
        "NaN",
        "Infinity",
        "1e400",
        "2^64",
        "true",
        "false",
        "[]",
        '["git"]',
        "{}",
        '{"a": 1}',
        '{"inline": "  "}',
      ],
      '[[true,"DOC",0,[]],[]]',
    ],
    [['"x"'], '[[true,"x",0,[]],[]]'],
    [['"0.5"'], '[[true,"0.5",0,[]],[]]'],
    [['"5"'], '[[true,"5",0,[]],[]]'],
    [['" 12 "'], '[[true," 12 ",0,[]],[]]'],
    [['"2.9"'], '[[true,"2.9",0,[]],[]]'],
    [['"1_000"'], '[[true,"1_000",0,[]],[]]'],
    [['"\\uFEFF5"'], '[[true,"\uFEFF5",0,[]],[]]'],
    [['"nan"'], '[[true,"nan",0,[]],[]]'],
    [['"inf"'], '[[true,"inf",0,[]],[]]'],
    [['"false"'], '[[true,"false",0,[]],[]]'],
    [['"oui"'], '[[true,"oui",0,[]],[]]'],
    [
      [
        '{"inline": "in"}',
        '{"file": "blank.md", "inline": "in"}',
        '{"file": "missing.md", "inline": "in"}',
        '{"file": 5, "inline": "in"}',
        '{"file": "", "inline": "in"}',
      ],
      '[[true,"in",0,[]],[]]',
    ],
    [['{"inline": 7}'], '[[true,"7",0,[]],[]]'],
    [['{"file": "short.md"}'], '[[true,"Hello\\n",0,[]],[]]'],
  ],
  "tools.timeout": [
    [
      [
        "absent",
        "null",
        '""',
        '"  "',
        '"x"',
        '"\\uFEFF5"',
        '"nan"',
        "0",
        "-4",
        "NaN",
        "false",
        '"false"',
        '"oui"',
        "[]",
        '["git"]',
        "{}",
        '{"a": 1}',
      ],
      '[[true,"DOC",0,[]],[]]',
    ],
    [['"0.5"'], '[[true,"DOC",0.5,[]],[]]'],
    [['"5"'], '[[true,"DOC",5,[]],[]]'],
    [['" 12 "'], '[[true,"DOC",12,[]],[]]'],
    [['"2.9"', "2.9"], '[[true,"DOC",2.9,[]],[]]'],
    [['"1_000"'], '[[true,"DOC",1000,[]],[]]'],
    [['"inf"', "Infinity", "1e400"], '[[true,"DOC","Infinity",[]],[]]'],
    [["1", "true"], '[[true,"DOC",1,[]],[]]'],
    [["7"], '[[true,"DOC",7,[]],[]]'],
    [["2^64"], '[[true,"DOC",18446744073709552000,[]],[]]'],
  ],
  "tools.entry": [
    [
      [
        "absent",
        "null",
        '""',
        '"  "',
        '"x"',
        '"0.5"',
        '"5"',
        '" 12 "',
        '"2.9"',
        '"1_000"',
        '"\\uFEFF5"',
        '"nan"',
        '"inf"',
        "2.9",
        "0",
        "1",
        "7",
        "-4",
        "NaN",
        "Infinity",
        "1e400",
        "2^64",
        "true",
        "false",
        '"false"',
        '"oui"',
        "[]",
        '["git"]',
        "{}",
        '{"a": 1}',
      ],
      '[[true,"DOC",0,[]],[]]',
    ],
  ],
  "tools.section": [
    [["absent", "null", '""', "0", "false", "[]", "{}", '{"a": 1}'], '[[true,"DOC",0,[]],[]]'],
    [
      [
        '"  "',
        '"x"',
        '"0.5"',
        '"5"',
        '" 12 "',
        '"2.9"',
        '"1_000"',
        '"\\uFEFF5"',
        '"nan"',
        '"inf"',
        "2.9",
        "1",
        "7",
        "-4",
        "NaN",
        "Infinity",
        "1e400",
        "2^64",
        "true",
        '"false"',
        '"oui"',
        '["git"]',
      ],
      '[[true,"DOC",0,"throw:AttributeError"],[]]',
    ],
  ],
  "gating.enabled": [
    [["absent", "null", '""', "0", "false", "[]", "{}"], "[[false,false,false],[]]"],
    [
      [
        '"  "',
        '"x"',
        '"0.5"',
        '"5"',
        '" 12 "',
        '"2.9"',
        '"1_000"',
        '"\\uFEFF5"',
        '"nan"',
        '"inf"',
        "2.9",
        "1",
        "7",
        "-4",
        "NaN",
        "Infinity",
        "1e400",
        "2^64",
        "true",
        '"false"',
        '"oui"',
        '["git"]',
        '{"a": 1}',
      ],
      '[[true,false,true],["WARNING [context_config]"]]',
    ],
  ],
  "gating.gated": [
    [["absent", "null", '""', "0", "false", "[]", "{}"], "[[true,false,false],[]]"],
    [
      [
        '"  "',
        '"x"',
        '"0.5"',
        '"5"',
        '" 12 "',
        '"2.9"',
        '"1_000"',
        '"\\uFEFF5"',
        '"nan"',
        '"inf"',
        '"false"',
        '"oui"',
        '["git"]',
      ],
      '[[true,"throw:AttributeError","throw:AttributeError"],["WARNING [context_config]"]]',
    ],
    [
      ["2.9", "1", "7", "-4", "NaN", "Infinity", "1e400", "2^64", "true"],
      '[[true,"throw:AttributeError","throw:AttributeError"],[]]',
    ],
    [['{"a": 1}'], '[[true,false,false],["WARNING [context_config]"]]'],
  ],
  "gating.rule": [
    [["absent"], "[[true,false,false],[]]"],
    [
      [
        "null",
        '""',
        '"  "',
        '"x"',
        '"0.5"',
        '"5"',
        '" 12 "',
        '"2.9"',
        '"1_000"',
        '"\\uFEFF5"',
        '"nan"',
        '"inf"',
        "2.9",
        "0",
        "1",
        "7",
        "-4",
        "NaN",
        "Infinity",
        "1e400",
        "2^64",
        "true",
        "false",
        '"false"',
        '"oui"',
        "[]",
        '["git"]',
        "{}",
        '{"a": 1}',
      ],
      '[[true,false,false],["WARNING [context_config]"]]',
    ],
  ],
  "errors.entry": [
    [["absent", "null"], "[null,[]]"],
    [['""'], '["",[]]'],
    [['"  "'], '["  ",[]]'],
    [['"x"'], '["x",[]]'],
    [['"0.5"'], '["0.5",[]]'],
    [['"5"'], '["5",[]]'],
    [['" 12 "'], '[" 12 ",[]]'],
    [['"2.9"'], '["2.9",[]]'],
    [['"1_000"'], '["1_000",[]]'],
    [['"\\uFEFF5"'], '["\uFEFF5",[]]'],
    [['"nan"'], '["nan",[]]'],
    [['"inf"'], '["inf",[]]'],
    [["2.9"], "[2.9,[]]"],
    [["0"], "[0,[]]"],
    [["1"], "[1,[]]"],
    [["7"], "[7,[]]"],
    [["-4"], "[-4,[]]"],
    [["NaN"], '["NaN",[]]'],
    [["Infinity", "1e400"], '["Infinity",[]]'],
    [["2^64"], "[18446744073709552000,[]]"],
    [["true"], "[true,[]]"],
    [["false"], "[false,[]]"],
    [['"false"'], '["false",[]]'],
    [['"oui"'], '["oui",[]]'],
    [["[]"], "[[],[]]"],
    [['["git"]'], '[["git"],[]]'],
    [["{}"], "[{},[]]"],
    [['{"a": 1}'], '[{"a":1},[]]'],
  ],
  "errors.message": [
    [["absent"], '[{"fix":"do it"},[]]'],
    [["null"], '[{"message":null,"fix":"do it"},[]]'],
    [['""'], '[{"message":"","fix":"do it"},[]]'],
    [['"  "'], '[{"message":"  ","fix":"do it"},[]]'],
    [['"x"'], '[{"message":"x","fix":"do it"},[]]'],
    [['"0.5"'], '[{"message":"0.5","fix":"do it"},[]]'],
    [['"5"'], '[{"message":"5","fix":"do it"},[]]'],
    [['" 12 "'], '[{"message":" 12 ","fix":"do it"},[]]'],
    [['"2.9"'], '[{"message":"2.9","fix":"do it"},[]]'],
    [['"1_000"'], '[{"message":"1_000","fix":"do it"},[]]'],
    [['"\\uFEFF5"'], '[{"message":"\uFEFF5","fix":"do it"},[]]'],
    [['"nan"'], '[{"message":"nan","fix":"do it"},[]]'],
    [['"inf"'], '[{"message":"inf","fix":"do it"},[]]'],
    [["2.9"], '[{"message":2.9,"fix":"do it"},[]]'],
    [["0"], '[{"message":0,"fix":"do it"},[]]'],
    [["1"], '[{"message":1,"fix":"do it"},[]]'],
    [["7"], '[{"message":7,"fix":"do it"},[]]'],
    [["-4"], '[{"message":-4,"fix":"do it"},[]]'],
    [["NaN"], '[{"message":"NaN","fix":"do it"},[]]'],
    [["Infinity", "1e400"], '[{"message":"Infinity","fix":"do it"},[]]'],
    [["2^64"], '[{"message":18446744073709552000,"fix":"do it"},[]]'],
    [["true"], '[{"message":true,"fix":"do it"},[]]'],
    [["false"], '[{"message":false,"fix":"do it"},[]]'],
    [['"false"'], '[{"message":"false","fix":"do it"},[]]'],
    [['"oui"'], '[{"message":"oui","fix":"do it"},[]]'],
    [["[]"], '[{"message":[],"fix":"do it"},[]]'],
    [['["git"]'], '[{"message":["git"],"fix":"do it"},[]]'],
    [["{}"], '[{"message":{},"fix":"do it"},[]]'],
    [['{"a": 1}'], '[{"message":{"a":1},"fix":"do it"},[]]'],
  ],
  "errors.section": [
    [
      [
        "absent",
        "null",
        '""',
        '"  "',
        '"x"',
        '"0.5"',
        '"5"',
        '" 12 "',
        '"2.9"',
        '"1_000"',
        '"\\uFEFF5"',
        '"nan"',
        '"inf"',
        "2.9",
        "0",
        "1",
        "7",
        "-4",
        "NaN",
        "Infinity",
        "1e400",
        "2^64",
        "true",
        "false",
        '"false"',
        '"oui"',
        "[]",
        '["git"]',
        "{}",
        '{"a": 1}',
      ],
      "[null,[]]",
    ],
  ],
  root: [
    [
      [
        "null",
        '""',
        '"  "',
        '"x"',
        '"0.5"',
        '"5"',
        '" 12 "',
        '"2.9"',
        '"1_000"',
        '"\\uFEFF5"',
        '"nan"',
        '"inf"',
        "2.9",
        "0",
        "1",
        "7",
        "-4",
        "NaN",
        "Infinity",
        "1e400",
        "2^64",
        "true",
        "false",
        '"false"',
        '"oui"',
        "[]",
        '["git"]',
        "{}",
        '{"a": 1}',
      ],
      '{"tpc":0.30303030303030304,"est":30,"budget":[0.18,3072,0.75,16,2400,0.06,25000,50000,0.7,5898,26770],"texts":[["DEF","FB"],["DEF","FB"],["DEF","FB"],["DEF","FB"],["DEF","FB"],["DEF","FB"],["DEF","FB"],["DEF","FB"],["DEF","FB"],["DEF","FB"]],"tools":[[true,"DOC",0],[true,"DOC",0],[true,"DOC",0]],"disabled":[],"gating":[false,false,false],"error":null,"validate":[null,[]]}',
    ],
  ],
  shipped:
    '{"tpc":0.30303030303030304,"est":30,"budget":[0.18,3072,0.75,16,2400,0.06,25000,50000,0.7,5898,26770],"texts":[["5307:# Identity\\n\\nYou are Elpis, the AI assist","5307:# Identity\\n\\nYou are Elpis, the AI assist"],["4617:# Conversation compressor\\n\\nYou compress ","4617:# Conversation compressor\\n\\nYou compress "],["","FB"],["","FB"],["","FB"],["","FB"],["","FB"],["","FB"],["","FB"],["","FB"]],"tools":[[true,"DOC",0],[true,"DOC",0],[true,"DOC",0]],"disabled":[],"gating":[true,false,false],"error":null,"validate":[null,[]]}',
};
