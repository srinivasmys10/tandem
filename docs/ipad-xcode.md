# Running Tandem on an iPad with Xcode

Tandem ships as a small Capacitor app for iPadOS. The interface, exercise
library, scoring, focus sessions and progress are the same web build you use on
your computer or Android phone. The only native piece is a local Swift plugin,
`TandemMidiPlugin`, which listens to USB MIDI through Apple's CoreMIDI framework
instead of Chrome's Web MIDI.

There is no account, no server and no third-party MIDI library. Once installed,
the app runs entirely offline.

## What you need

- A Mac with Xcode installed (Tandem targets **iOS / iPadOS 16 or newer**).
- Node.js 24 or newer.
- An iPad on iPadOS 16 or newer, plus a cable to connect the piano:
  - **iPad with USB-C:** your piano's USB cable (USB-B or USB-C, depending on
    the piano) and, if needed, a USB-C adapter.
  - **iPad with Lightning:** Apple's Lightning to USB Camera Adapter (or a
    powered equivalent) and your piano's USB cable.
- A USB MIDI piano switched on. Most digital pianos are USB class-compliant, so
  no manufacturer driver should be needed on the iPad. Connect the cable to the
  piano's **USB MIDI** / **USB TO HOST** port, not a 5-pin **MIDI OUT** port; if
  your piano only has 5-pin MIDI, use a USB MIDI interface.
- A free Apple ID is enough for installing on your own iPad. A free account's
  signature expires after seven days and the app must be reinstalled from Xcode
  to renew it; a paid Apple Developer account signs for a year.

## 1. Build the web app and sync it into the Xcode project

From the project folder:

```bash
npm install
npm run ios:sync
```

`ios:sync` runs the production build (`tsc -b && vite build`) and then
`cap sync ios`, which copies `dist/` into `ios/App/App/public`, refreshes the
Capacitor configuration and updates the Swift package manifest. Re-run it after
any web-code change.

