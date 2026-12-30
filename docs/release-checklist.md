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
- [ ] The `deploy` job in `.github/workflows/ci.yml` ran only after `check`,
      `e2e` and `ios-simulator` passed (or branch protection required all
      three on `main`)
- [ ] CodeQL, gitleaks and `npm audit` report on the candidate pull request,
      and repository secret scanning with push protection is enabled
- [ ] Cloudflare Workers Builds auto-deploy is disabled, or the dashboard
      requires the CI checks before publishing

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

Revisit this decision before adding a backend, accounts, or a service-level
objective that requires proactive incident detection. Any remote reporting must
be opt-in, explicitly consented, redacted before transmission, documented with
retention terms and covered by a security and privacy review; do not add
third-party telemetry as part of an unrelated change.

## 5. Sign-off

- [ ] Candidate commit and version:
- [ ] Automated gate run:
- [ ] Safari version and result:
- [ ] MIDI hardware and result (or “not applicable, no MIDI/iOS change”):
- [ ] Rollback: redeploy the previous static build or previous iPad build
- [ ] Release notes mention any manual check that was not run
