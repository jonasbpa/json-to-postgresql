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
```

ESLint also checks the Prettier formatting in `src/`. Run `bun run lint --fix` to fix it.

There is no automated test suite yet. Run your change against a disposable PostgreSQL, as in the [quick start](README.md#quick-start), and describe what you imported in the pull request. CI runs the same checks and imports `examples/users.json` into PostgreSQL 18.

Your own files in `collections/*.json` and the generated `queries/**/*.sql` are ignored by Git.

## Pull requests

- Open the pull request against `master`.
- Keep commits atomic and use [Conventional Commits](https://www.conventionalcommits.org/).
- Add a line under **Unreleased** in [CHANGELOG.md](CHANGELOG.md) when users will notice the change.
- Update the README when a flag, a detected type or a limit changes.
- Use synthetic data in examples and reproduction steps.

Contributions are licensed under the [MIT License](LICENSE). Report vulnerabilities through the [private reporting process](SECURITY.md).
