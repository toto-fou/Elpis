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
  ["", "x", [1, 0]], ["x\n\n", "x\n", [0, 1]], ["a\fb", "a\fc", [1, 1]], ["a\x1db\x1ec", "a\x1db\x1ec\n", [0, 0]],
  // behaviour change: lines end at \r\n, \r or \n only (U+000B, U+000C, U+001C, U+0085, U+2028, U+2029 ended one, as in Python's splitlines)
  ["a\fb", "a\fb\fc", [1, 1]], ["a\vb", "a\vb\vc", [1, 1]], ["a\u2028b", "a\u2028b\u2029c", [1, 1]],
  ["a\x85b", "a\x85b\x1cc", [1, 1]],
];

// prettier-ignore
const REPLACED_LINES: [text: string, outcome: [string, number, [number, string, string][]]][] = [
  ["a\nb\n", ["[a]\n[b]\n", 2, [[1, "a", "[a]"], [2, "b", "[b]"]]]],
  ["a\r\nb", ["[a]\r\n[b]", 2, [[1, "a", "[a]"], [2, "b", "[b]"]]]],
  ["a\rb", ["[a]\r[b]", 2, [[1, "a", "[a]"], [2, "b", "[b]"]]]],
  ["a\r\r\nb", ["[a]\r\r\n[b]", 2, [[1, "a", "[a]"], [3, "b", "[b]"]]]],
  ["x\n\n", ["[x]\n\n", 1, [[1, "x", "[x]"]]]],
  ["\n", ["\n", 0, []]],
  // behaviour change: one line where Python's splitlines saw several (the editor numbers lines at \r\n, \r and \n)
  ["a\fb", ["[a]\f[b]", 2, [[1, "a\fb", "[a]\f[b]"]]]],
  ["a\vb", ["[a]\v[b]", 2, [[1, "a\vb", "[a]\v[b]"]]]],
  ["a\x1cb\x1dc\x1ed", ["[a]\x1c[b]\x1d[c]\x1e[d]", 4, [[1, "a\x1cb\x1dc\x1ed", "[a]\x1c[b]\x1d[c]\x1e[d]"]]]],
  ["a\x85b", ["[a]\x85[b]", 2, [[1, "a\x85b", "[a]\x85[b]"]]]],
  ["a\u2028b\u2029c", ["[a]\u2028[b]\u2029[c]", 3, [[1, "a\u2028b\u2029c", "[a]\u2028[b]\u2029[c]"]]]],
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
  ["0066", "relayed"], ["zzzz", "400 Relais Git : push mal formé"], ["    ", "400 Relais Git : push mal formé"],
  ["-065", "400 Relais Git : push mal formé"], ["0064", "403 Relais Git : push vers refs/heads/mai hors de l'opération autorisée"],
  // behaviour change: four hex digits as git reads them; blanks, a sign, `0x` or `_` (read by Python's int(x, 16)) make the push malformed, and so does a length one short whose line end then starts the next length
  ["0065", "400 Relais Git : push mal formé"], [" 066", "400 Relais Git : push mal formé"], ["066 ", "400 Relais Git : push mal formé"],
  ["+066", "400 Relais Git : push mal formé"], ["\t066", "400 Relais Git : push mal formé"], ["0x66", "400 Relais Git : push mal formé"],
  ["0X66", "400 Relais Git : push mal formé"], ["0_66", "400 Relais Git : push mal formé"],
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
  ["https://a.example/r\rhttps://b.example/r", "multiple_urls"],
  // behaviour change: git ends its lines with \n; U+000C, U+000B, U+001C, U+0085 and U+2028 inside a URL no longer split it (the relay then reads that one URL)
  ["https://a.example/r\fhttps://b.example/r", "https://a.example/r\fhttps://b.example/r"],
  ["https://a.example/r\vhttps://b.example/r", "https://a.example/r\vhttps://b.example/r"],
  ["https://a.example/r\x1chttps://b.example/r", "https://a.example/r\x1chttps://b.example/r"],
  ["https://a.example/r\x85https://b.example/r", "https://a.example/r\x85https://b.example/r"],
  ["https://a.example/r\u2028https://b.example/r", "https://a.example/r\u2028https://b.example/r"],
];

