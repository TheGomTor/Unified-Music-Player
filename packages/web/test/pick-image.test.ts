import { describe, it, expect } from 'vitest';
import { coverSize, COVER_MAX_PX } from '../src/ui/pickImage';

describe('cover size for a picked picture', () => {
  it('shrinks big pictures to the limit, keeping their shape, and leaves small ones alone', () => {
    expect(coverSize(4000, 3000)).toEqual({ width: COVER_MAX_PX, height: 900 });
    expect(coverSize(1080, 2400)).toEqual({ width: 540, height: COVER_MAX_PX });
    expect(coverSize(500, 500)).toEqual({ width: 500, height: 500 });
    expect(coverSize(0, 10)).toEqual({ width: 0, height: 0 });
  });
});
