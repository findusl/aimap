import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);

export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function evidence(runDirectory, name) {
  return { path: name, sha256: sha256(readFileSync(path.join(runDirectory, name))) };
}

export function compareImages(runDirectory, key, before, after) {
  // Use the PNG codec bundled with the locked Playwright dependency.
  const { PNG } = require('playwright-core/lib/utilsBundle');
  const expected = before && PNG.sync.read(readFileSync(path.join(runDirectory, before.path)));
  const actual = after && PNG.sync.read(readFileSync(path.join(runDirectory, after.path)));
  if (!expected) return { status: 'new' };
  if (!actual) return { status: 'removed' };
  if (matchesWithinRenderingNoise(expected, actual)) return { status: 'identical' };

  const image = new PNG({
    width: Math.max(expected.width, actual.width),
    height: Math.max(expected.height, actual.height),
  });
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const expectedPixel = pixelOffset(expected, x, y);
      const actualPixel = pixelOffset(actual, x, y);
      const index = pixelOffset(image, x, y);
      if (expectedPixel === -1 && actualPixel === -1) {
        image.data.writeUInt32BE(0xffffffff, index);
      } else if (expectedPixel === -1) {
        image.data.writeUInt32BE(0x00875aff, index);
      } else if (actualPixel === -1) {
        image.data.writeUInt32BE(0xa61e4dff, index);
      } else if (expected.data.readUInt32BE(expectedPixel) !== actual.data.readUInt32BE(actualPixel)) {
        image.data.writeUInt32BE(0xd00000ff, index);
      } else {
        for (let channel = 0; channel < 3; channel++) {
          image.data[index + channel] = Math.round(200 + actual.data[actualPixel + channel] * (55 / 255));
        }
        image.data[index + 3] = 255;
      }
    }
  }
  const name = `diff/${key}.png`;
  const target = path.join(runDirectory, name);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, PNG.sync.write(image));
  return { status: 'changed', diff: evidence(runDirectory, name) };
}

function matchesWithinRenderingNoise(expected, actual) {
  if (expected.width !== actual.width || expected.height !== actual.height) return false;
  if (expected.data.equals(actual.data)) return true;

  let differentPixels = 0;
  for (let offset = 0; offset < expected.data.length; offset += 4) {
    if (expected.data.readUInt32BE(offset) === actual.data.readUInt32BE(offset)) continue;
    differentPixels++;
    if (differentPixels > 32 || expected.data[offset + 3] !== actual.data[offset + 3]) return false;
    for (let channel = offset; channel < offset + 3; channel++) {
      if (Math.abs(expected.data[channel] - actual.data[channel]) > 1) return false;
    }
  }
  return true;
}

function pixelOffset(image, x, y) {
  return x < image.width && y < image.height ? (y * image.width + x) * 4 : -1;
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);
}

export function renderReport(report) {
  const title = 'AIMAP visual comparison';
  const failures = report.failures.map(({ source, message, log }) => {
    const link = log ? ` <a href="${escapeHtml(log)}">Render log</a>` : '';
    return `<li><strong>${escapeHtml(source)}</strong> ${escapeHtml(message)}${link}</li>`;
  }).join('\n');
  const screenshots = report.screenshots.map(({ key, status, revision, before, after, diff }) => {
    const images = [[before, 'Before'], [after, 'After'], [diff, 'Diff']]
      .filter(([artifact]) => artifact)
      .map(([artifact, label]) => {
        const url = escapeHtml(artifact.path);
        return `<figure><figcaption><a href="${url}">${label}</a></figcaption><a href="${url}"><img loading="lazy" src="${url}" alt="${label}"></a></figure>`;
      }).join('');
    const source = revision ? `<p>Approved source <code>${escapeHtml(revision)}</code></p>` : '';
    return `<details${status === 'identical' ? '' : ' open'}><summary>${escapeHtml(key)} · ${escapeHtml(status)}</summary>${source}<div class="images">${images}</div></details>`;
  }).join('\n');
  const { candidate } = report;
  const environment = report.environment
    ? `<p>${escapeHtml(Object.values(report.environment).join(' · '))}</p>` : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
  body { margin: 2rem auto; padding: 0 1rem; max-width: 100rem; font: 1rem system-ui; color: #24292f; }
  details, li { margin-block: 0.75rem; }
  summary { cursor: pointer; font-weight: 600; }
  code { overflow-wrap: anywhere; }
  .images { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr)); gap: 1rem; }
  figure { margin: 0; }
  img { max-width: 100%; border: 1px solid #d0d7de; }
</style>
</head>
<body>
<h1>${title}</h1>
<p>${report.complete ? 'Comparison complete' : 'Comparison incomplete'}</p>
${candidate ? `<p>Candidate <code>${escapeHtml(candidate.commit)}</code>${candidate.clean ? '' : ' with uncommitted visual inputs'}</p>` : ''}
${environment}
${failures ? `<h2>Failures</h2><ul>${failures}</ul>` : ''}
${screenshots}
</body>
</html>
`;
}
