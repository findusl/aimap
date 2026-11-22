# Browser tests

From the repository root, install the test runner and headless Chromium once
using Node.js 20 or later and npm.

```sh
cd 8_tooling/e2e
npm ci
npx playwright install --only-shell chromium
```

Run the suite from this directory.

```sh
npm test
```

The runner serves `6_frontend/` at `http://127.0.0.1:4173` for the duration
of the run. To test an already running frontend, provide its entry URL.

```sh
AIMAP_BASE_URL=http://127.0.0.1:8080/aimap/ npm test
```
