// SPDX-License-Identifier: MIT
/** packages/office/src/slides/content/needs.ts — what each kind of slide cannot do without, and how a refusal says it. */
import type { SlideKind } from "./names";

export const SLIDE_EXAMPLES = [
  { layout: "title", title: "Strategy Committee", subtitle: "Q4 2026 review" },
  {
    layout: "bullets",
    title: "Demand holds in every region",
    bullets: ["12% growth", "  driven by exports", "Stable margin"],
  },
  {
    layout: "chart",
    title: "Q4 drives the year",
    chart: { type: "bar", x: ["Q3", "Q4"], series: { Sales: [31, 54] }, unit: "%" },
    takeaway: "One quarter makes 40% of sales",
  },
  {
    layout: "kpi",
    title: "Every indicator is up",
    items: [{ value: "$18.4M", label: "Revenue", delta: "+12%" }],
  },
];

/** What a layout needs, said when it is missing. */
export const NEEDS: Readonly<
  Partial<Record<SlideKind, readonly [why: string, fix: string, example: unknown]>>
> = {
  agenda: [
    "items is required",
    'items = ["Results", "Risks"]',
    { layout: "agenda", items: ["Results", "Risks"] },
  ],
  bullets: ["no bullets or text", 'add bullets = ["point 1", "point 2"], or text', SLIDE_EXAMPLES[1]],
  chart: ["chart is required", "give its values: chart = {type, x, series}", SLIDE_EXAMPLES[2]],
  kpi: [
    "items is required",
    'items = [{"value": "$18.4M", "label": "Revenue", "delta": "+12%"}]',
    SLIDE_EXAMPLES[3],
  ],
  table: [
    "table is required",
    'table = {"header": ["A", "B"], "rows": [["1", "2"]]}, a list of row objects, or a chart_table ref "!id"',
    {
      layout: "table",
      title: "Sales by region",
      table: { header: ["Region", "Sales"], rows: [["North", 120]] },
    },
  ],
  image: [
    "image is required",
    "image = the path of a picture in the sandbox",
    { layout: "image", title: "The site", image: "images/site.png" },
  ],
  timeline: [
    "milestones is required",
    'milestones = [{"date": "Q1", "title": "Pilot"}]',
    { layout: "timeline", title: "Plan", milestones: [{ date: "Q1", title: "Pilot" }] },
  ],
  process: [
    "steps is required",
    'steps = ["Collect", "Check", "Publish"]',
    { layout: "process", title: "How it works", steps: ["Collect", "Check"] },
  ],
  comparison: [
    "left and right are required",
    'left = {"title": "Option A", "items": ["…"]}, right likewise',
    {
      layout: "comparison",
      title: "Two options",
      left: { title: "A", items: ["Fast"] },
      right: { title: "B", items: ["Cheap"] },
    },
  ],
  two_content: [
    "left and right are required",
    'left and right = a list of points, a text or a chart ref "!id"',
    { layout: "two_content", title: "Sales", left: "!a1b2c3d4e5f6", right: ["North leads"] },
  ],
  quote: [
    "text is required",
    "text = the words quoted",
    { layout: "quote", text: "Quality first.", author: "A. Martin" },
  ],
};
