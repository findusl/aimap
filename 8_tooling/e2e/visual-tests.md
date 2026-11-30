# Visual regression tests

Capture full-page views in Chromium at 375 × 900 and 1280 × 900 CSS pixels, at device scale factor 1. Capture the saved rules list at 800 × 900 as well, where its desktop columns first appear.

- The first-visit overview shows the empty-state message and the **Add connection** button. Check that the empty state reads clearly on a phone and a desktop.
- The saved connections overview shows a long mailbox name, a connection in dry run, a reconnecting connection, and a failed start. Check the names, statuses, and failure message. The phone reference shows all rows collapsed. A second phone reference shows the first row expanded with its full server address and controls.
- A separate phone reference shows a crowded connection between two ordinary rows. The same collapsed row shows the long mailbox name, **Not connected** status, **Dry run** marker, known failure reason and **Manage**. Check that the name and reason wrap and that the status and disclosure remain readable.
- The connection editor shows login credentials and a port validation error. Check field alignment and whether the error stays associated with **Port**.
- The saved rules list shows three rules in evaluation order. Check that the move path, mark-as-read action, and continue-or-stop setting stay associated with their rule. Check that the first and last rules show the appropriate disabled reorder button. At 800 pixels, check that the long rule title and folder path wrap within their columns and that the controls remain readable.
- The action history shows six records with distinct messages and all outcomes, including a failed move and its subsequent skipped action. Check the long subject, sender address and folder path, the dry-run marker, and the placement of outcomes and reasons. A move marked **Already done** carries the concurrent-change advisory.
- The rule editor shows a group containing a text condition. Check the nested controls, their labels and the available width.

The browser checks run at 375 × 900 and 1280 × 900, plus 320 × 900 and 768 × 900 without captures. They check horizontal fit and control text, the availability of collapsed and expanded controls on the phone, and keyboard focus and operation after the connection list refreshes or the viewport changes. Only the populated rules list runs at 800 × 900.

A short-viewport connection check widens a scrolled overview with **Manage** focused, then narrows it while the **Delete connection?** dialog is open. It verifies that the focused control is in view after each transition, including after Escape closes the dialog.

Run `npm run test:visual` from this directory after installing the locked dependencies and Playwright Chromium. References and failure images live under the repository's ignored `.local/visual-tests/`. On a fresh checkout, generate missing references from a known-good revision with `npm run test:visual -- --update-snapshots=missing`, inspect all new images, then run the comparison. Use the same OS, fonts and locked browser version for subsequent runs.

The macOS visual runner disables Chromium's `OverlayScrollbar` feature to keep native select chevrons in the approved position. Chromium uses the last `--disable-features` argument, so the visual runner carries forward Playwright's disabled Chromium features. Check that list against the locked Playwright version when upgrading it.

## Reviewing a difference

Open the expected, actual and diff images from the failing test output. Inspect the entire changed view and compare its other reference width when available. Match each visible change to the requested change and the browser UI contract. For example, adding a field may move Save downward, while clipping its label violates the contract. Fix regressions and rerun. If the change is unexplained, keep the reference and investigate the data, rendering environment or implementation.

When every difference in an image is intentional, update that case with e.g. `npm run test:visual -- --project=375px -g "connection editor" --update-snapshots=changed`. Record which scene and width changed and why in the work summary. Rerun the suite without update flags. Keep the PNGs local.
