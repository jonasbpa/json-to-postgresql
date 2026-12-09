# json-to-postgresql

**Turn JSON files into PostgreSQL tables.** A small Bun command-line tool that detects the columns and types in your JSON, writes the SQL for you, and can run it on your database.

[![MIT license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![CI](https://github.com/jonasbpa/json-to-postgresql/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/jonasbpa/json-to-postgresql/actions/workflows/ci.yml?query=branch%3Amaster)

[Quick start](#quick-start) · [Options](#options) · [Known limits](#known-limits) · [Contribute](CONTRIBUTING.md)

Use it when you have an export, such as a collection from a document database, and want it in a table without writing the `CREATE TABLE` and `INSERT` statements by hand. Each file becomes one table. You can review the generated SQL before anything touches a database.

## Quick start

Install [Git](https://git-scm.com/downloads) and [Bun](https://bun.sh/docs/installation), then get the project:

```sh
git clone https://github.com/jonasbpa/json-to-postgresql.git
cd json-to-postgresql
bun install
```

### 1. Generate the SQL

```sh
bun start examples/users.json
```

[`examples/users.json`](examples/users.json) has two made-up users. The command writes two files and does not need a database:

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

### 2. Run it on a database

Pass a connection string with `-c` to run the queries as well as save them. To try it with a disposable PostgreSQL in [Docker](https://docs.docker.com/get-started/get-docker/):

```sh
docker run --rm -d --name json-demo -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:5499:5432 postgres:18-alpine
```

Wait a few seconds for it to start, then import the file and look at the table:

```sh
bun start -c postgresql://postgres:postgres@127.0.0.1:5499/postgres examples/users.json
docker exec json-demo psql -U postgres -c "TABLE users"
```

Remove the demo database with `docker stop json-demo`.

### 3. Import your own files

Put your files in `collections/`, which Git ignores, and name each one after the table you want. Read the [known limits](#known-limits) first.

```sh
bun start collections/orders.json       # one file
bun start collections/                  # every .json file in a directory
bun start "collections/orders_*.json"   # a glob
```

Paths are relative to the project directory. Absolute paths do not work.

## Options

```sh
bun start [options] <files, directories or globs...>
```

| Option | What it does | Default |
| --- | --- | --- |
| `-a`, `--action <action>` | What to generate. See [actions](#actions). | `createAndInsert` |
| `-c`, `--connection <url>` | Runs the queries on this database: `postgresql://username:password@host:port/database` | Only saves the SQL |
| `-p`, `--primary <column>` | Primary key of the new table, and the column used to find rows that already exist | `id` |
| `-r`, `--replace` | Updates rows that already exist. Without it, they are left as they are. | Off |
| `-i`, `--ignore <columns>` | Columns to leave out, separated by commas: `-i password,notes` | None |

### Actions

| Action | Result |
| --- | --- |
| `create` | Creates the table if it does not exist. |
| `insert` | Inserts the rows. With `-c`, skips JSON columns that the table does not have. |
| `alter` | Changes the columns to the detected types. With `-c`, also adds the missing columns, and leaves number columns that are already wider. It never removes a column. |
| `createAndInsert` | `create`, then inserts every detected column. |
| `alterAndInsert` | `alter`, then inserts every detected column. |

Action names are case-sensitive. An unknown action does nothing and still prints `Success!`.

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

Run the files whole, and make `psql` stop at the first error:

```sh
psql -v ON_ERROR_STOP=1 -d "$DATABASE_URL" -f queries/create/users.sql -f queries/insert/users_1.sql
```

**Keep `ON_ERROR_STOP=1`, above all when you run create and insert in one transaction.** Each file starts with a line that sets the encoding to UTF-8, and the quoting depends on it. That line has no effect after an error in the same transaction, and a hostile file can cause such an error. Without `ON_ERROR_STOP=1`, `psql` keeps reading. If its own encoding is not UTF-8, it could then run parts of the file as SQL or as commands on your computer.

Do not pass the content of a file to `psql -c`. The encoding line comes too late there, and text can be stored wrongly.

## Known limits

File names, JSON keys and values are quoted in the SQL, so they are stored as data and not run. When you run the saved files yourself, this depends on [how you run them](#running-the-saved-files). A file still decides which table and columns are created or changed, and `-r` overwrites rows. Generate the SQL without `-c` and review it when you are not sure about a file.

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

## Planned

- Detection of table constraints, and more of the table structure, when not creating the table
- Interactive config for confirming or changing types after JSON auto-detection
- More flags (dynamic indexing, specifying types, etc.)
- npm package and npx/bunx usage
- GUI (maybe?)

## Community and contributing

- [Report a bug, ask a question or suggest an idea](https://github.com/jonasbpa/json-to-postgresql/issues/new/choose).
- Start with the [contributor guide](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md).
- See what changed in the [changelog](CHANGELOG.md).

Report vulnerabilities through the [private reporting process](SECURITY.md). json-to-postgresql is licensed under the [MIT License](LICENSE).
