// SPDX-License-Identifier: MIT
/** apps/frontend/test/preparation-dom.ts — setup of the "web" project: a spec-conforming `nodeName` getter (DOMPurify), the interface in French. */
import { startI18n } from "../src/platform/i18n";

const prototypeNode = globalThis.Node.prototype;

function nomDuNoeud(this: Node): string {
  for (
    let p = Object.getPrototypeOf(this) as object | null;
    p && p !== prototypeNode;
    p = Object.getPrototypeOf(p)
  ) {
    const lire = Object.getOwnPropertyDescriptor(p, "nodeName")?.get;
    if (lire) return lire.call(this) as string;
  }
  return "";
}

Object.defineProperty(prototypeNode, "nodeName", { configurable: true, enumerable: true, get: nomDuNoeud });

await startI18n({ language: "fr" });
