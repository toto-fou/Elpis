// SPDX-License-Identifier: MIT
/** services/browser/src/recorder_util.ts — recorder: values of secret fields replaced by an environment variable (one per field), secrets taken out of evaluations and addresses, evaluations noted without being replayed, gestures in <iframe> replayed in their frame. */
import { masquerSecretsTexte } from "@elpis/security/secrets";

/** Attributes of a field that tell whether it is secret (type, name, id, labels, placeholder). */
export interface AttributsChamp {
  type?: string | null;
  name?: string | null;
  id?: string | null;
  autocomplete?: string | null;
  label?: string | null;
  labels?: string | null;
  placeholder?: string | null;
}

/** Target of a recorded gesture: fields of the official locator, or stable selector read on the element. */
export interface CibleEnregistree {
  role?: string;
  name?: string;
  text?: string;
  label?: string;
  placeholder?: string;
  test_id?: string;
  css?: string;
  xpath?: string;
  alt?: string;
  title?: string;
}

/** What the functions of the recorder read of a recorded gesture. */
export interface EvenementEnregistre {
  action?: string;
  selector?: string;
  ref?: string;
  locator?: CibleEnregistree;
  value?: unknown;
  text?: unknown;
  secret?: string;
  url?: string;
  url_masked?: boolean;
  files?: string[];
}

/** Stable selector of an element, described in the page. */
type ElementEnregistre =
  | { test_id: string }
  | { role: string; name: string }
  | { label: string }
  | { placeholder: string }
  | { text: string }
  | { css: string };

const MOTS_SECRETS: [RegExp, string][] = [
  [/pass(?:word|wd|phrase|code)?(?![a-z])|passw|pwd|mot.?de.?passe|kennwort|contrase/i, "PASSWORD"],
  [/(?<![a-z])otp(?![a-z])|one.?time|totp|2fa|mfa|verif\w*.?code/i, "OTP"],
  [/api.?key/i, "API_KEY"],
  [/token/i, "TOKEN"],
  [/secret/i, "SECRET"],
  [/(?<![a-z])pin(?![a-z])|pin.?code/i, "PIN"],
  [/(?<![a-z])(?:cvc|cvv)(?![a-z])|security.?code|card.?code/i, "CARD_CVC"],
];

/** Environment variable of a secret field (`type=password`, or a name, id, label or placeholder that suggests a secret), else `null`. */
export function variableSecrete(champ: AttributsChamp = {}, indices: readonly unknown[] = []): string | null {
  const sources = [
    champ.name,
    champ.id,
    champ.autocomplete,
    champ.label,
    champ.labels,
    champ.placeholder,
    ...indices,
  ].filter((v) => typeof v === "string" && v) as string[];
  for (const s of sources) for (const [motif, nom] of MOTS_SECRETS) if (motif.test(s)) return nom;
  return String(champ.type || "").toLowerCase() === "password" ? "PASSWORD" : null;
}

// Field designated by its attributes (id, name, label), else by the target of the gesture: the same key for the same field.
function cleChamp(evt: EvenementEnregistre, champ: AttributsChamp): string {
  for (const k of ["id", "name", "labels", "label", "placeholder"] as const)
    if (typeof champ[k] === "string" && champ[k]) return `${k}=${champ[k]}`;
  return `cible=${JSON.stringify(evt.locator || {})}|${evt.selector || ""}|${evt.ref || ""}`;
}

/** Variable of one field: the family (`PASSWORD`) for the first field, `PASSWORD_2`, `PASSWORD_3`… for the next ones, the same for a field already seen. */
export function variablePourChamp(
  famille: string,
  cle: string,
  variables: Map<string, string> | null = null,
): string {
  if (!variables) return famille;
  const k = `${famille}\u0000${cle}`;
  if (!variables.has(k)) {
    const prises = new Set(variables.values());
    let nom = famille;
    for (let i = 2; prises.has(nom); i++) nom = `${famille}_${i}`;
    variables.set(k, nom);
  }
  return variables.get(k)!;
}

