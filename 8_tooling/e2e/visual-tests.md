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

## Compare the current UI

Run these commands from `8_tooling/e2e/`.

```sh
npm ci
npx playwright install --only-shell chromium
npm run test:visual
```

[The baseline manifest](visual-baselines.json) records the approved Git commit for each scene and viewport. The comparison renders that commit's frontend with its own scene data and compares it with the current working tree on the same host. Start with a checkout containing the baseline commits. A fresh checkout needs no reference images. Matching screenshots keep their approved revisions.

Open the `index.html` path printed by the comparison. For a changed screenshot, review the before, after and highlighted difference together. For a new or removed screenshot, inspect the available image. The command exits with 0 for a match, 1 for differences ready to review and 2 for an incomplete comparison. Resolve browser check or render failures before approving. The latest machine-readable report is `.local/visual-tests/report.json`. Git stores the manifest. Images and reports stay in `.local/`.

Equal-size screenshots match when alpha is unchanged and at most 32 pixels differ by at most one level in each RGB channel.

When adding or retiring a capture, update the [scene and viewport inventory](visual/captures.json) alongside its browser test. Each run checks this inventory so a skipped capture can be distinguished from an intended removal.

The comparison picks an available loopback port for both candidate and approved renders. Set `AIMAP_VISUAL_PORT` to an available TCP port to override the automatic selection.

The macOS visual runner disables Chromium's `OverlayScrollbar` feature to keep native select chevrons in the approved position. Chromium uses the last `--disable-features` argument, so the visual runner carries forward Playwright's disabled Chromium features. Check that list against the locked Playwright version when upgrading it.

## Reviewing a difference

Inspect the entire affected view and its other reference width when available. Match each visible difference to the intended change and the browser UI contract. For example, adding a field may move Save downward, while clipping its label requires a fix.

Commit the rendering inputs, compare again, then approve each reviewed scene and viewport individually. This command approves the connections overview at 375 px.

```sh
npm run visual:accept -- connections 375px
```

Acceptance updates that screenshot's entry, or removes it for an intentional removal. Other screenshots keep their own baselines. Leave unresolved differences open, fix them, then rerun the full comparison. This also compares previously accepted screenshots against their approved appearance. Commit the manifest changes separately and record which views changed and why.

Each approved commit must be in the history of the revision under test. Finish any planned squash or rebase before accepting screenshots, then merge in a way that preserves those commits. If history has already been rewritten, restore affected entries from the last shared manifest and compare the rewritten source before accepting again. On a pull request, the same comparison runs against the proposed merge and publishes its review report on differences.
