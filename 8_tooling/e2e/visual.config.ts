import { defineConfig } from '@playwright/test';

// Chromium uses the last --disable-features argument. Preserve the list from Playwright 1.65.1.
const macVisualDisabledFeatures = [
  'AvoidUnnecessaryBeforeUnloadCheckSync',
  'DestroyProfileOnBrowserClose',
  'HttpsUpgrades',
  'HttpsFirstBalancedModeAutoEnable',
  'LensOverlay',
  'MediaRouter',
  'PaintHolding',
  'ThirdPartyStoragePartitioning',
  'AvoidCorsURLLoaderRestartOnRedirect',
  'TcpPortRandomizationWin',
  'OptimizationHints',
  'NetworkTimeServiceQuerying',
  'AimEnabled',
  'PreconnectToSearch',
  'msForceBrowserSignIn',
  'msEdgeUpdateLaunchServicesPreferredVersion',
  'OverlayScrollbar',
];

const port = Number(process.env.AIMAP_VISUAL_PORT ?? 4179);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('AIMAP_VISUAL_PORT must be a valid TCP port.');
}
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './visual',
  outputDir: process.env.AIMAP_VISUAL_OUTPUT_DIR ?? '../../.local/visual-tests/results',
  updateSnapshots: 'none',
  use: {
    baseURL,
    deviceScaleFactor: 1,
    launchOptions: {
      args: process.platform === 'darwin' ? ['--disable-features=' + macVisualDisabledFeatures.join(',')] : [],
    },
  },
  projects: [
    { width: 320, compact: true, capture: false, grepInvert: /@phone-reference/ },
    { width: 375, compact: true, capture: true },
    { width: 768, compact: false, capture: false, grepInvert: /@compact/ },
    { width: 800, compact: false, capture: true, grep: /@rule-list/ },
    { width: 1280, compact: false, capture: true, grepInvert: /@compact/ },
  ].map(({ width, compact, capture, grep, grepInvert }) => ({
    name: width + 'px',
    grep,
    grepInvert,
    metadata: { compact, capture },
    use: { viewport: { width, height: 900 } },
  })),
  webServer: {
    command: `python3 -m http.server ${port} --bind 127.0.0.1 --directory ../../6_frontend`,
    url: `${baseURL}/index.html`,
  },
});
