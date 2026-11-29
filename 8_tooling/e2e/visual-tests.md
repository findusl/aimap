# Visual regression tests

Capture four full-page views in Chromium at 375 × 900 and 1280 × 900 CSS pixels, at device scale factor 1.

- The saved connections overview shows a long name and server address with dry run enabled. Check wrapping and whether all actions fit.
- The connection editor shows login credentials and a port validation error. Check field alignment and whether the error stays associated with Port.
- The action history shows all outcomes along with a long subject, sender address, and destination path. A move marked **Already done** shows the concurrent-change advisory. Check wrapping, the dry-run marker, and the association between each outcome, its action and any reason or advisory.
- The rule editor shows a group containing a text condition. Check the nested controls, their labels and the available width.

Run `npm run test:visual` from this directory after installing the locked dependencies and Playwright Chromium. References and failure images live under the repository's ignored `.local/visual-tests/`. On a fresh checkout, generate missing references from a known-good revision with `npm run test:visual -- --update-snapshots=missing`, inspect all new images, then run the comparison. Use the same OS, fonts and locked browser version for subsequent runs.

The macOS visual runner disables Chromium's `OverlayScrollbar` feature to keep native select chevrons in the approved position. Chromium uses the last `--disable-features` argument, so the visual runner carries forward Playwright's disabled Chromium features. Check that list against the locked Playwright version when upgrading it.

## Reviewing a difference

Open the expected, actual and diff images from the failing test output. Inspect the entire changed view and its other width. Match each visible change to the requested change and the browser UI contract. For example, adding a field may move Save downward, while clipping its label violates the contract. Fix regressions and rerun. If the change is unexplained, keep the reference and investigate the data, rendering environment or implementation.

When every difference in an image is intentional, update that case with e.g. `npm run test:visual -- --project=375px -g "connection editor" --update-snapshots=changed`. Record which scene and width changed and why in the work summary. Rerun all eight comparisons without update flags. Keep the PNGs local.
