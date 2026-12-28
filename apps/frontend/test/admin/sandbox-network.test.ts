// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/sandbox-network.test.ts — console › Sandbox: input of the IPs, networks and resolvers of a profile, IPv4 only. */
import * as Vue from "vue";
import { ref } from "vue";
import { describe, expect, it } from "vitest";

import { SessionManager } from "../../src/features/auth/session";
import { setupAdmin } from "../../src/features/admin/console";
import type { CtxAdmin, RefsAdmin } from "../../src/features/admin/types";
import { HttpClient } from "../../src/platform/http/client";
import { json } from "../aides";

function domaine() {
  const refs: RefsAdmin = {
    user: ref({ username: "root", role: "admin", is_admin: 1 }),
    isAdminView: ref(true),
  };
  const ctx: CtxAdmin = {
    showToast: () => undefined,
    openConfirm: () => Promise.resolve(true),
    openTypedConfirm: () => Promise.resolve(true),
    openChoice: () => Promise.resolve("save"),
    nextTick: () => Vue.nextTick(),
    loadPublicConfig: () => undefined,
    systemAlert: ref(""),
  };
  return setupAdmin(Vue, refs, ctx, new HttpClient(new SessionManager(), () => Promise.resolve(json({}))));
}

/** Saisit `texte` dans le champ `cle` d'un profil neuf ; rend les valeurs gardées, le brouillon refusé et le message. */
function type(key: "ips" | "dns", text: string): { gardees: unknown[]; refuse: string; erreur: string } {
  const A = domaine();
  A.addNetworkProfile();
  const p = A.execConfig.value.network_profiles.at(-1);
  if (!p) throw new Error("profil absent");
  p._draft[key] = text;
  A.commitNetValue(p, key);
  return { gardees: [...p[key]], refuse: String(p._draft[key]), erreur: String(p._err[key]) };
}

describe("console › Sandbox : réseau IPv4 seulement", () => {
  it.each([
    ["10.0.0.5", ["10.0.0.5"]],
    ["10.0.0.0/24 192.168.1.1", ["10.0.0.0/24", "192.168.1.1"]],
    ["1.2.3.4/32, 0.0.0.0/0", ["1.2.3.4/32", "0.0.0.0/0"]],
  ])("ips %j acceptées", (text, expected) => {
    expect(type("ips", text)).toEqual({ gardees: expected, refuse: "", erreur: "" });
  });

  it.each([
    ["fe80::1", "« fe80::1 » n'est ni une adresse IPv4 ni un réseau IPv4"],
    ["::1/128", "« ::1/128 » n'est ni une adresse IPv4 ni un réseau IPv4"],
    ["10.0.0.0/33", "Préfixe invalide dans « 10.0.0.0/33 » (0 à 32)"],
    ["10.0.0.0/100", "Préfixe invalide dans « 10.0.0.0/100 » (0 à 32)"],
    ["10.0.0.256", "« 10.0.0.256 » n'est ni une adresse IPv4 ni un réseau IPv4"],
    ["a/b/c", "« a/b/c » n'est ni une adresse IPv4 ni un réseau IPv4"],
  ])("ips %j refusée", (text, message) => {
    expect(type("ips", text)).toEqual({ gardees: [], refuse: text, erreur: message });
  });

  it("résolveurs : une adresse IPv4 seulement", () => {
    expect(type("dns", "9.9.9.9 1.1.1.1")).toEqual({
      gardees: ["9.9.9.9", "1.1.1.1"],
      refuse: "",
      erreur: "",
    });
    for (const bad of ["fe80::1", "10.0.0.0/24", "dns.local"])
      expect(type("dns", bad)).toEqual({
        gardees: [],
        refuse: bad,
        erreur: `« ${bad} » doit être l'adresse IPv4 d'un résolveur`,
      });
  });

  it("saisie mixte : les valeurs valides restent, les refusées restent dans le champ", () => {
    expect(type("ips", "10.0.0.1 fe80::1")).toEqual({
      gardees: ["10.0.0.1"],
      refuse: "fe80::1",
      erreur: "« fe80::1 » n'est ni une adresse IPv4 ni un réseau IPv4",
    });
  });
});
