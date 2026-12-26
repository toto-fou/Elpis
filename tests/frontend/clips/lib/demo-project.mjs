// SPDX-License-Identifier: MIT
/** tests/frontend/clips/lib/demo-project.mjs — project of the editor and terminal clips, in each language: a small Python billing service with its tests, a web page and the repositories of its forge */

const STYLE = `body { font-family: system-ui, sans-serif; margin: 2rem; color: #1f2933; }
h1 { font-size: 1.5rem; }
table { border-collapse: collapse; width: 100%; }
th, td { text-align: left; padding: 0.5rem 0.75rem; border-bottom: 1px solid #d9e2ec; }
th { background: #f0f4f8; }
.total { margin-top: 1rem; font-weight: 600; }
`;

const FR = {
  repo: "facturation",
  host: "forge.atelier.lan",
  owner: "compta",
  description: "Calcul et export des factures",
  otherRepos: [
    ["rapports-mensuels", "Rapports de clôture"],
    ["outils-internes", "Scripts partagés"],
  ],
  emptySandbox: { "notes.md": "# Notes\n\n- Reprendre le dépôt de facturation\n" },
  /** Module the clips edit: its path, a text it shows, the line the edition follows and what is typed under it. */
  main: "src/calcul.py",
  mainText: "TAUX_TVA",
  constant: "TAUX_TVA = Decimal",
  added: 'TAUX_REDUIT = Decimal("0.055")',
  /** Function the AI explains, its last line, and the explanation. */
  explained: "def montant_tva",
  explainedEnd: "return (total_ht(facture) * taux)",
  explanation: "Calcule la TVA due sur le total hors taxes de la facture,\narrondie au centime.",
  /** Test file found by the quick open, and a text it shows. */
  test: "tests/test_calcul.py",
  testText: "facture_exemple",
  pageTitle: "Factures de novembre",
  readmeText: "Facturation",
  commitMessage: "Ajoute la remise et l’export CSV",
  discountName: "appliquer_remise",
  discount: `def appliquer_remise(montant: Decimal, pourcentage: Decimal) -> Decimal:
    """Montant après remise, arrondi au centime."""
    reste = Decimal("100") - pourcentage
    return (montant * reste / Decimal("100")).quantize(Decimal("0.01"))


`,
  exportModule: `"""Export des factures au format CSV."""
import csv
from pathlib import Path

from .calcul import total_ht, total_ttc
from .modeles import Facture

COLONNES = ["numero", "client", "emise_le", "total_ht", "total_ttc"]


def exporter(factures: list[Facture], destination: Path) -> int:
    """Écrit une ligne par facture et rend le nombre de lignes écrites."""
    with destination.open("w", newline="", encoding="utf-8") as sortie:
        ecrivain = csv.writer(sortie, delimiter=";")
        ecrivain.writerow(COLONNES)
        for f in factures:
            ecrivain.writerow([f.numero, f.client, f.emise_le, total_ht(f), total_ttc(f)])
    return len(factures)
`,
  files: {
    "README.md": `# Facturation

Service de calcul et d'export des factures de l'atelier.

## Installation

\`\`\`bash
pip install -e .
pytest -q
\`\`\`

## Modules

| Module | Rôle |
|---|---|
| \`src/calcul.py\` | Totaux HT, TVA et TTC |
| \`src/modeles.py\` | Factures et lignes |
| \`src/export.py\` | Export CSV pour la comptabilité |

## Règles de calcul

- La TVA est à **20 %** par défaut.
- Les montants sont arrondis au centime.
`,
    "pyproject.toml": `[project]
name = "facturation"
version = "1.4.0"
description = "Calcul et export des factures"
requires-python = ">=3.11"

[tool.pytest.ini_options]
testpaths = ["tests"]
`,
    "src/calcul.py": `"""Calcul des montants d'une facture."""
from decimal import Decimal

from .modeles import Facture

TAUX_TVA = Decimal("0.20")


def total_ht(facture: Facture) -> Decimal:
    """Somme hors taxes des lignes de la facture."""
    lignes = (l.quantite * l.prix_unitaire for l in facture.lignes)
    return sum(lignes, Decimal("0"))


def montant_tva(facture: Facture, taux: Decimal = TAUX_TVA) -> Decimal:
    return (total_ht(facture) * taux).quantize(Decimal("0.01"))


def total_ttc(facture: Facture, taux: Decimal = TAUX_TVA) -> Decimal:
    return total_ht(facture) + montant_tva(facture, taux)
`,
    "src/modeles.py": `"""Modèles de données de la facturation."""
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal


@dataclass
class Ligne:
    libelle: str
    quantite: Decimal
    prix_unitaire: Decimal


@dataclass
class Facture:
    numero: str
    client: str
    emise_le: date
    lignes: list[Ligne] = field(default_factory=list)
`,
    "tests/test_calcul.py": `from datetime import date
from decimal import Decimal

from src.calcul import montant_tva, total_ht, total_ttc
from src.modeles import Facture, Ligne


def facture_exemple() -> Facture:
    lignes = [
        Ligne("Audit comptable", Decimal("2"), Decimal("450.00")),
        Ligne("Formation", Decimal("1"), Decimal("300.00")),
    ]
    return Facture("F-2026-041", "Atelier Dumont", date(2026, 11, 3), lignes)


def test_total_ht():
    assert total_ht(facture_exemple()) == Decimal("1200.00")


def test_montant_tva():
    assert montant_tva(facture_exemple()) == Decimal("240.00")


def test_total_ttc():
    assert total_ttc(facture_exemple()) == Decimal("1440.00")
`,
    "web/index.html": `<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8">
  <title>Factures de novembre</title>
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <h1>Factures de novembre</h1>
  <table>
    <tr><th>Numéro</th><th>Client</th><th>Total TTC</th></tr>
    <tr><td>F-2026-041</td><td>Atelier Dumont</td><td>1 440,00 €</td></tr>
    <tr><td>F-2026-042</td><td>Librairie du Port</td><td>864,00 €</td></tr>
    <tr><td>F-2026-043</td><td>Cabinet Morel</td><td>2 310,00 €</td></tr>
  </table>
  <p class="total">Total du mois : 4 614,00 €</p>
</body>
</html>
`,
    "web/style.css": STYLE,
  },
};

