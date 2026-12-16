import { describe, it, expect } from 'vitest';
import { visibleRange } from '../src/ui/virtual';

describe('long lists draw only rows near the screen', () => {
  it('draws the first screen plus some below when the list is at the top', () => {
    expect(visibleRange({ count: 1000, rowHeight: 64, listTop: 100, scrollTop: 0, viewHeight: 640, overscan: 5 })).toEqual({ start: 0, end: 14 });
  });
  it('follows the scroll position', () => {
    // List scrolled up by 6400 px: row 100 is at the top of the view.
    expect(visibleRange({ count: 1000, rowHeight: 64, listTop: -6400, scrollTop: 0, viewHeight: 640, overscan: 5 })).toEqual({ start: 95, end: 115 });
  });
  it('stays within the list at both ends', () => {
    expect(visibleRange({ count: 100, rowHeight: 64, listTop: -64 * 98, scrollTop: 0, viewHeight: 640, overscan: 5 })).toEqual({ start: 93, end: 100 });
    expect(visibleRange({ count: 100, rowHeight: 64, listTop: 5000, scrollTop: 0, viewHeight: 640, overscan: 5 })).toEqual({ start: 0, end: 0 });
  });
});
