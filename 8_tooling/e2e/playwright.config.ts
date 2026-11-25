import { defineConfig } from '@playwright/test';

const externalURL = process.env.AIMAP_BASE_URL;

export default defineConfig({
  testDir: './tests',
  globalSetup: externalURL
    ? ['./fixtures/build.ts']
    : ['./fixtures/build.ts', './deployment.ts'],
  workers: 1,
  use: externalURL ? { baseURL: externalURL } : {},
});
