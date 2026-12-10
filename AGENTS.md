# AGENTS.md

This file provides guidance to coding agents when working with code in this repository.

json-to-postgresql is a Bun command-line tool that turns JSON files into PostgreSQL `CREATE`, `ALTER` and `INSERT` queries, and can run them. Usage and known limits: `README.md`. Contribution rules: `CONTRIBUTING.md`.

## Commands

Bun only (CI version in `.bun-version`). `bun.lock` is the only lockfile.

```sh
bun install
bun start examples/users.json                    # stream a SQL script to stdout
bun start -c "$DATABASE_URL" examples/users.json  # run the SQL directly
bun run lint                                  # ESLint + Prettier on src/ and test/
bun run typecheck
bun test ./test/                              # PostgreSQL tests need TEST_DATABASE_URL, some also psql
```

CI (`.github/workflows/ci.yml`) runs lint, typecheck, the tests and an import of `examples/users.json` into PostgreSQL 18. Use `bun test test/package.test.ts` for the packed CLI tests. They need `tar` and `node`, and run on Linux and Windows in CI. `bun run build` compiles to `dist/`. The package runs TypeScript source with Bun.

Releases: Release Please (`.github/workflows/release.yml`) sets the version in `package.json` and writes `CHANGELOG.md` from the commit types. Do not edit either by hand. `release.yml` calls `publish.yml`, and npm trusts the name `release.yml`, so do not rename it or publish from another workflow. See `docs/releasing.md`.

## Architecture

- `src/cli.cjs`: executable with a Bun shebang and a startup message for Node users.
- `src/index.ts`: parses the flags with Commander and builds an `ImportConfig`.
- `src/services/ImportService.ts`: resolves inputs, detects columns and generates statements in chunks. `src/services/output.ts` streams a transaction to stdout or writes it atomically to one file. `-d` saves individual statements.
- `src/services/DatabaseService.ts`: `pg` pool, runs queries and reads the column names and types of the table that the `search_path` gives.
- `src/services/sql.ts`: quotes names and values. Every name and value in a query goes through it.
- `src/types/Column.ts`: a detected column and its SQL fragments.
- `src/types/ImportConfig.ts`: the options and what each one does.
- `test/sql.test.ts`: generated SQL and type detection, no database. `test/postgres.test.ts`: imports into a real one.

## Things to know

- Inputs and explicit output paths are resolved from the current working directory. Absolute paths also work.
- The table name is the file name without `.json`, with A-Z in lower case.
- SQL is built as text, not with query parameters, because the saved files hold the same queries that run. Use `quoteIdentifier` and `quoteLiteral` for anything that comes from a file or an option. Treat any change here as security-sensitive.
- Falsy values (`null`, `false`, `0`, `""`) decide the type of a column only when it has no other value. A column with only `null` is `TEXT`.
- Every SQL script starts with `FILE_HEADER`, which declares UTF-8. Escape every non-ASCII character in generated SQL so quoting holds even if the encoding setting rolls back.
- Decimals are written as quoted literals on purpose: PostgreSQL rounds an unquoted one to fit an `INTEGER` column.
- Inserts run in chunks of 10,000 rows, each in its own statement and, with `-d`, its own file.
- Use synthetic data and a disposable database. Never commit files from `collections/` or `queries/`.
