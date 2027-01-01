# Tandem — piano practise companion

Tandem is a calm, local-first practise companion for piano. Connect a digital
piano or 88-key MIDI keyboard and it listens to your playing, guides two-hand
practise note by note, keeps a twelve-piece core curriculum and a 25-piece
Songbook, imports your own MusicXML and MIDI scores into **My music**, runs
timed focus sessions and remembers what you have mastered. Everything stays on
your device: no account, no backend, no network calls.

It runs in Chrome or Edge on any computer — and in current Chrome on Android
phones — through Web MIDI, as an installable offline PWA, and as a native iPad
app through a small included CoreMIDI plugin. All use the same web build and
the same `MidiInputService` seam.

## Run it on your computer

You need Node.js 24 or newer and Google Chrome.

```bash
npm install
npm run dev
```

Open the URL Vite prints (normally **http://localhost:5173**) in Chrome. Web MIDI
needs `localhost` or HTTPS and is built into Chrome — no driver or extension is
needed. When Chrome asks to use MIDI devices, choose **Allow**.

Connect your piano's **USB MIDI** port (often labelled **USB TO HOST**) to your
computer, switch the piano on, and Tandem finds it automatically. Press any
key: the 88-key display lights vermilion, held pedal notes turn butter yellow,
and the readout shows the last note, velocity, timing gap and message count.

Production build and local preview:

```bash
npm run build
npm run preview
```

The production build is also an installable, offline-capable PWA: it ships a
web app manifest, home-screen icons and a generated service worker. For the
iPad app, see [Running Tandem on an iPad with Xcode](docs/ipad-xcode.md).

## Install it, and practise offline

Over HTTPS (or `localhost`) Tandem is an installable, offline-capable PWA. Open
the production build in Chrome or Edge — on a computer or an Android phone —
and use the browser's **Install app** / **Add to Home Screen** action (Chrome
also offers it from the address bar). Tandem then opens in its own window with
the ink, paper and vermilion app icon. Safari on iPad can add Tandem to the Home
Screen too, but has no Web MIDI — use the native iPad app for piano input.

### On an Android phone

Tandem works on Android phones in **current Chrome for Android** (Web MIDI
has shipped since Chrome 43 on Android), served over HTTPS from the domain root. Deploy it with
`npm run deploy` (below), open the URL in Chrome on the phone, allow MIDI
devices, and install it from Chrome's menu.

- Connect the piano's USB MIDI port (often **USB TO HOST**) to the phone's
  USB-C port through an OTG adapter — or use Bluetooth MIDI if the piano
  supports it — then power the piano on.
- Chrome asks for MIDI access on the first visit; choose **Allow**. If it was
  blocked, open the site controls beside the address bar, set MIDI devices to
  Allow and tap **Try again**.
- Other Android browsers and in-app WebViews do not expose Web MIDI; the Live
  view shows **Chrome needed** there.
- The layout works at phone widths with a bottom tab bar and safe-area insets in
  portrait and landscape. A phone is best as a coach beside the piano; the
  native iPad app remains the big-screen option.
- After the first load everything works offline. Tandem asks the browser for
  persistent storage after your first save (the result appears on **Progress**),
  but browsers can still evict local data under storage pressure or remove
  unused-site data. Clearing site data or uninstall also removes it. Use
  **Progress → Backup & restore** to keep a copy you control.

Under the hood:

- `public/manifest.webmanifest` and `public/icon-{180,192,512}.png`, plus the
  Android `icon-maskable-512.png`, provide the install metadata and icons
  (regenerate the PNGs, plus the iOS app icon, with
  `node scripts/make-icons.mjs`).
- `npm run build` runs `scripts/build-service-worker.mjs` after Vite and writes
  `dist/sw.js`. The worker precaches the app shell and every hashed asset under
  a content-hash cache name; hashed assets are cache-first, navigations are
  network-first with a three-second timeout and the precached `index.html` as the
  offline fallback (network responses never overwrite that shell), and
  activation keeps the current cache plus the newest previous `tandem-precache-*`
  cache so older tabs can still fetch chunks, deleting only older caches.
- `src/pwa.ts` registers the worker only in production browser builds in a
  secure context — never inside the native iPad wrapper, which already bundles
  the app. When a new build is waiting, a small **A new version of Tandem is
  ready** banner offers **Reload** or **Not now**.

Your piano, MIDI, progress and practise all stay local; offline mode is the
same app with no network behind it.

## Deploy the PWA (Cloudflare Workers)

Tandem is a static build, so it is hosted as a Cloudflare Worker named `tandem`
with only Static Assets — no Worker script, no server-side data, and the same
local-first storage model. `wrangler.jsonc` points at `dist/` with the
single-page-app fallback; `public/_headers` keeps `/sw.js` revalidated so
installed PWAs see new deploys (the service-worker generator excludes `_headers`
from the precache, since Cloudflare does not serve it as an asset).

Production deploys are gated by CI. `.github/workflows/ci.yml` calls the
reusable `.github/workflows/security.yml` workflow (CodeQL and gitleaks secret
scanning, also run weekly on a schedule) alongside the `check` job (lint,
typecheck, import-cycle check, coverage tests, generator drift check and
production build), browser E2E and the iOS checks. The `deploy` job runs only
on pushes to `main` and `needs: [security, check, e2e, ios-simulator]`, so a
failing security scan, web check or iOS/Swift regression blocks publication.
Configure the `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` repository
secrets, set the `TANDEM_SITE_URL` repository variable to the deployed origin,
and turn off Cloudflare Workers Builds auto-deploy (or connect Workers Builds
to the CI workflow instead) so an unverified commit cannot publish. Protect
`main` with the required security, `check`, `e2e` and `ios-simulator` status
checks as a second line of defence.

