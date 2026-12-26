// SPDX-License-Identifier: MIT
/** apps/frontend/test/templates/syntax.test.ts — variables of a prompt template: reading, mistakes and fixes, writing, replacement, automatic values. */
import { describe, expect, it } from "vitest";

import {
  cleanName,
  cutTemplate,
  freeName,
  readTemplate,
  rewriteField,
  separateLists,
  systemKey,
  systemName,
  systemValues,
  validShortcut,
  writeField,
} from "../../src/features/templates/syntax";
import type { SystemKey, TemplateField } from "../../src/features/templates/syntax";

const field = (over: Partial<TemplateField> = {}): TemplateField => ({
  name: "x",
  type: "text",
  placeholder: "",
  default: "",
  required: false,
  options: [],
  ...over,
});
const only = (content: string): TemplateField => {
  const { fields } = readTemplate(content);
  expect(fields).toHaveLength(1);
  return fields[0] as TemplateField;
};
const names = (content: string): string[] => readTemplate(content).fields.map((f) => f.name);
const mistakes = (content: string) =>
  readTemplate(content).tokens.flatMap((t) => (t.mistake ? [{ text: t.text, ...t.mistake }] : []));

describe("reading", () => {
  it("lists the variables once, in order of first mention, whatever their case", () => {
    expect(names("Translate {{text}} to {{language}}. Read {{TEXT}} again.")).toEqual(["text", "language"]);
    expect(names("Nothing to fill in.")).toEqual([]);
    expect(names("{{sujet_précis}} and {{mot-clé}}")).toEqual(["sujet_précis", "mot-clé"]);
  });

  it("reads the type and the options", () => {
    expect(only('{{n | text:placeholder="e.g.: Paul":default="Anne":required}}')).toEqual(
      field({ name: "n", placeholder: "e.g.: Paul", default: "Anne", required: true }),
    );
    expect(only("{{n | textarea}}").type).toBe("textarea");
    expect(only('{{n | type="textarea"}}').type).toBe("textarea");
    expect(only('{{n | placeholder="x"}}')).toEqual(field({ name: "n", placeholder: "x" }));
    expect(only("{{n | required}}").required).toBe(true);
    expect(only("{{n | required=false}}").required).toBe(false);
    expect(only('{{n | value="a"}}').default).toBe("a");
  });

  it.each([
    ['{{n | select:options=["neutral","formal"]}}', ["neutral", "formal"]],
    ["{{n | select:options=[neutral, formal]}}", ["neutral", "formal"]],
    ["{{n | select:options=neutral,formal}}", ["neutral", "formal"]],
    ['{{n | options=["neutral","formal"]}}', ["neutral", "formal"]],
    ['{{n | select:options=["a: b","c, d","l\'un"]}}', ["a: b", "c, d", "l'un"]],
    ["{{n | select:options=[l'un,l'autre]}}", ["l'un", "l'autre"]],
  ])("reads the choices of %s", (content, options) => {
    expect(only(content)).toEqual(field({ name: "n", type: "select", options }));
    expect(mistakes(content)).toEqual([]);
  });

  it("an apostrophe in a value without quotes does not swallow what follows", () => {
    expect(only("{{n | placeholder=l'été:required}}")).toEqual(
      field({ name: "n", placeholder: "l'été", required: true }),
    );
  });

  it.each([
    ['textarea:default=line "one: two" end', { type: "textarea", default: 'line "one: two" end' }],
    ['text:placeholder="say \\"hi\\": now":required', { placeholder: 'say \\"hi\\": now', required: true }],
    ['placeholder="Say "hello": thanks":required', { placeholder: 'Say "hello": thanks', required: true }],
    ["default=The train leaves at 10:30:required", { default: "The train leaves at 10:30", required: true }],
    ["placeholder=http://site", { placeholder: "http://site" }],
    [
      "select:options=[Option [A]: one, Option [B]: two]",
      { type: "select", options: ["Option [A]: one", "Option [B]: two"] },
    ],
  ] as const)("a colon inside a value does not cut it: %s", (definition, expected) => {
    expect(only(`{{n | ${definition}}}`)).toEqual(
      field({ name: "n", ...expected, options: [...("options" in expected ? expected.options : [])] }),
    );
  });

  it("a default that is not one of the choices is one more choice; a list without choices keeps its default", () => {
    expect(only('{{n | select:options=["a","b"]:default="c"}}')).toMatchObject({
      default: "c",
      options: ["c", "a", "b"],
    });
    expect(only('{{n | select:default="c"}}')).toMatchObject({ type: "select", default: "c", options: [] });
  });

  it("a definition after a bare mention completes it; a second definition is ignored", () => {
    expect(only("{{text}} then {{Text | textarea}} then {{text | required}}")).toEqual(
      field({ name: "text", type: "textarea" }),
    );
  });

  it("recognizes the automatic variables, in French and in English", () => {
    const { system, fields } = readTemplate(
      "{{date}} {{CURRENT_DATE}} {{Heure}} {{USER_NAME}} {{current_user}} {{CLIPBOARD}} {{jour}} {{date_heure}} {{iso_datetime}} {{a}}",
    );
    expect(system).toEqual(["date", "time", "user", "clipboard", "weekday", "datetime", "iso"]);
    expect(fields.map((f) => f.name)).toEqual(["a"]);
  });

  it("a name found on every JavaScript object is an ordinary variable", () => {
    expect(names("{{constructor}} {{__proto__}}")).toEqual(["constructor", "__proto__"]);
    expect(only("{{n | constructor}}")).toEqual(field({ name: "n" }));
  });

  it("reads the variable inside triple braces, and leaves single braces alone", () => {
    expect(names("{{{n}}}")).toEqual(["n"]);
    expect(readTemplate("code {x} { {y} } {{").tokens).toEqual([]);
  });

  it("stays fast on a long content full of spaces and braces", () => {
    const start = performance.now();
    readTemplate("{{a |" + " ".repeat(19_000));
    readTemplate("{".repeat(20_000));
    readTemplate("{{a b ".repeat(3_000));
    readTemplate(`{{a | select:options=[${'"choice", '.repeat(2_000)}"x"]}}`);
    readTemplate("{{a | " + "b:".repeat(9_000) + "}}");
    readTemplate("{{a | " + "b = ".repeat(4_000));
    expect(performance.now() - start).toBeLessThan(500);
  });
});

