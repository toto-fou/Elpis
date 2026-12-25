// SPDX-License-Identifier: MIT
/** packages/office/src/ooxml/xml.ts — the XML of Office files as a small tree that keeps prefixes and order: read, built, searched, written. */
import { OfficeError } from "../input/error";

export interface XmlElement {
  name: string;
  attributes: Record<string, string>;
  children: XmlNode[];
}
export type XmlNode = XmlElement | string;
type Attributes = Readonly<Record<string, string | number | boolean | null | undefined>>;
export type XmlChild = XmlNode | null | undefined | false | readonly XmlChild[];

/** Namespaces the engine writes, with the prefix its code uses for each ("" = the default namespace). */
export const NAMESPACES: Readonly<Record<string, string>> = {
  w: "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  a: "http://schemas.openxmlformats.org/drawingml/2006/main",
  p: "http://schemas.openxmlformats.org/presentationml/2006/main",
  c: "http://schemas.openxmlformats.org/drawingml/2006/chart",
  r: "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  wp: "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing",
  pic: "http://schemas.openxmlformats.org/drawingml/2006/picture",
  xdr: "http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing",
  mc: "http://schemas.openxmlformats.org/markup-compatibility/2006",
  wps: "http://schemas.microsoft.com/office/word/2010/wordprocessingShape",
  wpg: "http://schemas.microsoft.com/office/word/2010/wordprocessingGroup",
  v: "urn:schemas-microsoft-com:vml",
  o: "urn:schemas-microsoft-com:office:office",
  m: "http://schemas.openxmlformats.org/officeDocument/2006/math",
  w14: "http://schemas.microsoft.com/office/word/2010/wordml",
  p14: "http://schemas.microsoft.com/office/powerpoint/2010/main",
  a16: "http://schemas.microsoft.com/office/drawing/2014/main",
  asvg: "http://schemas.microsoft.com/office/drawing/2016/SVG/main",
  adec: "http://schemas.microsoft.com/office/drawing/2017/decorative",
  cp: "http://schemas.openxmlformats.org/package/2006/metadata/core-properties",
  dc: "http://purl.org/dc/elements/1.1/",
  dcterms: "http://purl.org/dc/terms/",
  xsi: "http://www.w3.org/2001/XMLSchema-instance",
  vt: "http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes",
};
export const SHEET_NAMESPACE = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const DEFAULTS = [
  SHEET_NAMESPACE,
  "http://schemas.openxmlformats.org/package/2006/content-types",
  "http://schemas.openxmlformats.org/package/2006/relationships",
  "http://schemas.openxmlformats.org/officeDocument/2006/extended-properties",
];
/** Namespace (transitional or strict) → the prefix its elements get when read. */
const PREFIX_OF = new Map<string, string>([
  ...Object.entries(NAMESPACES).map(([prefix, uri]): [string, string] => [uri, prefix]),
  ...DEFAULTS.map((uri): [string, string] => [uri, ""]),
  ["http://purl.oclc.org/ooxml/wordprocessingml/main", "w"],
  ["http://purl.oclc.org/ooxml/drawingml/main", "a"],
  ["http://purl.oclc.org/ooxml/presentationml/main", "p"],
  ["http://purl.oclc.org/ooxml/drawingml/chart", "c"],
  ["http://purl.oclc.org/ooxml/officeDocument/relationships", "r"],
  ["http://purl.oclc.org/ooxml/drawingml/wordprocessingDrawing", "wp"],
  ["http://purl.oclc.org/ooxml/drawingml/picture", "pic"],
  ["http://purl.oclc.org/ooxml/drawingml/spreadsheetDrawing", "xdr"],
  ["http://purl.oclc.org/ooxml/spreadsheetml/main", ""],
]);

const DEPTH_MAX = 512;
const ENTITIES: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

export const isElement = (node: XmlNode): node is XmlElement => typeof node !== "string";

/** Builds an element; absent attributes and children (null, undefined, false) are skipped, lists are flattened. */
export function x(name: string, attributes?: Attributes | null, ...children: XmlChild[]): XmlElement {
  const kept: Record<string, string> = {};
  for (const [key, value] of Object.entries(attributes ?? {}))
    if (value !== null && value !== undefined)
      kept[key] = typeof value === "boolean" ? (value ? "1" : "0") : String(value);
  return { name, attributes: kept, children: flatten(children) };
}

