// SPDX-License-Identifier: MIT
// services/browser/test/recorder_util.test.ts — recorder : champs secrets remplacés par une variable d'environnement (une par champ), secrets retirés des évaluations et des URL, évaluations notées.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  describeElement,
  secretVariable,
  maskSecret,
  maskScript,
  maskUrl,
  variableForField,
  evalComment,
  scriptNotes,
  robotCell,
} from "../src/recorder_util.ts";
import type { RecordedEvent } from "../src/recorder_util.ts";
import type { Session } from "../src/context.ts";
import { recordEvent } from "../src/recording.ts";
import type { Locator } from "playwright";

test("variableSecrete : type password, noms et libellés qui évoquent un secret ; champs ordinaires laissés", () => {
  assert.equal(secretVariable({ type: "password" }), "PASSWORD");
  assert.equal(secretVariable({ type: "PASSWORD", name: "pin" }), "PIN");
  assert.equal(secretVariable({ name: "otp_code" }), "OTP");
  assert.equal(secretVariable({ autocomplete: "one-time-code" }), "OTP");
  assert.equal(secretVariable({ labels: "Mot de passe" }), "PASSWORD");
  assert.equal(secretVariable({ id: "api-key" }), "API_KEY");
  assert.equal(secretVariable({ name: "access_token" }), "TOKEN");
  assert.equal(secretVariable({}, ["#password"]), "PASSWORD");
  assert.equal(secretVariable({ name: "username", type: "text" }), null);
  assert.equal(secretVariable({ name: "passport_number" }), null);
  assert.equal(secretVariable({ name: "spinner" }), null);
});

test("masquerSecret : valeur retirée et variable nommée ; saisie ordinaire intacte", () => {
  const evt = { action: "fill", locator: { label: "Password" }, value: "SuperSecretPassword!", url: "u" };
  assert.deepEqual(maskSecret(evt), {
    action: "fill",
    locator: { label: "Password" },
    url: "u",
    secret: "PASSWORD",
  });
  assert.deepEqual(
    maskSecret({ action: "type", selector: "#pw1", text: "x", value: "x" }, { type: "password" }),
    { action: "type", selector: "#pw1", secret: "PASSWORD" },
  );
  const ordinaire = { action: "fill", locator: { label: "Username" }, value: "tomsmith" };
  assert.equal(maskSecret(ordinaire, { type: "text", name: "username" }), ordinaire);
});

test("masquerSecret: a value that reads as a secret is taken out of an ordinary field too", () => {
  const field = { type: "text", name: "comment" };
  const key = ["sk", "-proj-", "Zq8Rt3Lm2Kp9Xv4Nb7Wc"].join("");
  for (const value of [`my key is ${key}`, "password: Zq8Rt3Lm2", "postgres://app:Zq8Rt3@db/x"])
    assert.deepEqual(maskSecret({ action: "fill", value, url: "u" }, field), {
      action: "fill",
      url: "u",
      secret: "SECRET",
    });
  assert.equal(maskUrl(`https://h.test/s?q=${key}&p=2`), "https://h.test/s?q=***&p=2");
  for (const value of ["Reset my password please", "https://site.example/a?b=1", 42, undefined]) {
    const evt = { action: "fill", value };
    assert.equal(maskSecret(evt, field), evt);
  }
});

test("recordEvent: the text of a field just filled is never kept as its target", async () => {
  const typed = ["sk", "-proj-", "Zq8Rt3Lm2Kp9Xv4Nb7Wc"].join("");
  const events: unknown[] = [];
  const session = { _recorder: { recording: true, start_ts: 0, events, variables: new Map() } };
  const locator = {
    elementHandle: async () => null,
    evaluate: async (f: unknown) => (f === describeElement ? { text: typed } : {}),
  };
  const fill = { action: "fill", ref: "e1", value: typed, url: "about:blank" };
  await recordEvent(session as unknown as Session, fill, locator as unknown as Locator);
  assert.equal(events.length, 1);
  assert.equal((events[0] as RecordedEvent).secret, "SECRET");
  assert.ok(!JSON.stringify(events).includes(typed));
});

test("commentaireEval et notesDuScript : une ligne bornée, variables et évaluations annoncées", () => {
  assert.equal(evalComment("a\n// b\r\nc\u2028d"), "a // b c d");
  assert.equal(evalComment("1\x1c\x1f\x1fEvaluate\x85x"), "1 Evaluate x");
  assert.equal(evalComment("x".repeat(200)).length, 120);
  const n = scriptNotes([
    { action: "fill", secret: "PASSWORD" },
    { action: "fill", secret: "OTP" },
    { action: "fill", secret: "PASSWORD" },
    { action: "eval", script: "1" } as RecordedEvent,
  ]);
  assert.deepEqual(n.secret_variables, ["OTP", "PASSWORD"]);
  assert.equal(n.notes.length, 2);
  assert.match(n.notes[0]!, /set OTP, PASSWORD in the environment/);
  assert.match(n.notes[1]!, /^1 eval call\(s\) kept as comments, not replayed/);
  assert.deepEqual(scriptNotes([{ action: "click" }]), { secret_variables: [], notes: [] });
});

