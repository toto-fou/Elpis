// SPDX-License-Identifier: MIT
/** apps/frontend/test/i18n/pseudo.ts — for the pseudo-language tests: the visible texts, titles and labels of a zone that no catalogue marked. */
import { LANGUAGES, PSEUDO_CLOSE, PSEUDO_OPEN } from "@elpis/i18n";

/** Texts of a zone that do not come from a catalogue: data (a tool's name, its arguments) and signs. */
export function unmarked(root: HTMLElement, data: readonly string[]): string[] {
  const out: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) out.push(n.textContent ?? "");
  for (const el of root.querySelectorAll("[title], [aria-label], [placeholder], [alt]"))
    for (const a of ["title", "aria-label", "placeholder", "alt"]) out.push(el.getAttribute(a) ?? "");
  return out
    .map((s) => s.trim())
    .filter((s) => /\p{L}/u.test(s))
    .filter((s) => !(s.startsWith(PSEUDO_OPEN) && s.endsWith(PSEUDO_CLOSE)))
    .filter((s) => !data.some((d) => s.includes(d)));
}

/** A language is written in itself, whatever the one of the interface. */
export const LANGUAGE_NAMES: readonly string[] = LANGUAGES.filter((l) => l.status !== "pseudo").map(
  (l) => l.name,
);

/** Data of the fake backend: marked values and generated identifiers. */
export const APP_DATA: readonly string[] = ["zzdata", "Zzdata", "j-1234abcd", "server_0_"];

/** Whole texts that are no interface text, by kind. */
const SIGN_KINDS = {
  tools: [
    String.raw`(?:· )?(?:read|shell|task|todowrite|shell_job|read, shell)\(?`,
    "path|command|action|start|agent|/[a-z]+",
    String.raw`(?:skill_delete|memory|git_submit|desktop_act|pw_login|destructiveHint|execute_shell)(?:[,; ·].*)?`,
  ],
  generation: ["temperature|top_p|top_k|min_p|max_tokens|max_tool_iterations|repeat_penalty"],
  keyboard: [String.raw`F2|Ctrl(?: Alt)? [KPS/]|Ctrl\+(?:Alt\+)?[S/]`],
  products: [
    String.raw`Elpis|Olivia|Slate|Jenkins|Wiki\.js|MCP|VS Code|opencode|OpenAPI|curl|sse|rsync|rsyslog|runsc`,
    "JetBrains Mono|Fira Code|Cascadia Code|Consolas|Menlo|Monaco",
  ],
  processes: ["main|admin|toolhost|cli|single|INFO"],
  dates: [
    "(?:Mon|Tues?|Wed(?:nes)?|Thu(?:rs)?|Fri|Sat(?:ur)?|Sun)(?:day)?|Jan 1|Jan 1, 1970, 1:00 AM|Jan 01, 1970|01/01, 01:00 AM|1:00:01 AM",
    String.raw`1/1/70, 1:00 AM|1/1/1970, 1:00:01 AM|1970-01-01T[\d:.]+Z|[\d,]+ days(?: ago)?`,
    String.raw`\d* ?m?s(?: \+ \d+ ms)?`,
  ],
  examples: [
    String.raw`\.xlsx|<slug>/SKILL\.md|\{[^]*\}|sk-…|web-login|profil_\d+|backup-[a-z-]+\.zip`,
    String.raw`http://localhost[^ ]*|https://elpis\.example\.lan[^ ]*|audit\.(?:purge|test)`,
    String.raw`sudo deploy/[^ ]+|--shm-size=2g[^]*|--[a-z0-9-]+|\.elpis-skin-self[^]*`,
  ],
  languages: LANGUAGE_NAMES,
  initials: ["ZZ|EL|P|IS"],
};
const SIGNS = new RegExp(`^(?:${Object.values(SIGN_KINDS).flat().join("|")})$`, "u");

/** A catalogue text cut in pieces by the markup of `<i18next>` keeps one of its two marks. */
const piece = (s: string): boolean =>
  s.startsWith(PSEUDO_OPEN) !== s.endsWith(PSEUDO_CLOSE) || (!/[aeiouy]/iu.test(s) && /[À-ỹ]/u.test(s));

/** Clicks each control of a zone, one after the other, and collects the unmarked texts seen after each click. */
export async function explore(
  data: readonly string[],
  settle: () => Promise<void>,
  found: Set<string>,
  rounds = 2,
  seen = new Set<string>(),
): Promise<void> {
  const collect = (): void => {
    for (const s of unmarked(document.body, data)) if (!piece(s) && !SIGNS.test(s)) found.add(s);
  };
  collect();
  for (let round = 0; round < rounds; round++) {
    const controls = document.body.querySelectorAll<HTMLElement>(
      "button, [role=tab], [role=menuitem], summary, input[type=checkbox], tbody tr, [aria-expanded]",
    );
    for (const el of [...controls]) {
      const key =
        `${el.tagName} ${el.textContent} ${el.getAttribute("aria-label")} ${el.getAttribute("title")} ${el.className}`.replace(
          /\d+/g,
          "0",
        );
      if (!el.isConnected || seen.has(key)) continue;
      seen.add(key);
      el.click();
      await settle();
      collect();
    }
  }
}
