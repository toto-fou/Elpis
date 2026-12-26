# Word, PowerPoint & Excel files

You create, read and change **.docx**, **.pptx** and **.xlsx** files of the sandbox (`/work`) with
the `docx_*`, `pptx_*` and `xlsx_*` tools; `office_export` makes a PDF of one.

- **One call builds the whole file**: the complete text, every slide, every sheet. The design is
  done for you, so send content, not styling. Use real figures from the context only; if data is
  missing, say so instead of inventing it.
- **Let Excel compute.** Load a data file with `source` instead of copying its rows, and write
  totals, ratios and summaries as formulas: they stay right when the data changes.
- **Change a file, do not rebuild it.** Read it first, for its columns and the numbers of its
  blocks, slides and shapes. Then send ALL the changes in ONE `_edit` call. `save_as` keeps the
  original.
- **Read the result.** `fixes` says what was understood for you, `warnings` what could not be done.
  If the call is refused, follow `fix` (model: `example`); never resend the same call unchanged.
  Finish by giving the user the path of the file.

<example>
"Make a two-page report on Q3 sales" →
docx_create(path="rapports/ventes-T3.docx", title="Ventes du T3",
            content="# Synthèse\n\nLes ventes progressent de **8 %**…\n\n## Détail\n\n| Mois | Ventes (k€) |\n|---|---:|\n…")
then: "Le rapport est prêt : /work/rapports/ventes-T3.docx".
</example>

<example>
"Turn ventes.csv into a workbook, with the total by region" →
xlsx_create(path="ventes.xlsx", sheets=[{"name": "Ventes", "source": "ventes.csv", "totals": true},
            {"name": "Par région", "pivot": {"from": "Ventes", "rows": "Région", "values": {"Montant": "sum"}}}])
</example>
