// SPDX-License-Identifier: MIT
/** packages/sandbox/test/characterization-config.test.ts — today's reading of the executors section of config.json (limits, sudo, image, run options, disk, network profiles and their K10 hash), of the capture variable and of what Docker prints, pinned as literals before the section goes through the config schema. */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { brancherJournal } from "@elpis/common";
import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  agentEmpreinte,
  chargerConfigBac,
  definirFabriqueAgent,
  execCaptureMaxBytes,
  loadAdminConfig,
  netcfgHash,
  reglagesBac,
  reglagesMontages,
  reglagesNavigateurBac,
  RUN_SPEC,
  runningContainerStats,
  seuilsDisque,
  UserSandbox,
} from "../src/index";
import type { ConfigBac, EtatBac, ProfilReseau } from "../src/index";
import { entreePermise } from "../src/durcissement";
import { empreinteDemarrage } from "../src/montages";
import { dossierTemporaire, FauxCli } from "./aides";

/** JSON text written as is (NaN, Infinity, 443.0, an own `__proto__` key). */
class Literal {
  readonly text: string;
  constructor(text: string) {
    this.text = text;
  }
}
const lit = (text: string): Literal => new Literal(text);
/** A key left out of its object. */
const ABSENT = Symbol("absent");

function jsonText(v: unknown): string {
  if (v instanceof Literal) return v.text;
  if (Array.isArray(v)) return `[${v.map(jsonText).join(",")}]`;
  if (typeof v === "object" && v !== null)
    return `{${Object.entries(v)
      .filter(([, x]) => x !== ABSENT)
      .map(([k, x]) => `${JSON.stringify(k)}:${jsonText(x)}`)
      .join(",")}}`;
  return JSON.stringify(v);
}

const NINES = "9".repeat(400);
const mute = (): void => undefined;

let dir = "";
let cleanup: () => void = () => undefined;
let restore: () => void = () => undefined;

beforeEach(() => {
  [dir, cleanup] = dossierTemporaire("elpis-sandbox-char-");
  restore = surchargerConfig({ CONFIG_JSON_PATH: path.join(dir, "config.json") });
  brancherJournal(() => ({ debug: mute, info: mute, warn: mute, error: mute }));
});

afterEach(() => {
  brancherJournal(null);
  restore();
  invalidateConfigCache();
  cleanup();
});

function writeExecutors(executors: unknown): void {
  const file = executors === ABSENT ? {} : { executors };
  writeFileSync(path.join(dir, "config.json"), jsonText(file), "utf-8");
  invalidateConfigCache();
}

/** The value, or `throws <ErrorName>`. */
function outcome(read: () => unknown): unknown {
  try {
    return read();
  } catch (e) {
    return `throws ${e instanceof Error ? e.name : typeof e}`;
  }
}

function sandboxConfig(executors: unknown): ConfigBac {
  writeExecutors(executors);
  return chargerConfigBac(mute);
}

type Inputs<T = unknown> = readonly (readonly [label: string, value: T])[];

/** Compares the outcome of each input with the table `name` of `EXPECTED`. */
function check<T>(name: string, inputs: Inputs<T>, read: (value: T) => unknown): void {
  expect(Object.fromEntries(inputs.map(([label, v]) => [label, read(v)]))).toEqual(EXPECTED[name]);
}

async function checkAsync<T>(
  name: string,
  inputs: Inputs<T>,
  read: (value: T) => Promise<unknown>,
): Promise<void> {
  const got: Record<string, unknown> = {};
  for (const [label, v] of inputs) got[label] = await read(v);
  expect(got).toEqual(EXPECTED[name]);
}

const PROFILE = {
  id: "web",
  name: "Web",
  mode: "allowlist_ip",
  ips: ["10.0.0.0/24"],
  domains: ["example.com"],
  ports: [443],
  dns: ["9.9.9.9"],
};
const OPEN = { id: "web", name: "Web", mode: "bridge" };

/** The field `pick` of profile `web` read from a section holding `entry` alone; `dropped` when that profile is not read. */
function field(entry: unknown, pick: (p: ProfilReseau) => unknown): unknown {
  return outcome(() => {
    const p = sandboxConfig({ network_profiles: [entry] }).network_profiles.find((x) => x.id === "web");
    return p === undefined ? "dropped" : pick(p);
  });
}

/** Forms a hand-edited scalar can take. */
// prettier-ignore
const SCALARS: Inputs = [
  ["absent", ABSENT], ["true", true], ["false", false], ['"true"', "true"], ['"false"', "false"], ['"1"', "1"],
  ['"0"', "0"], ['"on"', "on"], ['"non"', "non"], ['""', ""], ['" "', " "], ["null", null], ["0", 0], ["1", 1],
  ["12", 12], ['"12"', "12"], ['" 12 "', " 12 "], ['"+12"', "+12"], ['"12.5"', "12.5"], ["12.5", 12.5],
  ["12.0", lit("12.0")], ['"1_000"', "1_000"], ['"١٢"', "١٢"], ['"nan"', "nan"], ["NaN", lit("NaN")],
  ["Infinity", lit("Infinity")], ["NINES", NINES], ["[]", []], ["{}", {}], ['["x"]', ["x"]], ['{"a":1}', { a: 1 }],
];

