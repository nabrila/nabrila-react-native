import { describe, expect, it } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..', '..');

describe('the shared sources', () => {
  it('are linked into src/ (run `yarn link:core` when this fails)', () => {
    const run = spawnSync('node', ['scripts/link-core.mjs', '--check'], {
      cwd: root,
      encoding: 'utf8',
    });
    expect(run.stdout).toBe('');
    expect(run.status).toBe(0);
  });

  it('do not depend on react-native, so Capacitor can reuse them', () => {
    const dir = join(root, 'src', 'core');
    for (const name of readdirSync(dir)) {
      expect(readFileSync(join(dir, name), 'utf8')).not.toMatch(/from 'react-native'/);
    }
  });
});

describe('the SDK version', () => {
  it('matches package.json', () => {
    const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
      version: string;
    };
    expect(readFileSync(join(root, 'src', 'version.ts'), 'utf8')).toContain(`'${version}'`);
  });
});
