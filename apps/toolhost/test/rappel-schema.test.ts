// SPDX-License-Identifier: MIT
/** apps/toolhost/test/rappel-schema.test.ts — the reply schemas of the core: arbitrary replies give a typed value or a refusal, never another throw, and never touch their input. */
import { describe, expect, it } from "vitest";

import {
  applicableSecretSchema,
  availableReplySchema,
  axImportLineSchema,
  connectorHostsReplySchema,
  connectorScopeSchema,
  identityReplySchema,
  introspectReplySchema,
  legacyImportReplySchema,
  pullRequestReplySchema,
  resolvedSecretReplySchema,
  savedCredentialReplySchema,
  tripwireReplySchema,
} from "../src/rappel-schema";
import { arbitraryValue, pick, seeded } from "./seeded";

const SCHEMAS = {
  applicableSecretSchema,
  availableReplySchema,
  axImportLineSchema,
  connectorHostsReplySchema,
  connectorScopeSchema,
  identityReplySchema,
  introspectReplySchema,
  legacyImportReplySchema,
  pullRequestReplySchema,
  resolvedSecretReplySchema,
  savedCredentialReplySchema,
  tripwireReplySchema,
};

describe("core reply schemas", () => {
  it("read the replies the core builds", () => {
    expect(
      identityReplySchema.parse({
        ok: true,
        user_id: 5,
        username: "u",
        network_profile_id: "p",
        is_admin: true,
      }),
    ).toEqual({
      user_id: 5,
      username: "u",
      network_profile_id: "p",
      is_admin: true,
    });
    expect(
      introspectReplySchema.parse({ user_id: 5, username: "u", kind: "k", families: ["fs"] }).families,
    ).toEqual(["fs"]);
    expect(legacyImportReplySchema.parse({ created: 2, refused: 1 })).toEqual({ created: 2, refused: 1 });
    expect(pullRequestReplySchema.parse({ result: { outcome: "opened", url: "u" } }).result).toEqual({
      outcome: "opened",
      url: "u",
    });
  });

  it("refuse a flag that is not a boolean; an outcome this build does not know is still read", () => {
    expect(identityReplySchema.safeParse({ user_id: 5, username: "u", is_admin: 1 }).success).toBe(false);
    expect(identityReplySchema.safeParse({ user_id: 5, username: "u", is_admin: "false" }).success).toBe(
      false,
    );
    expect(pullRequestReplySchema.safeParse({ result: { outcome: "weird" } }).success).toBe(true);
    expect(connectorScopeSchema.safeParse({ host: "h", exact: "true" }).success).toBe(false);
  });

  it("proof: arbitrary replies give a value or a refusal and are never modified", () => {
    const random = seeded(2813);
    const names = Object.keys(SCHEMAS) as (keyof typeof SCHEMAS)[];
    for (let i = 0; i < 10_000; i++) {
      const reply = arbitraryValue(random);
      const before = JSON.stringify(reply);
      const schema = SCHEMAS[pick(random, names)];
      const read = schema.safeParse(reply);
      expect(JSON.stringify(reply)).toBe(before);
      expect(typeof read.success).toBe("boolean");
    }
  });
});
