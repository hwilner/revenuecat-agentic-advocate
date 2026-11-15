import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { getBearerToken, getSecretFromRequest, hasSecret } from '../lib/auth.ts';

const SECRET = 'a-secret-that-is-long-enough';

test('a request without a secret is rejected', () => {
  assert.equal(hasSecret(new Request('https://example.test/api/seed'), SECRET), false);
});

test('a request with the secret in the Authorization header is accepted', () => {
  const request = new Request('https://example.test/api/seed', {
    headers: { authorization: `Bearer ${SECRET}` },
  });
  assert.equal(hasSecret(request, SECRET), true);
});

test('a request with the secret in the query parameter is accepted', () => {
  const request = new Request(`https://example.test/api/seed?token=${SECRET}`);
  assert.equal(hasSecret(request, SECRET), true);
});

test('a request with the wrong secret is rejected', () => {
  const request = new Request('https://example.test/api/seed', {
    headers: { authorization: 'Bearer another-secret' },
  });
  assert.equal(hasSecret(request, SECRET), false);
});

test('a request with an empty bearer token is rejected', () => {
  const request = new Request('https://example.test/api/seed', {
    headers: { authorization: 'Bearer ' },
  });
  assert.equal(getBearerToken(request), null);
  assert.equal(hasSecret(request, SECRET), false);
});

test('the admin routes check the secret before they touch the database', () => {
  for (const route of ['app/api/seed/route.ts', 'app/api/admin/init/route.ts']) {
    const source = readFileSync(new URL(`../${route}`, import.meta.url), 'utf8');

    const guardIndex = source.indexOf('hasSecret(');
    const workIndex = source.indexOf('await initDb()');

    assert.ok(guardIndex !== -1, `${route} must check the secret`);
    assert.ok(workIndex !== -1, `${route} must do the database work`);
    assert.ok(guardIndex < workIndex, `${route} must check the secret first`);
  }
});