describe("executors section and its scalar keys", () => {
  it("section forms", () => {
    // prettier-ignore
    const inputs: Inputs = [
      ["no executors key", ABSENT], ["null", null], ["{}", {}], ["[]", []], ['""', ""], ['"x"', "x"], ["5", 5], ["0", 0],
      ["true", true], ["false", false], ["[1]", [1]], ["limits []", { limits: [] }], ["limits [1]", { limits: [1] }],
      ['limits "x"', { limits: "x" }], ["limits null", { limits: null }], ["limits {}", { limits: {} }],
      ["own __proto__", lit('{"__proto__":{"allow_sudo":false,"limits":{"memory_mb":1}}}')],
    ];
    check("section", inputs, (v) =>
      outcome(() => {
        const c = sandboxConfig(v);
        return [c.network_profiles.map((p) => p.id), c.allow_sudo, c.memory_mb];
      }),
    );
  });

  it("integer keys limits.memory_mb, cpu_quota_pct, pids_max, timeout_s and idle_kill_hours read alike (D: the key's default)", () => {
    const keys = [
      ["memory_mb", 2048],
      ["cpu_quota_pct", 100],
      ["pids_max", 512],
      ["timeout_s", 600],
      ["idle_kill_hours", 24],
    ] as const;
    check("integers", SCALARS, (v) => {
      const cells = keys.map(([key, fallback]) =>
        outcome(() => {
          const n = sandboxConfig(key === "idle_kill_hours" ? { [key]: v } : { limits: { [key]: v } })[key];
          return n === fallback ? "D" : n;
        }),
      );
      return cells.every((c) => Object.is(c, cells[0])) ? cells[0] : cells;
    });
  });

  it("exec_user, with sudo allowed then refused", () => {
    // prettier-ignore
    const inputs: Inputs = [
      ...SCALARS, ['"10002:10002"', "10002:10002"], ['" 10002:10002 "', " 10002:10002 "], ['"0:0"', "0:0"],
      ['"00:0"', "00:0"], ['"root"', "root"], ['"10002"', "10002"], ['"10002:10002\\n"', "10002:10002\n"],
      ['"\\u00a010002:10002"', "\u00a010002:10002"], ['"\\u001c10002:10002"', "\u001c10002:10002"], ["10002", 10002],
    ];
    check("exec_user", inputs, (v) =>
      outcome(() => [
        sandboxConfig({ exec_user: v }).exec_user,
        sandboxConfig({ exec_user: v, allow_sudo: false }).exec_user,
      ]),
    );
  });

  it("allow_sudo, then force_user_docker", () => {
    check("switches", SCALARS, (v) => [
      outcome(() => sandboxConfig({ allow_sudo: v }).allow_sudo),
      outcome(() => sandboxConfig({ force_user_docker: v }).force_user_docker),
    ]);
  });

  it("runtime, then image", () => {
    // prettier-ignore
    const inputs: Inputs = [
      ...SCALARS, ['"runsc"', "runsc"], ['" runsc "', " runsc "], ['"\\ufeffrunsc"', "\ufeffrunsc"],
      ['"\\u001crunsc"', "\u001crunsc"], ['"autre/image:1"', "autre/image:1"], ['"elpis/sandbox:1.0.0"', "elpis/sandbox:1.0.0"],
    ];
    check("runtime_image", inputs, (v) =>
      outcome(() => {
        writeExecutors({ runtime: v, image: v });
        const c = loadAdminConfig();
        return [c.runtime, c.image];
      }),
    );
  });

  it("disk thresholds: warn_pct alone, then refuse_pct alone; then the section", () => {
    // prettier-ignore
    const inputs: Inputs = [
      ...SCALARS, ["50", 50], ["96", 96], ["97", 97], ["98", 98], ["99", 99], ["100", 100], ["9", 9], ["101", 101],
      ["90.9", 90.9],
    ];
    check("disk", inputs, (v) =>
      outcome(() => {
        writeExecutors({ disk: { warn_pct: v } });
        const warn = seuilsDisque().warn_pct;
        writeExecutors({ disk: { refuse_pct: v } });
        return [warn, seuilsDisque().refuse_pct];
      }),
    );
    // prettier-ignore
    const sections: Inputs = [
      ["absent", ABSENT], ["null", null], ['"x"', "x"], ["[]", []], ["5", 5], ["90/90", { warn_pct: 90, refuse_pct: 90 }],
      ["50/60", { warn_pct: 50, refuse_pct: 60 }], ["executors \"x\"", "executors x"],
    ];
    check("disk_section", sections, (v) =>
      outcome(() => {
        if (v === "executors x") writeExecutors("x");
        else writeExecutors(v === ABSENT ? {} : { disk: v });
        return seuilsDisque();
      }),
    );
  });

  it("extra_run_args", () => {
    // prettier-ignore
    const inputs: Inputs = [
      ["absent", ABSENT], ["null", null], ['""', ""], ['"--shm-size=1g"', "--shm-size=1g"], ["5", 5], ["true", true],
      ["{}", {}], ['{"--shm-size=1g":1}', { "--shm-size=1g": 1 }], ["[]", []], ['["--shm-size=1g"]', ["--shm-size=1g"]],
      ['["--shm-size","1g"]', ["--shm-size", "1g"]], ['["--shm-size",5]', ["--shm-size", 5]],
      ['["--shm-size=1g"," ",""]', ["--shm-size=1g", " ", ""]], ['["--dns",null,"192.0.2.1"]', ["--dns", null, "192.0.2.1"]],
      ['["--dns",5]', ["--dns", 5]], ['["--hostname",["x"]]', ["--hostname", ["x"]]], ["[null]", [null]],
      ['["--shm-size","1g"," ",5]', ["--shm-size", "1g", " ", 5]], ['["--read-only"]', ["--read-only"]], ['[["--shm-size=1g"]]', [["--shm-size=1g"]]],
      ['[" --shm-size=1g "]', [" --shm-size=1g "]],
    ];
    check("extra_run_args", inputs, (v) =>
      outcome(() => sandboxConfig({ extra_run_args: v }).extra_run_args),
    );
  });
});

