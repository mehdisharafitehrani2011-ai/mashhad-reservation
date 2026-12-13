import assert from 'node:assert/strict';
import test from 'node:test';
import { pickRandomApplicant } from '../src/shared/lottery.ts';

test('pickRandomApplicant uses the random source across the full candidate range', () => {
  const applicants = ['first', 'second', 'third'];
  const requestedBounds: number[] = [];
  const sequence = [2, 0, 1];
  const winners = sequence.map((index) =>
    pickRandomApplicant(applicants, (maxExclusive) => {
      requestedBounds.push(maxExclusive);
      return index;
    }),
  );

  assert.deepEqual(requestedBounds, [3, 3, 3]);
  assert.deepEqual(winners.map((result) => result.applicant), ['third', 'first', 'second']);
  assert.deepEqual(winners.map((result) => result.index), sequence);
});

test('pickRandomApplicant uses a cryptographic random source with no injected source', () => {
  const counts = [0, 0, 0];
  const applicants = [0, 1, 2];
  for (let draw = 0; draw < 3000; draw += 1) {
    const { index } = pickRandomApplicant(applicants);
    counts[index] += 1;
  }
  assert.ok(counts.every((count) => count > 800 && count < 1200), `Unexpectedly uneven draw counts: ${counts.join(', ')}`);
});

test('pickRandomApplicant rejects empty lists and invalid random indices', () => {
  assert.throws(() => pickRandomApplicant([]), /empty applicant list/i);
  assert.throws(() => pickRandomApplicant(['only'], () => 1), /out-of-range/i);
});
