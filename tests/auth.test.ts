import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allowedDomains, authConfigured, canSignIn, googleUserId, signInErrorMessage } from '../src/features/auth/access';

test('sign-in turns on only with all three keys', () => {
  assert.equal(authConfigured({}), false);
  assert.equal(authConfigured({ AUTH_SECRET: 's', AUTH_GOOGLE_ID: 'id', AUTH_GOOGLE_SECRET: '' }), false);
  assert.equal(authConfigured({ AUTH_SECRET: 's', AUTH_GOOGLE_ID: 'id', AUTH_GOOGLE_SECRET: '  ' }), false);
  assert.equal(authConfigured({ AUTH_SECRET: 's', AUTH_GOOGLE_ID: 'id', AUTH_GOOGLE_SECRET: 'x' }), true);
});

test('allowed domains are read from a comma list', () => {
  assert.deepEqual(allowedDomains({}), []);
  assert.deepEqual(allowedDomains({ AUTH_ALLOWED_DOMAINS: ' Northeastern.edu, @husky.neu.edu ,' }), ['northeastern.edu', 'husky.neu.edu']);
});

test('who can sign in', () => {
  const evan = { sub: '123', email: 'e.livigni@northeastern.edu', email_verified: true };
  assert.equal(canSignIn(evan, []), true);
  assert.equal(canSignIn(evan, ['northeastern.edu']), true);
  assert.equal(canSignIn({ ...evan, email: 'x@mail.northeastern.edu' }, ['northeastern.edu']), true, 'subdomains count');
  assert.equal(canSignIn({ ...evan, email: 'x@gmail.com' }, ['northeastern.edu']), false);
  assert.equal(canSignIn({ ...evan, email: 'x@notnortheastern.edu' }, ['northeastern.edu']), false, 'look-alike domain');
  assert.equal(canSignIn({ ...evan, email_verified: false }, []), false, 'Google must vouch for the email');
  assert.equal(canSignIn({ ...evan, sub: '' }, []), false);
  assert.equal(canSignIn(undefined, []), false);
});

test('user ids and error messages', () => {
  assert.equal(googleUserId('123'), 'google:123');
  assert.equal(signInErrorMessage(undefined), null);
  assert.match(signInErrorMessage('AccessDenied', ['northeastern.edu'])!, /@northeastern\.edu/);
  assert.match(signInErrorMessage(['Configuration'])!, /\.env\.local/);
  assert.match(signInErrorMessage('OAuthCallbackError')!, /try again/);
});
