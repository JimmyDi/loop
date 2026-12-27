# Desktop release smoke checks

Use two clean test environments per OS and processor combination in the
[Desktop support table](README.md#operating-systems-and-processors). Use disposable profiles,
synthetic projects and no active tasks. Keep system security controls enabled. Record security
prompts and stop if policy blocks installation or launch. Preserve shared CLI and Web data.

## Select the artifacts

- **Clean install** uses the candidate version B. Record its root package version, source commit,
  workflow run and exact installer name. For published assets, match the target prefix and verify
  each downloaded file against the corresponding release's `SHA256SUMS` before use.
- **Upgrade** starts from an earlier update-enabled release A on the same target. Record both
  `desktop-vX.Y.Z` tags. Check that `desktop-stable` serves a `stable.json` with version B and
  the correct [platform entry](scripts/release-manifest.ts). Its URL must identify the B update
  asset and its signature must match the trimmed contents of the corresponding `.sig` file.
  Stop on a mismatch. If stable changes during testing, repeat with a matching release pair.
- The [Desktop workflow](../../.github/workflows/desktop.yml) currently uses ad-hoc macOS signing
  and unsigned Windows executables. Record platform signing separately from Tauri update signing.
  Manual builds with publication disabled can exercise installation, startup and removal only.
  Their updater is disabled. The [CI smoke test](scripts/app-smoke.ts) launches a built executable
  directly. Neither result demonstrates a signed upgrade.

## macOS

Run separately on Apple Silicon (`darwin-aarch64`) and Intel (`darwin-x86_64`) for each supported
macOS version. Use a DMG for installation and the matching `.app.tar.gz` for the updater.

- [ ] **Install B.** Mount the DMG, copy Loop to Applications and eject the image. Confirm a single
  Loop.app in Applications and the expected version in Finder’s Get Info.
- [ ] **First cold launch.** With Loop fully stopped, open the installed app from Applications.
  Confirm the main window loads, Settings responds and **Loop → About Loop** reports B. Quit with
  Command-Q and confirm Loop and its backend exit in Activity Monitor.
- [ ] **Check from A.** In the second environment install A from its DMG, eject it and launch from
  Applications. Confirm A in About Loop and open a synthetic project. On startup, hover or focus
  the download button beside Settings. It should offer B and leave A running until clicked.
- [ ] **Upgrade.** Click the B offer and observe download progress. Let Loop verify, install and
  restart while idle. Confirm B in About Loop, the project remains listed and Settings opens.
  Quit and reopen from Applications. Confirm B persists without another offer for B.
- [ ] **Uninstall both copies.** In each environment quit Loop and move the installed Loop.app to
  Trash. Confirm it is absent from Applications and no Loop app or bundled backend remains running.

## Windows

Run separately on Windows 10 and 11 x64 (`windows-x86_64`). Use the target's NSIS `.exe` for
installation and check the matching `.exe` update entry. Record WebView2 Runtime availability.

- [ ] **Install B.** Run the installer, allow WebView2 setup if requested and finish with automatic
  launch cleared if offered. Confirm one Loop entry in Apps & features or Installed apps.
- [ ] **First cold launch.** Observe the first launch, whether started by setup or from the installed
  executable. Expect a responsive main window and working Settings. In Task Manager open the running
  executable's file location and confirm B under Properties → Details → Product version. Quit and
  verify the app and its bundled backend exit.
- [ ] **Check from A.** In the second environment install and launch A. Verify the running file's
  product version and open a synthetic project. Hover or focus the download button beside Settings
  after the startup check. Expect B while A continues running until clicked.
- [ ] **Upgrade.** Click the B offer and observe progress. Let verification, NSIS installation and
  restart finish while idle. Verify the running file now reports B, Settings opens and the project
  remains listed. Quit and relaunch the installed app. Expect B with no repeat offer for B.
- [ ] **Uninstall both copies.** Quit Loop in each environment and uninstall through Apps & features
  or Installed apps. Confirm the entry and installed executable disappear, shortcuts created by
  setup are removed and no Loop app or bundled backend remains running in Task Manager.

## Release gate record

Copy this table into the release review for each OS build and target. Record actual observations
and sanitized evidence references. Keep logs, screenshots, personal paths and signing material out
of the record. This template records no device results. All targets start **Unverified**.

| Field | Value to record |
| --- | --- |
| Run | UTC date, OS version and build, CPU, target, WebView2 if applicable |
| Identity | A and B versions, commits, run IDs, tags, installer names and checksum results |
| Trust | Platform signing and prompts, stable version, target asset and signature match |
| Clean install / cold launch | Separate results, observed version, UI and shutdown observations |
| Update check / upgrade | Separate results, offered version, versions before and after restart and relaunch, project retention |
| Removal | Results for clean and upgraded installations, remaining processes or files |
| Decision | Pass or Hold, evidence reference, blocker and retest result |

Mark each step **Pass**, **Fail** for an observed discrepancy, or **Unverified** with the missing
prerequisite or reason. Missing hardware, installers, signing inputs or an eligible update pair
leave affected steps unverified. A hidden button alone cannot prove a successful check. A manual
reinstall cannot satisfy the upgrade step. Record the last working version and any recovery needed.

The [publication script](scripts/publish.ts) publishes assets before updating stable. Until stable
points to B, keep the live upgrade pending. This manual gate tracks validation completion and does
not pause the workflow. Mark **Hold** for any failure or unverified step. Mark **Pass** only after
all steps pass on every target and OS combination for the same B. Retest affected steps after a fix.