The deploy job downloads the exact `production-dist` artifact built and tested
by the `check` job, runs `npx wrangler deploy` with Node 24 (`.nvmrc`), then
runs `node scripts/smoke-deploy.mjs` against `TANDEM_SITE_URL` to compare the
deployed index, service worker and manifest with the artifact (and check a
hashed asset loads). If that smoke test fails, the workflow runs
`npx wrangler rollback` automatically; the manual rollback steps and checks are
in [docs/release-checklist.md](docs/release-checklist.md). The first deploy
publishes at `https://tandem.<your-subdomain>.workers.dev`; attach a custom
domain in the Cloudflare dashboard if you prefer. Keep the app at the domain
root — a subpath would break the manifest, icons and service worker's
root-relative paths.

To deploy a local build by hand instead:

```bash
npx wrangler login   # once per machine
npm run deploy       # npm run build, then wrangler deploy
```

## The four views

Use the tabs in the header (or the URL hash, `#live`, `#practice`, `#focus`,
`#progress`) to move around. Tandem never asks you to create an account.

### 01 · Live — your piano, on screen

- Automatic Web MIDI (or CoreMIDI on iPad) connection with clear requesting,
  connected, no-piano, unplugged, denied and error states.
- Hot-plug handling: unplugging clears held notes and sustain; plugging the
  piano back in reconnects by itself. Multiple inputs can be selected; a
  piano-named or piano-branded source is preferred automatically.
- Full **88-key test keyboard** (A0–C8) with velocity, timing, sustain (CC 64,
  values ≥ 64 mean pedal down), last-note readout and an 88-key press count.
  On-screen keys can also be tapped.
- **Metronome**: lookahead-scheduled Web Audio clicks, accented downbeat,
  2/3/4/6 beats per bar, 40–208 BPM, slider, direct BPM entry and Tap tempo.
- **Tandem piano sound** switch (off by default) with a volume slider so you
  can layer a soft Web Audio piano with your own piano.
- **Live chord name** beside the held keys: when two or more distinct notes are
  down, Tandem names the chord from the played pitches (e.g. `C`, `F♯m7`,
  `C/E`, `G5`). Octave doubling is ignored; loose note clusters stay unnamed.
- **Chord history** under the held keys: once a chord has been held for about
  200 ms it joins a strip of the last eight chords you played (newest first).
  Consecutive identical chords are collapsed, so holding or re-striking the same
  chord fills only one slot.

### 02 · Practise — 37 two-hand pieces, Reading drills, plus My music

Practise is split into two parallel **strands** at the top of the view, with a light
goal picker alongside them:

- **Pieces** — the core curriculum, the Songbook and My music (everything below).
- **Reading** — one-pass sight-reading drills built on the same notation v2
  engraver. Every drill is always open: Reading never locks or unlocks a piece,
  and piece progress never gates a drill. Drills cover notes, intervals, keys
  and rhythm across three levels, on a grand staff or a single-line rhythm
  staff. Before starting you can study the static staff; a run is one timed pass
  from the first bar to the last with the count-in, and hand colours, falling
  notes and looping are hidden. Clean reads and best scores are saved in
  progress and included in backups, but reading runs never add review blocks or
  enter Focus planning. The Reading strand never affects core unlocks.
- **Rhythm tap** for the single-line rhythm drills: switch on **Rhythm tap (any
  key)** under Guide and press `Space` (or play any piano key) for each rhythm
  group — pitch is ignored and timing is scored against the nearest group;
  presses outside the timing window count as strays. After **two clean reads**
  the result slip offers **Next drill →** to the next unmastered drill in the
  same reading category, and the strand shows the same hint above the picker.
- **Goals** — choose playing pieces well, rhythm & timing, technique & fingering,
  playing by ear, music theory, sight-reading fluency or practise habit to get a
  suggested next step. Goals are only a preference; they never restrict what you
  can practise.

The pieces library has two built-in tracks. The **core curriculum** is three units of
four pieces (12 in all), unlocked in order: two clean passes on a piece open the
next one. The **Songbook** is 25 simplified public-domain tunes in three
collections, all open from the start and counted separately — Songbook progress
never gates the core, and the core never gates the Songbook. Practise tabs label
the core `Unit 1–3` and the Songbook `Songbook 1–3`; piece numbers restart
within each track (`Songbook 1 · First tunes · Piece 1.1`). Local imports live
in a third always-open **My music** tab, outside both chains.

#### Importing your own scores (My music)

Use **Import score** or drop a file onto the import zone in Practise. Accepted
files are MusicXML (`.musicxml`, `.xml`, compressed `.mxl`) and Standard MIDI
Files (`.mid`, `.midi`). Everything is parsed in the browser and nothing is
uploaded; you are responsible for having the rights to the music you import.

- **MusicXML** (`score-partwise`) reads divisions, key, time signature and
  tempo, and supports chords, ties, rests, backup/forward, multiple voices and
  multiple staves/voices. Printed fingerings (`<notations><technical><fingering>`)
  are kept with their notes. Pick the piano part if the file has several; staff
  1 becomes the right hand and staff 2 and below the left. Single-staff parts
  use a pitch split.
- **MIDI** supports format 0 and 1, running status, tempo/time/key meta events,
  note on/off and PPQ timing. Percussion (channel 10), controllers, sustain and
  pitch bend are ignored; notes are split between hands at a pitch threshold
  (default C4).
