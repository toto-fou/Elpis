// SPDX-License-Identifier: MIT
/** packages/office/src/slides/content/house.ts — the look most slides of a deck draw by themselves over a bare layout: their title, what stands around it, the room left. A slide that is added takes it. */
import type { Box } from "../../design/box";
import { child, childElements, descendants, path, x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { shapeText } from "../deck";
import type { Deck } from "../deck";
import { aboveFeet } from "../design/grid";
import { boxOf, placeholderOf } from "../design/layouts";
import type { Layout } from "../design/layouts";

/** A shape, and the slide it is taken from: its pictures and its links are those of that slide. */
export interface Model {
  readonly element: XmlElement;
  readonly part: string;
  readonly box: Box;
}
export interface House {
  readonly layout: Layout;
  readonly title: Model;
  readonly around: readonly Model[];
  readonly body: Box;
  /** The size most of their text is in. */
  readonly size: number | undefined;
}

/** Space between a content and what stands around it, when no slide shows it. */
const GAP = 14;
/** The least height worth a content. */
const LEAST = 120;

const placeOf = ({ x, y, width, height }: Box): string => [x, y, width, height].map(Math.round).join(" ");

/** What a shape shows: the number of a slide is the same thing on all of them. */
const shownBy = ({ element, box }: Model): string => {
  const isNumber = [...descendants(element, "a:fld")].some((f) => f.attributes["type"] === "slidenum");
  return `${element.name} ${placeOf(box)} ${isNumber ? "#" : shapeText(element)}`;
};

/** The items by what they share, the largest group first. */
const grouped = <Item>(items: readonly Item[], key: (item: Item) => string): Item[][] =>
  [...Map.groupBy(items, key).values()].sort((a, b) => b.length - a.length);

/** The look the slides of a deck share without their layout; undefined when their layouts give it. */
export function houseOf(deck: Deck): House | undefined {
  const slides = deck.slides.flatMap((entry) => {
    const tree = path(deck.file.xml(entry.part), "p:cSld", "p:spTree");
    const heading = childElements(tree).find((e) => placeholderOf(e)?.["type"] === "title");
    if (!heading) return [];
    const shapes = childElements(tree).flatMap((element): Model[] => {
      const box = boxOf(element);
      return box ? [{ element, box, part: entry.part }] : [];
    });
    return [{ entry, shapes, title: shapes.find(({ element }) => element === heading) }];
  });
  const [alike = []] = grouped(
    slides.filter(({ title }) => title),
    ({ title }) => (title ? placeOf(title.box) : ""),
  );
  const title = alike[0]?.title;
  const layout = alike[0] && deck.layoutOf(alike[0].entry);
  const inherited = slides.filter((slide) => !slide.title).length;
  if (!title || !layout || alike.length < 2 || alike.length <= inherited) return undefined;
  const own = alike.flatMap(({ shapes }) => shapes.filter(({ element }) => !placeholderOf(element)));
  const isShared = (models: readonly Model[]): boolean =>
    models.length > alike.length / 2 && models[0]?.element.name !== "p:graphicFrame";
  const groups = grouped(own, shownBy);
  const around = groups.filter(isShared).flatMap(([model]) => model ?? []);
  const others = groups.filter((models) => !isShared(models)).flat();
  const middle = deck.size[1] / 2;
  const ends = [title, ...around].map(({ box }) => ({ top: box.y, bottom: box.y + box.height }));
  const above = Math.max(...ends.map(({ bottom }) => bottom).filter((y) => y < middle));
  const under = Math.min(deck.size[1], ...ends.map(({ top }) => top).filter((y) => y > middle));
  const first = Math.min(...others.map(({ box }) => box.y).filter((y) => y >= above));
  const last = Math.max(...others.map(({ box }) => box.y + box.height).filter((y) => y <= under));
  const top = Number.isFinite(first) ? first : above + GAP;
  const height = (Number.isFinite(last) ? last : under - GAP) - top;
  const body = aboveFeet({ x: title.box.x, y: top, width: title.box.width, height }, layout);
  if (!(body.height >= LEAST)) return undefined;
  const sizes = others.flatMap(({ element }) =>
    [...descendants(child(element, "p:txBody") ?? x("p:txBody"), "a:rPr")].flatMap(
      (run) => run.attributes["sz"] ?? [],
    ),
  );
  const [usual] = grouped(sizes, (size) => size)[0] ?? [];
  return {
    layout,
    title,
    around,
    body,
    size: usual === undefined ? undefined : Number(usual) / 100,
  };
}
