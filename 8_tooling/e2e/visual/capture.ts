import { isAbsolute, join } from 'node:path';
import { test, type Page } from '@playwright/test';

export async function captureVisual(page: Page, image: string) {
  const { project } = test.info();
  if (!project.metadata.capture) return;

  const root = process.env.AIMAP_VISUAL_CAPTURE_DIR;
  if (!root || !isAbsolute(root)) {
    throw new Error('AIMAP_VISUAL_CAPTURE_DIR must be an absolute path.');
  }
  await page.screenshot({
    path: join(root, project.name, image),
    fullPage: true,
    animations: 'disabled',
    caret: 'hide',
    scale: 'css',
  });
}