- **Preview before saving** lets you edit title, composer/credit, tempo
  (clamped 30–208 BPM), key and time signature; choose the part; adjust the
  split pitch for MIDI/single-staff scores; pick a bar range (long scores
  default to the first 16 bars); and choose how many notes to keep per chord
  per hand (default 2). Notes snap to a 0.25-beat grid; notes outside A0–C8,
  extra chord notes and same-pitch clashes between hands are dropped. The
  preview shows bars, left/right note counts, range and warnings (quantised,
  dropped, irregular bars, time/key changes).
- Saving stores only the compact simplified exercise JSON in
  `tandem.imports.v1` — never the original file. A friendly error appears when
  the import cap or browser storage is full. Each card has **Replace** and
  **Delete**; deleting also clears that score's progress and session blocks.
- Imported scores are always unlocked and excluded from Focus auto-planning
  and the core/Songbook percentages. Backup/restore includes them, and imported
  IDs work in practise settings and progress.

| Unit | Piece | Key / metre / tempo |
| --- | --- | --- |
| 1 · First steps | **Step by step** | C major · 4/4 · 60 BPM |
| 1 | **Rocking fifths** | C major · 4/4 · 66 BPM |
| 1 | **Long and short** | F major · 4/4 · 60 BPM |
| 1 | **Waltz for two** | G major · 3/4 · 72 BPM |
| 2 · Hands apart | **Five-finger walk** | C major · 4/4 · 80 BPM |
| 2 | **Minor shades** | A minor · 4/4 · 76 BPM |
| 2 | **Echo** | G major · 4/4 · 80 BPM |
| 2 | **Skipping stones** | G major · 4/4 · 88 BPM |
| 3 · Pieces | **Aria** | C major · 4/4 · 72 BPM |
| 3 | **Siciliana** | A minor · 6/8 · 66 BPM |
| 3 | **Menuet** | F major · 3/4 · 92 BPM |
| 3 | **Evening chorale** | C major · 4/4 · 66 BPM |

**Songbook collections** (8–12 bars each, original simplified two-hand
arrangements, using the same wait/timed player):

| Tab | Collection | Pieces |
| --- | --- | --- |
| Songbook 1 | First tunes | Twinkle, Twinkle, Little Star · Ode to Joy · Mary Had a Little Lamb · Au clair de la lune · Lightly Row · London Bridge Is Falling Down · Jingle Bells · Frère Jacques |
| Songbook 2 | Folk & dance | Auld Lang Syne · Amazing Grace · Oh! Susanna · Camptown Races · Oh My Darling, Clementine · Row, Row, Row Your Boat · Scarborough Fair · The Blue Danube |
| Songbook 3 | Classical & vintage pop | Minuet in G · Surprise Symphony · Eine kleine Nachtmusik · In the Hall of the Mountain King · Take Me Out to the Ball Game · When the Saints Go Marching In · Down by the Riverside · I’ve Been Working on the Railroad · Home, Sweet Home |

The four vintage pop tunes are *Take Me Out to the Ball Game* (1908), *When the
Saints Go Marching In*, *Down by the Riverside* and *I’ve Been Working on the
Railroad*; no modern copyrighted pop is included. Every piece shows its
composer, licence and source in Practise; full provenance and public-domain
notes are in [CREDITS.md](CREDITS.md).

The player gives you:

- **An engraved-style scrolling grand staff** with a fixed playhead, bar
  numbers, time signature, colour-coded hands, fingering numbers and a small
  falling-note lane above the keys.
- **Suggested fingering** — notes with no printed finger get a deterministic,
  ergonomic suggestion (1–5 per hand, distinct fingers for chords, authored
  fingers always win). Suggestions are drawn lighter and slanted on the staff
  and dashed in the falling lane; switch them off under Guide.
- **Your own fingerings** — while stopped or finished (guided pieces only),
  click any finger number on the score to cycle it `auto → 1 → 2 → 3 → 4 → 5 →
  auto`. Overrides win over both printed and suggested fingers, are used as
  fixed anchors when the model re-fingers the rest of the piece, and are
  stored separately from the score. **Reset my fingerings** clears the current
  piece's choices; deleting or replacing an import clears its overrides too.
- **Note names** — switch **Note names** on under Guide to print each note's
  letter name beside the notehead (right hand below, left hand above). Off in
  Reading and never shown on the reading layer.
- **Three ways to play**
  - **Wait mode** — the piece pauses on each hand-by-hand step until you play
    the right notes, so you can learn at your own pace. Wrong notes in the same
    beat count as strays.
  - **Timed mode** — a count-in (with clicks) then the piece runs to the
    metronome. Tempo is adjustable from **40% to 100%** in 5% steps, and can
    change mid-pass.
- **Tempo ladder** — switch **Nudge me up when it's clean** on in the Tempo
  group and a clean run automatically restarts one 5% step faster, up to 100%.
  The result slip also offers **Try 5% faster** after any clean run below 100%.
  The ladder is off in Reading, Step through and Focus, and any manual change
  cancels a pending automatic restart.
  - **Step through** — no clock, no count-in and no scoring. Start, then walk
    the chosen bars one note or chord at a time with **←** and **→**; each step
    sounds as it becomes current. Step-through never records a run or touches
    progress.
- **Play the other hand** — when practising one hand, Tandem can sound the
  unplayed hand on its own playback bus (independent of the Tandem piano sound
  switch): on the score clock in timed mode, or with each step in wait mode.
  Off by default; never available for Both hands or in Reading.
