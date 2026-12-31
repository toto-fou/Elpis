// SPDX-License-Identifier: MIT
/** apps/core/test/admin/executors-body-forms.test.ts — the forms the executors save reads: profile fields and sandbox settings, as `form -> outcome` rows. */
import { HttpError } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { describe, expect, it } from "vitest";

import { configAssainie, profilsAssainis } from "../../src/admin/executeurs";

/** What a call gives: the value, or `status message` for a refusal. */
function outcome(f: () => unknown): unknown {
  try {
    return f();
  } catch (e) {
    return e instanceof HttpError ? `${String(e.statusCode)} ${String(e.detail)}` : "500";
  }
}

const profile = (extra: Dict): Dict => ({ id: "web", name: "Web", ...extra });
const saved = (extra: Dict): unknown =>
  outcome(() => {
    const [p] = profilsAssainis({ network_profiles: [profile(extra)] }, []);
    return p;
  });
const allowlist = (extra: Dict): unknown => saved({ mode: "allowlist_ip", ips: ["10.0.0.1"], ...extra });

describe("profile fields: form -> outcome", () => {
  it("ports", () => {
    const ports = (v: unknown[]): unknown => {
      const p = allowlist({ ports: v });
      return typeof p === "string" ? p : (p as Dict)["ports"];
    };
    expect(ports([443, "80", " 8080 ", "", "  "])).toEqual([443, 80, 8080]);
    expect(ports(["abc"])).toBe('400 Profile "web": invalid port "abc"');
    expect(ports([0])).toBe('400 Profile "web": port out of range 0');
    expect(ports([70000])).toBe('400 Profile "web": port out of range 70000');
    expect(ports([null])).toBe('400 Profile "web": invalid port null');
  });

  it("flags of an open profile: truthiness", () => {
    const flags = (v: unknown): unknown => {
      const p = saved({ mode: "bridge", block_metadata: v });
      return typeof p === "string" ? p : (p as Dict)["block_metadata"];
    };
    // Off only when the console says so.
    expect([true, false, null, 0, 1].map(flags)).toEqual([true, false, true, false, true]);
    // Blank text is not a form the console writes: it reads as ticked, never wider than the box.
    expect(flags("")).toBe(true);
  });

  it("texts: id, name, description", () => {
    expect(saved({ description: null })).toMatchObject({ description: "" });
    expect(saved({ description: "  d  " })).toMatchObject({ description: "d" });
    // A number is not text: refused (400) instead of read as its digits or as an empty text.
    expect(saved({ description: 0 })).toBe('400 Profile "web": description must be text');
    expect(saved({ description: 5 })).toBe('400 Profile "web": description must be text');
  });

  it("lists: ips, domains, dns", () => {
    expect(allowlist({ domains: [" A.com. ", "", "b.org"] })).toMatchObject({ domains: ["a.com", "b.org"] });
    expect(allowlist({ ips: null, domains: ["a.com"] })).toMatchObject({ ips: [] });
    expect(allowlist({ dns: 5 })).toBe('400 Profile "web": dns must be a list of texts');
  });

  it("a profile list that is not a list", () => {
    const run = (v: unknown): unknown => outcome(() => profilsAssainis({ network_profiles: v }, []));
    expect(run(null)).toEqual([]);
    // Only a list (or nothing) is a list: 0, a number and a text are refused (400).
    const refused = "400 network_profiles must be a list";
    expect([0, 5, "ab"].map(run)).toEqual([refused, refused, refused]);
  });
});

describe("sandbox settings: form -> outcome", () => {
  const cfg = (v: Dict, key: string): unknown => {
    const r = outcome(() => configAssainie(v, {}, []));
    return typeof r === "string" ? r : (r as Dict)[key];
  };

  it("limits and hours", () => {
    expect(cfg({ limits: { memory_mb: "4096" } }, "limits")).toMatchObject({ memory_mb: 4096 });
    expect(cfg({ limits: { memory_mb: "abc" } }, "limits")).toBe("400 limits.memory_mb must be an integer");
    expect(cfg({ limits: { memory_mb: 10 } }, "limits")).toBe("400 memory_mb must be between 256 and 65536");
    expect(cfg({ limits: null }, "limits")).toMatchObject({ memory_mb: 2048 });
    expect(cfg({ idle_kill_hours: "12" }, "idle_kill_hours")).toBe(12);
    expect(cfg({}, "idle_kill_hours")).toBe(24);
    expect(cfg({ idle_kill_hours: null }, "idle_kill_hours")).toBe("400 idle_kill_hours must be an integer");
  });

  it("force_user_docker, exec_user, runtime", () => {
    expect([true, false, null, 0, 1].map((v) => cfg({ force_user_docker: v }, "force_user_docker"))).toEqual([
      true,
      false,
      false,
      false,
      true,
    ]);
    expect(cfg({ exec_user: null }, "exec_user")).toBe("10001:10001");
    expect(cfg({ exec_user: "" }, "exec_user")).toBe("10001:10001");
    expect(cfg({ exec_user: " 5:6 " }, "exec_user")).toBe("5:6");
    expect(cfg({ exec_user: 5 }, "exec_user")).toBe(
      "400 exec_user must be in the UID:GID format (e.g. 10001:10001)",
    );
    expect(cfg({ runtime: " runc " }, "runtime")).toBe("runc");
    expect(cfg({ runtime: null }, "runtime")).toBe("");
  });

  it("extra_run_args items", () => {
    expect(cfg({ extra_run_args: ["--shm-size", " 2g ", "  "] }, "extra_run_args")).toEqual([
      "--shm-size",
      "2g",
    ]);
    expect(cfg({ extra_run_args: "x" }, "extra_run_args")).toBe(
      "400 extra_run_args must be a list of strings",
    );
  });
});
