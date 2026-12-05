// SPDX-License-Identifier: MIT
/** apps/toolhost/test/toolhost-texts-characterization.test.ts — texts the tool host splits, cuts, counts or quotes, form by form: line counts of a command's changes, the editor's replace, pkt-line lengths of a push, remote URLs, the Office log, the snapshot folder, the preview rewrite, quoted texts of errors and warnings, rounded seconds, history keys. */
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import path from "node:path";

import type { Dict } from "@elpis/common";
import { oublierManifeste } from "@elpis/mcp";
import { afterAll, describe, expect, it } from "vitest";

import { rewriteCss, rewriteHtml } from "../src/apercu-reecriture";
import { chargerConfig } from "../src/config";
import type { AgentClient } from "../src/files";
import { remoteUrl } from "../src/files/git";
import { fileEntry, recordMove, recordWrite } from "../src/files/historique";
import { commandesPush } from "../src/files/relais-git";
import { preparerRemplaceur, remplacement, remplacerDansTexte } from "../src/files/remplacement";
import { cibleAmont } from "../src/mandataire-apercu";
import { statsLignes } from "../src/mcp/changements";
import { readLogTail } from "../src/office/conversion";
import { fmtDate, Format } from "../src/office/xlsx";
import { dateHttp } from "../src/reponse-agent";
import { nomDossierInstantanes } from "../src/sandbox/instantanes";
import { dossierTemporaire } from "./aides";

const [folder, cleanUp] = dossierTemporaire("elpis-toolhost-texts-");
afterAll(() => cleanUp());

const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);

// prettier-ignore
const LINE_STATS: [before: string, after: string, stats: [number, number] | null][] = [
  ["a\n", "a\nb\n", [1, 0]], ["a", "a\n", [0, 0]], ["a\r\nb", "a\nb", [0, 0]], ["a\rb", "a\rc", [1, 1]],
  ["", "x", [1, 0]], ["x\n\n", "x\n", [0, 1]], ["a\fb", "a\fc", [1, 1]],
  ["a\fb", "a\fb\fc", [1, 0]], ["a\vb", "a\vb\vc", [1, 0]], ["a\u2028b", "a\u2028b\u2029c", [1, 0]],
  ["a\x85b", "a\x85b\x1cc", [1, 0]], ["a\x1db\x1ec", "a\x1db\x1ec\n", [0, 0]],
];

// prettier-ignore
const REPLACED_LINES: [text: string, outcome: [string, number, [number, string, string][]]][] = [
  ["a\nb\n", ["[a]\n[b]\n", 2, [[1, "a", "[a]"], [2, "b", "[b]"]]]],
  ["a\r\nb", ["[a]\r\n[b]", 2, [[1, "a", "[a]"], [2, "b", "[b]"]]]],
  ["a\rb", ["[a]\r[b]", 2, [[1, "a", "[a]"], [2, "b", "[b]"]]]],
  ["a\r\r\nb", ["[a]\r\r\n[b]", 2, [[1, "a", "[a]"], [3, "b", "[b]"]]]],
  ["x\n\n", ["[x]\n\n", 1, [[1, "x", "[x]"]]]],
  ["\n", ["\n", 0, []]],
  ["a\fb", ["[a]\f[b]", 2, [[1, "a\f", "[a]\f"], [2, "b", "[b]"]]]],
  ["a\vb", ["[a]\v[b]", 2, [[1, "a\v", "[a]\v"], [2, "b", "[b]"]]]],
  ["a\x1cb\x1dc\x1ed", ["[a]\x1c[b]\x1d[c]\x1e[d]", 4, [[1, "a\x1c", "[a]\x1c"], [2, "b\x1d", "[b]\x1d"], [3, "c\x1e", "[c]\x1e"], [4, "d", "[d]"]]]],
  ["a\x85b", ["[a]\x85[b]", 2, [[1, "a\x85", "[a]\x85"], [2, "b", "[b]"]]]],
  ["a\u2028b\u2029c", ["[a]\u2028[b]\u2029[c]", 3, [[1, "a\u2028", "[a]\u2028"], [2, "b\u2029", "[b]\u2029"], [3, "c", "[c]"]]]],
];