The iOS project is already generated and checked in under `ios/`. It uses
Swift Package Manager (Capacitor's `CapApp-SPM` package), not CocoaPods, so
there is no `pod install` step.

## 2. Open the project in Xcode

```bash
npm run ios:open
```

or open `ios/App/App.xcodeproj` by hand.

In the left sidebar select the **App** project, then the **App** target under
*Targets*, and open the **Signing & Capabilities** tab:

1. Tick **Automatically manage signing**.
2. Choose your **Team** (your Apple ID's Personal Team is fine).
3. If Xcode says the bundle identifier `app.tandem.practice` is already taken,
   change it to something unique, for example `com.yourname.tandem`. The web
   app does not depend on the bundle identifier.
4. Confirm the deployment target is iOS 16.0 or later.

No capability or permission entry is needed for USB MIDI:

- CoreMIDI does not show a permission prompt for USB devices, and Tandem does
  not use Bluetooth MIDI, so there is no Bluetooth usage key.
- The app declares no network entitlement or ATS exception. It never calls the
  network at runtime.
- `Info.plist` already allows landscape and portrait on iPad.

## 3. Try it in the Simulator first

Choose any **iPad** simulator from the scheme selector in the Xcode toolbar
(for example *iPad (A16)*) and press **Run** (⌘R).

The Simulator has no piano attached, so Tandem opens on the **Live** view in its
"No piano found" state. That is expected. You can open **Practise** and try the
on-screen keyboard, the exercise player, a focus session, progress and backup
export/import. If your Mac has a MIDI keyboard connected, the Simulator usually
passes it through to CoreMIDI and Tandem will find it there too.

Command-line build check (no signing):

```bash
xcodebuild -project ios/App/App.xcodeproj -scheme App \
  -configuration Debug -sdk iphonesimulator \
  -destination 'generic/platform=iOS Simulator' \
  CODE_SIGNING_ALLOWED=NO build
```

## 4. Install on your iPad

1. Connect the iPad to the Mac with a cable (or use Wi-Fi debugging once the
   device has been paired).
2. In Xcode's scheme selector choose your iPad instead of a simulator. If it
   is not listed, open **Window → Devices and Simulators** and trust the Mac on
   the iPad when asked.
3. Press **Run** (⌘R). Xcode builds, signs and installs Tandem.
4. On first launch, iPadOS may say the developer is not trusted:
   - Go to **Settings → Privacy & Security → Developer Mode**, turn it on and
     restart the iPad (iPadOS 16 and later).
   - If asked, also trust your developer certificate under **Settings →
     General → VPN & Device Management**.
5. Open Tandem, connect your piano to the iPad with its USB cable or adapter,
   switch the piano on, and tap **Look for piano** if it does not appear within
   a second.

A familiar test: play a few notes on your piano. The keys on screen should light
vermilion, the top-right pill should read **Piano connected**, and holding the
sustain pedal then releasing keys should leave them butter yellow until the
pedal lifts. Then open **Practise** and play the first exercise on the piano.

## How the iPad MIDI path works

The web app only knows the `MidiInputService` interface (`getSnapshot`,
`subscribe`, `onEvent`, `connect`, `selectInput`). Components never call
`navigator.requestMIDIAccess`.

```text
src/midi/index.ts           getMidiInput(): picks the adapter once
  ├─ browser  → WebMidiInputService   (src/midi/webMidi.ts, Web MIDI)
  └─ iPad app → CoreMidiInputService  (src/midi/coreMidi.ts)
                     │  Capacitor bridge: registerPlugin('TandemMidi')
                     ▼
ios/App/App/TandemMidiPlugin.swift     native plugin, CoreMIDI
ios/App/App/CapacitorView.swift        registers the plugin before the web view loads
```

`src/platform.ts` decides which adapter to use: inside the Capacitor iPad app
(`Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'ios'`) the app
uses CoreMIDI; in every browser, including Safari on iPad, it uses Web MIDI.
The Live view's connection copy also switches to iPad/CoreMIDI wording in the
native app.

### The Swift plugin

`TandemMidiPlugin` is a plain local Capacitor plugin (`CAPPlugin` +
`CAPBridgedPlugin`, JavaScript name `TandemMidi`). It is compiled directly into
the App target and registered by `TandemBridgeViewController` in
`CapacitorView.swift`, so `npx cap sync ios` can regenerate
`capacitor.config.json` and `Package.swift` without losing it.

What it does:

- **Starts CoreMIDI** with `MIDIClientCreateWithBlock` and a MIDI 1.0 protocol
  input port (`MIDIInputPortCreateWithProtocol`). It exposes four promise
  methods to JavaScript: `start`, `stop`, `getInputs`, `selectInput`.
- **Enumerates sources** with `MIDIGetNumberOfSources` / `MIDIGetSource`,
  skipping endpoints marked offline. Each input is reported with an id
  (`coremidi-<uniqueID>`), display name, manufacturer and `connected`.
- **Picks an input automatically**: piano-named inputs (`piano`, `keyboard`,
  `keys`, `usb-midi`) and inputs from well-known digital-piano brands (Yamaha,
  Roland, Kawai, Casio, Korg, Nord and others) rank highest; virtual loopback
  ports (`IAC Driver`, `loopMIDI`, etc.) rank lowest, and ties keep the first
  source. If you choose another input in the app, that manual choice takes
  precedence over the automatic pick (including across rescans) and is kept
  while the input is present. CoreMIDI events are serialised on a private
  queue, and each `start` bumps a session token so events or device changes
  from a stopped session are ignored.
- **Handles hot-plug**: every CoreMIDI `.msgSetupChanged` notification
  re-enumerates sources, reconnects the active source when it returns and emits
  a `devicesChanged` event. No tap on **Look again** is needed after replugging
  the piano.
- **Parses incoming packets**: 32-bit MIDI 1.0 channel-voice UMPs (message type
  0x2) and 64-bit MIDI 2.0 channel-voice UMPs (type 0x4, scaled down to 7-bit
  values) become `midiEvent` payloads. The native input port is created with the
  MIDI 1.0 protocol, so standard USB MIDI pianos are the supported target; the
  MIDI 2.0 decoder is unit-tested and kept for forward compatibility, but real
  64-bit UMP delivery to a MIDI 1.0 port has not been verified on hardware:
  - `noteon` with `note`, `velocity` and 1-based `channel`
  - `noteoff` with `note`, `velocity` and `channel` (Note On with velocity 0 is
    normalised to Note Off)
  - `controlchange` with `controller` and `value` (CC 64 is the sustain pedal)

  The plugin timestamps every packet from CoreMIDI's own packet host time
  (converted with `mach_timebase_info`, falling back to `CACurrentMediaTime`
  when the packet time is unavailable), so timing does not depend on when
  JavaScript gets around to reading the event. `CoreMidiInputService` strictly
  validates each payload (channel 1–16, data bytes 0–127; invalid events are
  dropped rather than guessed), maps the host timestamp onto the
  `performance.now()` clock using a calibrated minimum offset that is
  re-measured in a sliding 30-second window and reset when the app returns to
  the foreground, and forwards it through the same `onEvent` stream that Web MIDI
  uses. All other message types
  are ignored safely.

### Trying the CoreMIDI adapter without a piano

`CoreMidiInputService` accepts an injectable bridge in its constructor
(`new CoreMidiInputService(fakeBridge)`). The TypeScript mapping — note on/off,
velocity-0 shorthand, CC 64, invalid payloads, device changes, unplug/replug,
manual selection, start errors — can be exercised with that fake bridge in Node
or a test page, without CoreMIDI hardware. The native Swift file is also
type-checked and compiled by the Simulator build command above.

## Release metadata, privacy manifest and App Store validation

The marketing version in `ios/App/App.xcodeproj/project.pbxproj`
(`MARKETING_VERSION`) is kept equal to `package.json` (`0.1.0`). The CI
`ios-simulator` job overrides `MARKETING_VERSION` from `package.json` and sets
`CURRENT_PROJECT_VERSION` from the GitHub run number so every build can be
traced to a web release; the checked-in build number remains `1` for local
builds. When bumping the web version, update both `package.json` and
`MARKETING_VERSION` (the native-plugin test fails if they diverge).

`ios/App/App/PrivacyInfo.xcprivacy` declares no tracking and no collected data,
and the required-reason APIs used by the Capacitor shell and file sharing
(`UserDefaults` and file timestamps). It is included in the App target's
**Copy Bundle Resources** phase.

These App Store steps need Xcode and an Apple Developer account, so they are
manual release gates rather than CI checks:

1. In Xcode open **Product → Archive**, select the archive in the Organizer,
   and click **Validate App**. Fix any privacy-manifest or version warning.
2. In the Organizer choose **Generate Privacy Report** and confirm it lists
   no tracking, no collected data and only the expected required-reason APIs.
3. Check the archived build's `Info.plist` (`CFBundleShortVersionString` equals
   `package.json`; `CFBundleVersion` is the CI run number or local build).
4. Upload to TestFlight (or export an ad-hoc build) and launch it on an iPad
   once to confirm the bundled web app starts under the CSP meta tag.
5. Record the Xcode version, archive validation result and device check in the
   release notes or pull request. If no Mac with Xcode is available, state
   that archive validation was not run rather than marking it passed.

## Troubleshooting

**Tandem stays on "Let's hear your piano" on the iPad**

- Check the cable is in the piano's **USB MIDI** / **USB TO HOST** port, not the
  round **MIDI OUT** port. Cables that only carry power (some charger cables)
  will not enumerate as MIDI — use a known data cable.
- If your piano only has a 5-pin **MIDI OUT** port, connect it through a USB
  MIDI interface.
- Switch the piano on after connecting it, and tap **Trust** if iPadOS asks
  whether to trust the accessory.
- If you use a Lightning Camera Adapter, make sure it is Apple's adapter or a
  powered one; passive adapters often cannot power the piano's USB port.
- Close other apps that might be holding the piano, then unplug and replug the
  USB cable. Tandem re-enumerates automatically. The **Your piano** panel's
  "Piano not showing up?" list is written for this situation.
- Tap **Look for piano** to rescan manually.

**The top-right pill says "CoreMIDI needed" or the Live screen says the plugin is missing**

The Swift plugin was not compiled into the running app. Confirm
`ios/App/App/TandemMidiPlugin.swift` is listed under the App target's
*Build Phases → Compile Sources* and that `CapacitorView.swift` is the
`CAPBridgeViewController` subclass registering it. Then run `npm run ios:sync`
and rebuild from Xcode (Product → Clean Build Folder, then Run).

**The app opens to an old version of Tandem**

Run `npm run ios:sync` after every web change, then rebuild in Xcode. The web
bundle is copied into `ios/App/App/public` at sync time; Xcode does not run Vite.

**The cable comes loose mid-session**

Tandem clears held keys and stops the pass, shows "Piano unplugged" on Live, and
picks the input back up when it returns. Plug the cable back in; if it does not
return within a second, tap **Look again**. A pass that was interrupted is not
saved as a clean pass.

**Xcode cannot install: "Untrusted Developer" or "Developer Mode disabled"**

Enable **Developer Mode** in Settings → Privacy & Security (restart required),
and trust the developer certificate under Settings → General → VPN & Device
Management. With a free Apple ID, reinstall from Xcode if the app stops opening
after about seven days.

**Signing error: bundle identifier is not available**

Change the bundle identifier on the App target's Signing & Capabilities tab to
a unique value, for example `com.yourname.tandem`, and Run again.

**My progress on my computer is not on the iPad**

Progress is stored locally in the app's WebView (`localStorage` and IndexedDB),
not in iCloud and not on any server. On your computer open
**Progress → Backup & restore → Export backup**, then transfer the JSON file to
the iPad (AirDrop, Files, iCloud Drive — anything you like). On the iPad open
**Progress → Import backup** and pick the file. The same backup moves progress, focus sessions,
practise settings, keyboard shortcuts, metronome and sound settings. Deleting
the app removes its local data, so export a backup first if you want to keep it.
On the iPad, **Export backup** opens the system share sheet so the JSON file can
be saved to Files or sent elsewhere; cancelling the share sheet does not count
as an export. Restoring shows the backup date and contents and asks for
confirmation first, and keeps a safety copy of the previous data on the device.
Spot-check the share sheet on a physical iPad after changing the native plugin.

**I don't want to install the iPad app at all**

Tandem also runs as a normal web app on any computer in a browser with Web MIDI
(Chrome or Edge), and as an installable PWA on Android phones in current Chrome.
See the main [README](../README.md).

## Updating the app later

After changing web code:

```bash
npm run ios:sync
npm run ios:open   # then Run in Xcode
```

After changing `TandemMidiPlugin.swift`, just rebuild and Run in Xcode. If you
add another local Swift file, add it to the App target's *Compile Sources*
build phase. `npx cap sync ios` is safe to run at any time: the plugin is
registered by `CapacitorView.swift`, not by a generated plugin list.

## Physical-device MIDI test checklist

Hardware-dependent CoreMIDI behaviour cannot be fully exercised by the
Simulator or CI. Before releasing a change to `TandemMidiPlugin.swift` or
`CoreMidiInputService`, run this checklist on a physical iPad with a USB MIDI
piano (the release gate and required subset for other releases are in
[docs/release-checklist.md](release-checklist.md)):

1. **Connect** — launch Tandem with the piano already on. Within a second the
   top-right pill reads **Piano connected** and the correct input appears under
   **Your piano**.
2. **Hot-plug and replug** — unplug the USB cable mid-session. Live shows
   **Piano unplugged** and held keys clear; plug it back in and confirm the
   device recovers without tapping **Look again**.
3. **Note mapping** — play several white and black keys across the piano's
   range; the corresponding on-screen keys light vermilion.
4. **Sustain pedal** — hold CC 64, release the keys, confirm they stay butter
   yellow, then release the pedal and confirm they clear.
5. **Input selection** — with two MIDI inputs available, choose the second one
   in **Your piano**, replug it, and confirm the manual choice is kept.
6. **Practise lifecycle** — start a Practise exercise from the piano, pause and
   resume, and confirm the pass scores and completes normally.
7. **Background/foreground and clock offset** — send Tandem to the background
   and reopen it; confirm the piano reconnects and audio resumes after any
   interruption. Then lock or sleep the iPad for at least two minutes, wake it,
   and play a short Practise exercise: note timestamps must stay aligned with
   the sound (no clicks scored seconds late) and the timing grade must not drift
   systematically after the sleep. This is the real-device check for the
   CoreMIDI host-clock offset reset; it cannot be reproduced in the Simulator.
8. **Orientation** — rotate the iPad between portrait and landscape and confirm
   the Live and Practise layouts remain usable.
