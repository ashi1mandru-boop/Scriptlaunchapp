import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appendDictation, readDictation } from '../src/lib/voice-input';

const result = (text: string, isFinal = true) => ({ isFinal, 0: { transcript: text } });

test('dictation appends without replacing typed instructions or changing existing whitespace', () => {
  assert.equal(appendDictation('Build a form.', 'Add a directory.', 200), 'Build a form. Add a directory.');
  assert.equal(appendDictation('Build a form.\n', 'Add a directory.', 200), 'Build a form.\nAdd a directory.');
  assert.equal(appendDictation('', 'Create a form.', 200), 'Create a form.');
});

test('description limits reject the new phrase whole, never truncate the requirements', () => {
  assert.equal(appendDictation('12345', '7890', 10), '12345 7890');
  assert.equal(appendDictation('12345', '78901', 10), null);
  assert.equal(appendDictation('', 'తెలుగు', 100), 'తెలుగు');
});

test('interim speech is previewed, not committed until final, without duplicating repeated browser results', () => {
  const committed = new Set<number>();
  assert.deepEqual(readDictation({ resultIndex: 0, results: [result('Create a', false)] }, committed),
    { final: '', interim: 'Create a' });
  assert.deepEqual(readDictation({ resultIndex: 0, results: [result('Create a form.')] }, committed),
    { final: 'Create a form.', interim: '' });
  assert.deepEqual(readDictation({ resultIndex: 0, results: [result('Create a form.'), result('Add fields', false)] }, committed),
    { final: '', interim: 'Add fields' });
  assert.deepEqual(readDictation({ resultIndex: 1, results: [result('Create a form.'), result('Add fields.')] }, committed),
    { final: 'Add fields.', interim: '' });
});

test('multiple final phrases are retained and a fresh recording accepts fresh result indices', () => {
  const event = { resultIndex: 0, results: [result('First.'), result('Second.'), result('Third', false)] };
  const seen = new Set<number>();
  assert.deepEqual(readDictation(event, seen), { final: 'First. Second.', interim: 'Third' });
  assert.deepEqual(readDictation(event, seen), { final: '', interim: 'Third' });
  assert.equal(readDictation(event, new Set()).final, 'First. Second.');
});
