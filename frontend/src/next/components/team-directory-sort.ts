import type { DirectoryMemberCard } from '../server/team-directory-data';

type DirectoryScoreMember = Pick<DirectoryMemberCard, 'id' | 'performanceScore' | 'rank'>;

/** Performance score descending, then the same authoritative rank used by the Performance ranking. */
export function compareDirectoryScore(a: DirectoryScoreMember, b: DirectoryScoreMember): number {
  const scoreOrder = b.performanceScore - a.performanceScore;
  if (scoreOrder !== 0) return scoreOrder;

  // Unranked members follow ranked ones; member ID gives equal-rank ties a stable order.
  const rankOrder = (a.rank ?? Number.MAX_SAFE_INTEGER) - (b.rank ?? Number.MAX_SAFE_INTEGER);
  return rankOrder || a.id - b.id;
}