function flatten(children: readonly XmlChild[], into: XmlNode[] = []): XmlNode[] {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (Array.isArray(child)) flatten(child as readonly XmlChild[], into);
    else into.push(child as XmlNode);
  }
  return into;
}

/** A copy of an element, with all it holds. */
export const copied = ({ name, attributes, children }: XmlElement): XmlElement => ({
  name,
  attributes: { ...attributes },
  children: children.map((node) => (isElement(node) ? copied(node) : node)),
});

export function damaged(why: string): OfficeError {
  return new OfficeError(`the file is damaged (${why})`, {
    code: "bad_file",
    fix: "open and re-save it with an office suite",
  });
}

/** A text of a part without its entities. */
export function unescapeText(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(
    /&(?:#x([0-9a-f]+)|#([0-9]+)|([a-z]+));/giu,
    (whole, hex?: string, dec?: string, name?: string) => {
      if (name !== undefined) {
        if (!Object.hasOwn(ENTITIES, name)) throw damaged(`unknown entity ${whole}`);
        return ENTITIES[name] ?? "";
      }
      const code = hex !== undefined ? parseInt(hex, 16) : parseInt(dec ?? "", 10);
      return code <= 0x10ffff ? String.fromCodePoint(code) : "";
    },
  );
}

/** What the names of a part stand for where they are read: under the engine's prefix for their namespace. */
interface Scope {
  uris: Record<string, string>;
  elements: Map<string, string>;
  attributes: Map<string, string>;
}
const scopeOf = (uris: Record<string, string>): Scope => ({
  uris,
  elements: new Map(),
  attributes: new Map(),
});

/** A name under the engine's prefix for its namespace; unknown namespaces keep the file's prefix. */
function canonical(raw: string, scope: Scope, isAttribute: boolean): string {
  const names = isAttribute ? scope.attributes : scope.elements;
  const known = names.get(raw);
  if (known !== undefined) return known;
  const colon = raw.indexOf(":");
  const prefix = colon < 0 ? "" : raw.slice(0, colon);
  let name = raw;
  if (colon >= 0 || !isAttribute) {
    const wanted = PREFIX_OF.get(scope.uris[prefix] ?? "");
    const local = raw.slice(colon + 1);
    if (wanted !== undefined) name = wanted ? `${wanted}:${local}` : local;
  }
  names.set(raw, name);
  return name;
}

const [SLASH, MORE, EQUALS] = ["/", ">", "="].map((sign) => sign.charCodeAt(0));
const isSpace = (code: number): boolean => code === 32 || code === 10 || code === 9 || code === 13;

/** Reads a part; a document type is refused, comments and processing instructions are dropped. */
export function parseXml(source: string): XmlElement {
  let position = source.charCodeAt(0) === 0xfeff ? 1 : 0;
  let root: XmlElement | null = null;
  const stack: { element: XmlElement; raw: string; scope: Scope }[] = [];
  let scope = scopeOf(Object.create(null) as Record<string, string>);
  const skipTo = (end: string): void => {
    const at = source.indexOf(end, position);
    if (at < 0) throw damaged(`${end} missing`);
    position = at + end.length;
  };
  /** The code of the next character that is not a space. */
  const next = (): number => {
    while (isSpace(source.charCodeAt(position))) position += 1;
    return source.charCodeAt(position);
  };
  /** The name that starts here, of an element or of an attribute. */
  const word = (): string => {
    const start = position;
    for (let code = source.charCodeAt(position); ; code = source.charCodeAt(++position))
      if (code === SLASH || code === MORE || code === EQUALS || isSpace(code) || Number.isNaN(code)) break;
    if (position === start) throw damaged("malformed tag");
    return source.slice(start, position);
  };
  /** The value of an attribute, after its name. */
  const value = (): string => {
    if (next() !== EQUALS) throw damaged("attribute without a value");
    position += 1;
    next();
    const quote = source.charAt(position);
    if (quote !== '"' && quote !== "'") throw damaged("attribute without quotes");
    const start = (position += 1);
    skipTo(quote);
    return unescapeText(source.slice(start, position - 1));
  };
  const read: string[] = [];
  while (position < source.length) {
    const open = source.indexOf("<", position);
    const top = stack.at(-1);
    if (open !== position) {
      const text = source.slice(position, open < 0 ? undefined : open);
      if (top) top.element.children.push(unescapeText(text.replaceAll("\r\n", "\n")));
      else if (text.trim()) throw damaged("text outside the root element");
      if (open < 0) break;
      position = open;
    }
    const sign = source[(position += 1)];
    if (sign === "?") {
      skipTo("?>");
      continue;
    }
    if (sign === "!") {
      if (source.startsWith("!--", position)) skipTo("-->");
      else if (source.startsWith("![CDATA[", position)) {
        const start = position + 8;
        skipTo("]]>");
        top?.element.children.push(source.slice(start, position - 3));
      } else throw damaged("document type refused");
      continue;
    }
    if (sign === "/") {
      position += 1;
      const raw = word();
      skipTo(">");
      const closed = stack.pop();
      if (closed === undefined || closed.raw !== raw) throw damaged(`</${raw}> unexpected`);
      scope = closed.scope;
      continue;
    }
    const raw = word();
    const outer = scope;
    read.length = 0;
    let uris: Record<string, string> | undefined;
    for (let code = next(); code !== SLASH && code !== MORE; code = next()) {
      const [key, said] = [word(), value()];
      read.push(key, said);
      if (key === "xmlns" || key.startsWith("xmlns:"))
        (uris ??= Object.create(scope.uris) as Record<string, string>)[key.slice(6)] = said;
    }
    const isWhole = source.charCodeAt(position) === SLASH;
    position += isWhole ? 2 : 1;
    if (source.charCodeAt(position - 1) !== MORE) throw damaged(`<${raw}> malformed`);
    if (uris) scope = scopeOf(uris);
    const attributes: Record<string, string> = {};
    for (let i = 0; i < read.length; i += 2) {
      const key = read[i] ?? "";
      attributes[key.startsWith("xmlns") ? key : canonical(key, scope, true)] = read[i + 1] ?? "";
    }
    const element: XmlElement = { name: canonical(raw, scope, false), attributes, children: [] };
    if (top) top.element.children.push(element);
    else if (root === null) root = element;
    else throw damaged("two root elements");
    if (isWhole) {
      scope = outer;
    } else {
      stack.push({ element, raw, scope: outer });
      if (stack.length > DEPTH_MAX) throw damaged("nested too deeply");
    }
  }
  if (root === null || stack.length > 0) throw damaged("unfinished XML");
  return root;
}

const ESCAPED: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "\t": "&#9;",
  "\n": "&#10;",
  "\r": "&#13;",
};
/** Characters no XML 1.0 document may hold (control characters, lone surrogates, U+FFFE, U+FFFF). */
const ILLEGAL = "[^\\t\\n\\r\\u0020-\\uD7FF\\uE000-\\uFFFD\\u{10000}-\\u{10FFFF}]";
const illegal = new RegExp(ILLEGAL, "u");
/** Whether a text holds signs XML has no way to write; they are left out. */
export const hasIllegal = (text: string): boolean => illegal.test(text);
/** Writes a text with `unsafe` characters as entities; most have none. */
function escaper(unsafe: string): (text: string) => string {
  const [found, forbidden, marked] = [
    new RegExp(`${ILLEGAL}|[${unsafe}]`, "u"),
    new RegExp(ILLEGAL, "gu"),
    new RegExp(`[${unsafe}]`, "gu"),
  ];
  return (text) =>
    found.test(text) ? text.replace(forbidden, "").replace(marked, (c) => ESCAPED[c] ?? c) : text;
}
export const escapeText = escaper("&<>");
const escapeAttribute = escaper('&<>"\\t\\n\\r');

