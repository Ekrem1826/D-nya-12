// Produce the same self-contained page for WebView, offline play and HTML-to-APK tools.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';

let scripts = 0, styles = 0;
const read = path => readFileSync(join('dist', path), 'utf8');
const html = read('index.html')
  .replace(/<link\b[^>]*href="(\.\/assets\/[^"]+\.css)"[^>]*>/gi, (_, path) => {
    styles++;
    return '<style>' + read(path).replace(/<\/style/gi, '<\\/style') + '</style>';
  })
  .replace(/<script\b[^>]*src="(\.\/assets\/[^"]+\.js)"[^>]*><\/script>/gi, (_, path) => {
    scripts++;
    return '<script type="module">' + read(path).replace(/<\/script/gi, '<\\/script') + '</script>';
  });
assert.equal(scripts, 1, 'Expected a single JS bundle');
assert.equal(styles, 1, 'Expected a single stylesheet');
assert.doesNotMatch(html, /<(?:script|link)\b[^>]*(?:src|href)="\.?\/assets\//i);
mkdirSync('mobile', {recursive: true});
writeFileSync('mobile/index.html', html);
console.log('Offline HTML', Buffer.byteLength(html), 'bytes');
