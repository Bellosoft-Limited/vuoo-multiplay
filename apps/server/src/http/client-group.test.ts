import { describe, expect, it } from 'vitest';

import { clientGroup } from './client-group.js';

describe('clientGroup', () => {
  it('keeps an IPv4 address and unwraps an IPv4-mapped one', () => {
    expect(clientGroup('203.0.113.7')).toBe('203.0.113.7');
    expect(clientGroup('::ffff:203.0.113.7')).toBe('203.0.113.7');
  });

  it('groups IPv6 addresses of the same /64, whatever their spelling', () => {
    const group = clientGroup('2001:db8:1:2:aaaa:bbbb:cccc:dddd');
    expect(group).toBe('2001:db8:1:2::/64');
    expect(clientGroup('2001:0db8:0001:0002::1')).toBe(group);
    expect(clientGroup('2001:DB8:1:2:ffff::')).toBe(group);
  });

  it('separates different /64 prefixes', () => {
    expect(clientGroup('2001:db8:1:3::1')).not.toBe(clientGroup('2001:db8:1:2::1'));
    expect(clientGroup('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(clientGroup('::1')).toBe('0:0:0:0::/64');
  });
});
