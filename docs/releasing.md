# Publishing json-to-postgresql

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

## Later releases

1. In GitHub, create environment `npm-release` and add a required reviewer if you want approval before publishing. If you restrict deployments by ref, allow tags matching `v*`. If you prevent self-review, make sure another eligible reviewer is available. [GitHub environments](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments)
2. Open the package's Settings on npmjs.com and add a trusted publisher with the values below when the next release is ready. The first successful trusted publish must happen within two days of creating the connection. [npm trusted publishers](https://docs.npmjs.com/trusted-publishers/)

| Field | Value |
| --- | --- |
| CI/CD provider | GitHub Actions |
| Organization or user | `jonasbpa` |
| Repository | `json-to-postgresql` |
| Workflow filename | `release.yml` |
| Environment name | `npm-release` |
| Allowed actions | Enable `npm publish`. Leave `npm dist-tag` disabled. npm always allows staging. |

3. Merge the version and changelog update into `master`, tag that commit as `v<version>`, and publish its GitHub release. The workflow validates the tag and runs Linux and Windows CI. A GitHub-hosted runner with Node.js 24 uses OIDC via `id-token: write` in `npm-release`. npm requires Node.js 22.14+ and npm 11.5.1+ for trusted publishing and attaches provenance for this public package and repository. Stable releases use `latest`, prereleases use `next`, and existing versions are skipped. [Trusted publishing and provenance](https://docs.npmjs.com/trusted-publishers/#automatic-provenance-generation)
4. After the first trusted release succeeds, select **Require two-factor authentication and disallow tokens** in npm publishing access. [npm publishing access](https://docs.npmjs.com/trusted-publishers/#recommended-restrict-token-access-when-using-trusted-publishers)

## Recover from a bad release

Publish a corrected version, point `latest` at a known-good published version, and deprecate the bad version. For a bad first release, publish the fix before moving `latest`. A deprecated version remains installable with a warning. Use a signed-in maintainer session and complete any 2FA prompts. [npm dist-tags](https://docs.npmjs.com/cli/commands/npm-dist-tag/), [npm deprecation](https://docs.npmjs.com/deprecating-and-undeprecating-packages-or-package-versions/)

```powershell
$BadVersion = '4.0.0'
$GoodVersion = '4.0.1' # Replace with a published, verified version.
npm.cmd dist-tag add "json-to-postgresql@$GoodVersion" latest --registry https://registry.npmjs.org/
npm.cmd deprecate "json-to-postgresql@$BadVersion" "Use $GoodVersion or later." --registry https://registry.npmjs.org/
```

For emergency removal, `npm.cmd unpublish json-to-postgresql@4.0.0 --registry https://registry.npmjs.org/` removes that version if npm policy allows it. A newly created package qualifies within 72 hours if no public packages depend on it. After 72 hours, npm also requires fewer than 300 downloads in the last week and a single owner or maintainer. Removing the last version removes the package entirely and can require `--force`. Full removal blocks publishing under that name for 24 hours. An unpublished version number cannot be reused. [npm unpublish policy](https://docs.npmjs.com/policies/unpublish/), [npm unpublish command](https://docs.npmjs.com/cli/commands/npm-unpublish/)
