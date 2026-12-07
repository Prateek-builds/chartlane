# Tableau's public test files (fetched, not stored here)

Some importer tests also run on real files written by Tableau Desktop 8.x to 10.x. They are Tableau's own test assets
from https://github.com/tableau/document-api-python (`test/assets/`, MIT licence). This repository does not
redistribute them; download them with

    python3 tools/fetch_real_samples.py

The script checks each file against a pinned SHA-256. Without the files, the tests that need them are skipped.
The files are only parsed, never executed.

| File | Used for |
|---|---|
| filtering.twb | filters, labels |
| shapes_test.twb | shapes, sets, conditional sets, connections |
| datasource_test.twb | data source fields |
| multiple_connections.twb | federated connections |
| ephemeral_field.twb | ephemeral fields |
| unicode.tds | non-ASCII names |
| TABLEAU_10_TWBX.twbx | packaged workbooks |
| Cache.twbx | packaged workbooks with an extract |