- **Accompaniment volume and previews** — a volume slider (5% steps, saved in
  practise settings) sets the level of Tandem's playback bus for accompaniment,
  step cues and previews. Before you start or after a run, **Hear the other
  hand** and **Hear both hands** play the first two bars at the current tempo
  so you can check how the part fits.
- **One hand or both**: Both → left → right, with an optional on-screen
  hand-coloured keyboard for tapping along.
- **Loop** any bar range; loop passes restart automatically and the run finishes
  when you stop it.
- **Bar heatmap and click-a-bar loop** — the score shades each bar from your
  last ten runs: clean (≥ 90%) green, shaky (70–89%) butter, weak (< 70%)
  vermilion. Clicking a bar while stopped turns Repeat on for just that bar and
  starts it (in Step through it selects that bar as the walk range); untouched
  bars stay unshaded. Reading and Focus hide both.
- **Post-run bar review** — the result slip lists the bars that fell short
  (missed notes, strays or under 90%), merged across the passes in the run,
  with a **Loop bar(s) N–M** button that turns Repeat on for that range and
  starts it immediately. Reading runs show the list without the button.
- **Scoring per hand and overall** — each note earns full credit, 75% credit
  for a slightly early/late hit in timed mode, or nothing if missed. Stray
  notes cost one point. A pass is **clean** when the overall score and every
  hand you played are at least **90%**.
- **Two full-length clean passes** on a piece at **60% tempo or faster** (not
  necessarily in one sitting) master it; for a core piece the next one unlocks,
  while Songbook pieces are always available. Reading drills count clean reads
  at any tempo because they are about reading the staff, not playing speed.
  Every finished run updates your saved best scores and progress; attempts that
  are not clean still show per-hand feedback and best scores.

Practise settings (selected piece or reading drill, active strand, goal, mode,
hand, tempo, loop range, clicks, play the other hand, accompaniment volume,
tempo ladder, keyboard, falling lane, suggested fingering, note names and
reading rhythm tap) persist locally. Older saved settings and backups load
unchanged: newer fields fall back to their defaults (play the other hand off,
suggested fingering on, accompaniment volume 75%, tempo ladder / note names /
rhythm tap off).

### 03 · Focus — guided practise sessions

Choose a **10, 20 or 30 minute** session. Tandem builds a plan from your core
curriculum progress — the Songbook and imported My music scores are free-choice
practise outside Focus, and imports never enter auto-planning:

- **With a review due:** warm-up 15% · main drill 50% · review 15% · free play
  20%.
- **Without a review due:** warm-up 15% · main drill 60% · free play 25%.

Review blocks are scheduled only for mastered pieces whose review date has
arrived — never early.

The warm-up is a short unlocked piece other than the main drill (preferring
one you have already played), played in wait mode for both hands at your saved
practise tempo, but never below 60%; if only the main drill is unlocked it falls
back to that piece. The main drill
defaults to your next unmastered piece and can be changed before you start. A
review block is added only when a mastered piece's spaced-repetition date has
actually arrived. Free play opens the full 88-key keyboard, metronome and sound
controls without scoring.

During a session you get a running clock, the current block, **Pause /
Resume**, **Skip block / Skip break**, and **End session early**. Pausing
freezes both the block timer and the practise run inside it. The first
practise block starts on its own as soon as the session begins. A 60-second
break separates blocks and previews what comes next. When you finish (or end
early) Tandem shows a summary — time per block, runs, clean passes, best
overall score and per-hand averages — and saves the session to progress.
Leaving a block early, skipping it, ending the session or losing the piano
connection stops the active run and keeps its partial pass; interrupted runs
never count as clean passes. The tempo ladder stays off inside Focus blocks.

### 04 · Progress — what you've built

- **At a glance:** core pieces mastered (`x / 12`), Songbook pieces mastered
  (`x / 25`), clean passes, focus minutes and sessions, and the next review
  due.
- **Core curriculum table:** every core piece with status (mastered / in
  progress / locked), best overall and per-hand scores, clean pass count and
  next review date. A **Practise** button jumps straight into Practise with
  that piece selected.
- **Songbook table:** the 25 Songbook tunes with the same scores and status,
  always open and counted separately from the core.
- **Reading drills table:** the 13 sight-reading drills with clean reads, best
  scores and per-hand results, all open and counted as a parallel track.
- **Review rotation (core only):** mastered core pieces move through
  spaced-repetition intervals of **1, 3, 7, 14 and 30 days** after each clean
  review pass. Overdue reviews come first. Songbook practise is tracked in its
  table but does not add review blocks to Focus.
- **Recent runs:** the last dozen finished runs across every piece, reading
  drill and import, newest first, with mode, hands, tempo, score, clean flag
  and how many bars were in each pass. Every run keeps up to ten compact
  records per exercise (the source of the score heatmap) and clearing an
  exercise's progress also clears its run history.
- **Focus sessions:** the full session history (no truncation), newest first,
  with block breakdowns and totals; sessions ended early are marked. The
  newest 50 show first and **Show older sessions** loads the rest in pages.
  Lifetime totals stay in `tandem.progress.v1`; detailed sessions live in
  IndexedDB (with a localStorage fallback when IndexedDB is blocked).
- **Keyboard controls:** remap any practise shortcut. Click **Change**, press a
  key, and Tandem swaps conflicting bindings for you. Modifier chords
  (Ctrl, Cmd, Alt and Shift) and Tab are rejected, Escape cancels, and
  **Reset defaults** restores the original map.