describe("mistakes", () => {
  it("understands the words of the format typed in French", () => {
    const content = '{{Ton | select:options=["Formel","Libre"]:défaut="Libre"}}';
    expect(only(content)).toMatchObject({ options: ["Formel", "Libre"], default: "Libre" });
    expect(mistakes(content)[0]?.fix).toContain('default="Libre"');
  });

  it.each([
    ["{{client name}}", "name", "{{client_name}}"],
    ["{{l'heure}}", "name", "{{l_heure}}"],
    ['{{client name | placeholder="x"}}', "name", '{{client_name | placeholder="x"}}'],
    ["{{text textarea}}", "bar", "{{text | textarea}}"],
    ['{{tone select:options=["a","b"]}}', "bar", '{{tone | select:options=["a","b"]}}'],
    ["{{n}", "unclosed", "{{n}}"],
    ['{{tone | select:options=["a","b"]', "unclosed", '{{tone | select:options=["a","b"]}}'],
    ['{{tone | liste:options=["a","b"]}}', "unknown", '{{tone | select:options=["a","b"]}}'],
    ["{{n | obligatoire}}", "unknown", "{{n | required}}"],
    ['{{n | exemple="Paul"}}', "unknown", '{{n | placeholder="Paul"}}'],
    ["{{n | number}}", "unknown", "{{n}}"],
    ['{{jour | select:options=["a","b"]}}', "reserved", '{{jour_1 | select:options=["a","b"]}}'],
  ])("%s", (content, kind, fix) => {
    const [first, ...others] = mistakes(`Before ${content}`);
    expect(others).toEqual([]);
    expect(first).toMatchObject({ kind, fix });
    expect(mistakes(fix)).toEqual([]);
  });

  it.each([
    ["{{client and thank them.", "{{client", "{{client}}"],
    ["{{client's order", "{{client", "{{client}}"],
    [
      '{{client | placeholder="Paul", and thank them.',
      '{{client | placeholder="Paul"',
      '{{client | placeholder="Paul"}}',
    ],
    [
      "{{client | placeholder=l'été then",
      "{{client | placeholder=l'été",
      '{{client | placeholder="l\'été"}}',
    ],
    [
      '{{n | select:options=["a","b"] and sign.',
      '{{n | select:options=["a","b"]',
      '{{n | select:options=["a","b"]}}',
    ],
    ["{{n | textarea : required} then", "{{n | textarea : required}", "{{n | textarea:required}}"],
    ["{{n }", "{{n }", "{{n}}"],
  ])("what follows an open variable stays in the sentence: %s", (content, text, fix) => {
    expect(mistakes(`Write to ${content}\nEnd`)).toEqual([{ text, kind: "unclosed", fix }]);
  });

  it("a word that changes nothing is part of the name, not an option", () => {
    expect(mistakes("{{source text}} {{default value}}")).toMatchObject([
      { kind: "name", fix: "{{source_text}}" },
      { kind: "name", fix: "{{default_value}}" },
    ]);
  });

  it("a list that has its choices elsewhere misses nothing", () => {
    expect(mistakes('{{n | select:options=["a"]}} then {{n | select}}')).toEqual([]);
  });

  it("no fix when nothing can be guessed", () => {
    expect(mistakes("{{}} {{ }} {{n | select}} {{!}}")).toEqual([
      { text: "{{}}", kind: "no_name" },
      { text: "{{ }}", kind: "no_name" },
      { text: "{{n | select}}", kind: "no_choice" },
      { text: "{{!}}", kind: "name" },
    ]);
    expect(mistakes("{{tone | sel and the rest")).toMatchObject([{ kind: "unclosed" }]);
    for (const content of ["{{tone | sel and the rest", '{{n | default="{a}"}}', '{{n | select:options=["a"'])
      expect(mistakes(content)[0]).not.toHaveProperty("fix");
  });

  it("quotes the word it does not know", () => {
    expect(mistakes("{{n | text:size=3}}")).toMatchObject([{ word: "size", fix: "{{n}}" }]);
  });
});

