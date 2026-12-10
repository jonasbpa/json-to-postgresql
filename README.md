# json-to-postgresql

**Turn JSON files into PostgreSQL tables.** A small Bun command-line tool that detects the columns and types in your JSON, writes the SQL for you, and can run it on your database.

[![MIT license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![CI](https://github.com/jonasbpa/json-to-postgresql/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/jonasbpa/json-to-postgresql/actions/workflows/ci.yml?query=branch%3Amaster)

[Quick start](#quick-start) · [Options](#options) · [Known limits](#known-limits) · [Contribute](CONTRIBUTING.md)

Use it when you have an export, such as a collection from a document database, and want it in a table without writing the `CREATE TABLE` and `INSERT` statements by hand. Each file becomes one table. You can review the generated SQL before anything touches a database.

## Quick start

Install [Bun](https://bun.sh/docs/installation), then run the CLI from GitHub:

```sh
bunx --package 'github:jonasbpa/json-to-postgresql#master' json-to-postgresql data.json
```

Once the package is on npm, use the short form:

```sh
bunx json-to-postgresql data.json
bunx json-to-postgresql data.json | psql -v ON_ERROR_STOP=1 -d "$DATABASE_URL"
bunx json-to-postgresql data.json -c "$DATABASE_URL"
```

By default the CLI writes SQL to stdout and messages to stderr. Pipe the SQL to `psql` or use `-c` to run it directly. Input and output paths can be absolute or relative to your current folder. Use quotes around paths with spaces and globs you want the CLI to expand.

### Run from a clone

Install [Git](https://git-scm.com/downloads) and clone the project.

```sh
git clone https://github.com/jonasbpa/json-to-postgresql.git
cd json-to-postgresql
bun install
```

#### 1. Generate the SQL

```sh
bun start examples/users.json -o users.sql
bun start examples/users.json -d queries
```

[`examples/users.json`](examples/users.json) has two made-up users. `-o` saves one script. `-d queries` writes separate files under `queries/`.

- `queries/create/users.sql` creates the `users` table.
- `queries/insert/users_1.sql` inserts the rows.

To run these files yourself, see [running the saved files](#running-the-saved-files).

The `CREATE TABLE` query contains these columns:

```sql
"id" INTEGER PRIMARY KEY,
"name" TEXT,
"active" BOOLEAN,
"tags" JSONB,
"createdAt" TIMESTAMPTZ
```

#### 2. Run it on a database

Pass a connection string with `-c` to run the queries without printing SQL. Add `-o` or `-d` to save the queries too. To try it with a disposable PostgreSQL in [Docker](https://docs.docker.com/get-started/get-docker/):

```sh
docker run --rm -d --name json-demo -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:5499:5432 postgres:18-alpine
```

Wait a few seconds for it to start, then import the file and look at the table:

```sh
bun start -c postgresql://postgres:postgres@127.0.0.1:5499/postgres examples/users.json
docker exec json-demo psql -v ON_ERROR_STOP=1 -U postgres -c "TABLE users"
```

Remove the demo database with `docker stop json-demo`.

### Import your own files

Name each file after the table you want. In a clone, you can keep your files in `collections/`, which Git ignores. Read the [known limits](#known-limits) first.

```sh
bunx json-to-postgresql collections/orders.json       # one file
bunx json-to-postgresql collections/                  # every .json file in a directory
bunx json-to-postgresql "collections/orders_*.json"   # a glob
```

Use `bun start` in place of `bunx json-to-postgresql` to run these examples from a clone.
To run a clone's CLI from another folder, call `bun /path/to/json-to-postgresql/src/cli.cjs` with your inputs.

## Options

```sh
bunx json-to-postgresql [options] <files, directories or globs...>
```

| Option | What it does | Default |
| --- | --- | --- |
| `-a`, `--action <action>` | What to generate. See [actions](#actions). | `createAndInsert` |
| `-c`, `--connection <url>` | Runs the queries on this database. Add `-o` or `-d` to also save them. | No connection |
| `-o`, `--output <file>` | Replaces the file with one SQL script after the export succeeds. | Off |
| `-d`, `--out-dir <folder>` | Saves individual queries in `create/`, `alter/` and `insert/` under this folder. | Off |
| `-p`, `--primary <column>` | Primary key of the new table, and the column used to find rows that already exist | `id` |
| `-r`, `--replace` | Updates rows that already exist. Without it, they are left as they are. | Off |
| `-i`, `--ignore <columns>` | Columns to leave out, separated by commas: `-i password,notes` | None |

Choose one of `-o` and `-d`. With neither, SQL goes to stdout unless you supplied `-c`.
Omit an option entirely when you do not need it. `-c`, `-o`, `-d`, `-p` and `-i` require non-blank values. Input paths must also be non-blank.

`-o` accepts a new path or an existing regular file. Exports refuse to overwrite inputs or existing `.json`, `.json5` and `.map` files, including Windows short-name aliases. They also reject symbolic links, devices and named pipes as destinations. On Windows, output path components cannot end in a dot or space. In Windows PowerShell 5.1, use `-o` to save SQL because shell redirection writes UTF-16.
On Unix, new SQL files are private to the owner, and replacing a regular export preserves its permission bits.

With `-d`, each input must have a distinct base name, ignoring case, even across folders. Stdout, `-o` and direct imports process same-name inputs in order against the same table, subject to the usual primary-key conflict rules.

### Actions

| Action | Result |
| --- | --- |
| `create` | Creates the table if it does not exist. |
| `insert` | Inserts the rows. With `-c`, skips JSON columns that the table does not have. |
| `alter` | Changes the columns to the detected types. With `-c`, also adds the missing columns, and leaves number columns that are already wider. It never removes a column. |
| `createAndInsert` | `create`, then inserts every detected column. |
| `alterAndInsert` | `alter`, then inserts every detected column. |

Action names are case-sensitive. An unknown action exits with an error before importing any files.

### Detected types

| JSON value | PostgreSQL type |
| --- | --- |
| Whole number | `INTEGER`, or `BIGINT` when a value does not fit (about ±2.1 billion) |
| Number column with any decimals | `NUMERIC` |
| Date and time string, such as `2026-01-15T09:30:00Z` | `TIMESTAMPTZ` |
| Any other string | `TEXT` |
| `true` or `false` | `BOOLEAN` |
| Object or array | `JSONB` |
| Only `null` in the whole column | `TEXT` |

A column that only has `null` gives no hint about its type. It becomes `TEXT` because that type accepts any value you import later. Leave the column out with `-i` if you do not want it.

### Table names

The table is named after the file, with the letters A to Z in lower case: `Users.json` becomes `users`. Other characters stay as they are, so `my-table.json` and `shop.orders.json` need double quotes in your own queries: `SELECT * FROM "my-table"`. A dot does not select a schema. Column names keep their case.

### Running the saved files

Run the files whole, and make `psql` stop at the first error.

```sh
psql -v ON_ERROR_STOP=1 -d "$DATABASE_URL" -f users.sql
psql -v ON_ERROR_STOP=1 -d "$DATABASE_URL" -f queries/create/users.sql -f queries/insert/users_1.sql
```

Stdout and `-o` already put the import in a transaction. Use plain `psql` with `ON_ERROR_STOP=1`. With `psql -1 -f -`, a producer killed during a pipe can leave part of the import behind because `psql` commits its own transaction when the pipe ends. The individual `-d` files can be run separately and have no shared transaction. A failed `-d` export can leave new files alongside files from an earlier export. Run the export again before using the batch.

Direct imports with `-c` execute each statement separately. If one fails, PostgreSQL can keep earlier changes.

Each script starts with `SET client_encoding = 'UTF8';`. This version writes ASCII SQL with PostgreSQL escapes for characters outside ASCII, so file names, keys and values remain data even if the encoding setting rolls back. Regenerate SQL files from earlier versions before running them.

## Known limits

A file still decides which table and columns are created or changed, and `-r` overwrites rows. Generate and review the SQL when you are unsure about a file.

The CLI reads each JSON input in full and keeps the parsed inputs in memory to determine the column types and validate a whole script before exporting. It generates and writes SQL one chunk at a time.

Use a UTF-8 database for Unicode data. PostgreSQL databases using `SQL_ASCII` cannot decode the Unicode escapes used by this CLI for non-ASCII text and names.

Your data needs this shape:

- Each file is an array of objects. A missing key is stored as `NULL`, and with `-r` it also replaces the value in the table.
- Every file you insert has the primary key column (`id`, or the one you set with `-p`).
- A key keeps the same type in every object. Mixed types stop the import, except whole numbers with decimals.
- File names and keys have at most 63 bytes. PostgreSQL shortens longer names, so files that share their first 63 bytes use the same table.

Some values need attention:

- **Whole numbers beyond ±9,007,199,254,740,991 stop the import**, because JavaScript cannot read them exactly. Write them as strings. Inside objects and arrays they are rounded without an error, and numbers too large for JavaScript, such as `1e999`, become `null`.
- **Decimals keep about 15 to 17 significant digits**, the precision of a JavaScript number.
- **Timestamps are rounded to microseconds**, the precision of PostgreSQL.
- **Text with a NUL character (`\u0000`) stops the import**, because PostgreSQL cannot store it.

`alter` does not change an existing column when the file only has `null`, `false`, `0` or empty text for it. PostgreSQL refuses to change a `TEXT` column to another type on its own, even an empty one. Change or drop it yourself first. Without `-c`, `alter` cannot see the current types, so check the file before you run it: changing a column with decimals to `INTEGER` rounds them.

Tables are found and created through the `search_path` of the connection, which is usually the `public` schema.

With `-d`, a successful insert removes unused numbered insert files it can verify it generated for that input file name. Older files without the verification marker and files you edit or rename are kept.

## Planned

- Detection of table constraints, and more of the table structure, when not creating the table
- Interactive config for confirming or changing types after JSON auto-detection
- More flags (dynamic indexing, specifying types, etc.)
- GUI (maybe?)

## Community and contributing

- [Report a bug, ask a question or suggest an idea](https://github.com/jonasbpa/json-to-postgresql/issues/new/choose).
- Start with the [contributor guide](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md).
- See what changed in the [changelog](CHANGELOG.md) or read the [release guide](docs/releasing.md).

Report vulnerabilities through the [private reporting process](SECURITY.md). json-to-postgresql is licensed under the [MIT License](LICENSE).
