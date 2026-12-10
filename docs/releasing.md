# Publishing json-to-postgresql

[Release Please](https://github.com/googleapis/release-please) prepares every version after 4.0.0. A maintainer publishes 4.0.0 by hand first, because npm needs an existing package to set up trusted publishing.

Finish these steps in order:

1. [Publish 4.0.0](#first-release-on-windows) to npm, then push its tag and publish its GitHub release.
2. Do the [one-time setup](#one-time-setup).
3. Merge the first [release pull request](#later-releases).

Until `v4.0.0` exists, Release Please takes 4.0.0 from `.release-please-manifest.json` and reads only the commits after `bootstrap-sha` in `release-please-config.json`. It never creates `v4.0.0`. It can already open a pull request for the next version, so leave that one open until steps 1 and 2 are done. If it is merged too early, its tag and GitHub release are created, but the npm job fails because the package does not exist. Finish steps 1 and 2, then [retry it](#retry-a-failed-publish).

## First release on Windows

Use a personal [npm account with a verified email](https://docs.npmjs.com/creating-a-new-npm-user-account/) and enable [two-factor authentication](https://docs.npmjs.com/configuring-two-factor-authentication/). Install Node.js 24 with npm and the Bun version from `.bun-version`.

In PowerShell, use a clean clone. Replace `$ReleaseCommit` with the exact commit on `master` that contains the finished 4.0.0 release.

```powershell
function Invoke-Checked {
    $Command, $Arguments = $args
    & $Command @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Command exited $LASTEXITCODE" }
}

Invoke-Checked git fetch origin master
$ReleaseCommit = '<full release commit SHA on origin/master>'
Invoke-Checked git merge-base --is-ancestor $ReleaseCommit origin/master
Invoke-Checked git switch --detach $ReleaseCommit
if (git status --porcelain) { throw "Use a clean checkout." }
$Version = (Get-Content -Raw package.json | ConvertFrom-Json).version
if ($Version -ne '4.0.0') { throw "Expected package version 4.0.0, found $Version." }
Invoke-Checked bun install --frozen-lockfile
Invoke-Checked bun run lint
Invoke-Checked bun run typecheck
Invoke-Checked bun run build
Invoke-Checked bun test ./test/

$PackDir = Join-Path ([System.IO.Path]::GetTempPath()) ("jtp-release-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $PackDir | Out-Null
Invoke-Checked bun pm pack --ignore-scripts --destination $PackDir
$Tarball = Join-Path $PackDir "json-to-postgresql-$Version.tgz"
Push-Location $PackDir
try {
    Invoke-Checked tar.exe -tf (Split-Path -Leaf $Tarball)
    Invoke-Checked bunx --package $Tarball json-to-postgresql --help
} finally {
    Pop-Location
}
```

Confirm the archive has `package.json`, `README.md`, `LICENSE` and runtime files under `src/`, including the Bun launcher. Without `TEST_DATABASE_URL`, local tests skip PostgreSQL. The saved-file tests also need `psql` on `PATH`. Check that Linux and Windows CI passed for the release commit.

Sign in through the browser, confirm the account, and publish the checked tarball. Complete npm's 2FA prompt. [npm login](https://docs.npmjs.com/cli/commands/npm-login/), [Public packages](https://docs.npmjs.com/creating-and-publishing-unscoped-public-packages/), [npm publish](https://docs.npmjs.com/cli/commands/npm-publish/)

```powershell
$Registry = 'https://registry.npmjs.org/'
Invoke-Checked npm.cmd login --auth-type=web --registry $Registry
Invoke-Checked npm.cmd whoami --registry $Registry
Invoke-Checked npm.cmd publish $Tarball --access public --ignore-scripts --registry $Registry
Invoke-Checked npm.cmd view json-to-postgresql@4.0.0 version --registry $Registry
Invoke-Checked bunx json-to-postgresql@4.0.0 --help
```

Then tag the release commit and publish a GitHub release for `v4.0.0`. The workflow verifies this tag and skips its npm publishing job.

```powershell
Invoke-Checked git tag -a v4.0.0 $ReleaseCommit -m "Release 4.0.0"
Invoke-Checked git push origin refs/tags/v4.0.0
```

Publish the GitHub release too, not only the tag. Mark it as a normal release, not a draft or prerelease.

## One-time setup

1. In the repository's Settings → Actions → General, enable **Allow GitHub Actions to create and approve pull requests**. Release Please uses `GITHUB_TOKEN` and cannot open its pull request without it. Keep the default workflow permissions read-only. [GitHub Actions settings](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository)
2. Create environment `npm-release` and add a required reviewer if you want approval before publishing. If you restrict deployments by ref, allow the branch `master`, where merging a release pull request runs, and tags matching `v*` for releases published by hand. If you prevent self-review, make sure another eligible reviewer is available. [GitHub environments](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments)
3. When the next release is ready, open the package's Settings on npmjs.com and add a trusted publisher with the values below. The first successful trusted publish must happen within two days of creating the connection. [npm trusted publishers](https://docs.npmjs.com/trusted-publishers/)

| Field | Value |
| --- | --- |
| CI/CD provider | GitHub Actions |
| Organization or user | `jonasbpa` |
| Repository | `json-to-postgresql` |
| Workflow filename | `release.yml` |
| Environment name | `npm-release` |
| Allowed actions | Enable `npm publish`. Leave `npm dist-tag` disabled. npm always allows staging. |

Enter `release.yml`, not `publish.yml`. The publish command is in `publish.yml`, but npm checks the workflow that calls it. Both files need `id-token: write`. [npm troubleshooting](https://docs.npmjs.com/trusted-publishers/#troubleshooting)

4. After the first trusted release succeeds, select **Require two-factor authentication and disallow tokens** in npm publishing access. [npm publishing access](https://docs.npmjs.com/trusted-publishers/#recommended-restrict-token-access-when-using-trusted-publishers)

## Later releases

1. Merge changes into `master` with [Conventional Commits](https://www.conventionalcommits.org/). `fix`, `perf`, `revert` and `deps` raise the patch version, `feat` the minor and a breaking change the major. Release Please opens or updates the pull request `chore: release <version>`, which changes `package.json`, `CHANGELOG.md` and the manifest. Other types do not open one.
2. Start CI on that pull request with **Approve workflows to run**. GitHub holds the checks of pull requests made with `GITHUB_TOKEN` until someone with write access approves them, and `master` requires them. [GITHUB_TOKEN](https://docs.github.com/en/actions/concepts/security/github_token)
3. Merge it. `release.yml` creates the tag `v<version>` and the GitHub release, then calls `publish.yml`, because a release created with `GITHUB_TOKEN` does not start other workflows. Approve the `npm-release` deployment if the environment has a reviewer.

`publish.yml` checks out the release tag, not the latest `master`. It checks that the tag matches the package version and has a published GitHub release, and runs Linux and Windows CI on that commit. A GitHub-hosted runner with Node.js 24 then publishes with OIDC, so no npm token is stored. npm requires Node.js 22.14+ and npm 11.5.1+ for trusted publishing and attaches provenance for this public package and repository. Stable releases use `latest` and prereleases use `next`. [Trusted publishing and provenance](https://docs.npmjs.com/trusted-publishers/#automatic-provenance-generation)

A GitHub release published by hand also starts `release.yml`. Runs for the same tag wait for each other, and versions that are already on npm are skipped.

## Retry a failed publish

Open the failed run of the Release workflow and select **Re-run failed jobs**. Do not re-run all jobs: the release already exists, so Release Please reports nothing new and the npm job is skipped.

If the npm job never started or the run can no longer be re-run, turn the GitHub release into a draft and publish it again from your own account. That starts `release.yml` for the same tag.

```sh
gh release edit v4.0.1 --repo jonasbpa/json-to-postgresql --draft
gh release edit v4.0.1 --repo jonasbpa/json-to-postgresql --draft=false
```

Do not retry a version older than the current `latest`, because it would move `latest` back.

## Recover from a bad release

Publish a corrected version, point `latest` at a known-good published version, and deprecate the bad version. For a bad first release, publish the fix before moving `latest`. A deprecated version remains installable with a warning. Use a signed-in maintainer session and complete any 2FA prompts. [npm dist-tags](https://docs.npmjs.com/cli/commands/npm-dist-tag/), [npm deprecation](https://docs.npmjs.com/deprecating-and-undeprecating-packages-or-package-versions/)

```powershell
$BadVersion = '4.0.0'
$GoodVersion = '4.0.1' # Replace with a published, verified version.
npm.cmd dist-tag add "json-to-postgresql@$GoodVersion" latest --registry https://registry.npmjs.org/
npm.cmd deprecate "json-to-postgresql@$BadVersion" "Use $GoodVersion or later." --registry https://registry.npmjs.org/
```

For emergency removal, `npm.cmd unpublish json-to-postgresql@4.0.0 --registry https://registry.npmjs.org/` removes that version if npm policy allows it. A newly created package qualifies within 72 hours if no public packages depend on it. After 72 hours, npm also requires fewer than 300 downloads in the last week and a single owner or maintainer. Removing the last version removes the package entirely and can require `--force`. Full removal blocks publishing under that name for 24 hours. An unpublished version number cannot be reused. [npm unpublish policy](https://docs.npmjs.com/policies/unpublish/), [npm unpublish command](https://docs.npmjs.com/cli/commands/npm-unpublish/)
