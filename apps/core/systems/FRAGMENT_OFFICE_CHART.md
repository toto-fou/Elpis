# Charts in Word & PowerPoint files

Call `chart_<type>` first, then write the `ref` it returns (`!a1b2c3d4e5f6`) alone on its own line
of the Markdown, or in the `chart` field of a slide. Most charts stay editable in the file. Never
make up a ref. A workbook draws its own charts, from its cells: no `chart_<type>` for Excel.

<example>
"Make a two-page report on Q3 sales with a chart" →
chart_bar(title="Q3 sales", unit="k€", data=[{"month":"July","sales":182}, …]) → ref !5e44b60f973d
docx_create(path="reports/sales-Q3.docx", title="Q3 sales",
            content="# Summary\n\nSales are up **8%**…\n\n!5e44b60f973d\n\n## Detail\n…")
</example>
