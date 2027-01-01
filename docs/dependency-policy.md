# Dependency security policy

Tandem keeps its dependency surface small and local-first. Dependency security
checks run in `.github/workflows/ci.yml`, static analysis and secret scanning in
`.github/workflows/security.yml`, and update PRs through
`.github/dependabot.yml`. All third-party GitHub Actions are pinned to full
commit SHAs with the release tag in a comment; Dependabot updates the pins when
it opens a GitHub Actions PR.

## Automated checks

- **`npm audit --audit-level=high`** runs in CI on every pull request, push to
  `main`/`fix/**`, and the weekly scheduled run. It reads the committed
  `package-lock.json` with `npm ci`, so the lockfile is authoritative.
- **Dependabot** checks npm (runtime and development dependencies separately)
  and GitHub Actions weekly and opens grouped minor/patch pull requests.
  Major upgrades stay individual so breaking changes are reviewed deliberately.
- **CodeQL** (`javascript-typescript`, `security-extended`) runs on every pull
  request, push to `main`/`fix/**`, and the weekly schedule, uploading results
  to GitHub code scanning so findings appear on the PR.
- **Gitleaks** scans full git history and pull requests for committed secrets
  on the same triggers. Repository-level GitHub secret scanning and push
  protection should also be enabled in **Settings → Code security**; the
  workflow keeps PR checks working even before that setting is turned on.
- Audit output includes package and advisory identifiers, so findings can be
  triaged directly from CI logs or `npm audit --json` locally.
- The npm `overrides` entry pins transitive `ws` to a patched release because
  `miniflare` (via `wrangler`) can lag behind `ws` security releases.

Routine builds are not auto-upgraded on every run; upgrades arrive as reviewed
pull requests and CI must pass before merge.

## Triage and remediation

Owner: the repository maintainer on duty (the person assigned to the Dependabot
PR or security advisory).

| Severity | Triage target | Remediation target |
| --- | --- | --- |
| Critical / High | Within 2 business days | Within 7 days, or an explicit documented exception |
| Moderate | Next scheduled dependency review | Within 30 days |
| Low / Informational | Next scheduled dependency review | Best effort / next regular upgrade |

Triage classifies each finding by:

1. **Direct vs transitive** (from `npm ls <package>`).
2. **Runtime vs development** (`dependencies` vs `devDependencies`).
3. **Reachable vs unused** vulnerable code paths in the app's actual imports.
4. **Breaking vs compatible** upgrade impact, checked with the full Vitest,
   typecheck, build and Playwright E2E suites.

Critical/High runtime findings block release. A finding accepted as
not-reachable or development-only is recorded in the pull request or advisory
with the reason and a follow-up review date.

## Controlled policy verification

`npm audit --audit-level=high` exits non-zero when a High/Critical advisory is
present, and its JSON report includes `advisories`/`vulnerabilities` entries with
package names, severities and advisory URLs. A local check can be simulated by
pinning a package with a known advisory in a throwaway copy of the lockfile and
confirming CI fails; do not commit such a fixture. `npm audit --omit=dev`
narrows the report to shipped runtime dependencies during triage.
