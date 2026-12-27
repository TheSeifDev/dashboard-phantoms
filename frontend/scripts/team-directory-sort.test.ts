import test from 'node:test';
import assert from 'node:assert/strict';
import { compareDirectoryScore } from '../src/next/components/team-directory-sort';

test('Team Directory score ties follow Performance rank, then stable member ID', () => {
  const members = [
    { id: 8, performanceScore: 20, rank: 3 },
    { id: 10, performanceScore: 20, rank: 1 },
    { id: 5, performanceScore: 20, rank: null },
    { id: 2, performanceScore: 25, rank: 9 },
    { id: 3, performanceScore: 20, rank: 1 },
  ];

  assert.deepEqual(
    [...members].sort(compareDirectoryScore).map((member) => member.id),
    [2, 3, 10, 8, 5],
  );
});