describe("writing", () => {
  it.each([
    field({ name: "client" }),
    field({ name: "été_1", placeholder: 'a : b "c"', default: "l'été", required: true }),
    field({ name: "n", placeholder: "C:\\temp\\" }),
    field({ name: "n", type: "textarea", default: "x=1:2" }),
    field({
      name: "n",
      type: "select",
      default: "Yes, thanks",
      options: ["Yes, thanks", 'says "no"', "one : two", "[a]", "C:\\"],
    }),
  ])("is read back unchanged: $name $type", (f) => {
    const written = `Before ${writeField(f)} after`;
    expect(only(written)).toEqual(f);
    expect(mistakes(written)).toEqual([]);
  });

  it("leaves out what a list does not use, and a double quote next to an apostrophe", () => {
    const list = field({ type: "select", options: ["a"], required: true, placeholder: "p" });
    expect(writeField(list)).toBe('{{x | select:options=["a"]}}');
    expect(writeField({ ...list, options: ["", "a"] })).toBe('{{x | select:options=["","a"]:required}}');
    expect(writeField(field({ placeholder: `l'"été"` }))).toBe('{{x | placeholder="l\'”été”"}}');
  });

  it("rewrites every mention; the first definition carries the options", () => {
    const texts = (content: string, over: Partial<TemplateField>) => {
      const reading = readTemplate(content);
      const [first] = reading.fields as [TemplateField];
      return rewriteField(reading, first, { ...first, ...over });
    };
    expect(
      texts("{{Text}} a {{other}} {{text | textarea}} b {{TEXT | required}}", {
        name: "body",
        required: true,
      }),
    ).toEqual([
      { start: 0, end: 8, text: "{{body}}" },
      { start: 21, end: 40, text: "{{body | textarea:required}}" },
      { start: 43, end: 62, text: "{{body}}" },
    ]);
    expect(texts("{{a}} {{a}}", { required: true }).map((x) => x.text)).toEqual([
      "{{a | required}}",
      "{{a}}",
    ]);
  });

  it("a list given again with its choices is another choice; the same name alone recalls the last one", () => {
    const list = (name: string, choices = '["a","b"]') => `{{${name} | select:options=${choices}}}`;
    const step = list("step");
    expect(separateLists(`1. ${step} ({{step}})\n2. ${step} ({{step}})\n3. ${step}`)).toBe(
      `1. ${step} ({{step}})\n2. ${list("step_2")} ({{step_2}})\n3. ${list("step_3")}`,
    );
    expect(separateLists(`{{step}} ${step} {{Step | select:options=[c]}} {{step_2}}`)).toBe(
      `{{step}} ${step} {{Step_3 | select:options=[c]}} {{step_2}}`,
    );
    for (const same of [
      `${step} {{step}} {{step | required}}`,
      "{{client | required}} {{client | required}}",
      "{{date}} {{date}} {{a b}}",
    ])
      expect(separateLists(same)).toBe(same);
  });

  it("a list pasted in a text that has it gets a free name; one that completes a bare name keeps it", () => {
    const pasted = '{{step | select:options=["a"]}} then {{step}}';
    expect(separateLists(pasted, readTemplate('{{step | select:options=["a"]}} {{step_2}}'))).toBe(
      '{{step_3 | select:options=["a"]}} then {{step_3}}',
    );
    expect(separateLists(pasted, readTemplate("{{step}} {{other}}"))).toBe(pasted);
    expect(separateLists("{{step}}", readTemplate(pasted))).toBe("{{step}}");
  });

  it("numbers a name already used, from the number it has", () => {
    const used = new Set(["step", "step_2", "v_7"]);
    expect(["step", "Step_2", "v_7", "free", "date"].map((x) => freeName(x, used))).toEqual([
      "step_3",
      "Step_3",
      "v_2",
      "free",
      "date_2",
    ]);
  });

  it("cuts a content without losing a character", () => {
    const content = "A {{b}}{{c d}} e {{date}}\n{{f";
    const pieces = cutTemplate(content, readTemplate(content).tokens);
    expect(pieces.map((p) => p.text).join("")).toBe(content);
    expect(pieces.filter((p) => p.token)).toHaveLength(4);
  });
});

