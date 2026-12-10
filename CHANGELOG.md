# Changelog

Versions follow `package.json`. Entries through 3.0.1 were written from the commit history. Release Please writes the entries after 4.0.0.

## 4.0.0 (2026-12-09)

**Added**

- Run `bunx json-to-postgresql` from any folder once the package is published. Bun is required.
- Use `-o <file>` for one script or `-d <folder>` for separate query files. Stdout and `-o` wrap all statements in one transaction.

**Security**

- File names and JSON keys can no longer run as SQL. Every name and value is quoted, in the saved files and in the queries that run.
- SQL escapes non-ASCII characters in names and values. Quoting stays safe even if the UTF-8 setting at the top of a script rolls back. Regenerate earlier SQL exports before running them.

**Changed behavior**

- **Breaking:** SQL now goes to stdout by default. With `-c`, the CLI runs the import without printing or saving SQL. Add `-d queries` to keep the previous file layout, with or without `-c`. Messages now go to stderr.
- Use a UTF-8 database when migrating imports with non-ASCII data from `SQL_ASCII` databases, which cannot decode the new Unicode escapes.
- New Unix export files are readable only by their owner. Replacing an export preserves its permission bits and makes the exporting user the owner.
- Input and output paths use the current working directory. Run `bun start` at the clone root to keep using the clone's `examples/` and `collections/` paths.
- Number columns are `INTEGER`, `BIGINT` or `NUMERIC`, depending on their values. They were always `INTEGER`, which rounded decimals.
- Columns that only have `null`, `false`, `0` or empty text are no longer left out. With only `null`, the type is `TEXT`. With `-r`, these values now replace the ones in the table. Use `-i` to leave a column out.
- **Tables created by an earlier version** may have `INTEGER` columns for decimals, or miss the columns above. Importing into them now stops with an error instead of losing data. Only `-a insert` still skips the missing columns, and says so. Run the import once with `-a alterAndInsert` and a connection to update the table, and add `-r` to correct the rows that are already there.
- Table names are quoted. Mixed-case file names still give lower-case tables (`Users.json` is `users`), and dashes, spaces and reserved words now work. **A dot is now part of the name:** `sales.orders.json` creates the table `"sales.orders"`, not `orders` in the schema `sales`.
- Whole numbers that JavaScript cannot read exactly stop the import. They could be changed without an error when the column was not an `INTEGER`.
- `alter` with a connection no longer changes a number column to a narrower type, which rounded the decimals in the table.
- `insert` and `alter` look up the table through the `search_path` of the connection. They only looked in the `public` schema.

**Fixed**

- Absolute paths work for files, directories and globs.
- Unknown actions exit with an error before importing any files.
- Blank input paths and blank `-c`, `-o`, `-d`, `-p` and `-i` values fail before SQL is printed or run. Explicit non-JSON inputs and patterns that match no JSON files also fail.
- SQL exports refuse to overwrite inputs, existing `.json`, `.json5` and `.map` files, or destinations that are not regular files. On Windows, protection covers short-name aliases of protected files and rejects output names ending in a dot or space. Batch mode rejects duplicate base names before writing any output.
- With `-d`, a smaller import removes unused insert chunks from the previous import. Only unchanged files with the tool's verification marker for that input file name are removed.
- Double quotes in text are kept. They became single quotes.
- Line breaks and other control characters are written as escapes, so editors and Windows tools cannot change them in a saved file.
- A missing key is stored as `NULL` instead of stopping the import.
- `insert` and `alter` find the table of a file with upper-case letters in its name.
- The command ends right after `Success!`, instead of about 10 seconds later.

**Other changes**

- `insert` with a connection skips JSON columns that the table does not have.
- `alter` and `alterAndInsert` with a connection add JSON columns that the table does not have.
- Inserts use one statement per 10,000 rows. With `-d queries`, each statement has a separate file, such as `queries/insert/users_1.sql`.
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