describe("network profiles", () => {
  it("network_profiles forms (ids read)", () => {
    // prettier-ignore
    const inputs: Inputs = [
      ["absent", ABSENT], ["null", null], ['""', ""], ['"abc"', "abc"], ["4", 4], ["true", true], ["{}", {}],
      ['{"web":open}', { web: OPEN }], ["[]", []], ["[open]", [OPEN]], ["[null]", [null]], ['["web"]', ["web"]], ["[5]", [5]],
      ["[[open]]", [[OPEN]]], ["[open, open]", [OPEN, OPEN]], ["[isolated bridge]", [{ ...OPEN, id: "isolated" }]],
      ["[open, isolated]", [OPEN, { id: "isolated", name: "I" }]],
    ];
    check("network_profiles", inputs, (v) =>
      outcome(() =>
        sandboxConfig({ network_profiles: v }).network_profiles.map((p) => `${p.id}:${String(p.mode)}`),
      ),
    );
  });

  it("profile id (ids read), name, description", () => {
    // prettier-ignore
    const ids: Inputs = [
      ['"web"', "web"], ['" web "', " web "], ['"WEB"', "WEB"], ['"web\\u00a0"', "web\u00a0"], ['"\\ufeffweb"', "\ufeffweb"],
      ['"\\u001cweb"', "\u001cweb"], ['"web\\u0085"', "web\u0085"], ['"web\\n"', "web\n"], ['"web\\u2028"', "web\u2028"],
      ["5", 5], ["true", true], ["null", null], ['""', ""], ['" "', " "], ["40 letters", "a".repeat(40)],
      ['"constructor"', "constructor"], ['"__proto__"', "__proto__"], ['["web"]', ["web"]], ["{}", {}], ["absent", ABSENT],
    ];
    check("id", ids, (v) =>
      outcome(() =>
        sandboxConfig({ network_profiles: [{ ...OPEN, id: v }] }).network_profiles.map((p) => p.id),
      ),
    );
    // prettier-ignore
    const names: Inputs = [
      ['"Web"', "Web"], ['" Web "', " Web "], ['""', ""], ['" "', " "], ["null", null], ["absent", ABSENT], ["5", 5],
      ["true", true], ["[]", []], ['["W"]', ["W"]], ["70 letters", "x".repeat(70)], ['"\\u001cWeb"', "\u001cWeb"],
    ];
    check("name", names, (v) => field({ ...OPEN, name: v }, (p) => p.name));
    // prettier-ignore
    const descriptions: Inputs = [
      ["absent", ABSENT], ['"d"', "d"], ['" d "', " d "], ['""', ""], ['" "', " "], ["null", null], ["5", 5],
      ["true", true], ['["d"]', ["d"]], ["250 letters", "x".repeat(250)],
    ];
    check("description", descriptions, (v) => field({ ...OPEN, description: v }, (p) => p.description));
  });

  it("mode", () => {
    // prettier-ignore
    const inputs: Inputs = [
      ['"allowlist_ip"', "allowlist_ip"], ['"bridge"', "bridge"], ['"none"', "none"], ['"Bridge"', "Bridge"],
      ['"BRIDGE"', "BRIDGE"], ['" bridge"', " bridge"], ['"bridge "', "bridge "], ['""', ""], ["null", null],
      ["absent", ABSENT], ["1", 1], ["true", true], ['["bridge"]', ["bridge"]], ["{}", {}],
    ];
    check("mode", inputs, (v) => field({ ...PROFILE, mode: v }, (p) => p.mode));
  });

  it("ports: the list and its elements, and whether the profile is closed (no address kept)", () => {
    // prettier-ignore
    const inputs: Inputs = [
      ["absent", ABSENT], ["null", null], ['""', ""], ['" "', " "], ['"443"', "443"], ["443", 443], ["true", true],
      ["false", false], ["0", 0], ["{}", {}], ['{"443":1}', { "443": 1 }], ["[]", []], ["[443]", [443]],
      ["[80,443]", [80, 443]], ["[443,80]", [443, 80]], ["[443,443]", [443, 443]], ['["443"]', ["443"]],
      ['[" 443 "]', [" 443 "]], ['["+443"]', ["+443"]], ['["-443"]', ["-443"]], ['["4_43"]', ["4_43"]],
      ['["٤٤٣"]', ["٤٤٣"]], ['["\\u00a0443"]', ["\u00a0443"]], ['["\\ufeff443"]', ["\ufeff443"]],
      ['["\\u001c443"]', ["\u001c443"]], ['["443.0"]', ["443.0"]], ['["1e3"]', ["1e3"]], ['[""]', [""]], ['[" "]', [" "]],
      ['["x"]', ["x"]], ["[443.9]", [443.9]], ["[443.0]", lit("[443.0]")], ["[-0.5]", [-0.5]], ["[true]", [true]],
      ["[false]", [false]], ["[null]", [null]], ["[NaN]", lit("[NaN]")], ["[Infinity]", lit("[Infinity]")],
      ["[443,Infinity]", lit("[443,Infinity]")], ["[1e999]", lit("[1e999]")], ["[-1]", [-1]], ["[0]", [0]],
      ["[65535]", [65535]], ["[65536]", [65536]], ["[NINES]", [NINES]], ["[[443]]", [[443]]], ['[{"a":1}]', [{ a: 1 }]],
      ['[443,"x"]', [443, "x"]], ["[443,null]", [443, null]],
    ];
    check("ports", inputs, (v) =>
      field({ ...PROFILE, ports: v }, (p) => [p.ports, p.ips.length === 0 ? "closed" : "open"]),
    );
  });

  it("ips, domains, dns", () => {
    // prettier-ignore
    const ips: Inputs = [
      ["absent", ABSENT], ["null", null], ['""', ""], ['"10.0.0.1"', "10.0.0.1"], ["167772161", 167772161], ["true", true],
      ["{}", {}], ['{"10.0.0.1":1}', { "10.0.0.1": 1 }], ["[]", []], ['["10.0.0.1"]', ["10.0.0.1"]],
      ['[" 10.0.0.1 "]', [" 10.0.0.1 "]], ['["10.0.0.9/24"]', ["10.0.0.9/24"]], ['["10.0.0.1/32"]', ["10.0.0.1/32"]],
      ['["0.0.0.0/0"]', ["0.0.0.0/0"]], ['["::1"]', ["::1"]], ['["10.0.0.1","10.0.0.1"]', ["10.0.0.1", "10.0.0.1"]],
      ['["10.0.0.256"]', ["10.0.0.256"]], ['["010.0.0.1"]', ["010.0.0.1"]], ["[7]", [7]], ["[167772161]", [167772161]],
      ["[1.5]", [1.5]], ["[null]", [null]], ["[true]", [true]], ['[""]', [""]], ['[" "]', [" "]],
      ['[["10.0.0.1"]]', [["10.0.0.1"]]], ['[{"a":1}]', [{ a: 1 }]], ['["10.0.0.1\\u00a0"]', ["10.0.0.1\u00a0"]],
      ['["\\ufeff10.0.0.1"]', ["\ufeff10.0.0.1"]], ['["\\u001c10.0.0.1"]', ["\u001c10.0.0.1"]],
      ['["10.0.0.1%eth0"]', ["10.0.0.1%eth0"]],
    ];
    check("ips", ips, (v) => field({ ...PROFILE, ips: v }, (p) => p.ips));
    // prettier-ignore
    const domains: Inputs = [
      ["absent", ABSENT], ["null", null], ['""', ""], ['"example.com"', "example.com"], ["7", 7], ["true", true],
      ["{}", {}], ['{"example.com":1}', { "example.com": 1 }], ["[]", []], ['["GitHub.COM."]', ["GitHub.COM."]],
      ['[" example.com "]', [" example.com "]], ['["example.com..."]', ["example.com..."]], ['["a_b.com"]', ["a_b.com"]],
      ['["localhost"]', ["localhost"]], ['["1.2.3.4"]', ["1.2.3.4"]], ["[1.5]", [1.5]], ["[10]", [10]], ["[null]", [null]],
      ["[true]", [true]], ['[""]', [""]], ['[["example.com"]]', [["example.com"]]], ['["\\u212aelvin.lan"]', ["\u212aelvin.lan"]],
      ['["\\ufeffexample.com"]', ["\ufeffexample.com"]], ['["\\u001cexample.com"]', ["\u001cexample.com"]],
      ['["exa mple.com"]', ["exa mple.com"]], ['["constructor.com"]', ["constructor.com"]],
    ];
    check("domains", domains, (v) => field({ ...PROFILE, domains: v }, (p) => p.domains));
    // prettier-ignore
    const dns: Inputs = [
      ["absent", ABSENT], ["null", null], ['"9.9.9.9"', "9.9.9.9"], ["{}", {}], ['{"9.9.9.9":1}', { "9.9.9.9": 1 }],
      ["[]", []], ['["9.9.9.9"]', ["9.9.9.9"]], ['[" 9.9.9.9 "]', [" 9.9.9.9 "]], ['["9.9.9.0/24"]', ["9.9.9.0/24"]],
      ['["::1"]', ["::1"]], ["[null]", [null]], ["[9]", [9]], ['[""]', [""]],
    ];
    check("dns", dns, (v) => field({ ...PROFILE, dns: v }, (p) => p.dns));
  });

  it("protections of an open profile (the three keys hold the same value)", () => {
    // prettier-ignore
    const inputs: Inputs = [
      ["absent", ABSENT], ["true", true], ["false", false], ["0", 0], ["1", 1], ["2", 2], ['""', ""], ['" "', " "],
      ['"false"', "false"], ['"0"', "0"], ['"true"', "true"], ['"no"', "no"], ["null", null], ["[]", []], ["{}", {}],
      ["[0]", [0]], ['{"a":1}', { a: 1 }], ["NaN", lit("NaN")],
    ];
    check("protections", inputs, (v) =>
      field({ ...OPEN, block_metadata: v, block_lan: v, block_host: v }, (p) => [
        p.block_metadata,
        p.block_lan,
        p.block_host,
      ]),
    );
  });

  it("Git rule: git_access, then git_servers with access to the listed servers", () => {
    // prettier-ignore
    const access: Inputs = [
      ["absent", ABSENT], ["null", null], ['"all"', "all"], ['"servers"', "servers"], ['"accounts"', "accounts"],
      ['""', ""], ['" all"', " all"], ['"ALL"', "ALL"], ["1", 1], ["true", true], ["[]", []], ["{}", {}],
    ];
    check("git_access", access, (v) => field({ ...OPEN, git_access: v }, (p) => p.git_access));
    // prettier-ignore
    const servers: Inputs = [
      ["absent", ABSENT], ["null", null], ['""', ""], ['"git.example.com"', "git.example.com"], ["5", 5], ["{}", {}],
      ['{"git.example.com":1}', { "git.example.com": 1 }], ["[]", []], ['["git.example.com"]', ["git.example.com"]],
      ['["https://Git.Example.com/org.git"]', ["https://Git.Example.com/org.git"]], ["[null]", [null]], ["[5]", [5]],
      ["[true]", [true]], ['["bad host!"]', ["bad host!"]], ['[""]', [""]], ['[["git.example.com"]]', [["git.example.com"]]],
    ];
    check("git_servers", servers, (v) =>
      field({ ...OPEN, git_access: "servers", git_servers: v }, (p) => p.git_servers),
    );
  });

  it("legacy section without profiles: network_mode, then network_allowlist with mode allowlist_ip", () => {
    // prettier-ignore
    const modes: Inputs = [
      ["absent", ABSENT], ["null", null], ['""', ""], ['" "', " "], ['"bridge"', "bridge"], ['"allowlist_ip"', "allowlist_ip"],
      ['"none"', "none"], ['"x"', "x"], ["7", 7], ["true", true], ["[]", []], ['["bridge"]', ["bridge"]], ['{"a":1}', { a: 1 }],
    ];
    check("network_mode", modes, (v) =>
      outcome(() =>
        sandboxConfig({ network_mode: v }).network_profiles.map((p) => `${p.id}:${String(p.mode)}`),
      ),
    );
    // prettier-ignore
    const allowlists: Inputs = [
      ["absent", ABSENT], ["null", null], ['""', ""], ['"10.0.0.1"', "10.0.0.1"], ["5", 5], ["{}", {}],
      ['{"10.0.0.1":1}', { "10.0.0.1": 1 }], ["[]", []], ['["10.0.0.1"]', ["10.0.0.1"]],
      ['["10.0.0.9/24",5,null]', ["10.0.0.9/24", 5, null]], ["[true]", [true]],
    ];
    check("network_allowlist", allowlists, (v) =>
      outcome(() => {
        const c = sandboxConfig({ network_mode: "allowlist_ip", network_allowlist: v });
        return c.network_profiles.find((p) => p.id === "legacy")?.ips ?? "no legacy profile";
      }),
    );
  });
});

