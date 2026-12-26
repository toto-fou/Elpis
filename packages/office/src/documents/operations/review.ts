// SPDX-License-Identifier: MIT
/** packages/office/src/documents/operations/review.ts — a document read over by several people: comments, changes accepted or rejected, what changed since another version. */
import { fold, isEmpty, plainText, wholeNumber } from "../../input/fields";
import { childElements, descendants, removeChildren, textOf, x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { inlineRuns } from "../../text/inline";
import { putFirst } from "../design/look";
import { partOf } from "../design/parts";
import { dropUnknown } from "../content/revisions";
import { fieldsIn } from "../content/fields";
import { TextWriter } from "../content/text";
import { WordFile } from "../document";
import { operation } from "./editor";
import type { Editor } from "./editor";

/** Who signs what is written when nobody is named. */
export const AUTHOR = "Elpis";
const EXAMPLE = { op: "comment", block: 12, text: "Is this figure confirmed?" };
const CHANGES = [
  ...["w:ins", "w:del", "w:moveFrom", "w:moveTo", "w:cellIns", "w:cellDel", "w:cellMerge"],
  ...["w:rPr", "w:pPr", "w:tblPr", "w:trPr", "w:tcPr", "w:sectPr"].map((name) => `${name}Change`),
];

const commentsPart = ({ file, document }: Editor): string =>
  partOf(file, document.main, "comments", () => x("w:comments"));

/** Removes comments, by their number or all; returns how many there were. */
function uncomment(editor: Editor, given: unknown): number {
  const { file, document } = editor;
  const part = file.first(document.main, "comments");
  if (part === undefined) return 0;
  const id = fold(given) === "all" ? undefined : String(wholeNumber(given) ?? plainText(given));
  const isOne = ({ name, attributes }: XmlElement): boolean =>
    /^w:comment(?:RangeStart|RangeEnd|Reference)?$/u.test(name) &&
    (id === undefined || attributes["w:id"] === id);
  const root = file.edit(part);
  const count = childElements(root).filter(isOne).length;
  removeChildren(root, isOne);
  for (const holder of [document.body, ...descendants(document.body)]) removeChildren(holder, isOne);
  return count;
}

const comment = operation({
  names: ["add_comment", "annotate", "note", "commenter", "commentaire"],
  fields: {
    block: ["paragraph", "index", "number", "on"],
    text: ["comment", "content", "message", "note"],
    author: ["by", "auteur"],
    remove: ["delete", "resolve", "remove_comment"],
  },
  signs: ["remove"],
  run: (editor, asked) => {
    if (!isEmpty(asked.fields["remove"])) {
      const count = uncomment(editor, asked.fields["remove"]);
      if (count > 0) return `${count} comment(s) removed`;
      throw asked.refuse(`there is no comment ${asked.text("remove")}`, {
        code: "not_found",
        fix: "give the number of a comment as docx_read gives it, or 'all'",
      });
    }
    const block = editor.block(asked.required("block", EXAMPLE), asked);
    const text = plainText(asked.required("text", EXAMPLE));
    const [paragraph] = block.elements.flatMap((e) => (e.name === "w:p" ? [e] : [...descendants(e, "w:p")]));
    if (!paragraph) throw asked.refuse(`block ${block.number} holds no text to comment`);
    const part = commentsPart(editor);
    const root = editor.file.edit(part);
    const id = 1 + Math.max(-1, ...childElements(root).map((one) => Number(one.attributes["w:id"] ?? -1)));
    const author = asked.text("author") || AUTHOR;
    const initials = author
      .split(/\s+/u)
      .map((word) => word.slice(0, 1).toUpperCase())
      .join("");
    const lines = text.split(/\n+/u).filter((line) => line.trim());
    const writer = new TextWriter(editor.words, part);
    const about = { "w:id": id, "w:author": author, "w:date": editor.date, "w:initials": initials };
    root.children.push(
      x(
        "w:comment",
        about,
        lines.map((line) => x("w:p", null, writer.runs(inlineRuns(line)))),
      ),
    );
    putFirst(paragraph, x("w:commentRangeStart", { "w:id": id }));
    paragraph.children.push(
      x("w:commentRangeEnd", { "w:id": id }),
      x("w:r", null, x("w:commentReference", { "w:id": id })),
    );
    return `comment ${id} on block ${block.number}`;
  },
});

/** An operation that settles the changes that wait. */
const settling = (isAccepted: boolean, names: string[]): ReturnType<typeof operation> =>
  operation({
    names,
    fields: {},
    run: (editor, asked) => {
      const { file, parts } = editor;
      const count = parts.reduce((sum, part) => sum + [...descendants(file.xml(part), CHANGES)].length, 0);
      if (count === 0) throw asked.refuse("no change waits in the document", { code: "not_found" });
      editor.settles = isAccepted;
      return `${count} change(s) ${isAccepted ? "accepted" : "rejected"}`;
    },
  });

/** What stands beside the text of a document, by the kind of its part. */
const BESIDE: Readonly<Record<string, string>> = {
  header: "headers",
  footer: "footers",
  footnotes: "notes",
  endnotes: "notes",
  chart: "charts",
  image: "pictures",
};

/** The words of a part, but for the numbers of its pages: Word counts these again. */
function wordsOf(root: XmlElement): string {
  const counts = fieldsIn(root).filter(({ instruction }) =>
    /^\s*(?:NUM|SECTION)?PAGES?\b/iu.test(instruction),
  );
  const counted = new Set(counts.flatMap(({ texts, copy }) => [...texts, ...(copy?.texts ?? [])]));
  return [...descendants(root, "w:t")]
    .filter((e) => !counted.has(e))
    .map(textOf)
    .join("");
}

/** What a document says or shows beside its text, by what it is called. */
function besides({ file, main }: WordFile): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const { kind, target, external } of file.relations(main)) {
    const name = external ? undefined : BESIDE[kind];
    if (name === undefined || !file.has(target)) continue;
    const said =
      kind === "image"
        ? Buffer.from(file.data(target)).toString("latin1")
        : (kind === "chart" ? textOf : wordsOf)(file.xml(target));
    if (said.trim()) found.set(name, [...(found.get(name) ?? []), said].sort());
  }
  return found;
}

const compare = operation({
  names: ["diff", "compare_with", "comparer"],
  fields: { with: ["path", "file", "old", "before", "version", "original"] },
  signs: [],
  run: async (editor, asked) => {
    const example = { op: "compare", with: "contract-v1.docx" };
    const path = plainText(asked.required("with", example));
    const { file, document } = editor;
    const other = WordFile.open(await editor.context.file(path));
    const { body } = other;
    const [olds, news] = [besides(other), besides(document)];
    const others = [...new Set(Object.values(BESIDE))].filter(
      (name) => (olds.get(name) ?? []).join("\n") !== (news.get(name) ?? []).join("\n"),
    );
    if (others.length > 0)
      editor.notes.warn(`${others.join(", ")} differ from ${path} too: only the text is compared`);
    dropUnknown(body, file.xml(document.main));
    // Two versions are told apart by what each says once its own changes are accepted.
    if ([...descendants(document.body, CHANGES)].length > 0)
      editor.notes.warn("the changes that waited in the text are accepted, to be compared");
    editor.settles = true;
    editor.before = body;
    editor.isForeign = true;
    return `what changed since ${path} is tracked in the text`;
  },
});

export const reviewOperations = {
  comment,
  accept: settling(true, ["accept_all", "accept_changes", "accepter"]),
  reject: settling(false, ["reject_all", "reject_changes", "rejeter"]),
  compare,
};
