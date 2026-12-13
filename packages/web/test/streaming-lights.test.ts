import { describe, expect, it } from 'vitest';
import { lightOf, overallLight } from '../src/components/StreamingMenu';

describe('streaming lights', () => {
  it('red when off, yellow when on but not set up, green when on and set up', () => {
    expect(lightOf(false, true)).toBe('off');
    expect(lightOf(false, false)).toBe('off');
    expect(lightOf(true, false)).toBe('setup');
    expect(lightOf(true, true)).toBe('ready');
  });
  it('the menu button is green if any service is ready, else yellow if any is on, else red', () => {
    expect(overallLight(['off', 'setup', 'ready'])).toBe('ready');
    expect(overallLight(['off', 'setup'])).toBe('setup');
    expect(overallLight(['off', 'off'])).toBe('off');
  });
});
