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
    expect(ports(["abc"])).toBe('400 Profil "web" : port invalide "abc"');
    expect(ports([0])).toBe('400 Profil "web" : port hors plage 0');
    expect(ports([70000])).toBe('400 Profil "web" : port hors plage 70000');
    expect(ports([null])).toBe('400 Profil "web" : port invalide null');
  });

  it("flags of an open profile: truthiness", () => {
    const flags = (v: unknown): unknown => {
      const p = saved({ mode: "bridge", block_metadata: v });
      return typeof p === "string" ? p : (p as Dict)["block_metadata"];
    };
    expect([true, false, null, 0, 1].map(flags)).toEqual([true, false, false, false, true]);
    expect(flags("")).toBe(false);
  });

  it("texts: id, name, description", () => {
    expect(saved({ description: null })).toMatchObject({ description: "" });
    expect(saved({ description: "  d  " })).toMatchObject({ description: "d" });
    expect(saved({ description: 0 })).toMatchObject({ description: "" });
    expect(saved({ description: 5 })).toBe("500");
  });

  it("lists: ips, domains, dns", () => {
    expect(allowlist({ domains: [" A.com. ", "", "b.org"] })).toMatchObject({ domains: ["a.com", "b.org"] });
    expect(allowlist({ ips: null, domains: ["a.com"] })).toMatchObject({ ips: [] });
    expect(allowlist({ dns: 5 })).toBe("500");
    expect(saved({ network_profiles: 5 })).toMatchObject({ id: "web" });
  });

  it("a profile list that is not a list", () => {
    const run = (v: unknown): unknown => outcome(() => profilsAssainis({ network_profiles: v }, []));
    expect(run(null)).toEqual([]);
    expect(run(0)).toEqual([]);
    expect(run(5)).toBe("500");
    expect(run("ab")).toEqual([]);
  });
});

describe("sandbox settings: form -> outcome", () => {
  const cfg = (v: Dict, key: string): unknown => {
    const r = outcome(() => configAssainie(v, {}, []));
    return typeof r === "string" ? r : (r as Dict)[key];
  };

  it("limits and hours", () => {
    expect(cfg({ limits: { memory_mb: "4096" } }, "limits")).toMatchObject({ memory_mb: 4096 });
    expect(cfg({ limits: { memory_mb: "abc" } }, "limits")).toBe("500");
    expect(cfg({ limits: { memory_mb: 10 } }, "limits")).toBe("400 memory_mb doit être entre 256 et 65536");
    expect(cfg({ limits: null }, "limits")).toMatchObject({ memory_mb: 2048 });
    expect(cfg({ idle_kill_hours: "12" }, "idle_kill_hours")).toBe(12);
    expect(cfg({}, "idle_kill_hours")).toBe(24);
    expect(cfg({ idle_kill_hours: null }, "idle_kill_hours")).toBe("500");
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
    expect(cfg({ exec_user: 5 }, "exec_user")).toBe("400 exec_user doit être au format UID:GID (ex. 10001:10001)");
    expect(cfg({ runtime: " runc " }, "runtime")).toBe("runc");
    expect(cfg({ runtime: null }, "runtime")).toBe("");
  });

  it("extra_run_args items", () => {
    expect(cfg({ extra_run_args: ["--shm-size", " 2g ", "  "] }, "extra_run_args")).toEqual(["--shm-size", "2g"]);
    expect(cfg({ extra_run_args: "x" }, "extra_run_args")).toBe("400 extra_run_args doit être une liste de chaînes");
  });
});