/** An element alone as text, without a declaration: for parts written piece by piece. */
export function elementText({ name, attributes, children }: XmlElement): string {
  let text = `<${name}`;
  for (const key in attributes) text += ` ${key}="${escapeAttribute(attributes[key] ?? "")}"`;
  if (children.length === 0) return `${text}/>`;
  text += ">";
  for (const node of children) text += typeof node === "string" ? escapeText(node) : elementText(node);
  return `${text}</${name}>`;
}

/** Prefixes used under `node` that no ancestor declares; `declared` is given back as it was. */
function undeclared(node: XmlElement, declared: Set<string>, missing: Set<string>): void {
  const need = (name: string): void => {
    const colon = name.indexOf(":");
    if (colon > 0 && !declared.has(name.slice(0, colon))) missing.add(name.slice(0, colon));
  };
  const own: string[] = [];
  for (const key in node.attributes)
    if (key.startsWith("xmlns:") && !declared.has(key.slice(6))) own.push(key.slice(6));
  for (const prefix of own) declared.add(prefix);
  need(node.name);
  for (const key in node.attributes) if (!key.startsWith("xmlns")) need(key);
  for (const child of node.children) if (isElement(child)) undeclared(child, declared, missing);
  for (const prefix of own) declared.delete(prefix);
}