describe("K10: netcfg hash of profiles written in each real form", () => {
  const CANONICAL = {
    id: "web",
    name: "Web",
    mode: "allowlist_ip",
    ips: ["10.0.0.0/24", "192.0.2.1"],
    domains: ["example.com", "pypi.org"],
    ports: [80, 443],
    dns: ["1.1.1.1", "9.9.9.9"],
  };
  const WITH = (over: Record<string, unknown>): Record<string, unknown> => ({ ...CANONICAL, ...over });

  it("hash literals", () => {
    // prettier-ignore
    const inputs: Inputs = [
      ["canonical", CANONICAL],
      ["ports as numeric text", WITH({ ports: ["80", "443"] })],
      ["ports as text with spaces and a sign", WITH({ ports: [" 80 ", "+443"] })],
      ["ports as floats", WITH({ ports: [80.9, 443.2] })],
      ["ports written 443.0", lit(jsonText(WITH({ ports: lit("[80.0,443.0]") })))],
      ["ports unsorted", WITH({ ports: [443, 80] })],
      ["ports duplicated", WITH({ ports: [443, 80, 443] })],
      ["ports with a boolean", WITH({ ports: [true, 80, 443] })],
      ["ports with 4_43", WITH({ ports: ["4_43", 80] })],
      ["ports with an unreadable element", WITH({ ports: [80, 443, "x", null] })],
      ["ports as one text", WITH({ ports: "443" })],
      ["ports none valid (closed)", WITH({ ports: ["x"] })],
      ["no ports (all ports)", WITH({ ports: [] })],
      ["domains mixed case, trailing dots", WITH({ domains: ["PyPI.org.", "Example.COM"] })],
      ["domains unsorted, duplicated", WITH({ domains: ["pypi.org", "example.com", "pypi.org"] })],
      ["ips not canonical", WITH({ ips: ["192.0.2.1", "10.0.0.9/24"] })],
      ["ips duplicated", WITH({ ips: ["10.0.0.0/24", "192.0.2.1", "192.0.2.1"] })],
      ["dns unsorted", WITH({ dns: ["9.9.9.9", "1.1.1.1"] })],
      ["dns with spaces", WITH({ dns: [" 1.1.1.1", "9.9.9.9 "] })],
      ["open", { id: "web", name: "Web", mode: "bridge" }],
      ["open with ports", { id: "web", name: "Web", mode: "bridge", ports: [443] }],
      ["open, protections true", { ...OPEN, block_metadata: true, block_lan: true, block_host: true }],
      ["open, protections 1", { ...OPEN, block_metadata: 1, block_lan: 1, block_host: 1 }],
      ['open, block_lan "false"', { ...OPEN, block_lan: "false" }],
      ["open, protections false", { ...OPEN, block_metadata: false, block_lan: false, block_host: false }],
      ["open, protections []", { ...OPEN, block_metadata: [], block_lan: [], block_host: [] }],
      ["none", { id: "web", name: "Web", mode: "none" }],
      ["none with protections", { id: "web", name: "Web", mode: "none", block_lan: true }],
      ["unknown mode", { id: "web", name: "Web", mode: "Bridge" }],
    ];
    check("netcfg", inputs, (v) => field(v, netcfgHash));
    check(
      "netcfg_defaults",
      [
        ["isolated (no profiles)", {}],
        ["legacy bridge", { network_mode: "bridge" }],
      ],
      (v) => outcome(() => sandboxConfig(v).network_profiles.map((p) => `${p.id}:${netcfgHash(p)}`)),
    );
  });
});

