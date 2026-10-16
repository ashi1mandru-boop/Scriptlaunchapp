import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isDefinitiveJobStartFailure } from '../src/hooks/use-generation-tracker';

test('explicit preparation/server rejections remain actionable without losing the brief', () => {
  assert.equal(isDefinitiveJobStartFailure({ status: 502, data: { error: 'Preparation unavailable' } }), true);
  assert.equal(isDefinitiveJobStartFailure({ status: 503, data: { error: 'AI authorization unavailable' } }), true);
  assert.equal(isDefinitiveJobStartFailure({ status: 400, data: { error: 'Invalid request' } }), true);
  assert.equal(isDefinitiveJobStartFailure({ status: 401 }), true);
  assert.equal(isDefinitiveJobStartFailure({ status: 429 }), true);
});

test('transport loss, gateway failures, and account-operation conflicts reconnect without resubmitting', () => {
  assert.equal(isDefinitiveJobStartFailure(new TypeError('Failed to fetch')), false);
  assert.equal(isDefinitiveJobStartFailure({ status: 502, data: '<html>Bad Gateway</html>' }), false);
  assert.equal(isDefinitiveJobStartFailure({ status: 504 }), false);
  assert.equal(isDefinitiveJobStartFailure({ status: 409, data: { error: 'Operation running' } }), false);
});