describe("names and values", () => {
  it("proposes names the reader recognizes, in both languages", () => {
    for (const key of ["date", "time", "datetime", "weekday", "user", "clipboard", "iso"] as SystemKey[])
      for (const language of ["fr", "en"]) expect(systemKey(systemName(key, language))).toBe(key);
    expect([systemName("time", "fr"), systemName("time", "en")]).toEqual(["heure", "current_time"]);
  });

  it("replaces what a name refuses", () => {
    expect([cleanName("nom du client"), cleanName("l'été "), cleanName("a-b_c")]).toEqual([
      "nom_du_client",
      "l_été_",
      "a-b_c",
    ]);
  });

  it("gives the automatic values in local time", () => {
    const values = systemValues({ now: new Date(2026, 8, 21, 9, 5), userName: "Paul", clipboard: "copied" });
    expect(values).toMatchObject({
      date: "2026-09-21",
      time: "09:05",
      datetime: "2026-09-21 09:05",
      weekday: "lundi",
      user: "Paul",
      clipboard: "copied",
    });
    expect(systemValues().clipboard).toBe("");
  });

  it("accepts a shortcut of lower-case letters, digits, - and _", () => {
    expect(["resume", "trad-en", "a1_b"].every(validShortcut)).toBe(true);
    expect(["", "Resume", "-x", "a b", "é"].some(validShortcut)).toBe(false);
  });
});
