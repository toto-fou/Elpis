// SPDX-License-Identifier: MIT
/** apps/frontend/test/templates/form.test.ts — form of a prompt template: variables proposed at the cursor, sheet of a variable, mistakes and their fix, what Escape closes. */
import { createApp, h, nextTick, reactive } from "vue";
import type { App } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import TemplateForm from "../../src/components/templates/TemplateForm.vue";
import { SETTINGS_DOMAIN_KEY } from "../../src/features/settings/domain";
import type { SettingsDomain } from "../../src/features/settings/domain";
import { closeOpenLayer } from "../../src/utils/layers";

/** Standard rule of `setRangeText`: the test page takes the length of the whole value for the end of the new text. */
function setRangeText(this: HTMLTextAreaElement, text: string, from = 0, to = 0, mode = "preserve"): void {
  const { selectionStart, selectionEnd, value } = this;
  const end = from + text.length;
  const moved = (at: number, inside: number): number => (at > to ? at + end - to : at > from ? inside : at);
  this.value = value.slice(0, from) + text + value.slice(to);
  if (mode === "end") this.setSelectionRange(end, end);
  else this.setSelectionRange(moved(selectionStart, from), moved(selectionEnd, end));
}

let app: App | null = null;
beforeEach(() => {
  // The test page has no editing commands: the field falls back on its own.
  Object.assign(document, { execCommand: () => false });
  vi.spyOn(HTMLTextAreaElement.prototype, "setRangeText").mockImplementation(setRangeText);
});
afterEach(() => {
  vi.restoreAllMocks();
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

function mount(content = "") {
  const form = reactive({ id: null, name: "", title: "", content });
  const calls = { openHelp: vi.fn(), testTemplate: vi.fn(), useTemplateExample: vi.fn() };
  const domain = reactive({
    user: { username: "alice" },
    templateForm: form,
    templateExamples: [{ name: "resume", title: "Résumé", content: "Résume {{texte}}", summary: "texte" }],
    templateSaving: false,
    templateFormError: "",
    templateTitleBlur: () => undefined,
    ...calls,
  }) as unknown as SettingsDomain;
  const host = document.createElement("div");
  document.body.appendChild(host);
  app = createApp({ render: () => h(TemplateForm, { modelValue: form }) });
  app.provide(SETTINGS_DOMAIN_KEY, domain);
  app.mount(host);
  const one = <T extends HTMLElement>(sel: string): T => {
    const el = host.querySelector<T>(sel);
    if (!el) throw new Error(`missing: ${sel}`);
    return el;
  };
  const input = one<HTMLTextAreaElement>("[data-template-content]");
  const type = async (text: string): Promise<void> => {
    input.focus();
    input.setRangeText(text, input.selectionStart, input.selectionEnd, "end");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await nextTick();
  };
  const key = async (k: string, el: HTMLElement = input): Promise<void> => {
    el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
    await nextTick();
    await nextTick();
  };
  const fill = async (sel: string, value: string): Promise<void> => {
    // Vue ignores an event of the very millisecond its listener was mounted in.
    for (const now = Date.now(); Date.now() === now;) await new Promise((done) => setTimeout(done));
    const el = one<HTMLInputElement>(sel);
    el.value = value;
    el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
    await nextTick();
  };
  const click = async (el: HTMLElement): Promise<void> => {
    el.click();
    await nextTick();
    await nextTick();
  };
  const rows = (): string[] =>
    [...host.querySelectorAll("[data-variable-row]")].map((x) =>
      (x.textContent ?? "").replace(/\s+/g, " ").trim(),
    );
  const open = (sel: string): boolean => !!host.querySelector(`${sel}:not([inert])`);
  return { host, form, input, one, type, key, fill, click, rows, open, ...calls };
}

describe("variables proposed at the cursor", () => {
  it("opens after two braces with every kind of variable and today's values", async () => {
    const f = mount();
    await f.type("Hello {{");
    expect(f.rows()).toHaveLength(9);
    expect(f.rows().slice(0, 3)).toEqual([
      "Texte courtune ligne",
      "Texte longplusieurs lignes",
      "Liste de choixune valeur à choisir",
    ]);
    expect(f.rows()[7]).toBe("Utilisateuralice");
    expect(f.input.getAttribute("aria-expanded")).toBe("true");
    expect(f.input.getAttribute("aria-activedescendant")).toBe("tpl-variable-0");
    expect(f.one("#tpl-variable-0").getAttribute("aria-selected")).toBe("true");
  });

  it("a new field is written at once, its name ready to be replaced", async () => {
    const f = mount();
    await f.type("Hello {{");
    await f.key("Enter");
    expect(f.form.content).toBe("Hello {{nom}}");
    const name = f.one<HTMLInputElement>("[data-variable-name]");
    expect(document.activeElement).toBe(name);
    await f.fill("[data-variable-name]", "nom du client");
    expect(f.form.content).toBe("Hello {{nom_du_client}}");
    await f.key("Enter", name);
    expect(f.open("[data-variable-sheet]")).toBe(false);
    expect(document.activeElement).toBe(f.input);
    expect(f.input.selectionStart).toBe(f.form.content.length);
  });

  it("the name typed after the braces is kept: a text goes on, a list asks for its choices", async () => {
    const f = mount();
    await f.type("{{client");
    expect(f.rows().slice(-3)[0]).toBe("Texte courtclientune ligne");
    await f.key("Enter");
    expect(f.form.content).toBe("{{client}}");
    expect(f.open("[data-variable-sheet]")).toBe(false);
    await f.type(" {{tone");
    await f.key("ArrowUp");
    await f.key("Tab");
    expect(f.form.content).toBe('{{client}} {{tone | select:options=["choix 1","choix 2"]}}');
    expect(document.activeElement).toBe(f.one("[data-variable-choices]"));
    await f.fill("[data-variable-choices]", "neutral\n\nformal\nneutral");
    expect(f.form.content).toBe('{{client}} {{tone | select:options=["neutral","formal"]}}');
  });

  it("what matches the name goes first: variable already used, then automatic one", async () => {
    const f = mount("{{date_fin}} ");
    await f.type("{{dat");
    expect(f.rows().slice(0, 3)).toEqual([
      "date finmême valeur",
      expect.stringMatching(/^Date\d{4}-/) as string,
      expect.stringMatching(/^Date et heure/) as string,
    ]);
    await f.key("ArrowDown");
    await f.key("Enter");
    expect(f.form.content).toBe("{{date_fin}} {{date}}");
  });

  it("the button opens the same list without writing anything, after the variable the cursor stands in", async () => {
    const f = mount("{{client}} and more");
    f.input.setSelectionRange(4, 4);
    await f.click(f.one("[data-variable-add]"));
    expect(f.form.content).toBe("{{client}} and more");
    expect(f.rows()).toHaveLength(10);
    await f.click(f.one("[data-variable-row]:nth-of-type(6)"));
    expect(f.form.content).toMatch(/^\{\{client\}\}\{\{\w+\}\} and more$/);
    await f.click(f.one("[data-variable-add]"));
    await f.click(f.one("[data-variable-add]"));
    expect(f.open("[data-variable-menu]")).toBe(false);
  });

  it("closes once the cursor leaves the name, and stays closed after Escape until the next braces", async () => {
    const f = mount();
    await f.type("{{a");
    expect(f.open("[data-variable-menu]")).toBe(true);
    await f.type(" b");
    expect(f.open("[data-variable-menu]")).toBe(false);
    await f.type(" {{c");
    expect(closeOpenLayer()).toBe(true);
    await nextTick();
    expect(f.open("[data-variable-menu]")).toBe(false);
    await f.type("d");
    expect(f.open("[data-variable-menu]")).toBe(false);
    await f.type(" {{");
    expect(f.open("[data-variable-menu]")).toBe(true);
  });
});

describe("what is typed stays right", () => {
  it("Escape, then the button: the braces typed are taken over", async () => {
    const f = mount();
    await f.type("{{cli");
    closeOpenLayer();
    await nextTick();
    await f.click(f.one("[data-variable-add]"));
    expect(f.rows()[0]).toBe("Texte courtcliune ligne");
    await f.click(f.one("[data-variable-add]"));
    await f.key("Shift");
    f.input.dispatchEvent(new KeyboardEvent("keyup", { key: "Shift", bubbles: true }));
    await nextTick();
    expect(f.open("[data-variable-menu]")).toBe(false);
    await f.click(f.one("[data-variable-add]"));
    await f.click(f.one("[data-variable-row]"));
    expect(f.form.content).toBe("{{cli}}");
  });

  it("a space after the braces is replaced with them", async () => {
    const f = mount();
    await f.type("{{");
    await f.type(" ");
    await f.key("Enter");
    expect(f.form.content).toBe("{{nom}}");
  });

  it("a new variable never takes the name of an automatic one or of another field", async () => {
    const f = mount("{{tone | required}} ");
    await f.type("{{date");
    await f.key("ArrowUp");
    expect(f.form.content).toBe("{{tone | required}} {{date");
    await f.key("Enter");
    expect(f.form.content).toBe('{{tone | required}} {{date_2 | select:options=["choix 1","choix 2"]}}');
    await f.type(" {{tone");
    await f.key("ArrowUp");
    await f.key("Enter");
    expect(f.form.content).toContain('{{tone_2 | select:options=["choix 1","choix 2"]}}');
  });

  it("the rows follow the name, whatever it matched before", async () => {
    const f = mount("{{client}} ");
    await f.type("{{client");
    expect(f.rows()[0]).toBe("clientmême valeur");
    f.input.setSelectionRange(13, 19);
    await f.type("");
    expect(f.rows()).toHaveLength(10);
    expect(new Set([...f.host.querySelectorAll("[data-variable-row]")].map((x) => x.id)).size).toBe(10);
    expect(f.rows()[0]).toBe("Texte courtune ligne");
  });

  it("the cursor keeps its place while the sheet rewrites the variable", async () => {
    const f = mount("{{client}} first, {{client}} then.");
    f.input.setSelectionRange(33, 33);
    await f.click(f.one("[data-variable]"));
    await f.fill("[data-variable-name]", "customer");
    expect(f.form.content).toBe("{{customer}} first, {{customer}} then.");
    closeOpenLayer();
    await nextTick();
    expect([f.input.selectionStart, f.input.selectionEnd]).toEqual([37, 37]);
    await f.type("!");
    expect(f.form.content).toBe("{{customer}} first, {{customer}} then!.");
  });

  it("a second variable goes after the first, even straight from its sheet", async () => {
    const f = mount("Hello , see you.");
    f.input.setSelectionRange(6, 6);
    await f.click(f.one("[data-variable-add]"));
    await f.click(f.one("[data-variable-row]"));
    await f.fill("[data-variable-name]", "client");
    await f.click(f.one("[data-variable-add]"));
    await f.click(f.one("[data-variable-row]"));
    expect(f.form.content).toBe("Hello {{client}}{{nom}}, see you.");
  });

  it("a list pasted again is another choice; a text or a name alone is the same value", async () => {
    const f = mount('1. {{step | select:options=["a","b"]}} {{who | required}}\n2. ');
    f.input.setSelectionRange(f.form.content.length, f.form.content.length);
    const paste = async (text: string): Promise<boolean> => {
      const e = new Event("paste", { bubbles: true, cancelable: true });
      Object.assign(e, { clipboardData: { getData: () => text } });
      f.input.dispatchEvent(e);
      await nextTick();
      return e.defaultPrevented;
    };
    expect(await paste('{{step | select:options=["a","b"]}}')).toBe(true);
    expect(f.form.content).toContain('\n2. {{step_2 | select:options=["a","b"]}}');
    expect([...f.host.querySelectorAll("[data-variable]")].map((x) => x.textContent)).toEqual([
      "step",
      "who*",
      "step_2",
    ]);
    expect(await paste("{{step}} {{who | required}} plain")).toBe(false);
  });

  it("the text is followed while a letter is being composed", async () => {
    const f = mount("{{client}} ");
    f.input.dispatchEvent(new Event("compositionstart"));
    await f.type("^");
    expect(f.form.content).toBe("{{client}} ^");
  });
});

describe("sheet of a variable", () => {
  it("closes for good when its variable leaves the text", async () => {
    const f = mount("{{client}}");
    await f.click(f.one("[data-variable]"));
    f.input.setSelectionRange(0, 10);
    await f.type("x");
    expect(f.open("[data-variable-sheet]")).toBe(false);
    await f.type(" {{client}}");
    expect(f.open("[data-variable-sheet]")).toBe(false);
    await f.click(f.one("[data-variable]"));
    await f.click(f.one("[data-variable-done]"));
    expect(f.open("[data-variable-sheet]")).toBe(false);
  });

  it("drops the braces, which would end the variable", async () => {
    const f = mount('{{tone | select:options=["a"]}} {{client}}');
    await f.click(f.one("[data-variable]"));
    await f.fill("[data-variable-choices]", "a\n{\n{b}");
    expect(f.one<HTMLTextAreaElement>("[data-variable-choices]").value).toBe("a\n\nb");
    expect(f.form.content).toBe('{{tone | select:options=["a","b"]}} {{client}}');
    await f.click(f.one("[data-variable]:nth-of-type(2)"));
    await f.fill("[data-variable-example]", "{x}");
    expect(f.one<HTMLInputElement>("[data-variable-example]").value).toBe("x");
    expect(f.form.content).toContain('{{client | placeholder="x"}}');
  });

  it("opens from its label or from the text, and rewrites every mention", async () => {
    const f = mount("{{client}} then {{client | required}}");
    await f.click(f.one("[data-variable]"));
    expect(document.activeElement).toBe(f.one("[data-variable-name]"));
    await f.fill("[data-variable-name]", "buyer");
    await f.fill("[data-variable-example]", "e.g. Paul");
    await f.fill("[data-variable-default]", "Anne");
    expect(f.form.content).toBe('{{buyer}} then {{buyer | placeholder="e.g. Paul":default="Anne":required}}');
    const required = f.one<HTMLInputElement>("[data-variable-required]");
    expect(required.checked).toBe(true);
    required.checked = false;
    required.dispatchEvent(new Event("change"));
    await nextTick();
    expect(f.form.content).not.toContain("required");
    await f.click(f.one("[data-variable]"));
    expect(f.open("[data-variable-sheet]")).toBe(false);
    f.input.setSelectionRange(4, 4);
    await f.click(f.input);
    expect(f.open("[data-variable-sheet]")).toBe(true);
  });

  it.each([
    ["", "Nom requis."],
    ["Jour", "« Jour » est une variable automatique."],
    ["tone", "« tone » existe déjà."],
  ])("refuses the name « %s » and leaves the text alone", async (name, message) => {
    const f = mount("{{client}} {{tone}}");
    await f.click(f.one("[data-variable]"));
    await f.fill("[data-variable-name]", name);
    expect(f.one("[data-variable-error]").textContent?.trim()).toBe(message);
    expect(f.form.content).toBe("{{client}} {{tone}}");
    await f.fill("[data-variable-name]", name + "_x");
    expect(f.host.querySelector("[data-variable-error]")).toBeNull();
    expect(f.form.content).toBe(`{{${name}_x}} {{tone}}`);
  });

  it("a list keeps its choices through a change of type, needs one, and keeps a default that still exists", async () => {
    const f = mount('{{tone | select:options=["a","b"]:default="b"}}');
    await f.click(f.one("[data-variable]"));
    expect(f.one<HTMLSelectElement>("[data-variable-default]").value).toBe("b");
    await f.fill("[data-variable-type]", "textarea");
    expect(f.form.content).toBe('{{tone | textarea:default="b"}}');
    await f.fill("[data-variable-type]", "select");
    expect(f.form.content).toBe('{{tone | select:options=["a","b"]:default="b"}}');
    await f.fill("[data-variable-choices]", "\n");
    expect(f.one("[data-variable-error]").textContent?.trim()).toBe("Au moins un choix.");
    expect(f.form.content).toContain('["a","b"]');
    await f.fill("[data-variable-choices]", "a\nc");
    expect(f.form.content).toBe('{{tone | select:options=["a","c"]}}');
    await f.fill("[data-variable-default]", "c");
    expect(f.form.content).toBe('{{tone | select:options=["a","c"]:default="c"}}');
    await f.fill("[data-variable-default]", "a");
    expect(f.form.content).toBe('{{tone | select:options=["a","c"]}}');
  });

  it("Escape closes the list, then the sheet, then leaves the window alone", async () => {
    const f = mount("{{client}} ");
    await f.click(f.one("[data-variable]"));
    f.input.setSelectionRange(11, 11);
    await f.type("{{");
    expect([f.open("[data-variable-menu]"), f.open("[data-variable-sheet]")]).toEqual([true, true]);
    expect(closeOpenLayer()).toBe(true);
    await nextTick();
    expect([f.open("[data-variable-menu]"), f.open("[data-variable-sheet]")]).toEqual([false, true]);
    expect(closeOpenLayer()).toBe(true);
    await nextTick();
    expect(f.open("[data-variable-sheet]")).toBe(false);
    expect(closeOpenLayer()).toBe(false);
  });
});

describe("mistakes", () => {
  const messages = (host: HTMLElement): string[] =>
    [...host.querySelectorAll("[data-template-mistakes] li")].map((x) =>
      (x.textContent ?? "").replace(/\s+/g, " ").trim(),
    );

  it("shows what is wrong and fixes it in the text", async () => {
    const f = mount('To {{client name}}: {{tone | liste:options=["a","b"]}} {{n | select}}');
    expect(messages(f.host)).toEqual([
      "{{client name}}nom sans espace ni ponctuationCorriger",
      '{{tone | liste:options=["a","b"]}}« liste » non reconnuCorriger',
      "{{n | select}}liste sans choixSaisir",
    ]);
    await f.click(f.one("[data-template-fix]"));
    await f.click(f.one("[data-template-fix]"));
    expect(f.form.content).toBe('To {{client_name}}: {{tone | select:options=["a","b"]}} {{n | select}}');
    await f.click(f.one("[data-template-mistakes] button"));
    expect(document.activeElement).toBe(f.one("[data-variable-choices]"));
    await f.fill("[data-variable-choices]", "x");
    expect(messages(f.host)).toEqual([]);
  });

  it("a passage being typed is not a mistake until the cursor leaves it", async () => {
    const f = mount();
    await f.type("{{client name");
    expect(messages(f.host)).toEqual([]);
    await f.type("}} {{tone | sel");
    expect(messages(f.host)).toHaveLength(1);
    f.input.dispatchEvent(new Event("blur"));
    await nextTick();
    expect(messages(f.host)[1]).toBe("{{tone | selaccolades non fermées");
  });
});

describe("around the content", () => {
  it("starts on the title, or on the content of a template that has one", () => {
    const title = mount().one("[data-template-title]");
    expect(document.activeElement === title).toBe(true);
    app?.unmount();
    const { input } = mount("x");
    expect(document.activeElement === input).toBe(true);
  });

  it("an empty form offers the examples; the trial needs a content; the guide opens at the templates", async () => {
    const f = mount();
    await f.click(f.one("[data-template-example]"));
    expect(f.useTemplateExample.mock.calls[0]?.[0]).toMatchObject({ name: "resume" });
    const test = f.one<HTMLButtonElement>("[data-template-test]");
    expect(test.disabled).toBe(true);
    await f.type("x");
    expect(test.disabled).toBe(false);
    await f.click(test);
    expect(f.testTemplate).toHaveBeenCalledOnce();
    await f.click(f.one("[data-template-help]"));
    expect(f.openHelp).toHaveBeenCalledWith("templates");
  });

  it("the highlight holds the same text as the field", async () => {
    const f = mount("A {{client}}\n{{date}} {{x y}}\n");
    const layer = f.one(".tpl-back > div");
    expect(layer.textContent).toBe(f.form.content);
    expect([...layer.querySelectorAll(".tpl-mark")].map((x) => x.className.replace(/\s+/g, " "))).toEqual([
      "tpl-mark",
      "tpl-mark tpl-mark--system",
      "tpl-mark tpl-mark--mistake",
    ]);
  });
});
