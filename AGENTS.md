# AGENTS.md

This file provides guidance to coding agents when working with code in this repository.

json-to-postgresql is a Bun command-line tool that turns JSON files into PostgreSQL `CREATE`, `ALTER` and `INSERT` queries, and can run them. Usage and known limits: `README.md`. Contribution rules: `CONTRIBUTING.md`.

## Commands

Bun only (CI version in `.bun-version`). `bun.lock` is the only lockfile.

```sh
bun install
bun start examples/users.json                 # write SQL to queries/, no database
bun start -c "$DATABASE_URL" examples/users.json   # also run it
bun run lint                                  # ESLint + Prettier on src/ and test/
bun run typecheck
bun test                                      # PostgreSQL tests need TEST_DATABASE_URL, some also psql
```

Run `bun test` directly, not through a package script: scripts pick the older Bun in `node_modules`, where the PostgreSQL tests hang. CI (`.github/workflows/ci.yml`) runs lint, typecheck, the tests and an import of `examples/users.json` into PostgreSQL 18. `bun run build` compiles to `dist/`, but that output does not run: the `@src/*` path alias is not rewritten. Run the TypeScript source.

## Architecture

- `src/index.ts`: parses the flags with Commander and builds an `ImportConfig`.
- `src/services/ImportService.ts`: finds the files, detects columns from every row, builds the SQL, writes it to `queries/{create,alter,insert}/` and runs it when there is a connection.
- `src/services/DatabaseService.ts`: `pg` pool, runs queries and reads the column names and types of the table that the `search_path` gives.
- `src/services/sql.ts`: quotes names and values. Every name and value in a query goes through it.
- `src/types/Column.ts`: a detected column and its SQL fragments.
- `src/types/ImportConfig.ts`: the options and what each one does.
- `test/sql.test.ts`: generated SQL and type detection, no database. `test/postgres.test.ts`: imports into a real one.

## Things to know

- Input paths are resolved from the repository root, not from the current directory.
- The table name is the file name without `.json`, with A-Z in lower case.
- SQL is built as text, not with query parameters, because the saved files hold the same queries that run. Use `quoteIdentifier` and `quoteLiteral` for anything that comes from a file or an option. Treat any change here as security-sensitive.
- Falsy values (`null`, `false`, `0`, `""`) decide the type of a column only when it has no other value. A column with only `null` is `TEXT`.
- Every saved file starts with `FILE_HEADER`, which declares UTF-8. The quoting is not safe in `psql` without it. Save queries only through `saveAndRun`.
- Decimals are written as quoted literals on purpose: PostgreSQL rounds an unquoted one to fit an `INTEGER` column.
- Inserts run in chunks of 10,000 rows, each in its own file and query.
- Use synthetic data and a disposable database. Never commit files from `collections/` or `queries/`.