- **Backup & restore:** one-click JSON export of everything Tandem stores,
  including the complete focus-session history; an export that would exceed the
  10 MB restorable limit is refused with a clear message. Import validates
  every section before writing anything, so a damaged, foreign or newer-version
  file is rejected without changing your data. A
  friendly reminder appears in the Backup card once local progress has gone 14
  days without an export (stronger wording after 30 days, or from first
  activity when nothing has ever been exported), with **Export backup** and
  **Not now** (snoozes for seven days). Exporting or importing records the date
  in `tandem.backup.v1`.

## Keyboard shortcuts (Practise view)

Shortcuts are active while the Practise view is open and are stored by physical
key code (`KeyboardEvent.code`). Space and Enter are left to focused buttons
and links so keyboard navigation keeps working. The one exception is a
running rhythm-tap reading drill, where `Space` is captured as a tap and never
starts or stops the pass. Every binding can be changed from Progress.

| Action | Default key |
| --- | --- |
| Start / stop pass | `Space` |
| Wait / timed mode | `W` |
| Loop | `L` |
| Metronome clicks | `M` |
| Slower (5%) | `[` |
| Faster (5%) | `]` |
| Hands: both → left → right | `H` |
| Show / hide on-screen keys | `K` |
| Show / hide falling notes | `F` |
| Step back (Step through mode only) | `←` |
| Step forward (Step through mode only) | `→` |

The two step keys only act in Step through; everywhere else they keep their
normal scrolling and control behaviour.

## How the code is arranged

```text
src/
  App.tsx                 hash-routed shell, topbar, global shortcuts, MIDI → practise bridge
  platform.ts             isNativeIos(): the only native/browser switch for copy
  midi/
    types.ts              MidiInputService contract + normalised events
    webMidi.ts            Web MIDI adapter (Chrome/Edge, including Chrome for Android)
    coreMidi.ts           CoreMIDI adapter: native bridge typing, payload validation, events
    index.ts              getMidiInput(): CoreMIDI in the iPad app, Web MIDI elsewhere
  audio/audioEngine.ts    Web Audio piano layer, sustain, click synth and accompaniment playback bus
  app/                    view shell components (header, navigation, error boundary)
  lib/                    errorLog, diagnostics, appVersion and small shared helpers
  pwa.ts                  production service-worker registration and update reload
  hooks/                  useMidi, useLivePiano, useMetronome, usePersistentState,
                          useChordHistory, usePlayableKeyboard, usePointerNotes
  music/
    exercises.ts          JSON library loader, tracks, hand grouping, regions, bars
    library/*.json        37 exercise files (12 core + 25 Songbook, eager glob)
    import/               local score import:
      model.ts            shared raw/simplified score types and bar helpers
      musicxml.ts         score-partwise parser (parts, staves, chords, ties, voices)
      midi.ts             SMF format 0/1 parser (running status, meta, note on/off)
      mxl.ts              .mxl unzip via fflate + META-INF/container.xml root lookup
      simplify.ts         bar slice, hand split, 0.25-beat grid, chord thinning, warnings
      build.ts            compact import JSON, ID/tempo/range helpers
      parse.ts            extension dispatch + XML text decoding
    fingering.ts          clean-room rule-based suggested fingering (DP over finger shapes, player overrides as fixed anchors)
    chords.ts             pitch-class chord naming for live held keys
    chordHistory.ts       pure chord-history append/dedupe/eight-entry cap
    pitch.ts, piano.ts, glyphs.ts
    keySignature.ts, engraving.ts   notation v2 key signatures and engraving rules
    strands.ts            Pieces/Reading strands and broader practise goals
    readingData.ts        data-only definitions for the 13 Reading drills
    reading.ts            Reading drill library and lookups
  practice/
    engine.ts             framework-free player: phases, timing, scoring, loop, step-through, per-bar results
    engineStrays.ts       pure stray-hand attribution and bar mapping helpers
    engineRests.ts        pure rest-coverage helper for selected hands
    accompaniment.ts      pure helpers for playing the other hand (note choice, ties, lookahead cursor)
    preview.ts            pure scheduler for first-two-bars "hear the other/both hands" previews
    history.ts            run history → per-bar heatmap and recent-runs list
    ladder.ts             pure next-tempo rule for the 5% tempo ladder
    review.ts             post-run weak-bar review and contiguous range grouping
    input.ts              tiny pub/sub from App MIDI events to the focused player
    lane.ts               falling-note positioning
  focus/plan.ts           session block planning and time formatting
  state/
    store.ts              persistent external store + restore event
    progress.ts           progress, run history, clean passes, unlock order, review schedule
    practiceSettings.ts   player preferences (including ladder, volume, note names, rhythm tap)
    imports.ts            tandem.imports.v1 store, validation, caps, replace/delete
    fingering.ts          tandem.fingering.v1 player finger overrides
    backupMeta.ts         tandem.backup.v1 export/import stamps and backup-nudge rules
    shortcuts.ts          remappable keyboard controls
    backup.ts             versioned export / validate-then-write import
  state/backup/           restore lock, safety copy, recovery and startup recovery screen
  views/                  PracticeView, FocusView, ProgressView
  components/             live keyboard, score sheet, falling lane, player, panels,
                          ImportScoreDialog
  styles/                 Felt & Ink tokens, layout, per-view styles
ios/App/                  generated Capacitor Xcode project (SPM)
  App/
    TandemMidiPlugin.swift   local CoreMIDI plugin (start/stop/getInputs/selectInput)
    CapacitorView.swift      bridge view controller registering the plugin
    public/                  copied production web build (via npm run ios:sync)
ios/MidiCore/             pure Swift MIDI module (UMP decoder, host clock, session gate)
                          compiled into the app target and unit-tested on macOS with swift test
scripts/
  generate-exercises.mjs  authoring script for the exercise JSON files
  exercises/unit{1,2,3}.mjs   core curriculum sources
  exercises/songbook.mjs      Songbook sources (25 tunes, credits)
  build-service-worker.mjs    post-build generator for dist/sw.js (hashed precache)
  make-icons.mjs              generates the PWA and iOS PNG icons from the Tempo mark
public/
  manifest.webmanifest    PWA install metadata, icons and theme colour
  favicon.svg, icon-{180,192,512}.png, icon-maskable-512.png
  _headers                Cloudflare response headers (no-cache for /sw.js)
CREDITS.md                provenance and public-domain notes for the Songbook
docs/ipad-xcode.md        step-by-step Xcode, signing, install and troubleshooting
docs/release-checklist.md automated gates, Safari smoke test, MIDI hardware and failure-visibility checks
wrangler.jsonc            Cloudflare Workers Static Assets hosting for dist/
```

