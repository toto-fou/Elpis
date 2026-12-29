// SPDX-License-Identifier: MIT
// test/secret_util.test.ts — connexion avec un secret du coffre : origine, formes encodées du mot de passe, purge des sorties de /login, charge d'une requête et garde réseau ; quota sans session protégée.
import { test } from "node:test";
import assert from "node:assert/strict";

import { secretForms } from "@elpis/security/secrets";

import { originOf, purgeText, requestBody, requestCarriesSecret } from "../src/secret_util.ts";

const SECRET = "Mdp tres&secret/42é";

test("origineDe : http(s) seulement, jamais about:, data:, srcdoc ni javascript:", () => {
  assert.equal(originOf("https://a.example:8443/x?y#z"), "https://a.example:8443");
  assert.equal(originOf("http://127.0.0.1:3000"), "http://127.0.0.1:3000");
  for (const u of [
    "about:blank",
    "about:srcdoc",
    "data:text/html,x",
    "javascript:alert(1)",
    "blob:https://a/1",
    "",
    null,
    "pas une url",
  ])
    assert.equal(originOf(u), null, String(u));
});

test("formesSecret : brute, URL, formulaire, HTML, JSON, base64 (trois variantes), hexadécimal", () => {
  const f = secretForms(SECRET);
  for (const attendu of [
    SECRET,
    encodeURIComponent(SECRET),
    new URLSearchParams({ x: SECRET }).toString().slice(2),
    Buffer.from(SECRET).toString("base64"),
    Buffer.from(SECRET).toString("base64url"),
    Buffer.from(SECRET).toString("hex"),
    JSON.stringify(SECRET).slice(1, -1),
    SECRET.replaceAll("&", "&amp;"),
  ])
    assert.ok(f.includes(attendu), attendu);
  assert.deepEqual(secretForms("ab"), []);
});

test("formesSecret : %xx en minuscules, entités numériques, JSON \\/ et \\uXXXX", () => {
  const v = "Pa/ss&<é>";
  const f = secretForms(v);
  for (const attendu of [
    encodeURIComponent(v).replace(/%[0-9A-F]{2}/g, (x) => x.toLowerCase()),
    "&#80;&#97;&#47;&#115;&#115;&#38;&#60;&#233;&#62;",
    "&#x50;&#x61;&#x2f;&#x73;&#x73;&#x26;&#x3c;&#xe9;&#x3e;",
    "Pa\\/ss&<é>",
    "Pa/ss&<\\u00e9>",
    "Pa/ss\\u0026\\u003c\\u00e9\\u003e",
    "Pa/ss&#38;&#60;é&#62;",
  ])
    assert.ok(f.includes(attendu), attendu);
});

test("purgerTexte : toutes les formes données, tel quel sans formes", () => {
  const formes = secretForms(SECRET);
  assert.equal(purgeText(`x ${SECRET}`, null), `x ${SECRET}`);
  assert.equal(purgeText(`x ${SECRET}`, []), `x ${SECRET}`);
  const t = purgeText(
    `a ${SECRET} /p?x=${encodeURIComponent(SECRET)} ${Buffer.from(SECRET).toString("base64")}`,
    formes,
  );
  assert.equal(t, "a [secret] /p?x=[secret] [secret]");
  assert.equal(purgeText(undefined, formes), "");
});

test("purge sans oracle : seule une forme ENTIÈRE est masquée, aucun morceau (préfixe, suffixe, milieu, caractère) au bord ou au milieu d'un texte", () => {
  const formes = secretForms("Correct-Horse-Battery!");
  for (const f of formes)
    for (let i = 0; i < f.length; i++)
      for (let j = i + 1; j <= f.length; j++) {
        const morceau = f.slice(i, j);
        if (formes.some((g) => morceau.includes(g))) continue;
        for (const t of [morceau, `a ${morceau}`, `${morceau} z`, `a ${morceau} z`, `${morceau}…`])
          assert.equal(purgeText(t, formes), t, JSON.stringify(t));
      }
  assert.equal(purgeText("x Correct-Horse-Battery! y", formes), "x [secret] y");
  assert.equal(purgeText("Correct-Horse-Battery", formes), "Correct-Horse-Battery");
});

test("formes du HTML sérialisé (texte et attribut)", () => {
  const f = secretForms("a&b<c>\"d e'f");
  assert.ok(f.includes("a&amp;b&lt;c&gt;\"d&nbsp;e'f"), "texte");
  assert.ok(f.includes("a&amp;b<c>&quot;d&nbsp;e'f"), "attribut");
});

test("chargeRequete : corps puis en-têtes ; vide si la requête ne se lit plus", () => {
  assert.equal(
    requestBody({ postData: () => "u=a", headers: () => ({ "x-a": "1", accept: "*/*" }) }),
    "u=a\n1\n*/*",
  );
  assert.equal(requestBody({ postData: () => null, headers: () => ({}) }), "");
  assert.equal(
    requestBody({
      postData: () => {
        throw new Error("fermée");
      },
      headers: () => ({}),
    }),
    "",
  );
});

test("garde réseau : adresse, corps ou en-têtes qui portent une forme du mot de passe", () => {
  const formes = secretForms(SECRET);
  assert.ok(requestCarriesSecret(`https://x/?p=${encodeURIComponent(SECRET)}`, "", formes));
  assert.ok(
    requestCarriesSecret(
      "https://x/",
      `u=a&p=${new URLSearchParams({ x: SECRET }).toString().slice(2)}`,
      formes,
    ),
  );
  assert.ok(requestCarriesSecret("https://x/", `{"p":${JSON.stringify(SECRET)}}`, formes));
  assert.ok(requestCarriesSecret("https://x/", `x-p: ${Buffer.from(SECRET).toString("base64")}`, formes));
  assert.ok(!requestCarriesSecret("https://x/", "u=alice", formes));
});
