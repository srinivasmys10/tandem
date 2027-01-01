# Release checklist

Use this checklist before deploying the web build or syncing a new build to the
iPad app. Automated checks are necessary but do not cover real Safari, Web MIDI
or CoreMIDI hardware behaviour.

## 1. Automated gates

All of these must pass on the candidate commit:

- [ ] `npm ci`
- [ ] `npm audit --audit-level=high`
- [ ] `npm run lint`
- [ ] `npm run typecheck`
- [ ] `npm test`
- [ ] `npm run build`
- [ ] `npm run test:e2e` — the production build in Chromium, Firefox and WebKit
- [ ] `npm run test:swift` and the iOS Simulator build when iOS, CoreMIDI or
      Capacitor files changed
- [ ] `node scripts/generate-exercises.mjs` leaves `src/music/library/`
      unchanged when exercise sources changed
- [ ] The `deploy` job in `.github/workflows/ci.yml` ran only after `security`,
      `check`, `e2e` and `ios-simulator` passed (or branch protection required
      all four on `main`)
- [ ] CodeQL, gitleaks and `npm audit` report on the candidate pull request,
      and repository secret scanning with push protection is enabled
- [ ] Cloudflare Workers Builds auto-deploy is disabled, or the dashboard
      requires the CI checks before publishing
- [ ] The `TANDEM_SITE_URL` repository variable points at the production origin
      so the post-deploy smoke test can run
- [ ] The `deploy` job downloaded the `production-dist` artifact built by
      `check` (no rebuild), and the smoke test compared the deployed
      `index.html`, `sw.js` and manifest byte-for-byte with that artifact

## 2. Real Safari smoke test

Playwright WebKit is not a complete substitute for Safari: it does not use
Apple's Safari shell or media stack. Before a release, repeat the smoke path in
the current shipping Safari on macOS:

1. Load the app, move through each section and complete a short Practise run
   using the on-screen keyboard.
2. Import a MusicXML score, reload and confirm the import is still in
   **My music**.
3. Export a backup, restore it after changing local data, and undo the restore
   with the safety copy.
4. Download diagnostics from **Progress** and confirm the file contains no
   exercise title or personal practice data.
5. Reload with the app already cached and open a route while offline.
6. If the release changes touch input handling, zoom or install prompts,
   repeat the same smoke path on an iPad in Safari.

Record the Safari version and result in the release notes or pull request.

## 3. Real MIDI hardware