// prettier-ignore
const LOG_TAILS: [log: string, tail: string][] = [
  ["a\nb javaldx\nc\n", "a\nc"], ["\n\n", ""], ["a\r\nb\rc", "a\nb\nc"], [" \n x \n", " x "],
  // behaviour change: lines end at \r\n, \r or \n only
  ["a\fb\nc", "a\fb\nc"], ["x\u2028y", "x\u2028y"], ["a\x1cb", "a\x1cb"],
];

// prettier-ignore
const SNAPSHOT_FOLDERS: [name: string, folder: string][] = [
  ["alice", "alice"], ["bob-1_x", "bob-1_x"], ["Ab9", "Ab9"], ["\u00E9", "\u00E9"], ["a b", "ab"], ["a.b", "ab"],
  ["", "user_7"], ["_", "_"], ["x\u0662y", "x\u0662y"], ["x\u00B2y", "x\u00B2y"],
  // the folder of existing snapshots does not move: a letter added after Unicode 15.1 (here U+10D50 of Unicode 16) is left out
  ["x\u{10D50}y", "xy"],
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
  ['<img\x85src="/a.png">', true],
  // U+001C..U+001F are separators, not white space (HTML reads them as part of the tag name)
  ['<img\x1csrc="/a.png">', false],
  // behaviour change: names compared in ASCII case as browsers do (Python's re.I also took U+017F for s, U+0130 and U+0131 for i)
  ['<img \u017Frc="/a.png">', false], ['<video po\u017Fter="/p.png">', false],
  ['<form act\u0130on="/s">', false], ['<form act\u0131on="/s">', false], ['<button formact\u0131on="/f">', false],
];

// prettier-ignore
const CSS: [css: string, out: string][] = [
  ["a{b:url(/x)}", "a{b:url(/p/~r/d/x)}"], ["a{b:URL( '/x')}", "a{b:URL( '/p/~r/d/x')}"],
  ["@import '/x.css';", "@import '/p/~r/d/x.css';"], ["a{b:url(//x)}", "a{b:url(//x)}"],
  // behaviour change: `@import` written with U+0130 or U+0131 is no import for a browser
  ["@\u0130mport '/x';", "@\u0130mport '/x';"], ["@\u0131mport '/x';", "@\u0131mport '/x';"],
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
  // behaviour change: the character is named by its code point (it was quoted in Python's spelling)
  ["a\x01b", "Invalid non-printable ASCII character in URL: U+0001"],
  ["a\x7fb", "Invalid non-printable ASCII character in URL: U+007F"],
  ["a\tb", "Invalid non-printable ASCII character in URL: U+0009"],
  ["a\nb", "Invalid non-printable ASCII character in URL: U+000A"],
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

  it("a result is too large past 5 MiB of UTF-16 units (behaviour change: code points were counted)", () => {
    const r = (replacement: string) => {
      const p = preparerRemplaceur({ query: "a", replacement, regex: false, caseSensitive: true });
      if ("erreur" in p) throw new Error(p.erreur);
      return p;
    };
    const kept = remplacement({ kind: "file" }, Buffer.from("a".repeat(800_000)), r("\u{1F600}".repeat(3)));
    expect(typeof kept === "object" && kept !== null ? [kept.n, kept.nouveau.length] : kept).toEqual([
      800_000, 4_800_000,
    ]);
    expect(remplacement({ kind: "file" }, Buffer.from("a".repeat(1_000_000)), r("\u{1F600}".repeat(3)))).toBe(
      "résultat trop gros",
    );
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

  it("toolhost.json naming an unknown family (behaviour change: the name in JSON quotes)", () => {
    const p = path.join(folder, "toolhost.json");
    writeFileSync(p, JSON.stringify({ families: ["fs", "pirate", "l'autre", 'dit "x"'] }));
    try {
      expect(chargerConfig(p, {}).warnings.filter((w) => w.startsWith("famille"))).toEqual([
        `famille inconnue ignorée : "dit \\"x\\""`,
        `famille inconnue ignorée : "l'autre"`,
        `famille inconnue ignorée : "pirate"`,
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