const EN = {
  repo: "billing",
  host: "forge.workshop.lan",
  owner: "accounting",
  description: "Invoice totals and export",
  otherRepos: [
    ["monthly-reports", "Closing reports"],
    ["internal-tools", "Shared scripts"],
  ],
  emptySandbox: { "notes.md": "# Notes\n\n- Get the billing repository back\n" },
  main: "src/totals.py",
  mainText: "VAT_RATE",
  constant: "VAT_RATE = Decimal",
  added: 'REDUCED_RATE = Decimal("0.055")',
  explained: "def vat_amount",
  explainedEnd: "return (net_total(invoice) * rate)",
  explanation: "Computes the VAT due on the net total of the invoice,\nrounded to the cent.",
  test: "tests/test_totals.py",
  testText: "sample_invoice",
  pageTitle: "November invoices",
  readmeText: "Billing",
  commitMessage: "Add the discount and the CSV export",
  discountName: "apply_discount",
  discount: `def apply_discount(amount: Decimal, percent: Decimal) -> Decimal:
    """Amount after the discount, rounded to the cent."""
    rest = Decimal("100") - percent
    return (amount * rest / Decimal("100")).quantize(Decimal("0.01"))


`,
  exportModule: `"""Export of the invoices as CSV."""
import csv
from pathlib import Path

from .models import Invoice
from .totals import gross_total, net_total

COLUMNS = ["number", "client", "issued_on", "net_total", "gross_total"]


def export(invoices: list[Invoice], destination: Path) -> int:
    """Writes one line per invoice and returns how many were written."""
    with destination.open("w", newline="", encoding="utf-8") as output:
        writer = csv.writer(output)
        writer.writerow(COLUMNS)
        for i in invoices:
            writer.writerow([i.number, i.client, i.issued_on, net_total(i), gross_total(i)])
    return len(invoices)
`,
  files: {
    "README.md": `# Billing

Computes and exports the invoices of the workshop.

## Installation

\`\`\`bash
pip install -e .
pytest -q
\`\`\`

## Modules

| Module | Role |
|---|---|
| \`src/totals.py\` | Net total, VAT and gross total |
| \`src/models.py\` | Invoices and their lines |
| \`src/export.py\` | CSV export for accounting |

## Calculation rules

- VAT is **20%** by default.
- Amounts are rounded to the cent.
`,
    "pyproject.toml": `[project]
name = "billing"
version = "1.4.0"
description = "Invoice totals and export"
requires-python = ">=3.11"

[tool.pytest.ini_options]
testpaths = ["tests"]
`,
    "src/models.py": `"""Data models of the billing service."""
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal


@dataclass
class Line:
    label: str
    quantity: Decimal
    unit_price: Decimal


@dataclass
class Invoice:
    number: str
    client: str
    issued_on: date
    lines: list[Line] = field(default_factory=list)
`,
    "src/totals.py": `"""Totals of an invoice."""
from decimal import Decimal

from .models import Invoice

VAT_RATE = Decimal("0.20")


def net_total(invoice: Invoice) -> Decimal:
    """Sum of the invoice lines, before tax."""
    lines = (l.quantity * l.unit_price for l in invoice.lines)
    return sum(lines, Decimal("0"))


def vat_amount(invoice: Invoice, rate: Decimal = VAT_RATE) -> Decimal:
    return (net_total(invoice) * rate).quantize(Decimal("0.01"))


def gross_total(invoice: Invoice, rate: Decimal = VAT_RATE) -> Decimal:
    return net_total(invoice) + vat_amount(invoice, rate)
`,
    "tests/test_totals.py": `from datetime import date
from decimal import Decimal

from src.models import Invoice, Line
from src.totals import gross_total, net_total, vat_amount


def sample_invoice() -> Invoice:
    lines = [
        Line("Accounting audit", Decimal("2"), Decimal("450.00")),
        Line("Training", Decimal("1"), Decimal("300.00")),
    ]
    return Invoice("F-2026-041", "Dumont Workshop", date(2026, 11, 3), lines)


def test_net_total():
    assert net_total(sample_invoice()) == Decimal("1200.00")


def test_vat_amount():
    assert vat_amount(sample_invoice()) == Decimal("240.00")


def test_gross_total():
    assert gross_total(sample_invoice()) == Decimal("1440.00")
`,
    "web/index.html": `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>November invoices</title>
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <h1>November invoices</h1>
  <table>
    <tr><th>Number</th><th>Client</th><th>Gross total</th></tr>
    <tr><td>F-2026-041</td><td>Dumont Workshop</td><td>€1,440.00</td></tr>
    <tr><td>F-2026-042</td><td>Harbor Bookshop</td><td>€864.00</td></tr>
    <tr><td>F-2026-043</td><td>Morel Partners</td><td>€2,310.00</td></tr>
  </table>
  <p class="total">Total of the month: €4,614.00</p>
</body>
</html>
`,
    "web/style.css": STYLE,
  },
};

/** Projects by language, for the `l` of a scene. */
export const PROJECTS = { fr: FR, en: EN };
