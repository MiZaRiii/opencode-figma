import test from 'node:test';
import assert from 'node:assert/strict';

import { stableAccountOrder, hasAccountChoice } from '../src/view-state.ts';

const ids = (accounts) => accounts.map((account) => account.id);
const incoming = (...list) => list.map((id) => ({ id }));

test('stableAccountOrder: keeps previous order when incoming is reversed (A/B -> B/A)', () => {
  const previous = ['a', 'b'];
  const next = incoming('b', 'a');

  assert.deepEqual(stableAccountOrder(previous, next), ['a', 'b']);
});

test('stableAccountOrder: keeps previous order for three items regardless of incoming order', () => {
  const previous = ['a', 'b', 'c'];
  const next = incoming('c', 'b', 'a');

  assert.deepEqual(stableAccountOrder(previous, next), ['a', 'b', 'c']);
});

test('stableAccountOrder: appends new accounts in incoming order', () => {
  const previous = ['a'];
  const next = incoming('b', 'a', 'c');

  assert.deepEqual(stableAccountOrder(previous, next), ['a', 'b', 'c']);
});

test('stableAccountOrder: drops accounts missing from incoming but keeps the rest in previous order', () => {
  const previous = ['a', 'b', 'c'];
  const next = incoming('b', 'c');

  assert.deepEqual(stableAccountOrder(previous, next), ['b', 'c']);
});

test('stableAccountOrder: drops missing accounts and appends new ones in incoming order', () => {
  const previous = ['a', 'b', 'c'];
  const next = incoming('x', 'c', 'a');

  assert.deepEqual(stableAccountOrder(previous, next), ['a', 'c', 'x']);
});

test('stableAccountOrder: first snapshot follows incoming order', () => {
  const previous = [];
  const next = incoming('b', 'a');

  assert.deepEqual(stableAccountOrder(previous, next), ['b', 'a']);
});

test('stableAccountOrder: empty incoming yields empty result', () => {
  assert.deepEqual(stableAccountOrder(['a', 'b'], []), []);
});

test('stableAccountOrder: empty previous and empty incoming yield empty result', () => {
  assert.deepEqual(stableAccountOrder([], []), []);
});

test('stableAccountOrder: does not mutate inputs', () => {
  const previous = Object.freeze(['a', 'b']);
  const first = Object.freeze({ id: 'c' });
  const second = Object.freeze({ id: 'a' });
  const next = Object.freeze([first, second]);

  assert.deepEqual(stableAccountOrder(previous, next), ['a', 'c']);
  assert.deepEqual([...previous], ['a', 'b']);
  assert.deepEqual(ids(next), ['c', 'a']);
});

test('hasAccountChoice: true when at least two accounts are switchable', () => {
  assert.equal(
    hasAccountChoice([
      { switchable: true },
      { switchable: true },
    ]),
    true,
  );
});

test('hasAccountChoice: true when more than two accounts are switchable', () => {
  assert.equal(
    hasAccountChoice([
      { switchable: true },
      { switchable: false },
      { switchable: true },
      { switchable: true },
    ]),
    true,
  );
});

test('hasAccountChoice: false with a single switchable account', () => {
  assert.equal(
    hasAccountChoice([
      { switchable: true },
      { switchable: false },
    ]),
    false,
  );
});

test('hasAccountChoice: false when no account is switchable', () => {
  assert.equal(
    hasAccountChoice([
      { switchable: false },
      { switchable: false },
    ]),
    false,
  );
});

test('hasAccountChoice: false for an empty list', () => {
  assert.equal(hasAccountChoice([]), false);
});

test('hasAccountChoice: counts only switchable accounts as real choices', () => {
  // "Not ready" / CLI-only connections are not selectable options.
  const accounts = [
    { switchable: false },
    { switchable: true },
    { switchable: false },
  ];

  const realChoices = accounts.filter((account) => account.switchable).length;

  assert.equal(realChoices < 2, true);
  assert.equal(hasAccountChoice(accounts), realChoices >= 2);
});
