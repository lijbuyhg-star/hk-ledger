const { cpSync, mkdirSync, rmSync, existsSync } = require('fs');
const { join } = require('path');

const root = process.cwd();
const out = join(root, 'dist');

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

for (const entry of [
  'index.html',
  'manifest.webmanifest',
  'sw.js',
  'css',
  'js',
  'icons',
]) {
  const src = join(root, entry);
  if (!existsSync(src)) {
    console.error(`Missing required site file: ${entry}`);
    process.exit(1);
  }
  cpSync(src, join(out, entry), { recursive: true });
}

console.log('Build complete: site files copied to dist/');
