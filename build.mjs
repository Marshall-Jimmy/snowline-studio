#!/usr/bin/env node
// Snowline build: inline css + js (+ vendor) into one portable HTML file.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(root, 'src');
const dist = path.join(root, 'dist');

const read = p => fs.readFileSync(p, 'utf8');

const shell = read(path.join(src, 'shell.html'));
const css = read(path.join(src, 'styles.css'));
const vendor = ['gsap.min.js', 'qrcode.js']
  .map(f => `/* ${f} */\n` + read(path.join(src, 'vendor', f)))
  .join('\n;\n');
const jsFiles = fs.readdirSync(path.join(src, 'js')).filter(f => f.endsWith('.js')).sort();
const js = jsFiles.map(f => `/* ===== ${f} ===== */\n` + read(path.join(src, 'js', f))).join('\n;\n');

const banner = `<!--
  Snowline Studio — 关卡地图设计器
  Single-file build. Generated ${new Date().toISOString()} from src/.
-->\n`;

let out = shell
  .replace('<!--__CSS__-->', () => `<style>\n${css}\n</style>`)
  .replace('<!--__JS__-->', () => `<script>\n${vendor}\n;\n${js}\n</script>`);

out = out.replace('<!doctype html>', '<!doctype html>\n' + banner);

fs.mkdirSync(dist, { recursive: true });
fs.writeFileSync(path.join(dist, 'index.html'), out);

// Mirror into docs/ so GitHub Pages can serve the same single-file build.
const docs = path.join(root, 'docs');
fs.mkdirSync(docs, { recursive: true });
fs.writeFileSync(path.join(docs, 'index.html'), out);
fs.writeFileSync(path.join(docs, '.nojekyll'), '');

// Also write a gzip-friendly size report.
const kb = n => (n / 1024).toFixed(1) + ' KB';
console.log(`built dist/index.html  ${kb(Buffer.byteLength(out))}  (css ${kb(css.length)} · js ${kb(js.length)} · vendor ${kb(vendor.length)})`);
