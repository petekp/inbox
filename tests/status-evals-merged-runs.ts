/** A right run of each replay about merged work, one answer per call. */
export const MERGED_RUNS: Record<string, string[]> = {
  'pr-merged-unsaid': [
    'DONE: s1 | merged\nSET: s2 | working | plan merged, rain delay left\nSET: s3 | working | album works, captions and search left',
    'SET: s4 | queued | pull request closed, not merged\nSET: s3 | working | captions work, caption search left',
    'DONE: s2 | both parts merged\nSET: s3 | working | caption search started\nLINK: i1 | s3',
  ],
}
