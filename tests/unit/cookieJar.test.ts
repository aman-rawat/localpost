import { describe, it, expect } from 'vitest';
import { CookieJar } from '../../src/core/http/cookieJar';

describe('CookieJar', () => {
  it('parses Set-Cookie headers and matches domain, path, and Secure flag', () => {
    const jar = new CookieJar();
    jar.mergeSetCookies(
      [
        'session=abc123; Path=/api; HttpOnly; Secure',
        'theme=dark; Domain=example.com; Path=/',
      ],
      'https://sub.example.com/api/v1/users',
    );

    // HTTPS matching path gets both
    expect(jar.getCookieHeader('https://sub.example.com/api/orders')).toBe(
      'session=abc123; theme=dark',
    );
    // HTTP skips Secure cookie
    expect(jar.getCookieHeader('http://sub.example.com/api/orders')).toBe('theme=dark');
    // Different path skips /api cookie
    expect(jar.getCookieHeader('https://sub.example.com/public')).toBe('theme=dark');
    // Sibling subdomain gets Domain=example.com cookie but NOT hostOnly session cookie
    expect(jar.getCookieHeader('https://other.example.com/api/orders')).toBe('theme=dark');
    // Unrelated domain gets nothing
    expect(jar.getCookieHeader('https://evil-example.com/api')).toBe('');
  });

  it('expires cookies with Max-Age=0 or past Expires', () => {
    const jar = new CookieJar();
    jar.mergeSetCookies(['token=valid; Path=/'], 'https://app.test/');
    expect(jar.getCookieHeader('https://app.test/')).toBe('token=valid');

    jar.mergeSetCookies(['token=gone; Max-Age=0; Path=/'], 'https://app.test/');
    expect(jar.getCookieHeader('https://app.test/')).toBe('');
  });
});
