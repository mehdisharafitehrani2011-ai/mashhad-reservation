import { randomInt } from 'node:crypto';

/**
 * Selects one item uniformly at random using Node's cryptographic RNG.
 * The optional index source exists only to make the selection contract testable.
 */
export function pickRandomApplicant<T>(
  applicants: readonly T[],
  randomIndex: (maxExclusive: number) => number = (maxExclusive) => randomInt(0, maxExclusive),
): { applicant: T; index: number } {
  if (applicants.length === 0) {
    throw new Error('Cannot draw a winner from an empty applicant list.');
  }

  const index = randomIndex(applicants.length);
  if (!Number.isInteger(index) || index < 0 || index >= applicants.length) {
    throw new RangeError('Random index source returned an out-of-range value.');
  }

  return { applicant: applicants[index], index };
}
