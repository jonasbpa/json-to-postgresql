# Contributing to json-to-postgresql

Everyone taking part in the project follows the [Code of Conduct](CODE_OF_CONDUCT.md). Use [Issues](https://github.com/jonasbpa/json-to-postgresql/issues) for bugs, questions and ideas. For a larger change, open an issue before you write the code.

## Local setup

Use [Bun](https://bun.sh/docs/installation). CI uses the version in `.bun-version`.

```sh
git clone https://github.com/jonasbpa/json-to-postgresql.git
cd json-to-postgresql
bun install
```

`bun.lock` is the only lockfile. Change dependencies with `bun add` or `bun update`, and leave out any lockfile from npm or Yarn.

## Checks

```sh
bun run lint
bun run typecheck
bun test ./test/
```

ESLint also checks the Prettier formatting in `src/` and `test/`. Run `bun run lint --fix` to fix it.

The suite skips the PostgreSQL tests unless `TEST_DATABASE_URL` is set. Point it at a disposable server, such as the one in the [quick start](README.md#2-run-it-on-a-database). The integration suite creates and drops its own database, and the packed CLI test creates and drops its own table. The tests of the saved files also need `psql` on your `PATH`, and are skipped without it.

```sh
TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5499/postgres bun test ./test/
```

Use the Bun version in `.bun-version` for the tests. The PostgreSQL tests hang on Bun 1.2.4. The package tests require `tar` and `node` to inspect the tarball and check the Node startup error. Run `bun test test/package.test.ts` to verify the packed CLI on its own.

Add a test when you change the generated SQL or the type detection. CI runs the same checks on PostgreSQL 18 and imports `examples/users.json`. It tests the CLI from the packed tarball on Linux and Windows.

Your own files in `collections/*.json` and the generated `queries/**/*.sql` are ignored by Git.

## Pull requests

- Open the pull request against `master`.
- Keep commits atomic and use [Conventional Commits](https://www.conventionalcommits.org/). Release Please uses them to choose the next version and write [CHANGELOG.md](CHANGELOG.md), so do not edit either by hand.
- Use `feat`, `fix`, `perf`, `revert` or `deps` when users will notice the change, and `!` when it breaks their usage. Other types do not start a release.
- Update the README when a flag, a detected type or a limit changes.
- Use synthetic data in examples and reproduction steps.

Contributions are licensed under the [MIT License](LICENSE). Report vulnerabilities through the [private reporting process](SECURITY.md).