/** `fill`/`type` event of a secret field, or whose value reads as a secret: value taken out, `secret` = name of the variable (one per field when `variables` is given) that replaces it at replay. */
export function masquerSecret<E extends EvenementEnregistre>(
  evt: E,
  champ: AttributsChamp = {},
  variables: Map<string, string> | null = null,
): E | (Omit<E, "value" | "text"> & { secret: string }) {
  const l = evt.locator || {};
  const famille =
    variableSecrete(champ, [l.name, l.label, l.placeholder, l.test_id, l.css, l.xpath, evt.selector]) ??
    (masquerSecretsTexte(String(evt.value ?? evt.text ?? "")).n ? "SECRET" : null);
  if (!famille) return evt;
  const { value: _valeur, text: _texte, ...reste } = evt;
  return { ...reste, secret: variablePourChamp(famille, cleChamp(evt, champ || {}), variables) };
}

const LITTERAUX = /'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g;
const SAISIE_DANS_SCRIPT = new RegExp(
  String.raw`\.value\s*\+?=(?!=)|\b(?:fill|type|insertText|setRangeText|sendKeys|setValue|execCommand)\s*\(|` +
    String.raw`pass(?:word|wd|phrase)?|pwd|secret|token|api.?key|(?<![a-z])(?:otp|pin|cvc|cvv)(?![a-z])|auth|session|credential|bearer`,
  "i",
);

// Beyond it, a script that types or names a secret is masked whole: LITTERAUX is quadratic on an unclosed literal.
const MAX_SCRIPT_MASQUE = 8192;

/** Script of an evaluation without secret: when it types a value (`.value =`, `fill(`, `type(`…) or names a secret, its literals and the assigned value become `***`. */
export function masquerScript(script: unknown): string {
  const s = String(script ?? "");
  if (!SAISIE_DANS_SCRIPT.test(s)) return s;
  if (s.length > MAX_SCRIPT_MASQUE) return "'***'";
  return s.replace(LITTERAUX, "'***'").replace(/(\.value\s*\+?=(?!=)\s*)[\w.$-]+/g, "$1***");
}

const PARAMS_SECRETS =
  /auth(?!or)|(?<![a-z])(?:code|key|sig|sid|jwt)(?![a-z])|session|sessid|signature|credential|ticket|saml/i;
const estParamSecret = (nom: string): boolean =>
  MOTS_SECRETS.some(([motif]) => motif.test(nom)) || PARAMS_SECRETS.test(nom);

/** Address without credentials (`user:pass@`) nor value of a sensitive parameter (query and fragment: token, key, password, secret, auth, code, session…, or a value that reads as a secret), replaced by `***`. */
export function masquerUrl<U>(url: U): U | string {
  if (typeof url !== "string" || !url) return url;
  let u: URL;
  try {
    u = new URL(url);
  } catch (e) {
    if (!(e instanceof TypeError)) throw e;
    return url;
  }
  let change = false;
  if (u.username || u.password) {
    u.username = "";
    u.password = "";
    change = true;
  }
  const masquer = (params: URLSearchParams): boolean => {
    let touche = false;
    for (const nom of new Set(params.keys()))
      if (estParamSecret(nom) || params.getAll(nom).some((v) => masquerSecretsTexte(v).n)) {
        params.set(nom, "***");
        touche = true;
      }
    return touche;
  };
  if (masquer(u.searchParams)) change = true;
  if (u.hash.includes("=")) {
    const fragment = new URLSearchParams(u.hash.slice(1));
    if (masquer(fragment)) {
      u.hash = fragment.toString();
      change = true;
    }
  }
  return change ? u.href : url;
}

