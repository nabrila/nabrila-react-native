#!/usr/bin/env node
// Links the shared TypeScript into src/ so Metro, tsc, Jest and `bob build` see it as source:
//
//   src/core/<file>.ts   -> packages/nabrila-core-js/src/<file>.ts      (every file)
//   src/engine/<file>.ts -> src/lib/engine/<file>.ts                    (only what the core imports)
//   src/generated/<file>.ts -> packages/sdk-strings/dist/<file>.ts      (tokens and strings)
//
// One link per file, not one per folder: bob's glob does not walk a linked folder, so a folder
// link would leave the core out of lib/. `scripts/sync-mirror.mjs` already turns file links into
// files when it builds the public mirror. Run it after adding a file to the core or after the
// core starts importing another engine file (a Jest test fails until you do).
//
//   node scripts/link-core.mjs          create the missing links, remove the stale ones
//   node scripts/link-core.mjs --check  only report; exit 1 when something is out of date
import { existsSync, mkdirSync, readdirSync, readlinkSync, rmSync, symlinkSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repo = resolve(root, '..', '..');

/** The engine files `packages/nabrila-core-js/src` imports, and what they import in turn. */
export const ENGINE_FILES = [
  'base64url',
  'envelope',
  'panel-summary',
  'replay-motion',
  'replay-pace',
  'report-performance',
  'report-rules',
  'report-schema',
  'safe-text',
  'workspace-rules',
];

const sources = (dir, only) =>
  readdirSync(dir)
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.d.ts'))
    .filter((name) => !only || only.includes(name.replace(/\.ts$/, '')))
    .sort();

const wanted = (linkDir, targetDir, names) =>
  names.map((name) => ({ link: join(linkDir, name), target: join(targetDir, name) }));

export function plan() {
  const core = join(repo, 'packages', 'nabrila-core-js', 'src');
  const engine = join(repo, 'src', 'lib', 'engine');
  const strings = join(repo, 'packages', 'sdk-strings', 'dist');
  return [
    {
      dir: join(root, 'src', 'generated'),
      links: wanted(join(root, 'src', 'generated'), strings, sources(strings)),
    },
    {
      dir: join(root, 'src', 'core'),
      links: wanted(join(root, 'src', 'core'), core, sources(core)),
    },
    {
      dir: join(root, 'src', 'engine'),
      links: wanted(join(root, 'src', 'engine'), engine, sources(engine, ENGINE_FILES)),
    },
  ];
}

/** What is missing or stale, as readable lines. Creates and removes when `fix` is true. */
export function sync(fix) {
  // In the public mirror the links were already replaced by the files: nothing to do.
  if (!existsSync(join(repo, 'packages', 'nabrila-core-js', 'src'))) return [];
  const problems = [];
  for (const { dir, links } of plan()) {
    if (fix) mkdirSync(dir, { recursive: true });
    const present = existsSync(dir) ? readdirSync(dir) : [];
    const names = new Set(links.map(({ link }) => link.slice(dir.length + 1)));
    for (const name of present) {
      if (!names.has(name)) {
        problems.push(`stale: ${relative(root, join(dir, name))}`);
        if (fix) rmSync(join(dir, name), { recursive: true, force: true });
      }
    }
    for (const { link, target } of links) {
      const want = relative(dirname(link), target);
      const have = readlinkOrNull(link);
      if (have === want) continue;
      problems.push(`missing: ${relative(root, link)}`);
      if (fix) {
        rmSync(link, { force: true });
        symlinkSync(want, link);
      }
    }
  }
  return problems;
}

const readlinkOrNull = (path) => {
  try {
    return readlinkSync(path);
  } catch {
    return null;
  }
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  const problems = sync(!check);
  for (const line of problems) console.log(check ? line : `fixed ${line}`);
  if (check && problems.length > 0) process.exit(1);
}
