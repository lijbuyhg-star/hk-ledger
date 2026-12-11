const { cpSync, mkdirSync, rmSync, existsSync } = require('fs');
const { join } = require('path');

const root = process.cwd();
const src = join(root, 'hk-finance');
const out = join(root, 'dist');

if (!existsSync(src)) {
  console.error('Source folder not found: hk-finance/');
  process.exit(1);
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

cpSync(src, out, { recursive: true });

console.log('Copied hk-finance/ -> dist/');