/** A push of one command (`OLD NEW refs/heads/main`) whose pkt-line length is written `length`, then a flush. */
function push(length: string): AsyncIterable<Uint8Array> {
  const line = `${"0".repeat(39)}1 ${"1".repeat(40)} refs/heads/main\n`;
  return (async function* () {
    yield Buffer.from(`${length}${line}0000`, "latin1");
  })();
}

// prettier-ignore
const PKT_LENGTHS: [length: string, outcome: string][] = [
  ["0065", "relayed"], ["0065".toUpperCase(), "relayed"], [" 065", "relayed"], ["065 ", "relayed"], ["+065", "relayed"],
  ["\t065", "relayed"], ["0x65", "relayed"], ["0X65", "relayed"], ["0_65", "relayed"], ["zzzz", "400 Relais Git : push mal formé"],
  ["    ", "400 Relais Git : push mal formé"], ["-065", "400 Relais Git : push mal formé"], ["0064", "403 Relais Git : push vers refs/heads/mai hors de l'opération autorisée"],
];

/** `git remote get-url` answered with `stdout` by a fake agent. */
function agentAnswering(stdout: string): AgentClient {
  return {
    git: () =>
      Promise.resolve({
        returncode: 0,
        stdout,
        stderr: "",
        truncated: false,
        timed_out: false,
        duration_ms: 1,
      }),
  } as unknown as AgentClient;
}

// prettier-ignore
const REMOTES: [stdout: string, outcome: string][] = [
  ["https://a.example/r.git\n", "https://a.example/r.git"], [" https://a.example/r.git \r\n", "https://a.example/r.git"],
  ["https://a.example/r.git\nhttps://b.example/r.git\n", "multiple_urls"], ["\n\n", "no_remote"],
  ["https://a.example/r\rhttps://b.example/r", "multiple_urls"], ["https://a.example/r\fhttps://b.example/r", "multiple_urls"],
  ["https://a.example/r\vhttps://b.example/r", "multiple_urls"], ["https://a.example/r\x1chttps://b.example/r", "multiple_urls"],
  ["https://a.example/r\x85https://b.example/r", "multiple_urls"], ["https://a.example/r\u2028https://b.example/r", "multiple_urls"],
];

// prettier-ignore
const LOG_TAILS: [log: string, tail: string][] = [
  ["a\nb javaldx\nc\n", "a\nc"], ["\n\n", ""], ["a\r\nb\rc", "a\nb\nc"], [" \n x \n", " x "],
  ["a\fb\nc", "a\nb\nc"], ["x\u2028y", "x\ny"], ["a\x1cb", "a\nb"],
];

// prettier-ignore
const SNAPSHOT_FOLDERS: [name: string, folder: string][] = [
  ["alice", "alice"], ["bob-1_x", "bob-1_x"], ["Ab9", "Ab9"], ["\u00E9", "\u00E9"], ["a b", "ab"], ["a.b", "ab"],
  ["", "user_7"], ["_", "_"], ["x\u0662y", "x\u0662y"], ["x\u00B2y", "x\u00B2y"], ["x\u{10D50}y", "xy"],
];

/** Whether the root-absolute reference of `html` was sent to the resolver (the redirect script left out). */
const rewritten = (html: string): boolean =>
  rewriteHtml(html, "/p/~r/d/")
    .replace(/<script>.*?<\/script>/su, "")
    .includes("/p/~r/d/");

// prettier-ignore
const HTML: [html: string, rewritten: boolean][] = [
  ['<img src="/a.png">', true], ['<img SRC="/a.png">', true], ['<a hReF="/x">', true], ['<form action="/s">', true],
  ['<video poster="/p.png">', true], ["<obj data=/d>", true], ['<button formaction="/f">', true],
  ["<style>body{background:URL(/a.png)}</style>", true], ["<style>@IMPORT '/a.css';</style>", true],
  ['<img src="//cdn/a.png">', false], ['<img\fsrc="/a.png">', true], ['<img\u00A0src="/a.png">', true],
  ['<img\x85src="/a.png">', true], ['<img\x1csrc="/a.png">', true],
  ['<img \u017Frc="/a.png">', true], ['<video po\u017Fter="/p.png">', true],
  ['<form act\u0130on="/s">', true], ['<form act\u0131on="/s">', true], ['<button formact\u0131on="/f">', true],
];