**The MIDI seam.** Components never call `navigator.requestMIDIAccess` or
mention CoreMIDI. They consume `MidiInputService`
(`getSnapshot`, `subscribe`, `onEvent`, `connect`, `selectInput`). The adapter
is chosen once in `src/midi/index.ts`.

**Hands come from the writing, not the keyboard.** Each note in an exercise
JSON file has `hand: "left" | "right"`. The parser groups simultaneous notes
across both staves into hand-by-hand steps; it never splits hands at a fixed
pitch. (In *Echo*, for example, the left hand plays above middle C.)

**Felt & Ink.** The palette is bottle-green felt, cream paper, a vermilion
stripe and butter yellow, with clay and celadon inks for left and right hands
(`--hand-left`, `--hand-right`). Flat ruled panels, tight radii and paper slips
replace shadowed cards. Type is locally bundled Bricolage Grotesque (display)
and Archivo (interface). Every control has a visible focus ring, large touch
targets and reduced-motion handling; live status changes are announced through
an `sr-only` live region.

## Local data and backup format

Settings, imported scores, exercise progress, run history and focus-session
aggregates are stored synchronously in `localStorage` under `tandem.*` keys.
Permanent focus-session detail is stored separately in the `tandem-sessions`
IndexedDB database so history can grow without filling `localStorage`. Nothing
leaves the device. In the iPad app this is the app's WKWebView storage. If
IndexedDB is unavailable or a write fails, pending session records stay queued
in `tandem.progress.v1`'s `sessions` array in `localStorage` and are retried on
the next launch.

Failure visibility is local-only too: Tandem sends no crash or analytics
report. Errors are recorded on the device and can be downloaded as a redacted
diagnostics file from **Progress**, so production issues are detected when a
user reports them. The conditions for revisiting that decision, and the release
checks for the diagnostics path, are in
[docs/release-checklist.md](docs/release-checklist.md).

| Key | Contents |
| --- | --- |
| `tandem.imports.v1` | compact simplified exercises saved in My music (never the original files); capped at 30 scores / 1,000,000 characters |
| `tandem.progress.v1` | per-exercise attempts, clean passes, best scores, review stage/date, lifetime focus-session totals (`sessionSummary`), any pending/legacy session records (`sessions`), and up to 10 compact run records per exercise (`runs`) (library, reading drill and imported IDs) |
| `tandem.practice.v1` | selected piece or reading drill, active strand, goal, mode (`wait`/`timed`/`step`), hands, tempo, loop range, clicks, accompaniment (`accompany`, `accompanyVolume`), tempo ladder (`tempoLadder`), keyboard, falling lane, suggested fingering (`fingerHints`), note names (`noteNames`), reading rhythm tap (`readingTap`) |
| `tandem.fingering.v1` | player finger overrides: exercise ID → note key (`beat:hand:midi`) → finger 1–5; kept out of exercise JSON and cleared when an import is deleted or replaced |
| `tandem.backup.v1` | last export/import timestamps and snooze date for the backup reminder |
| `tandem.shortcuts.v1` | action → physical key code |
| `tandem.metronome` | BPM and beats per bar |
| `tandem.sound.enabled`, `tandem.sound.volume` | app piano layer switch and volume |
| `tandem.focus-draft.v1` | in-progress Focus session draft, finalized into session history on recovery |
| `tandem.error-log.v1` | bounded local error-category log (category, timestamp, build version; no messages or content) |
| `tandem.pre-restore.v1` | safety copy taken before a backup restore or undo, used by Undo last restore |
| `tandem.restore-in-progress.v1` | marker for an interrupted restore or undo; recovery runs on the next launch |
| `tandem.storage-persistence.v1` | last result of requesting persistent browser storage |
| `tandem.chunk-reload-at` | timestamp of the last one-shot reload after a stale-chunk update, to prevent reload loops |
| `tandem.lock.restore` | short-lived fallback restore lock used when Web Locks is unavailable |

The `tandem-sessions` IndexedDB database has two stores: `sessions` (keyed by
session ID, indexed by `[startedAt, id]` for deterministic newest-first paging)
and `snapshots` (pre-restore copies of session detail referenced by the
localStorage safety copy).

The exported backup is a plain JSON file:

