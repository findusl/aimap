import { defineConfig } from '@playwright/test';

const externalURL = process.env.AIMAP_BASE_URL;
const localURL = new URL('http://127.0.0.1:4173');

export default defineConfig({
  testDir: './tests',
  globalSetup: './fixtures/build.ts',
  workers: 1,
  use: { baseURL: externalURL || localURL.href },
  webServer: externalURL ? undefined : {
    command: 'sirv ../../6_frontend --quiet',
    env: { HOST: localURL.hostname, PORT: localURL.port },
    url: localURL.href,
    reuseExistingServer: false,
  },
});
