import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './visual',
  outputDir: '../../.local/visual-tests/results',
  snapshotPathTemplate: '{testDir}/../../../.local/visual-tests/references/{projectName}/{arg}{ext}',
  updateSnapshots: 'none',
  use: { baseURL: 'http://127.0.0.1:4179', deviceScaleFactor: 1 },
  projects: [375, 1280].map(width => ({
    name: width + 'px',
    use: { viewport: { width, height: 900 } },
  })),
  webServer: {
    command: 'python3 -m http.server 4179 --bind 127.0.0.1 --directory ../../6_frontend',
    url: 'http://127.0.0.1:4179/index.html',
  },
});