test("celluleRobot : ni variable évaluée, ni ligne, ni cellule ajoutée ; blancs codés, valeur exacte au rejeu", () => {
  assert.equal(robotCell("France ${{1+1}}"), "France \\${{1+1}}");
  assert.equal(robotCell("a\n    Log    x"), String.raw`a\u000a\u0020\u0020\u0020 Log\u0020\u0020\u0020 x`);
  assert.equal(
    robotCell("x\x1c\x1f\x1fEvaluate\x1f\x1f1\x85y\u2028z"),
    String.raw`x\u001c\u001f\u001fEvaluate\u001f\u001f1\u0085y\u2028z`,
  );
  assert.equal(
    robotCell("C:\\d @{l} &{d} %{E} #c a=b | *{x}"),
    "C:\\\\d \\@{l} \\&{d} \\%{E} \\#c a\\=b \\| \\*{x}",
  );
  assert.equal(robotCell("10\u202f000,00\u00a0€"), String.raw`10\u202f000,00\u00a0€`);
  assert.equal(robotCell(" a  b "), String.raw`\u0020a\u0020 b\u0020`);
  assert.equal(robotCell(undefined), "${EMPTY}");
});

test("masquerSecret avec variables : une variable par champ (PASSWORD, PASSWORD_2…), la même pour le même champ", () => {
  const variables = new Map<string, string>();
  const saisie = (id: string, label: string) =>
    maskSecret<RecordedEvent>(
      { action: "fill", locator: { css: `#${id}` }, value: "s" },
      { type: "password", id, labels: label },
      variables,
    ).secret;
  assert.equal(saisie("actuel", "Current password"), "PASSWORD");
  assert.equal(saisie("nouveau", "New password"), "PASSWORD_2");
  assert.equal(saisie("confirme", "Confirm"), "PASSWORD_3");
  assert.equal(saisie("actuel", "Current password"), "PASSWORD");
  assert.equal(
    maskSecret<RecordedEvent>({ action: "fill", locator: { label: "PIN" }, value: "1" }, {}, variables)
      .secret,
    "PIN",
  );
  assert.equal(
    maskSecret<RecordedEvent>({ action: "fill", locator: { label: "PIN code" }, value: "1" }, {}, variables)
      .secret,
    "PIN_2",
  );
  assert.equal(variableForField("TOKEN", "x"), "TOKEN");
});

test("masquerScript : littéraux et valeur affectée masqués dès que le script saisit ou cite un secret ; script ordinaire intact", () => {
  assert.equal(
    maskScript("document.querySelector('#pw').value='hunter2'; return 1"),
    "document.querySelector('***').value='***'; return 1",
  );
  assert.equal(maskScript("el.value = 1234; ok.value == 2"), "el.value = ***; ok.value == 2");
  assert.equal(maskScript('el.value += "a;b" + "c"'), "el.value += '***' + '***'");
  assert.equal(
    maskScript("document.execCommand('insertText', false, 'x1')"),
    "document.execCommand('***', false, '***')",
  );
  assert.equal(maskScript("localStorage.setItem(`token`, `abc`)"), "localStorage.setItem('***', '***')");
  assert.equal(maskScript("return { password: 'p' }"), "return { password: '***' }");
  assert.equal(
    maskScript("document.querySelector('h1').textContent"),
    "document.querySelector('h1').textContent",
  );
  assert.equal(maskScript(undefined), "");
});

test("masquerScript : un long script sensible est masqué en entier, sans analyse quadratique", () => {
  assert.equal(maskScript("token = '" + "x".repeat(9000) + "'"), "'***'");
  const t0 = Date.now();
  assert.equal(maskScript("// token '" + "\\'".repeat(20000)), "'***'");
  assert.ok(Date.now() - t0 < 200, `${Date.now() - t0} ms`);
  assert.equal(maskScript("x".repeat(9000)), "x".repeat(9000));
});

test("masquerUrl : identifiants et paramètres sensibles (requête et fragment) masqués, le reste gardé", () => {
  assert.equal(
    maskUrl("http://u:p@h.lan/x?token=S&page=2&api_key=K&keyword=k&code=C#access_token=F&state=ok"),
    "http://h.lan/x?token=***&page=2&api_key=***&keyword=k&code=***#access_token=***&state=ok",
  );
  assert.equal(
    maskUrl(
      "https://h.lan/cb?SAMLResponse=x&PHPSESSID=y&X-Amz-Signature=z&sig=w&password=p&session_id=s&authToken=a",
    ),
    "https://h.lan/cb?SAMLResponse=***&PHPSESSID=***&X-Amz-Signature=***&sig=***&password=***&session_id=***&authToken=***",
  );
  for (const u of ["http://h.lan/x?q=1&page=2", "http://h.lan/a#section", "about:blank", "pas une url", ""])
    assert.equal(maskUrl(u), u);
  assert.equal(maskUrl(undefined), undefined);
  const n = scriptNotes([
    { action: "goto", url: "u", url_masked: true },
    { action: "click", url: "u", url_masked: true },
  ]);
  assert.match(n.notes[0]!, /^1 goto URL\(s\) had credentials or sensitive parameters replaced by \*\*\*/);
});
