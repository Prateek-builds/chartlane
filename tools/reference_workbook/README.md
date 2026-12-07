# Reference workbook: Tableau's own answers for every function

Purpose: ChartLane should return what Tableau returns for the same formula. Tableau's public function reference is
only the start; this tool makes Tableau itself the referee. It builds a synthetic workbook with one calculated field per
function and edge case. Someone with a Tableau licence opens or publishes it, exports each sheet's data as CSV, and the
comparer diffs those CSVs against ChartLane's results. All data in the workbook is synthetic.

## 1. Generate (from the repo root; needs the backend virtualenv `backend/.venv`, which has duckdb)
```
backend/.venv/bin/python -m tools.reference_workbook.generate --out /tmp/chartlane_reference
```
Writes `chartlane_reference.twbx` (workbook plus the synthetic CSV inside), `chartlane_reference.twb`, `ref_facts.csv`,
`manifest.json` (sheet to case) and `calcs.csv` (every calculated field as text: use it if the workbook does not open and
the fields have to be entered by hand).

## 2. Open in Tableau and export
1. Open `chartlane_reference.twbx` in Tableau Desktop (or publish it to a Tableau Server or Tableau Cloud site you are allowed
   to use). Check a few sheets show values, not errors. The file was generated without a copy of Tableau, so if a sheet
   shows an error, fix that field and open an issue naming it; `calcs.csv` has the formulas.
2. Export each sheet's data to `<sheet name>.csv` (View Data, Summary, Export; or the REST call
   `GET /api/3.25/sites/{site}/views/{view-id}/data`). One CSV per sheet, named exactly as in `manifest.json` (`"csv"`).
3. Put the CSVs in one folder.

## 3. Compare
```
backend/.venv/bin/python -m tools.reference_workbook.compare --tableau /path/to/csvs --manifest /tmp/chartlane_reference/manifest.json --report report.md
```
The report lists every difference with ChartLane's value and Tableau's value. Cases marked `confirm` in
`backend/tests/parity/cases_*.py` are expectations taken from a reading of Tableau's documentation that nobody has
verified; a difference there means the case table is wrong: correct the case from Tableau's value. A difference on any
other case is a ChartLane bug and becomes a new test case.

## Dry run without Tableau
```
backend/.venv/bin/python -m tools.reference_workbook.simulate --manifest /tmp/chartlane_reference/manifest.json --out /tmp/fake_tableau
backend/.venv/bin/python -m tools.reference_workbook.compare --tableau /tmp/fake_tableau --manifest /tmp/chartlane_reference/manifest.json --report /tmp/r.md
```
`simulate` writes CSVs from ChartLane's own results with Tableau-like formatting (Null, thousands separators, M/D/YYYY
dates), so the round trip proves the tooling.

## Cases that stay out of the workbook
User functions (the viewer is unknown to Tableau Desktop), RAWSQL_* (pass-through to a database; a CSV source cannot run
them) and formulas that must be rejected. They are covered by ChartLane-only tests.
