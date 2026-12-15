const test = require('node:test');
const assert = require('node:assert');
const { toCdpCookie, storageScript } = require('../../src/lib/chrome-handoff');

test('host-only cookies become url cookies, domain cookies keep the domain', () => {
  const host = toCdpCookie({ name: 'a', value: '1', domain: 'www.example.com', hostOnly: true, path: '/cart', secure: true, httpOnly: true, sameSite: 'lax', session: false, expirationDate: 2000000000 });
  assert.deepStrictEqual(host, { name: 'a', value: '1', path: '/cart', secure: true, httpOnly: true, url: 'https://www.example.com/cart', sameSite: 'Lax', expires: 2000000000 });
  const dom = toCdpCookie({ name: 'b', value: '2', domain: '.example.com', hostOnly: false, path: '/', secure: false, httpOnly: false, sameSite: 'unspecified', session: true });
  assert.deepStrictEqual(dom, { name: 'b', value: '2', path: '/', secure: false, httpOnly: false, domain: '.example.com' });
  assert.strictEqual(toCdpCookie({ name: 'c', value: '', domain: '.x.com', sameSite: 'no_restriction', secure: true }).sameSite, 'None');
});

test('storage script only fills storage on the session origin', () => {
  const src = storageScript('https://a.com', { k: 'v' }, { s: '1' });
  assert.match(src, /location\.origin !== "https:\/\/a\.com"/);
  assert.match(src, /\{"k":"v"\}/);
  assert.match(src, /\{"s":"1"\}/);
});