/** Script of an evaluation as one safe comment line (line breaks and control characters flattened, 120 characters at most). */
export function commentaireEval(script: unknown): string {
  const ligne = String(script ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return ligne.length > 120 ? `${ligne.slice(0, 117)}...` : ligne;
}

/** Robot Framework cell replayed as it is: blanks (except a single space) and controls coded \uXXXX, nothing cuts the line nor the cell; \ $ @ & % * # = | escaped; empty = ${EMPTY}. */
export function celluleRobot(v: unknown): string {
  const s = String(v ?? "")
    .replace(/[\\$@&%#=|*]/g, "\\$&")
    .replace(
      // eslint-disable-next-line no-control-regex
      /[^\S ]|[\x00-\x1f\x7f-\x9f]|^ | $| (?= )/gu,
      (c) => `\\u${c.codePointAt(0)!.toString(16).padStart(4, "0")}`,
    );
  return s || "${EMPTY}";
}

/** Notes of the script: secret variables to provide, evaluations not replayed, masked addresses. */
export function notesDuScript(events: readonly EvenementEnregistre[]): {
  secret_variables: string[];
  notes: string[];
} {
  const secrets = [...new Set(events.filter((e) => e.secret).map((e) => e.secret!))].sort();
  const evals = events.filter((e) => e.action === "eval").length;
  const urls = events.filter((e) => e.action === "goto" && e.url_masked).length;
  const notes: string[] = [];
  if (secrets.length)
    notes.push(
      `Secret values were not recorded: set ${secrets.join(", ")} in the environment before replaying.`,
    );
  if (evals)
    notes.push(
      `${evals} eval call(s) kept as comments, not replayed: arbitrary page scripts are not user gestures; port them by hand if the test needs them.`,
    );
  if (urls)
    notes.push(
      `${urls} goto URL(s) had credentials or sensitive parameters replaced by ***: put the real values back before replaying.`,
    );
  const envois = [...new Set(events.filter((e) => e.action === "upload").flatMap((e) => e.files || []))];
  if (envois.length)
    notes.push(
      `Uploads are replayed by file name (${envois.join(", ")}): put these files where the test runs.`,
    );
  return { secret_variables: secrets, notes };
}

/** Run in the page: stable selector of an element (test id, role + name, label, placeholder, text, CSS), `null` when nothing is usable. */
export function decrireElement(el: Element): ElementEnregistre | null {
  const txt = (s: unknown): string =>
    String(s || "")
      .replace(/\s+/g, " ")
      .trim();
  const testId =
    el.getAttribute("data-testid") || el.getAttribute("data-test-id") || el.getAttribute("data-test");
  if (testId) return { test_id: testId };
  const tag = el.tagName.toLowerCase();
  const type = (el.getAttribute("type") || "").toLowerCase();
  const implicite =
    (
      {
        button: "button",
        a: el.hasAttribute("href") ? "link" : "",
        select: "combobox",
        textarea: "textbox",
        h1: "heading",
        h2: "heading",
        h3: "heading",
        h4: "heading",
        h5: "heading",
        h6: "heading",
        img: "img",
      } as Record<string, string | undefined>
    )[tag] ||
    (tag === "input"
      ? (
          {
            button: "button",
            submit: "button",
            reset: "button",
            checkbox: "checkbox",
            radio: "radio",
            range: "slider",
            number: "spinbutton",
            search: "searchbox",
          } as Record<string, string | undefined>
        )[type] || (["hidden", "file", "image", "color", "date", "time"].includes(type) ? "" : "textbox")
      : "");
  const role = el.getAttribute("role") || implicite;
  const labels = Array.from((el as HTMLInputElement).labels || [])
    .map((l) => txt(l.textContent))
    .filter(Boolean);
  const aria = txt(el.getAttribute("aria-label"));
  const nomParContenu = [
    "button",
    "link",
    "option",
    "menuitem",
    "menuitemcheckbox",
    "menuitemradio",
    "tab",
    "treeitem",
    "heading",
  ];
  const contenu =
    ["button", "a"].includes(tag) || nomParContenu.includes(role) || /^h[1-6]$/.test(tag)
      ? txt((el as HTMLElement).innerText || el.textContent)
      : "";
  const valeur =
    tag === "input" && ["button", "submit", "reset"].includes(type)
      ? txt((el as HTMLInputElement).value)
      : "";
  const nom =
    aria || labels[0] || contenu || valeur || txt(el.getAttribute("title")) || txt(el.getAttribute("alt"));
  if (role && nom && nom.length <= 80) return { role, name: nom };
  if (labels[0] && labels[0].length <= 80) return { label: labels[0] };
  const indice = txt(el.getAttribute("placeholder"));
  if (indice) return { placeholder: indice };
  const direct = txt(
    Array.from(el.childNodes)
      .filter((n) => n.nodeType === 3)
      .map((n) => n.textContent)
      .join(" "),
  );
  if (direct && direct.length <= 80) return { text: direct };
  const unique = (s: string): boolean => {
    try {
      return document.querySelectorAll(s).length === 1;
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "SyntaxError")) throw e;
      return false;
    }
  };
  if (el.id && unique(`#${CSS.escape(el.id)}`)) return { css: `#${CSS.escape(el.id)}` };
  const nameAttr = el.getAttribute("name");
  if (nameAttr && unique(`${tag}[name="${CSS.escape(nameAttr)}"]`))
    return { css: `${tag}[name="${CSS.escape(nameAttr)}"]` };
  const chemin: string[] = [];
  for (
    let n: Element | null = el;
    n && n.nodeType === 1 && n !== document.documentElement;
    n = n.parentElement
  ) {
    const t = n.tagName.toLowerCase();
    if (n.id && unique(`#${CSS.escape(n.id)}`)) {
      chemin.unshift(`#${CSS.escape(n.id)}`);
      break;
    }
    const freres = n.parentElement
      ? Array.from(n.parentElement.children).filter((c) => c.tagName === n!.tagName)
      : [n];
    chemin.unshift(freres.length > 1 ? `${t}:nth-of-type(${freres.indexOf(n) + 1})` : t);
  }
  return chemin.length ? { css: chemin.join(" > ") } : null;
}

/** Run in the parent document: CSS selector that designates one <iframe> alone (id, name, title, src, else an nth-of-type path). */
export function selecteurCadre(el: Element): string {
  const unique = (s: string): boolean => {
    try {
      return document.querySelectorAll(s).length === 1;
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "SyntaxError")) throw e;
      return false;
    }
  };
  const tag = el.tagName.toLowerCase();
  if (el.id && unique(`#${CSS.escape(el.id)}`)) return `#${CSS.escape(el.id)}`;
  for (const attr of ["name", "title", "src"]) {
    const v = el.getAttribute(attr);
    if (v && v.length <= 200 && unique(`${tag}[${attr}="${CSS.escape(v)}"]`))
      return `${tag}[${attr}="${CSS.escape(v)}"]`;
  }
  const chemin: string[] = [];
  for (
    let n: Element | null = el;
    n && n.nodeType === 1 && n !== document.documentElement;
    n = n.parentElement
  ) {
    if (n.id && unique(`#${CSS.escape(n.id)}`)) {
      chemin.unshift(`#${CSS.escape(n.id)}`);
      break;
    }
    const freres = n.parentElement
      ? Array.from(n.parentElement.children).filter((c) => c.tagName === n!.tagName)
      : [n];
    chemin.unshift(
      freres.length > 1
        ? `${n.tagName.toLowerCase()}:nth-of-type(${freres.indexOf(n) + 1})`
        : n.tagName.toLowerCase(),
    );
  }
  return chemin.join(" > ");
}

/** Scope of a gesture recorded in <iframe> (`frames`, from the page to the frame): chained frameLocator (playwright), body of each frame's document (cypress), `>>>` (robot). */
export function porteeCadres(
  frames: unknown,
  fmt: string,
  echapper: (s: string) => string = (s) => s,
): string {
  const f = Array.isArray(frames)
    ? ((frames as unknown[]).filter((x) => typeof x === "string" && x) as string[])
    : [];
  if (fmt === "playwright") return f.reduce((acc, s) => `${acc}.frameLocator('${echapper(s)}')`, "page");
  if (fmt === "cypress") {
    if (!f.length) return "";
    return f
      .map(
        (s, i) =>
          `${i ? ".find" : "cy.get"}('${echapper(s)}').its('0.contentDocument.body').should('not.be.empty').then(cy.wrap)`,
      )
      .join("");
  }
  if (fmt === "robot") return f.length ? `${f.join(" >>> ")} >>> ` : "";
  return "";
}