describe("environment and Docker output", () => {
  it("SANDBOX_EXEC_CAPTURE_MAX_BYTES", () => {
    // prettier-ignore
    const inputs: Inputs<string | typeof ABSENT> = [
      ["unset", ABSENT], ['""', ""], ['" "', " "], ['"65536"', "65536"], ['"1000"', "1000"], ['"33554432"', "33554432"],
      ['" 100000 "', " 100000 "], ['"+100000"', "+100000"], ['"1_000_000"', "1_000_000"], ['"١٢٣٤٥٦٧"', "١٢٣٤٥٦٧"],
      ['"1e6"', "1e6"], ['"100000.0"', "100000.0"], ['"abc"', "abc"], ['"nan"', "nan"], ["NINES", NINES], ['"-5"', "-5"],
      ['"\\ufeff100000"', "\ufeff100000"], ['"\\u001c100000"', "\u001c100000"],
    ];
    check("capture", inputs, (v) =>
      outcome(() => execCaptureMaxBytes(v === ABSENT ? {} : { SANDBOX_EXEC_CAPTURE_MAX_BYTES: v })),
    );
  });

  it("docker stats: CPU and memory of the running container", async () => {
    // prettier-ignore
    const inputs: Inputs<string> = [
      ["12.5% | 1.5GiB", "12.5%|1.5GiB / 2GiB"], ["0.00% | 0B", "0.00%|0B / 0B"], ["-- | --", "--|-- / --"],
      ["spaces", " 3% | 12MiB / 1GiB "], ["nan%", "nan%|1MiB / 1GiB"], ["inf%", "inf%|1MiB / 1GiB"],
      ["1_0%", "1_0%|1MiB / 1GiB"], ["1e2%", "1e2%|1MiB / 1GiB"], ["-1%", "-1%|1MiB / 1GiB"],
      [".MiB", "12.5%|.MiB / 1GiB"], ["1.2.3MiB", "12.5%|1.2.3MiB / 1GiB"], ["no memory", "12.5%"], ["|", "|"],
      ["1e3MiB", "12.5%|1e3MiB / 1GiB"],
    ];
    await checkAsync("stats", inputs, async (v) => {
      const cli = new FauxCli([
        { motif: ["ps"], out: "elpis-sb-a\n" },
        { motif: ["stats"], out: v },
      ]);
      return runningContainerStats(4, cli).then(
        (r) => r,
        (e: unknown) => `throws ${e instanceof Error ? e.name : typeof e}`,
      );
    });
  });

  it("entry inspection: allowed for a user, a user of a hardened container, the root step", () => {
    // prettier-ignore
    const inputs: Inputs<string> = [
      ["plain", 'false\nnull\n["no-new-privileges:false"]'], ["no-new-privileges", 'false\nnull\n["no-new-privileges"]'],
      ["NET_ADMIN, no-new-privileges", 'false\n["NET_ADMIN"]\n["no-new-privileges"]'], ["NET_ADMIN alone", 'false\n["NET_ADMIN"]\nnull'],
      ["privileged", 'true\nnull\n["no-new-privileges"]'], ["privileged as text", '"false"\nnull\nnull'],
      ["capabilities as text", 'false\n"NET_ADMIN"\n["no-new-privileges"]'], ["capability not text", 'false\n[1]\n["no-new-privileges"]'],
      ["capability nested", 'false\n[["NET_ADMIN"]]\nnull'], ["options as text", 'false\nnull\n"no-new-privileges"'],
      ["option not text", "false\nnull\n[true]"], ["two lines", "false\nnull"], ["not JSON", "false\n[NET_ADMIN]\nnull"],
      ["ALL, no-new-privileges=true", 'false\n["ALL"]\n["no-new-privileges=true"]'],
      ["no-new-privileges then :false", 'false\nnull\n["no-new-privileges","no-new-privileges:false"]'],
    ];
    check("entry", inputs, (text) => [
      entreePermise(text, "10001:10001"),
      entreePermise(text, "10001:10001", true),
      entreePermise(text, null),
    ]);
  });
});

describe("stopped container: exit code read from docker inspect", () => {
  let travail = "";
  let wait = 0;
  let restoreDirs: () => void = () => undefined;

  beforeEach(() => {
    travail = path.join(dir, "sb", "alice", "work");
    mkdirSync(travail, { recursive: true });
    mkdirSync(path.join(dir, "agent"));
    writeFileSync(path.join(dir, "agent", "demarrage.sh"), "#!/bin/sh\n");
    reglagesMontages.agentDir = path.join(dir, "agent");
    reglagesNavigateurBac.playwright = "/nonexistent/ms-playwright";
    restoreDirs = surchargerConfig({ SANDBOX_DIR: path.join(dir, "sb") });
    vi.stubEnv("SANDBOX_READINESS_CACHE", "0");
    wait = reglagesBac.attenteCreationMs;
    reglagesBac.attenteCreationMs = 0;
    definirFabriqueAgent(() => ({
      hello: async () => ({}),
      archive: () => Promise.reject(new Error("unused")),
      extract: () => Promise.reject(new Error("unused")),
    }));
  });

  afterEach(() => {
    definirFabriqueAgent(null);
    reglagesBac.attenteCreationMs = wait;
    reglagesMontages.agentDir = null;
    reglagesNavigateurBac.playwright = null;
    restoreDirs();
    vi.unstubAllEnvs();
  });

  it("restarted or recreated", async () => {
    writeExecutors({});
    // prettier-ignore
    const inputs: Inputs<readonly [rc: number, text: string]> = [
      ["0|false", [0, "0|false"]], ["137|false", [0, "137|false"]], ["143|false", [0, "143|false"]],
      ["137|true", [0, "137|true"]], ["1|false", [0, "1|false"]], ["-1|false", [0, "-1|false"]], ["x|false", [0, "x|false"]],
      ["|false", [0, "|false"]], ["0_0|false", [0, "0_0|false"]], ["+0|false", [0, "+0|false"]], ["0 |false", [0, "0 |false"]],
      ["٠|false", [0, "٠|false"]], ["-0|false", [0, "-0|false"]], ["NINES|false", [0, `${NINES}|false`]], ["0", [0, "0"]],
      ["0|FALSE", [0, "0|FALSE"]], ["rc 1", [1, "0|false"]],
    ];
    await checkAsync("exit_code", inputs, async ([rc, text]) => {
      const probe = new UserSandbox(1, "alice", travail, null, "isolated", { cli: new FauxCli() });
      const labels = [
        netcfgHash(probe.networkProfile),
        RUN_SPEC,
        probe.cfg.image,
        agentEmpreinte(),
        empreinteDemarrage(),
        "0",
        probe.utilisateurExec(),
      ].join("|");
      const cli = new FauxCli([
        { motif: ["~ExitCode"], rc, out: text },
        { motif: ["~.Mounts"], out: `${travail}\n` },
        { motif: ["~elpis.netcfg"], out: `${labels}\n` },
      ]);
      const sb = new UserSandbox(1, "alice", travail, null, "isolated", {
        cli,
        resoudreDomaines: async () => ({}),
      });
      const stopped: EtatBac = {
        exists: true,
        running: false,
        container_id: null,
        container_name: "elpis-sb-alice",
        image: null,
        started_at: null,
        error: null,
      };
      await sb.ensureRunningLocked(stopped);
      if (cli.appels.some((a) => a[0] === "rm")) return "recreated";
      return cli.appels.some((a) => a[0] === "start") ? "restarted" : "neither";
    });
  });
});

