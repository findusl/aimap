// Copied into the staged Playwright tests directory for list-only discovery.
import { test } from '@playwright/test';
import '../cases';
import { registeredCases } from '../chain/cases';

const scale = process.env.AIMAP_FALLOW_CATALOG_GROUP === 'scale';
for (const entry of registeredCases().filter(entry => entry.scale === scale)) {
  test(entry.key, () => { throw new Error('Catalog discovery requires --list'); });
}
