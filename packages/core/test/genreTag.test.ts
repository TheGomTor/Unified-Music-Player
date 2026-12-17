import { describe, expect, it } from 'vitest';
import { cleanGenreTag } from '../src/genreTag';

describe('cleanGenreTag', () => {
  it('keeps plain genres and turns ID3v1 numbers into names', () => {
    expect(cleanGenreTag('Afrikaans')).toBe('Afrikaans');
    expect(cleanGenreTag(' Pop ')).toBe('Pop');
    expect(cleanGenreTag('17')).toBe('Rock');
    expect(cleanGenreTag('(13)')).toBe('Pop');
    expect(cleanGenreTag('(17)Rock & Roll')).toBe('Rock & Roll');
  });
  it('drops empty, unknown and remix/cover marks', () => {
    for (const v of [null, undefined, '', '  ', '<unknown>', '(RX)', 'CR', '255']) expect(cleanGenreTag(v)).toBeNull();
  });
});