/** The text of a part: declaration, then the tree with every namespace it uses declared on its root. */
export function xmlText(root: XmlElement): string {
  const missing = new Set<string>();
  undeclared(root, new Set(["xml"]), missing);
  const declarations: Record<string, string> = {};
  for (const prefix of [...missing].sort()) {
    const uri = NAMESPACES[prefix];
    if (uri === undefined) throw new Error(`namespace prefix ${prefix} has no address`);
    declarations[`xmlns:${prefix}`] = uri;
  }
  // A file may give a prefix to the namespace the engine writes without one.
  const [main] = Object.entries(root.attributes).flatMap(([key, uri]) =>
    key.startsWith("xmlns:") && PREFIX_OF.get(uri) === "" ? [uri] : [],
  );
  if (main !== undefined && !root.name.includes(":")) declarations["xmlns"] = main;
  const whole = { ...root, attributes: { ...declarations, ...root.attributes } };
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${elementText(whole)}`;
}

/** First child element of this name. */
export function child(parent: XmlElement | undefined, name: string): XmlElement | undefined {
  return parent?.children.find((n): n is XmlElement => isElement(n) && n.name === name);
}

/** Child elements, of this name when given. */
export function childElements(parent: XmlElement | undefined, name?: string): XmlElement[] {
  return (parent?.children ?? []).filter(
    (n): n is XmlElement => isElement(n) && (name === undefined || n.name === name),
  );
}

/** The element reached by following child names from `parent`. */
export function path(parent: XmlElement | undefined, ...names: string[]): XmlElement | undefined {
  return names.reduce<XmlElement | undefined>((at, name) => child(at, name), parent);
}

/** Every descendant, or those of this name or of one of these, in document order; `enter` false skips what an element holds. */
export function* descendants(
  parent: XmlElement,
  name?: string | readonly string[],
  enter?: (element: XmlElement) => boolean,
): Generator<XmlElement> {
  const inside: { nodes: readonly XmlNode[]; at: number }[] = [{ nodes: parent.children, at: 0 }];
  for (let here = inside[0]; here; here = inside.at(-1)) {
    const node = here.nodes[here.at++];
    if (node === undefined) inside.pop();
    else if (typeof node !== "string") {
      if (typeof name === "string" ? node.name === name : (name?.includes(node.name) ?? true)) yield node;
      if (node.children.length > 0 && (enter === undefined || enter(node)))
        inside.push({ nodes: node.children, at: 0 });
    }
  }
}

/** All the text an element holds. */
export function textOf(node: XmlNode): string {
  return typeof node === "string" ? node : node.children.map(textOf).join("");
}

/** Replaces the child of the same name, or inserts it at its place in `order` (the schema's sequence). */
export function put(parent: XmlElement, element: XmlElement, order: readonly string[]): XmlElement {
  const same = parent.children.findIndex((n) => isElement(n) && n.name === element.name);
  if (same >= 0) {
    parent.children[same] = element;
    return element;
  }
  const rank = order.indexOf(element.name);
  const at = parent.children.findIndex((n) => isElement(n) && order.indexOf(n.name) > rank);
  if (at < 0) parent.children.push(element);
  else parent.children.splice(at, 0, element);
  return element;
}

/** The child of this name, created at its place in `order` when missing. */
export function ensure(parent: XmlElement, name: string, order: readonly string[]): XmlElement {
  return child(parent, name) ?? put(parent, x(name), order);
}

/** Removes the children the test accepts. */
export function removeChildren(parent: XmlElement, test: (element: XmlElement) => boolean): void {
  parent.children = parent.children.filter((n) => !isElement(n) || !test(n));
}
