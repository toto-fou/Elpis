// SPDX-License-Identifier: MIT
/** packages/office/src/ooxml/properties.ts — the properties of a file (title, author, subject, keywords, dates), written and changed the same way in the three formats. */
import type { OfficePackage } from "./package";
import { child, put, textOf, x } from "./xml";

interface Properties {
  title?: string;
  subject?: string;
  author?: string;
  keywords?: string;
  language?: string;
}

const CORE = "docProps/core.xml";
const ELEMENTS: Readonly<Record<keyof Properties, string>> = {
  title: "dc:title",
  subject: "dc:subject",
  author: "dc:creator",
  keywords: "cp:keywords",
  language: "dc:language",
};

const corePart = (file: OfficePackage): string => file.first("", "core-properties") ?? CORE;

export function readProperties(file: OfficePackage): Properties {
  const part = corePart(file);
  if (!file.has(part)) return {};
  const root = file.xml(part);
  return Object.fromEntries(
    Object.entries(ELEMENTS).flatMap(([key, name]) => {
      const found = child(root, name);
      const text = found ? textOf(found).trim() : "";
      return text ? [[key, text]] : [];
    }),
  );
}

/** Sets the properties given, creates the part when it is missing, and dates the change. */
export function writeProperties(file: OfficePackage, properties: Properties, now: Date): void {
  const part = corePart(file);
  if (!file.has(part)) {
    file.set(part, x("cp:coreProperties"), "application/vnd.openxmlformats-package.core-properties+xml");
    file.relate("", "core-properties", part);
  }
  const root = file.edit(part);
  const stamp = now.toISOString().replace(/\.\d+Z$/u, "Z");
  const date = (name: string) => x(name, { "xsi:type": "dcterms:W3CDTF" }, stamp);
  if (!child(root, "dcterms:created")) put(root, date("dcterms:created"), []);
  put(root, date("dcterms:modified"), []);
  for (const [key, name] of Object.entries(ELEMENTS)) {
    const value = properties[key as keyof Properties];
    if (value !== undefined) put(root, x(name, null, value), []);
  }
}
