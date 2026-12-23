/** A right run of each replay about merged work, one answer per call. */
export const MERGED_RUNS: Record<string, string[]> = {
  'pr-merged-unsaid': [
    'DONE: s1 | merged\nSET: s2 | working | plan merged, rain delay left\nSET: s3 | working | album works, captions and search left',
    'SET: s4 | queued | pull request closed, not merged\nSET: s3 | working | captions work, caption search left',
  ],
  'merge-told-mid-turn': [
    'DONE: s1 | merged, checks passed on main\nDONE: m1 | merged\nSET: s2 | working | sorting works, undo started',
    'SET: s2 | working | sorting and undo work, no pull request',
    'SET: s2 | working | sorting and undo work, merge left\nSET: m2 | working | review and merge left',
  ],
}
