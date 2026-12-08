import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-expect-error - plain .mjs script without types
import { makeFixtures, FIXTURES } from '../scripts/make-fixtures.mjs';

export { FIXTURES };

/** Fresh copy of the generated fixture library in a temp dir (generated once per process). */
let cached: string | null = null;
export function fixtureLibrary(): string {
  if (!cached) cached = makeFixtures(fs.mkdtempSync(path.join(os.tmpdir(), 'ump-fixtures-')));
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'ump-lib-'));
  fs.cpSync(cached!, copy, { recursive: true });
  return copy;
}
