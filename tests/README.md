# Firestore storage integration tests

Run from the repository root with Node 22+, Chromium and a disposable Firestore emulator. The suite **clears the local demo-typewriter database** on 127.0.0.1 port 8787 and loads the working copy of `firestore.rules`. It uses mock authentication claims and isolated browser profiles. All Firestore reads and writes go to the emulator.

Start the Cloud SDK Firestore emulator with the launcher from its installation directory. Emulator 1.23.0 uses Java 25.

```sh
"$(gcloud info --format='value(installation.sdk_root)')/platform/cloud-firestore-emulator/cloud_firestore_emulator" \
  --host 127.0.0.1 --port 8787 --project_id demo-typewriter --rules firestore.rules
```

In a second terminal, install the test-only dependencies in a temporary directory. Set `CHROMIUM` if your executable is elsewhere.

```sh
deps=$(mktemp -d)
npm install --prefix "$deps" firebase@10.8.0 @firebase/rules-unit-testing@3.0.4 playwright-core@1.66.0
CHROMIUM=/usr/bin/chromium NODE_PATH="$deps/node_modules" node tests/firestore.cjs
```

The suite uses the app's Firebase compat SDK with long polling for the local emulator. It serves the app and SDK from disk through Playwright, blocks the service worker, inspects WebChannel requests, and uses the browser's IndexedDB. Expected logs include permission denials, offline network errors and injected failures. A failed assertion or unhandled page error exits nonzero.

Pass one or more test names to run a subset, for example `node tests/firestore.cjs migration deletion` with the same environment variables.

| Test | Spec criteria | Method |
| --- | --- | --- |
| rules | 10, 12, 14, 15 | Verified, anonymous, unverified, unrelated and admin claims against the proposed rules |
| large | 1–4, 9, 11, 12 | Two writer profiles, public Station reader, captured requests, replay deferral, daily backup |
| migration | 5–8, 16, 18 | Seeded legacy and local data, Unicode paste, simultaneous sign-ins, missing verification page |
| deletion | 13, 19 | Offline reload, renumbering, rejected second batch, tombstone and server inspection |
| backups | 9, 17 | Byte sizes, interrupted backup, missing part, retention and old inline restore |
| guards | 1, 7, 10 | Future client version, guest Station and sync status through a failed commit and retry |
| recovery | 7, 19 | Interrupted multi-batch edit, blank local copy reusing an existing ID |
| stationAdmin | 4, 12, 15, 16 | Overflow, admin edits, owner stamps, admin listing, cleanup |
| stationPagehide | Review fix 1 | Captured metadata-only write, offline reload and reconnect, intact live and non-live publications after private deletion and reset |
| stationEmpty | Review fix 2 | Zero counts, empty index, public reader without page requests, reload and manual unpublish |
| idbRecovery | Closed connections | Close before local save, read, removal and checkpoint. Check stored manuscript and baseline, status, version upgrade and retry limit without reloading |
| stationLegacyRecovery | Inline Station | Migrate 461 private pages with 463 public pages, block stale pushes and use Safety Archive to recover. Inspect downloaded JSON before and after |
| stationPageRecovery | Indexed Station | Repeat with page documents. Verify the index, every body, saved IDs, word counts and a safe update after reload |
| localAhead | Private migration | Preserve 463 local pages over 461 legacy pages and protect a subsequent Station-only page in the same session |
| stationRace | Concurrent publication | Advance the public revision between preflight and commit. Try equal counts with different IDs and matching IDs with newer text |
| dialogs | In-app dialogs | Drive the shared in-app dialog through its `data-testid` selectors: create-book confirm / cancel / Escape / empty name / Enter, titled `createNewBook` path with no dialog, single-instance rejection, update-Station confirm and cancel-pushes-nothing, restore merge / replace / cancel-changes-nothing, and Enter in Restore merging (never replacing) |

The suite leaves production rules, Firebase Auth and GitHub Pages untouched. Production deployment is a separate reviewer step.
