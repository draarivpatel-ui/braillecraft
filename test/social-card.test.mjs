// social-card.test.mjs: the share card must point at a committed 1200x630 PNG
// that GitHub Pages publishes at one absolute URL for Open Graph and Twitter.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
const CARD = 'https://aariv.xyz/braillecraft/docs/og-preview.png';
const PNG_SIGNATURE = '89504e470d0a1a0a';

const meta = key => html.match(new RegExp(`<meta (?:property|name)="${key}" content="([^"]+)"`))?.[1];

test('social card image is the canonical absolute URL for Open Graph and Twitter', () => {
  assert.equal(meta('og:image'), CARD);
  assert.equal(meta('twitter:image'), CARD);
  assert.equal(meta('twitter:card'), 'summary_large_image');
});

test('social card image file is committed as a 1200x630 PNG', () => {
  const relative = new URL(CARD).pathname.replace(/^\/braillecraft\//, '');
  assert.ok(!relative.startsWith('/'), `card path must stay inside this repository: ${CARD}`);
  const png = readFileSync(join(ROOT, relative));
  assert.equal(png.subarray(0, 8).toString('hex'), PNG_SIGNATURE, `${relative} is not a PNG`);
  assert.equal(png.readUInt32BE(16), 1200, `${relative} must be 1200 pixels wide`);
  assert.equal(png.readUInt32BE(20), 630, `${relative} must be 630 pixels tall`);
});