```json
{
  "app": "tandem",
  "kind": "backup",
  "version": 1,
  "exportedAt": "2026-12-28T21:00:00.000Z",
  "data": {
    "tandem.imports.v1": { "version": 1, "imports": [] },
    "tandem.progress.v1": { "version": 1, "exercises": {}, "sessions": [], "sessionSummary": { "count": 0, "totalMs": 0, "cleanPasses": 0, "firstStartedAt": null, "lastStartedAt": null, "lastActualMs": null }, "runs": {} },
    "tandem.practice.v1": { "exerciseId": "step-by-step", "mode": "wait", "accompanyVolume": 0.75 },
    "tandem.shortcuts.v1": { "startStop": "Space" },
    "tandem.metronome": { "bpm": 80, "beats": 4 },
    "tandem.sound.enabled": false,
    "tandem.sound.volume": 0.7,
    "tandem.fingering.v1": { "version": 1, "overrides": {} },
    "tandem.backup.v1": { "lastExportedAt": 1798501200000, "lastImportedAt": null, "snoozedUntil": null }
  }
}
```

On import Tandem checks the envelope (`app: "tandem"`, `kind: "backup"`,
supported `version`), rejects unknown `tandem.*` sections, validates each
section (including imported scores first, so progress/settings/fingering
choices referencing an import in the same backup resolve) and only then writes
everything and refreshes every view. A damaged file leaves existing data
untouched. Backups include the complete focus-session history in the progress
section's `sessions` array (and restore it into IndexedDB when available);
files over 10 MB are refused on export as well as import. Older version-1
backups that lack `sessionSummary`, `runs`, fingering overrides, backup meta or
the newer practise settings still import; missing fields are derived or fall
back to their defaults. Exporting or importing a backup stamps
`tandem.backup.v1` after the file is written/read.

## Exercise JSON files

Each file in `src/music/library/` is one exercise:

```json
{
  "id": "step-by-step",
  "track": "core",
  "unit": 1,
  "order": 1,
  "title": "Step by step",
  "subtitle": "Both hands climb and fall together in C position.",
  "key": "C major",
  "timeSignature": [4, 4],
  "baseBpm": 60,
  "source": "Original",
  "tip": "Keep both thumbs soft and let the hands move like one shadow.",
  "notes": [
    { "hand": "left", "pitch": "C3", "beat": 0, "duration": 1, "finger": 5 },
    { "hand": "right", "pitch": "C4", "beat": 0, "duration": 1, "finger": 1 }
  ]
}
```

- `track` is `"core"` or `"songbook"`; when omitted the parser treats a piece
  as `"core"`. Core units are 1–3 (unlocked in order); Songbook units are 4–6
  (always open, numbered 1–3 within the Songbook tab). Locally imported scores
  use the reserved track `"import"` with `unit: 0`, `order: 0` and live in
  `tandem.imports.v1`, never in `src/music/library/`.
- `unit` and `order` decide library order and, for the core, unlocking sequence.
- `beat` and `duration` are in quarter-note beats from the start of the piece.
- `pitch` is scientific pitch notation (`C4` = middle C, `Bb3`, `F#4`), within
  A0–C8 (MIDI 21–108).
- `finger` (1–5, optional) is printed beside the note.
- Notes sharing a `beat` across hands form one step in wait mode.
- Songbook pieces also carry `composer` and `license` (both required by the
  parser for `track: "songbook"`), plus an optional `sourceUrl` (`http://` or
  `https://`). The Practise view shows Composer and Licence when present and
  links Source when `sourceUrl` is set.

The JSON files are the source of truth at runtime. To edit the library more
comfortably, change `scripts/exercises/unit{1,2,3}.mjs` for the core or
`scripts/exercises/songbook.mjs` for the Songbook (bar-checked token notation)
and regenerate:

```bash
node scripts/generate-exercises.mjs
```

The generator validates bar lengths, pitch range, finger numbers, duplicate
ids and same-pitch collisions across hands before writing all 37 files.

## The iPad app (Stage 5)

The `ios/App` Xcode project wraps the production web build with Capacitor 9
using Swift Package Manager. A local Swift plugin, `TandemMidiPlugin`, talks to
CoreMIDI, auto-selects the piano, survives unplug/replug via setup
notifications and forwards note on/off (including velocity-0 shorthand) and
control changes to the same TypeScript event stream. `CoreMidiInputService`
validates those events; `getMidiInput()` selects it automatically on iPadOS.

```bash
npm run ios:sync   # build the web app, copy it into the Xcode project
npm run ios:open   # open ios/App/App.xcodeproj in Xcode
```

Full instructions — signing, running on the Simulator, installing on the iPad,
Developer Mode, CoreMIDI details and troubleshooting — are in
[docs/ipad-xcode.md](docs/ipad-xcode.md).

## Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Vite dev server (for development; the PWA worker is not registered) |
| `npm run build` | Type-check (`tsc -b`), build `dist/`, then generate `dist/sw.js` with `scripts/build-service-worker.mjs` |
| `npm run preview` | Serve the production build locally |
| `npm run deploy` | Manually build, then `wrangler deploy` to Cloudflare Workers Static Assets (pushes to `main` deploy automatically) |
| `npm run typecheck` | Type-check only |
| `npm test` | Vitest suite: import parsers, simplification, My music store, progress/run-history/heatmap, backup and backup nudge, exercise engine (including step-through and reading rhythm tap), accompaniment/preview, tempo ladder, bar review, fingering overrides, suggested fingering, chord naming/history, reading next-drill, diagnostics and PWA build output |
| `npm run test:e2e` | Build the production app, then run Playwright browser workflows in Chromium, Firefox and WebKit (startup and keyboard navigation, on-screen-key clean pass and unlock, practice lifecycle, Focus blocks, MusicXML/MXL/MIDI import, backup/restore/undo, diagnostics privacy, offline service-worker startup) |
| `npm run test:coverage` | Vitest suite with shuffled order and coverage report |
| `npm run bench` | Import-parsing and fingering micro-benchmarks (`vitest bench --run`) |
| `npm run check:cycles` | Check source import graph for new cycles |
| `npm run test:swift` | macOS Swift tests for `ios/MidiCore` (UMP decoding, host-clock conversion, session gating); CI runs them in the iOS Simulator job |
| `npm run lint` | Run oxlint across source, tests, scripts and Playwright files |
| `npm run ios:sync` | Build, then `cap sync ios` into the Xcode project |
| `npm run ios:open` | Open the Xcode project |
| `node scripts/generate-exercises.mjs` | Regenerate the 37 library JSON files |
| `node scripts/make-icons.mjs` | Regenerate `public/icon-{180,192,512}.png`, `icon-maskable-512.png` and the iOS app icon from the Tempo mark |

