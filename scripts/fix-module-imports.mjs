#!/usr/bin/env node
// Finishes what `bob build` cannot for linked sources: its Babel step only rewrites an import to
// `.js` when the file it points to is a regular file, and src/core and src/engine are made of file
// links (see link-core.mjs). This walks lib/module and writes the `.js` extension that Node's ESM
// loader, and any bundler that follows `exports`, needs.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'lib', 'module');

const files = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : path.endsWith('.js') ? [path] : [];
  });

function withExtension(from, specifier) {
  if (!specifier.startsWith('.')) return specifier;
  if (/\.(ts|tsx)$/.test(specifier)) return specifier.replace(/\.tsx?$/, '.js');
  if (/\.(js|json)$/.test(specifier)) return specifier;
  const target = resolve(dirname(from), specifier);
  if (existsSync(`${target}.js`)) return `${specifier}.js`;
  if (existsSync(join(target, 'index.js'))) return `${specifier.replace(/\/$/, '')}/index.js`;
  return specifier;
}

let changed = 0;
for (const file of files(out)) {
  const before = readFileSync(file, 'utf8');
  const after = before.replace(
    /(\b(?:from|import)\s*)(['"])(\.[^'"]*)\2/g,
    (_all, lead, quote, specifier) => `${lead}${quote}${withExtension(file, specifier)}${quote}`
  );
  if (after !== before) {
    writeFileSync(file, after);
    changed++;
  }
}
console.log(`fixed the import extensions of ${changed} files in lib/module`);
