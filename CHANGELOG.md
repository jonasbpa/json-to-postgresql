# Changelog

Versions follow `package.json`. They have no Git tags or GitHub releases, so the entries up to 3.0.1 were written from the commit history.

## Unreleased

- `insert` with a connection skips JSON columns that the table does not have.
- `alter` and `alterAndInsert` with a connection add JSON columns that the table does not have.
- Insert queries are saved in one file per 10,000 rows, such as `queries/insert/users_1.sql`.
- The project is licensed under MIT.
- `bun.lock` is the only lockfile. `package-lock.json` was removed.

## 3.0.1 (2025-07-15)

- Directories and globs are now allowed in `filePath` arguments.

## 3.0 (2025-02-26)

- The application runs on Bun instead of Node.js.
- Rows are sent to PostgreSQL 10,000 at a time.
- Text columns use `TEXT` instead of `CHARACTER VARYING`.

## 2.0.0 (2025-02-24)

- The application is a command-line tool. The Express server was removed.
- Flags are parsed with Commander.js.