// prettier-ignore
const CSS: [css: string, out: string][] = [
  ["a{b:url(/x)}", "a{b:url(/p/~r/d/x)}"], ["a{b:URL( '/x')}", "a{b:URL( '/p/~r/d/x')}"],
  ["@import '/x.css';", "@import '/p/~r/d/x.css';"], ["a{b:url(//x)}", "a{b:url(//x)}"],
  ["@\u0130mport '/x';", "@\u0130mport '/p/~r/d/x';"], ["@\u0131mport '/x';", "@\u0131mport '/p/~r/d/x';"],
];

/** Where the `<head…>` of a page ends: the script is put just after it. */
const afterHead = (html: string): string => rewriteHtml(html, "/b/").split("<script>")[0] ?? "";

// prettier-ignore
const HEADS: [html: string, before: string][] = [
  ["<HEAD><title>x</title>", "<HEAD>"], ["<heaD lang=x>", "<heaD lang=x>"], ["<head\u0130><title>x</title>", ""],
  ["<headx>", ""], ["<head-x>", "<head-x>"],
];

// prettier-ignore
const UPSTREAM_TARGETS: [path: string, outcome: string][] = [
  ["a/b c", "/a/b%20c"], ["a\u009fb", "/a%C2%9Fb"],
  ["a\x01b", "Invalid non-printable ASCII character in URL, '\\x01'"],
  ["a\x7fb", "Invalid non-printable ASCII character in URL, '\\x7f'"],
  ["a\tb", "Invalid non-printable ASCII character in URL, '\\t'"],
  ["a\nb", "Invalid non-printable ASCII character in URL, '\\n'"],
];

// prettier-ignore
const ELAPSED: [serial: number, text: string][] = [
  [0.25, "6:00:00"], [1 / 3, "8:00:00"], [0.5 / 86400, "0:00:00"], [1.5 / 86400, "0:00:01"],
  [2.5 / 86400, "0:00:03"], [59.5 / 86400, "0:00:59"], [3599.5 / 86400, "0:59:60"],
];

// prettier-ignore
const HTTP_DATES: [seconds: number, date: string][] = [
  [0, "Thu, 01 Jan 1970 00:00:00 GMT"], [1.9999995, "Thu, 01 Jan 1970 00:00:01 GMT"],
  [1.9999996, "Thu, 01 Jan 1970 00:00:02 GMT"], [-0.5, "Wed, 31 Dec 1969 23:59:59 GMT"],
  [-5e-7, "Thu, 01 Jan 1970 00:00:00 GMT"], [-6e-7, "Wed, 31 Dec 1969 23:59:59 GMT"],
  [1700000000.9999995, "Tue, 14 Nov 2023 22:13:21 GMT"], [1700000000.4999995, "Tue, 14 Nov 2023 22:13:20 GMT"],
];

describe("line counts of the files a command changed", () => {
  it.each(LINE_STATS)("%j → %j", (before, after, stats) => {
    expect(statsLignes(bytes(before), bytes(after))).toEqual(stats);
  });
});

describe("the editor's replace, line by line", () => {
  it.each(REPLACED_LINES)("%j", (text, outcome) => {
    const r = preparerRemplaceur({ query: "(\\w+)", replacement: "[$1]", regex: true, caseSensitive: true });
    if ("erreur" in r) throw new Error(r.erreur);
    expect(remplacerDansTexte(text, r)).toEqual(outcome);
  });

  it("a result is too large past 5 MiB of characters, counted as code points", () => {
    const r = (replacement: string) => {
      const p = preparerRemplaceur({ query: "a", replacement, regex: false, caseSensitive: true });
      if ("erreur" in p) throw new Error(p.erreur);
      return p;
    };
    const kept = remplacement({ kind: "file" }, Buffer.from("a".repeat(1_000_000)), r("\u{1F600}".repeat(3)));
    expect(typeof kept === "object" && kept !== null ? [kept.n, kept.nouveau.length] : kept).toEqual([
      1_000_000, 6_000_000,
    ]);
    expect(
      remplacement({ kind: "file" }, Buffer.from("a".repeat(1_400_000)), r(`${"\u{1F600}".repeat(3)}a`)),
    ).toBe("résultat trop gros");
  });
});