Browser automation uses fake Web MIDI ports; the iPad Simulator has no piano.
Before every iPad release, check the physical iPad and USB MIDI piano through at
least these items from the
[Physical-device MIDI test checklist](ipad-xcode.md#physical-device-midi-test-checklist):

- [ ] Connect and hot-plug/replug (items 1–2)
- [ ] Note mapping and sustain pedal (items 3–4)
- [ ] Practise start, pause, resume, scoring and completion (item 6)

Run the full eight-item checklist whenever `TandemMidiPlugin.swift`,
`CoreMidiInputService` or the iOS shell changes. For a desktop release that
touches Web MIDI, repeat the connect, note mapping, sustain and practise flow
in Chrome or Edge with a physical piano.

Hardware results are manual release evidence; attach the iPad model, iPadOS
version, piano model and result to the release notes or pull request.

## 4. Failure visibility and observability

Tandem has no backend, account system or remote telemetry. **Accepted decision:
no remote crash or error reporting.** A production issue is detected when a
user reports it, then diagnosed from the locally stored error summary and the
privacy-preserving diagnostics file downloaded from **Progress**.

Release checks for that path:

- [ ] The diagnostics privacy E2E test passes in all three browser projects,
      including the forced-error check that records a failure category, survives
      a reload and appears in the downloaded report.
- [ ] `docs/ipad-xcode.md#physical-device-midi-test-checklist` item 7 (sleep /
      wake clock-offset check) is recorded after any CoreMIDI change; note
      explicitly if no physical iPad was available.
- [ ] A support request can ask for the downloaded diagnostics without needing
      local storage or a backup, and the report contains no exercise titles.
- [ ] The bounded error-category log (`tandem.error-log.v1`) contains only
      categories and timestamps, never messages, titles or imported content.
- [ ] `README.md` still describes the product as local-first with no account or
      server, so operators do not assume server-side monitoring exists.
- [ ] Every new error-log entry carries the build version (`build`) alongside
      its category and timestamp, so a downloaded diagnostics file identifies
      the release that produced it.
- [ ] A failed post-deploy smoke test automatically runs
      `npx wrangler rollback` and fails the workflow; check the run log records
      both the smoke-test failure and the rollback.

Revisit this decision before adding a backend, accounts, or a service-level
objective that requires proactive incident detection. Any remote reporting must
be opt-in, explicitly consented, redacted before transmission, documented with
retention terms and covered by a security and privacy review; do not add
third-party telemetry as part of an unrelated change.

## 5. Rollback runbook

If a release is broken (failing checks, bad UI or a regression found after
deploy), roll back quickly and communicate. Cloudflare keeps the previous
Worker version, so the web rollback is one command.

### Automatic rollback

The `deploy` job runs `scripts/smoke-deploy.mjs` right after
`npx wrangler deploy`. If the live `index.html`, `sw.js` or manifest does not
match the tested `production-dist` artifact, or a referenced hashed asset is
missing or empty, the workflow runs:

```bash
npx wrangler rollback -y --message "Post-deploy smoke test failed for <sha>"
```

and fails the job. Check the Actions run to confirm the rollback version is the
previous good deployment.

### Manual rollback (web)

1. List deployments and identify the last known-good version:

   ```bash
   npx wrangler deployments list
   ```

2. Roll back by version ID (or omit the ID to accept the previous version):

   ```bash
   npx wrangler rollback -y --message "Rollback <bad-sha> to <good-sha>"
   ```

3. Run the smoke test against production:

   ```bash
   TANDEM_SITE_URL=https://<production-origin> node scripts/smoke-deploy.mjs
   ```

4. Verify with a real browser that the app loads and the service worker
   updates. Record the bad and good commits and the recovery time in the
   release notes.

### Service worker considerations

- `/sw.js` is served with `Cache-Control: no-cache`, so installed PWAs check for
  a new worker on navigation. After a rollback the previous worker is served,
  but users may briefly hold the bad version's cached shell.
- A tab left open on the bad release keeps its current in-memory document and
  cached chunks. When it next navigates or reloads, the rolled-back worker
  takes over on activation. Ask affected users to close all Tandem tabs or
  choose **Reload** on the update banner.
- If the bad release's worker shipped a broken cache list, bump/repair the
  worker through the next good deploy; do not ask users to clear site data
  unless they can accept losing local progress. The cache name includes a
  content hash and activation retains the previous cache, so a rollback does
  not require manual cache deletion.

### Newer-schema local data

Local data is validated and versioned, and newer-schema data is not silently
downgraded. If users opened a newer release that wrote data in a newer schema,
the rolled-back build must not overwrite or corrupt it:

- Preserve the newer data. A rolled-back build that does not understand a
  section rejects it (showing an error) instead of deleting it. Do not instruct
  users to clear site data or restore an old backup unless they accept losing
  the newer progress.
- If the bad release changed the backup version or a stored schema, keep the
  newer release's validator available, or forward-fix quickly rather than
  rolling back across an incompatible schema boundary.
- The pre-restore safety copy (`tandem.pre-restore.v1`) and recovery copies
  remain on-device; a user who restored a backup on the bad release can still
  use **Undo last restore**.

### iPad build rollback

Redeploy the previous build from App Store Connect / TestFlight or reinstall
the previous IPA. Local app data lives in the WebView container and follows the
same schema rules above.

## 6. Sign-off

- [ ] Candidate commit and version:
- [ ] Automated gate run:
- [ ] Safari version and result:
- [ ] MIDI hardware and result (or “not applicable, no MIDI/iOS change”):
- [ ] Rollback plan / previous good version recorded:
- [ ] Release notes mention any manual check that was not run