### Reproducible checks in this repository

- `npx tsc -b` (or `npm run typecheck`) and `npm run build` type-check and
  build the production bundle.
- `npm test` runs the Vitest suite against fixtures in `tests/fixtures/`
  (MusicXML two-staff/single-staff/multi-part, `.mxl`, MIDI format 0 and 1)
  covering chords, ties, backup/forward, voices, percussion/running status,
  printed fingerings, simplification warnings, the imports store,
  replace/delete progress cleanup, backup round-trip with imported IDs and
  storage-full errors; plus unit tests for the exercise engine (wait, timed,
  step-through, per-bar results, reading rhythm tap), accompaniment selection
  and lookahead, first-two-bars preview scheduling, tempo ladder, run history
  and bar heatmap, post-run bar review, suggested fingering and overrides,
  live chord naming and history, reading next-drill suggestions, IndexedDB
  focus-session migration/paging/cleanup/backup round-trip with localStorage
  fallback, backup metadata/nudge/round-trip with legacy backups, MIDI input
  preference, and the
  generated PWA manifest, icons, service worker output and build script chain.
- `node scripts/generate-exercises.mjs` deterministically regenerates the 37
  library JSON files (12 core + 25 Songbook).
- `npm run test:e2e` runs the Playwright browser suite in Chromium, Firefox and
  WebKit against the production `dist/` build served by `vite preview`,
  including service-worker offline startup.
- CI (`.github/workflows/ci.yml`) calls the shared security workflow (CodeQL +
  gitleaks), runs the unit/typecheck/lint/cycle/build job with `production-dist`
  artifact upload, a separate Playwright browser E2E job across all three
  engines, and a separately visible macOS iOS Simulator build job. `deploy`
  publishes that artifact only after every gate passes, smoke-tests the live
  site and rolls back automatically if the smoke test fails. Dependency
  scanning (`npm audit --audit-level=high`), Dependabot, and the
  triage/remediation SLA are documented in
  [docs/dependency-policy.md](docs/dependency-policy.md).
- `npm run ios:sync` copies the build into the Xcode project, and the
  `xcodebuild` Simulator command in
  [docs/ipad-xcode.md](docs/ipad-xcode.md) compiles it. Real Safari and
  physical MIDI checks, including the release-time CoreMIDI checklist and the
  accepted local-only failure-visibility decision, are in
  [docs/release-checklist.md](docs/release-checklist.md).
- Launching the built app in an iPad Simulator shows the native connection
  screen and starts the bundled CoreMIDI plugin; the Simulator has no piano,
  so live note input cannot be checked there.

### Verified during development

Automated browser and adapter harnesses were run during development from a
scratch directory outside the repository; the production-build browser flows
are now shipped as the Playwright suite (`npm run test:e2e`), while the
additional scratch checks drove:

- the exercise engine (wait/timed/loop/scoring/pause/stop edge cases, plus the
  newer step-through and bar-by-bar result tests);
- Chromium end-to-end flows with a fake Web MIDI port: connection, hot-plug,
  multi-device selection, sustain, velocity, metronome, sound settings, clean
  passes and unlocking, wait/timed/loop/hand/tempo controls, falling-lane and
  keyboard toggles, pause/resume, shortcuts and persistence, all focus block
  types and summaries, auto-start, stop-and-record on skip/timeout/end, progress
  and review-only-when-due, shortcut remapping, backup export/import (including
  rejecting foreign, malformed, newer-version and damaged files) and backup
  write rollback;
- responsive layout at desktop, iPad landscape/portrait and phone widths with
  no page-level horizontal overflow;
- `CoreMidiInputService` against a fake native bridge: payload normalisation
  (note on/off, velocity-0, CC 64, strict rejection of invalid data), lifecycle,
  device changes, unplug/replug, manual-selection precedence, error paths and
  host-time clock mapping;
- the production bundle with a simulated Capacitor iOS runtime and fake
  `TandemMidi` bridge: native copy, CoreMIDI start, device hot-plug,
  note/sustain events, input selection, practise-engine delivery and the
  start-error state;
- `npm run ios:sync`, an `xcodebuild` Simulator build and launching the app in
  an iPad Simulator, where the bundled plugin starts CoreMIDI and the app
  renders its native iPad connection screen.

Live CoreMIDI behaviour requires a USB MIDI piano and an iPad with a USB
adapter; the Simulator has no piano attached, so hardware MIDI input on iPad
is verified with the physical-device checklist in
[docs/ipad-xcode.md](docs/ipad-xcode.md), run as a release gate in
[docs/release-checklist.md](docs/release-checklist.md).