/** Today's outcome of each input, by table. */
// prettier-ignore
const EXPECTED: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  section: {
    "no executors key": [["isolated"], true, 2048], "null": [["isolated"], true, 2048],
    "{}": [["isolated"], true, 2048], "[]": [["isolated"], true, 2048], '""': [["isolated"], true, 2048],
    '"x"': "throws AttributeError", "5": "throws AttributeError", "0": [["isolated"], true, 2048],
    "true": "throws AttributeError", "false": [["isolated"], true, 2048], "[1]": "throws AttributeError",
    "limits []": [["isolated"], true, 2048], "limits [1]": "throws AttributeError",
    'limits "x"': "throws AttributeError", "limits null": [["isolated"], true, 2048],
    "limits {}": [["isolated"], true, 2048], "own __proto__": [["isolated"], true, 2048],
  },
  integers: {
    "absent": "D", "true": 1, "false": 0, '"true"': "throws ValueError", '"false"': "throws ValueError", '"1"': 1,
    '"0"': 0, '"on"': "throws ValueError", '"non"': "throws ValueError", '""': "throws ValueError",
    '" "': "throws ValueError", "null": "throws TypeError", "0": 0, "1": 1, "12": 12, '"12"': 12, '" 12 "': 12,
    '"+12"': 12, '"12.5"': "throws ValueError", "12.5": 12, "12.0": 12, '"1_000"': 1000, '"١٢"': 12,
    '"nan"': "throws ValueError", "NaN": "throws ValueError", "Infinity": "throws OverflowError", "NINES": Infinity,
    "[]": "throws TypeError", "{}": "throws TypeError", '["x"]': "throws TypeError", '{"a":1}': "throws TypeError",
  },
  exec_user: {
    "absent": ["10001:10001", "10001:10001"], "true": ["10001:10001", "10001:10001"],
    "false": ["10001:10001", "10001:10001"], '"true"': ["10001:10001", "10001:10001"],
    '"false"': ["10001:10001", "10001:10001"], '"1"': ["10001:10001", "10001:10001"],
    '"0"': ["10001:10001", "10001:10001"], '"on"': ["10001:10001", "10001:10001"],
    '"non"': ["10001:10001", "10001:10001"], '""': ["10001:10001", "10001:10001"],
    '" "': ["10001:10001", "10001:10001"], "null": ["10001:10001", "10001:10001"],
    "0": ["10001:10001", "10001:10001"], "1": ["10001:10001", "10001:10001"], "12": ["10001:10001", "10001:10001"],
    '"12"': ["10001:10001", "10001:10001"], '" 12 "': ["10001:10001", "10001:10001"],
    '"+12"': ["10001:10001", "10001:10001"], '"12.5"': ["10001:10001", "10001:10001"],
    "12.5": ["10001:10001", "10001:10001"], "12.0": ["10001:10001", "10001:10001"],
    '"1_000"': ["10001:10001", "10001:10001"], '"١٢"': ["10001:10001", "10001:10001"],
    '"nan"': ["10001:10001", "10001:10001"], "NaN": ["10001:10001", "10001:10001"],
    "Infinity": ["10001:10001", "10001:10001"], "NINES": ["10001:10001", "10001:10001"],
    "[]": ["10001:10001", "10001:10001"], "{}": ["10001:10001", "10001:10001"],
    '["x"]': ["10001:10001", "10001:10001"], '{"a":1}': ["10001:10001", "10001:10001"],
    '"10002:10002"': ["10002:10002", "10002:10002"], '" 10002:10002 "': ["10002:10002", "10002:10002"],
    '"0:0"': ["0:0", "10001:10001"], '"00:0"': ["00:0", "10001:10001"], '"root"': ["10001:10001", "10001:10001"],
    '"10002"': ["10001:10001", "10001:10001"], '"10002:10002\\n"': ["10002:10002", "10002:10002"],
    '"\\u00a010002:10002"': ["10002:10002", "10002:10002"], '"\\u001c10002:10002"': ["10001:10001", "10001:10001"],
    "10002": ["10001:10001", "10001:10001"],
  },
  switches: {
    "absent": [true, false], "true": [true, true], "false": [false, false], '"true"': [false, true],
    '"false"': [false, true], '"1"': [false, true], '"0"': [false, true], '"on"': [false, true],
    '"non"': [false, true], '""': [false, false], '" "': [false, true], "null": [false, false], "0": [false, false],
    "1": [false, true], "12": [false, true], '"12"': [false, true], '" 12 "': [false, true], '"+12"': [false, true],
    '"12.5"': [false, true], "12.5": [false, true], "12.0": [false, true], '"1_000"': [false, true],
    '"١٢"': [false, true], '"nan"': [false, true], "NaN": [false, true], "Infinity": [false, true],
    "NINES": [false, true], "[]": [false, false], "{}": [false, false], '["x"]': [false, true],
    '{"a":1}': [false, true],
  },
  runtime_image: {
    "absent": ["", "elpis/sandbox:1.8.0"], "true": ["True", "True"], "false": ["", "elpis/sandbox:1.8.0"],
    '"true"': ["true", "true"], '"false"': ["false", "false"], '"1"': ["1", "1"], '"0"': ["0", "0"],
    '"on"': ["on", "on"], '"non"': ["non", "non"], '""': ["", "elpis/sandbox:1.8.0"],
    '" "': ["", "elpis/sandbox:1.8.0"], "null": ["", "elpis/sandbox:1.8.0"], "0": ["", "elpis/sandbox:1.8.0"],
    "1": ["1", "1"], "12": ["12", "12"], '"12"': ["12", "12"], '" 12 "': ["12", "12"], '"+12"': ["+12", "+12"],
    '"12.5"': ["12.5", "12.5"], "12.5": ["12.5", "12.5"], "12.0": ["12", "12"], '"1_000"': ["1_000", "1_000"],
    '"١٢"': ["١٢", "١٢"], '"nan"': ["nan", "nan"], "NaN": ["nan", "nan"], "Infinity": ["inf", "inf"],
    "NINES": ["9".repeat(400), "9".repeat(400)], "[]": ["", "elpis/sandbox:1.8.0"],
    "{}": ["", "elpis/sandbox:1.8.0"], '["x"]': ["['x']", "['x']"], '{"a":1}': ["{'a': 1}", "{'a': 1}"],
    '"runsc"': ["runsc", "runsc"], '" runsc "': ["runsc", "runsc"], '"\\ufeffrunsc"': ["\ufeffrunsc", "runsc"],
    '"\\u001crunsc"': ["runsc", "\u001crunsc"], '"autre/image:1"': ["autre/image:1", "autre/image:1"],
    '"elpis/sandbox:1.0.0"': ["elpis/sandbox:1.0.0", "elpis/sandbox:1.8.0"],
  },
  disk: {
    "absent": [85, 97], "true": [85, 97], "false": [85, 97], '"true"': [85, 97], '"false"': [85, 97],
    '"1"': [85, 97], '"0"': [85, 97], '"on"': [85, 97], '"non"': [85, 97], '""': [85, 97], '" "': [85, 97],
    "null": [85, 97], "0": [85, 97], "1": [85, 97], "12": [12, 97], '"12"': [12, 97], '" 12 "': [12, 97],
    '"+12"': [12, 97], '"12.5"': [85, 97], "12.5": [12, 97], "12.0": [12, 97], '"1_000"': [85, 97],
    '"١٢"': [12, 97], '"nan"': [85, 97], "NaN": [85, 97], "Infinity": [85, 97], "NINES": [85, 97], "[]": [85, 97],
    "{}": [85, 97], '["x"]': [85, 97], '{"a":1}': [85, 97], "50": [50, 97], "96": [96, 96], "97": [85, 97],
    "98": [85, 98], "99": [85, 99], "100": [85, 100], "9": [85, 97], "101": [85, 97], "90.9": [90, 90],
  },
  disk_section: {
    "absent": { warn_pct: 85, refuse_pct: 97 }, "null": { warn_pct: 85, refuse_pct: 97 },
    '"x"': { warn_pct: 85, refuse_pct: 97 }, "[]": { warn_pct: 85, refuse_pct: 97 },
    "5": { warn_pct: 85, refuse_pct: 97 }, "90/90": { warn_pct: 85, refuse_pct: 97 },
    "50/60": { warn_pct: 50, refuse_pct: 60 }, 'executors "x"': { warn_pct: 85, refuse_pct: 97 },
  },
  extra_run_args: {
    "absent": [], "null": [], '""': [], '"--shm-size=1g"': [], "5": "throws TypeError", "true": "throws TypeError",
    "{}": [], '{"--shm-size=1g":1}': ["--shm-size=1g"], "[]": [], '["--shm-size=1g"]': ["--shm-size=1g"],
    '["--shm-size","1g"]': ["--shm-size=1g"], '["--shm-size",5]': ["--shm-size=5"],
    '["--shm-size=1g"," ",""]': ["--shm-size=1g"], '["--dns",null,"192.0.2.1"]': ["--dns=None"],
    '["--dns",5]': ["--dns=5"], '["--hostname",["x"]]': ["--hostname=['x']"], "[null]": [],
    '["--shm-size","1g"," ",5]': ["--shm-size=1g"], '["--read-only"]': [], '[["--shm-size=1g"]]': [],
    '[" --shm-size=1g "]': ["--shm-size=1g"],
  },
  network_profiles: {
    "absent": ["isolated:none"], "null": ["isolated:none"], '""': ["isolated:none"], '"abc"': ["isolated:none"],
    "4": "throws TypeError", "true": "throws TypeError", "{}": ["isolated:none"], '{"web":open}': ["isolated:none"],
    "[]": ["isolated:none"], "[open]": ["isolated:none", "web:bridge"], "[null]": ["isolated:none"],
    '["web"]': ["isolated:none"], "[5]": ["isolated:none"], "[[open]]": ["isolated:none"],
    "[open, open]": ["isolated:none", "web:bridge", "web:bridge"], "[isolated bridge]": ["isolated:bridge"],
    "[open, isolated]": ["web:bridge", "isolated:none"],
  },
  id: {
    '"web"': ["isolated", "web"], '" web "': ["isolated", "web"], '"WEB"': ["isolated"],
    '"web\\u00a0"': ["isolated", "web"], '"\\ufeffweb"': ["isolated"], '"\\u001cweb"': ["isolated", "web"],
    '"web\\u0085"': ["isolated", "web"], '"web\\n"': ["isolated", "web"], '"web\\u2028"': ["isolated", "web"],
    "5": ["isolated", "5"], "true": ["isolated"], "null": ["isolated"], '""': ["isolated"], '" "': ["isolated"],
    "40 letters": ["isolated", "a".repeat(32)], '"constructor"': ["isolated", "constructor"],
    '"__proto__"': ["isolated", "__proto__"], '["web"]': ["isolated"], "{}": ["isolated"], "absent": ["isolated"],
  },
  name: {
    '"Web"': "Web", '" Web "': "Web", '""': "dropped", '" "': "", "null": "dropped", "absent": "dropped", "5": "5",
    "true": "True", "[]": "dropped", '["W"]': "['W']", "70 letters": "x".repeat(60), '"\\u001cWeb"': "Web",
  },
  description: {
    "absent": "", '"d"': "d", '" d "': " d ", '""': "", '" "': " ", "null": "", "5": "5", "true": "True",
    '["d"]': "['d']", "250 letters": "x".repeat(200),
  },
  mode: {
    '"allowlist_ip"': "allowlist_ip", '"bridge"': "bridge", '"none"': "none", '"Bridge"': "none",
    '"BRIDGE"': "none", '" bridge"': "none", '"bridge "': "none", '""': "none", "null": "none", "absent": "none",
    "1": "none", "true": "none", '["bridge"]': "none", "{}": "none",
  },
  ports: {
    "absent": [[], "open"], "null": [[], "open"], '""': [[], "open"], '" "': [[], "closed"],
    '"443"': [[4, 4, 3], "open"], "443": "throws TypeError", "true": "throws TypeError", "false": [[], "open"],
    "0": [[], "open"], "{}": [[], "open"], '{"443":1}': [[443], "open"], "[]": [[], "open"],
    "[443]": [[443], "open"], "[80,443]": [[80, 443], "open"], "[443,80]": [[443, 80], "open"],
    "[443,443]": [[443, 443], "open"], '["443"]': [[443], "open"], '[" 443 "]': [[443], "open"],
    '["+443"]': [[443], "open"], '["-443"]': [[], "closed"], '["4_43"]': [[443], "open"],
    '["٤٤٣"]': [[443], "open"], '["\\u00a0443"]': [[443], "open"], '["\\ufeff443"]': [[], "closed"],
    '["\\u001c443"]': [[], "closed"], '["443.0"]': [[], "closed"], '["1e3"]': [[], "closed"],
    '[""]': [[], "closed"], '[" "]': [[], "closed"], '["x"]': [[], "closed"], "[443.9]": [[443], "open"],
    "[443.0]": [[443], "open"], "[-0.5]": [[], "closed"], "[true]": [[1], "open"], "[false]": [[], "closed"],
    "[null]": [[], "closed"], "[NaN]": [[], "closed"], "[Infinity]": "throws OverflowError",
    "[443,Infinity]": "throws OverflowError", "[1e999]": "throws OverflowError", "[-1]": [[], "closed"],
    "[0]": [[], "closed"], "[65535]": [[65535], "open"], "[65536]": [[], "closed"], "[NINES]": [[], "closed"],
    "[[443]]": [[], "closed"], '[{"a":1}]': [[], "closed"], '[443,"x"]': [[443], "open"],
    "[443,null]": [[443], "open"],
  },
  ips: {
    "absent": [], "null": [], '""': [], '"10.0.0.1"': [], "167772161": "throws TypeError",
    "true": "throws TypeError", "{}": [], '{"10.0.0.1":1}': ["10.0.0.1"], "[]": [], '["10.0.0.1"]': ["10.0.0.1"],
    '[" 10.0.0.1 "]': ["10.0.0.1"], '["10.0.0.9/24"]': ["10.0.0.0/24"], '["10.0.0.1/32"]': ["10.0.0.1"],
    '["0.0.0.0/0"]': ["0.0.0.0/0"], '["::1"]': [], '["10.0.0.1","10.0.0.1"]': ["10.0.0.1", "10.0.0.1"],
    '["10.0.0.256"]': [], '["010.0.0.1"]': [], "[7]": [], "[167772161]": [], "[1.5]": [], "[null]": [],
    "[true]": [], '[""]': [], '[" "]': [], '[["10.0.0.1"]]': [], '[{"a":1}]': [],
    '["10.0.0.1\\u00a0"]': ["10.0.0.1"], '["\\ufeff10.0.0.1"]': ["10.0.0.1"], '["\\u001c10.0.0.1"]': [],
    '["10.0.0.1%eth0"]': [],
  },
  domains: {
    "absent": [], "null": [], '""': [], '"example.com"': [], "7": "throws TypeError", "true": "throws TypeError",
    "{}": [], '{"example.com":1}': ["example.com"], "[]": [], '["GitHub.COM."]': ["github.com"],
    '[" example.com "]': ["example.com"], '["example.com..."]': ["example.com"], '["a_b.com"]': [],
    '["localhost"]': [], '["1.2.3.4"]': ["1.2.3.4"], "[1.5]": ["1.5"], "[10]": [], "[null]": [], "[true]": [],
    '[""]': [], '[["example.com"]]': [], '["\\u212aelvin.lan"]': ["kelvin.lan"],
    '["\\ufeffexample.com"]': ["example.com"], '["\\u001cexample.com"]': [], '["exa mple.com"]': [],
    '["constructor.com"]': ["constructor.com"],
  },
  dns: {
    "absent": [], "null": [], '"9.9.9.9"': [], "{}": [], '{"9.9.9.9":1}': ["9.9.9.9"], "[]": [],
    '["9.9.9.9"]': ["9.9.9.9"], '[" 9.9.9.9 "]': ["9.9.9.9"], '["9.9.9.0/24"]': [], '["::1"]': [], "[null]": [],
    "[9]": [], '[""]': [],
  },
  protections: {
    "absent": [false, false, false], "true": [true, true, true], "false": [false, false, false],
    "0": [false, false, false], "1": [true, true, true], "2": [true, true, true], '""': [false, false, false],
    '" "': [true, true, true], '"false"': [true, true, true], '"0"': [true, true, true],
    '"true"': [true, true, true], '"no"': [true, true, true], "null": [false, false, false],
    "[]": [false, false, false], "{}": [false, false, false], "[0]": [true, true, true],
    '{"a":1}': [true, true, true], "NaN": [true, true, true],
  },
  git_access: {
    "absent": "all", "null": "all", '"all"': "all", '"servers"': "servers", '"accounts"': "accounts",
    '""': "servers", '" all"': "servers", '"ALL"': "servers", "1": "servers", "true": "servers", "[]": "servers",
    "{}": "servers",
  },
  git_servers: {
    "absent": [], "null": [], '""': [], '"git.example.com"': [], "5": [], "{}": [], '{"git.example.com":1}': [],
    "[]": [], '["git.example.com"]': ["git.example.com"],
    '["https://Git.Example.com/org.git"]': ["git.example.com/org"], "[null]": ["none"], "[5]": ["5"],
    "[true]": ["true"], '["bad host!"]': [], '[""]': [], '[["git.example.com"]]': [],
  },
  network_mode: {
    "absent": ["isolated:none"], "null": ["isolated:none"], '""': ["isolated:none"],
    '" "': ["isolated:none", "legacy:none"], '"bridge"': ["isolated:none", "legacy:bridge"],
    '"allowlist_ip"': ["isolated:none", "legacy:allowlist_ip"], '"none"': ["isolated:none", "legacy:none"],
    '"x"': ["isolated:none", "legacy:none"], "7": ["isolated:none", "legacy:none"],
    "true": ["isolated:none", "legacy:none"], "[]": ["isolated:none"],
    '["bridge"]': ["isolated:none", "legacy:none"], '{"a":1}': ["isolated:none", "legacy:none"],
  },
  network_allowlist: {
    "absent": [], "null": [], '""': [], '"10.0.0.1"': [], "5": "throws TypeError", "{}": [],
    '{"10.0.0.1":1}': ["10.0.0.1"], "[]": [], '["10.0.0.1"]': ["10.0.0.1"],
    '["10.0.0.9/24",5,null]': ["10.0.0.0/24"], "[true]": [],
  },
  netcfg: {
    "canonical": "aab3313cd8a5", "ports as numeric text": "aab3313cd8a5",
    "ports as text with spaces and a sign": "aab3313cd8a5", "ports as floats": "aab3313cd8a5",
    "ports written 443.0": "aab3313cd8a5", "ports unsorted": "aab3313cd8a5", "ports duplicated": "e811ea63e87e",
    "ports with a boolean": "395df1709ced", "ports with 4_43": "aab3313cd8a5",
    "ports with an unreadable element": "aab3313cd8a5", "ports as one text": "ef4898f3e210",
    "ports none valid (closed)": "08e22f623b7c", "no ports (all ports)": "16097d15ae04",
    "domains mixed case, trailing dots": "aab3313cd8a5", "domains unsorted, duplicated": "84f7403af8dd",
    "ips not canonical": "aab3313cd8a5", "ips duplicated": "422f573c2f90", "dns unsorted": "aab3313cd8a5",
    "dns with spaces": "aab3313cd8a5", "open": "c6e3b2679567", "open with ports": "9d23459232e8",
    "open, protections true": "bba2864309ab", "open, protections 1": "bba2864309ab",
    'open, block_lan "false"': "3b3acc0e8c25", "open, protections false": "c6e3b2679567",
    "open, protections []": "c6e3b2679567", "none": "6907f24f152c", "none with protections": "6907f24f152c",
    "unknown mode": "6907f24f152c",
  },
  netcfg_defaults: {
    "isolated (no profiles)": ["isolated:6907f24f152c"],
    "legacy bridge": ["isolated:6907f24f152c", "legacy:c6e3b2679567"],
  },
  capture: {
    "unset": 33554432, '""': 33554432, '" "': 33554432, '"65536"': 65536, '"1000"': 65536, '"33554432"': 33554432,
    '" 100000 "': 100000, '"+100000"': 100000, '"1_000_000"': 1000000, '"١٢٣٤٥٦٧"': 1234567, '"1e6"': 33554432,
    '"100000.0"': 33554432, '"abc"': 33554432, '"nan"': 33554432, "NINES": Infinity, '"-5"': 65536,
    '"\\ufeff100000"': 33554432, '"\\u001c100000"': 33554432,
  },
  stats: {
    "12.5% | 1.5GiB": { cpu_pct: 12.5, mem_mb: 1536 }, "0.00% | 0B": { cpu_pct: 0, mem_mb: 0 }, "-- | --": null,
    "spaces": { cpu_pct: 3, mem_mb: 12 }, "nan%": { cpu_pct: NaN, mem_mb: 1 },
    "inf%": { cpu_pct: Infinity, mem_mb: 1 }, "1_0%": { cpu_pct: 10, mem_mb: 1 },
    "1e2%": { cpu_pct: 100, mem_mb: 1 }, "-1%": { cpu_pct: -1, mem_mb: 1 }, ".MiB": "throws ValueError",
    "1.2.3MiB": "throws ValueError", "no memory": { cpu_pct: 12.5, mem_mb: 0 }, "|": null,
    "1e3MiB": { cpu_pct: 12.5, mem_mb: 0 },
  },
  entry: {
    "plain": [true, false, true], "no-new-privileges": [true, true, true],
    "NET_ADMIN, no-new-privileges": [true, true, true], "NET_ADMIN alone": [false, false, false],
    "privileged": [true, true, true], "privileged as text": [false, false, false],
    "capabilities as text": [true, true, true], "capability not text": [true, true, true],
    "capability nested": [false, false, false], "options as text": [true, false, true],
    "option not text": [true, false, true], "two lines": [false, false, false], "not JSON": [false, false, false],
    "ALL, no-new-privileges=true": [true, true, true], "no-new-privileges then :false": [true, false, true],
  },
  exit_code: {
    "0|false": "restarted", "137|false": "restarted", "143|false": "restarted", "137|true": "recreated",
    "1|false": "recreated", "-1|false": "recreated", "x|false": "recreated", "|false": "recreated",
    "0_0|false": "restarted", "+0|false": "restarted", "0 |false": "restarted", "٠|false": "restarted",
    "-0|false": "restarted", "NINES|false": "recreated", "0": "restarted", "0|FALSE": "restarted",
    "rc 1": "recreated",
  },
};
