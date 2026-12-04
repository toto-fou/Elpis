// SPDX-License-Identifier: MIT
/** packages/browser/test/paths-characterization.test.ts — where the session sidecars and the relay certificate authority live, from the environment or under the repository. */
import { config } from "@elpis/config";
import { afterEach, describe, expect, it, vi } from "vitest";

import { dossierAutorite, pwOwnerPath, pwOwnersDir } from "../src";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("session sidecars: PW_OWNERS_DIR, else <ELPIS_RUNTIME_DIR or /tmp>/elpis_pw_owners", () => {
  const rows: [string | undefined, string | undefined, string, string][] = [
    ["/o//w/", undefined, "/o//w/", "/o/w/abcd-1234.owner"],
    [undefined, " /run/e ", "/run/e/elpis_pw_owners", "/run/e/elpis_pw_owners/abcd-1234.owner"],
    [undefined, "/run//e/", "/run/e/elpis_pw_owners", "/run/e/elpis_pw_owners/abcd-1234.owner"],
    [undefined, "  ", "/tmp/elpis_pw_owners", "/tmp/elpis_pw_owners/abcd-1234.owner"],
    [undefined, undefined, "/tmp/elpis_pw_owners", "/tmp/elpis_pw_owners/abcd-1234.owner"],
  ];
  it.each(rows)("PW_OWNERS_DIR %j, ELPIS_RUNTIME_DIR %j → %j", (owners, runtime, dir, file) => {
    vi.stubEnv("PW_OWNERS_DIR", owners);
    vi.stubEnv("ELPIS_RUNTIME_DIR", runtime);
    expect([pwOwnersDir(), pwOwnerPath("abcd-1234")]).toEqual([dir, file]);
  });
});

describe("relay certificate authority: ELPIS_BROWSER_CA_DIR (trimmed), else <root>/user_db/browser-relay-ca", () => {
  it.each([
    [" /ca//x/ ", "/ca//x/"],
    ["", `${config.PROJECT_ROOT}/user_db/browser-relay-ca`],
    [undefined, `${config.PROJECT_ROOT}/user_db/browser-relay-ca`],
  ])("%j → %j", (value, expected) => {
    vi.stubEnv("ELPIS_BROWSER_CA_DIR", value);
    expect(dossierAutorite()).toBe(expected);
  });
});