describe("pkt-line length of a pushed command", () => {
  it.each(PKT_LENGTHS)("%j", async (length, outcome) => {
    const got = await commandesPush(push(length), new Set(["refs/heads/main"])).then(
      () => "relayed",
      (e: unknown) => `${(e as { statut: number }).statut} ${(e as Error).message}`,
    );
    expect(got).toBe(outcome);
  });
});

describe("the URL of a remote", () => {
  it.each(REMOTES)("%j", async (stdout, outcome) => {
    const got = await remoteUrl(agentAnswering(stdout), "", "origin").then(
      (url) => url,
      (e: unknown) => (e as { code: string }).code,
    );
    expect(got).toBe(outcome);
  });
});

describe("the tail of the Office converter's log", () => {
  it.each(LOG_TAILS)("%j", (log, tail) => {
    const p = path.join(folder, "soffice.log");
    writeFileSync(p, log);
    expect(readLogTail(p)).toBe(tail);
  });
});

describe("snapshot folder of an account", () => {
  it.each(SNAPSHOT_FOLDERS)("%j", (name, expected) => {
    expect(nomDossierInstantanes(name, 7)).toBe(expected);
  });
});

describe("preview rewrite", () => {
  it.each(HTML)("%j", (html, expected) => {
    expect(rewritten(html)).toBe(expected);
  });

  it.each(CSS)("%j", (css, out) => {
    expect(rewriteCss(css, "/p/~r/d/")).toBe(out);
  });

  it.each(HEADS)("%j", (html, before) => {
    expect(afterHead(html)).toBe(before);
  });
});

describe("texts that quote a value", () => {
  it.each(UPSTREAM_TARGETS)("upstream target %j", (p, outcome) => {
    let got: string;
    try {
      got = cibleAmont(p, "");
    } catch (e) {
      got = (e as Error).message;
    }
    expect(got).toBe(outcome);
  });

  it("toolhost.json naming an unknown family", () => {
    const p = path.join(folder, "toolhost.json");
    writeFileSync(p, JSON.stringify({ families: ["fs", "pirate", "l'autre", 'dit "x"'] }));
    try {
      expect(chargerConfig(p, {}).warnings.filter((w) => w.startsWith("famille"))).toEqual([
        `famille inconnue ignorée : 'dit "x"'`,
        `famille inconnue ignorée : "l'autre"`,
        "famille inconnue ignorée : 'pirate'",
      ]);
    } finally {
      oublierManifeste();
    }
  });
});

describe("rounded seconds", () => {
  it.each(ELAPSED)("elapsed time of %s days", (serial, text) => {
    expect(fmtDate(serial, new Format("[h]:mm:ss"), false)).toBe(text);
  });

  it.each(HTTP_DATES)("HTTP date of %s", (seconds, date) => {
    expect(dateHttp(seconds)).toBe(date);
  });
});

describe("history keys named like object properties", () => {
  it("a file moved to `__proto__` keeps its entry under that name", async () => {
    const b = (s: string): Buffer => Buffer.from(s);
    await recordWrite(11, "a", b("0"), b("1"));
    await recordMove(11, "a", "__proto__");
    const entry = (await fileEntry(11, "__proto__")) as Dict | null;
    expect(entry?.["path"]).toBe("__proto__");
    expect(entry?.["moved_from"]).toBe("a");
    expect(await fileEntry(11, "a")).toBeNull();
    const sha = createHash("sha256").update("1").digest("hex");
    expect((entry?.["versions"] as Dict[]).at(-1)?.["sha"]).toBe(sha);
  });
});
