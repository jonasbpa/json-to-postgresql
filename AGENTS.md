# AGENTS.md

This file provides guidance to coding agents when working with code in this repository.

json-to-postgresql is a Bun command-line tool that turns JSON files into PostgreSQL `CREATE`, `ALTER` and `INSERT` queries, and can run them. Usage and known limits: `README.md`. Contribution rules: `CONTRIBUTING.md`.

## Commands

Bun only (CI version in `.bun-version`). `bun.lock` is the only lockfile.

```sh
bun install
bun start examples/users.json                 # write SQL to queries/, no database
bun start -c "$DATABASE_URL" examples/users.json   # also run it
bun run lint                                  # ESLint + Prettier on src/
bun run typecheck
```

There are no automated tests. CI (`.github/workflows/ci.yml`) runs lint, typecheck and an import of `examples/users.json` into PostgreSQL 18. `bun run build` compiles to `dist/`, but that output does not run: the `@src/*` path alias is not rewritten. Run the TypeScript source.

## Architecture

- `src/index.ts`: parses the flags with Commander and builds an `ImportConfig`.
- `src/services/ImportService.ts`: finds the files, detects columns from every row, builds the SQL, writes it to `queries/{create,alter,insert}/` and runs it when there is a connection.
- `src/services/DatabaseService.ts`: `pg` pool, runs queries and reads column names from the `public` schema.
- `src/types/Column.ts`: a detected column and its SQL fragments.
- `src/types/ImportConfig.ts`: the options and what each one does.

## Things to know

- Input paths are resolved from the repository root, not from the current directory.
- The table name is the file name without `.json`.
- SQL is built as text, not with query parameters. Table names are not quoted, and quotes in JSON keys are not escaped. Treat any change here as security-sensitive.
- Type detection skips falsy values (`null`, `false`, `0`, `""`).
- Inserts run in chunks of 10,000 rows, each in its own file and query.
- Use synthetic data and a disposable database. Never commit files from `collections/` or `queries/`.
