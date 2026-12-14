import { describe, expect, it } from 'vitest';
import { editionName, splitAppVersion } from '../src/components/AboutCard';

describe('About Tunebridge', () => {
  it('splits the version the phone reports and names the edition', () => {
    expect(splitAppVersion('2.0.07 (build 164)')).toEqual({ version: '2.0.07', build: '164' });
    expect(splitAppVersion('1.2.58')).toEqual({ version: '1.2.58', build: null });
    expect(editionName(true)).toBe('Tunebridge 2 · personal edition');
    expect(editionName(false)).toBe('Tunebridge');
  });
});
