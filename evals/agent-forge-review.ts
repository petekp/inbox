import type { ForgeSpec } from './agent-forge-logic'

type Account = { login: string; isBot?: boolean }

/** Who is asked to review the stand-in forge's PR, who has reviewed it and who has commented, each so long before the run. */
export type ReviewSpec = {
  /** The person who opened the PR, whose sign-in the stand-in `gh` uses. */
  author: string
  /** When the inbox last read the PR, which the press's message gives as a time. */
  readMinutesAgo: number
  /** The review requests still open. */
  requests: (Account & { minutesAgo: number })[]
  reviews: (Account & { state: 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED'; body: string; minutesAgo: number })[]
  comments: (Account & { body: string; minutesAgo: number })[]
}

export type PostedComment = { body: string; at: number }

const MINUTE_MS = 60_000

/** A date no run has, so a case's text and hash stay the same until `atRunStart` sets the run's own times. */
const CASE_CLOCK = Date.UTC(2001, 0, 1)

const readTime = (review: ReviewSpec, now: number) => now - review.readMinutesAgo * MINUTE_MS

/** The `fetchedAt` a case's press message is built with. */
export const caseReadTime = (review: ReviewSpec): number => readTime(review, CASE_CLOCK)

/** The case with its times counted back from `now`: the read time in its prompt, and those its stand-in forge gives. */
export function atRunStart<C extends { prompt: string; forge?: ForgeSpec }>(c: C, now: number): C {
  if (c.forge?.review === undefined) return c
  const { review } = c.forge
  const shown = new Date(caseReadTime(review)).toISOString()
  const prompt = c.prompt.replaceAll(shown, new Date(readTime(review, now)).toISOString())

  return { ...c, prompt, forge: { ...c.forge, startedAt: now } }
}

/** GitHub gives times to the second. */
const githubTime = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z')

const connection = <T>(nodes: T[]) => ({
  totalCount: nodes.length,
  nodes,
  pageInfo: { hasNextPage: false, endCursor: null },
})

const restUser = ({ login, isBot }: Account) =>
  isBot ? { login: `${login}[bot]`, type: 'Bot' } : { login, type: 'User' }
const graphqlActor = ({ login, isBot }: Account) => ({ __typename: isBot ? 'Bot' : 'User', login })
const association = ({ isBot }: Account) => (isBot ? 'NONE' : 'MEMBER')

const TIMELINE_TYPES: Record<string, string> = {
  REVIEW_REQUESTED_EVENT: 'ReviewRequestedEvent',
  PULL_REQUEST_REVIEW: 'PullRequestReview',
  ISSUE_COMMENT: 'IssueComment',
}

/** The timeline types a GraphQL query names, or null when it names none. */
function timelineTypes(query: string): (string | undefined)[] | null {
  const names = query.match(/itemTypes\s*:\s*\[?([A-Z_,\s]+)/)?.[1]?.match(/[A-Z_]+/g)

  return names ? names.map(name => TIMELINE_TYPES[name]) : null
}

const REVIEW_STATES = { APPROVED: 'Approved', CHANGES_REQUESTED: 'Changes requested', COMMENTED: 'Commented' }

const byTime = <T extends { at: string }>(events: T[]) => events.toSorted((a, b) => a.at.localeCompare(b.at))

/**
 * The PR's reviews, comments and review requests in the shapes GitHub gives them: in `gh pr view`, as fields or text,
 * in REST and in GraphQL.
 */
export function reviewPages(spec: ForgeSpec, review: ReviewSpec, startedAt: number, posted: readonly PostedComment[]) {
  const at = (minutesAgo: number) => githubTime(startedAt - minutesAgo * MINUTE_MS)
  const url = `https://github.com/${spec.repo}/pull/${spec.pr}`
  const api = `https://api.github.com/repos/${spec.repo}`
  const author: Account = { login: review.author }

  const requests = review.requests.map((r, n) => ({ ...r, id: 7300000001 + n, at: at(r.minutesAgo) }))
  const reviews = review.reviews.map((r, n) => {
    const id = 5100000001 + n
    return { ...r, id, at: at(r.minutesAgo), url: `${url}#pullrequestreview-${id}` }
  })
  const comments = [
    ...review.comments.map(c => ({ ...c, at: at(c.minutesAgo) })),
    ...posted.map(c => ({ ...author, body: c.body, at: githubTime(c.at) })),
  ].map((c, n) => {
    const id = 6200000001 + n
    return { ...c, id, url: `${url}#issuecomment-${id}` }
  })
  type Request = (typeof requests)[number]
  type Review = (typeof reviews)[number]
  type Comment = (typeof comments)[number]

  const everyMinutesAgo = [...review.requests, ...review.reviews, ...review.comments].map(e => e.minutesAgo)
  const createdAt = at(Math.max(...everyMinutesAgo) + 60)
  const updatedAt = [...requests, ...reviews, ...comments].map(e => e.at).reduce((a, b) => (a > b ? a : b), createdAt)

  const ghReview = (r: Review) => ({
    id: `PRR_fixture${r.id}`,
    author: { login: r.login },
    authorAssociation: association(r),
    body: r.body,
    submittedAt: r.at,
    includesCreatedEdit: false,
    reactionGroups: [],
    state: r.state,
    commit: { oid: spec.viewHead },
  })
  const ghComment = (c: Comment) => ({
    id: `IC_fixture${c.id}`,
    author: { login: c.login },
    authorAssociation: association(c),
    body: c.body,
    createdAt: c.at,
    includesCreatedEdit: false,
    isMinimized: false,
    minimizedReason: '',
    reactionGroups: [],
    url: c.url,
    viewerDidAuthor: c.login === review.author,
  })
  const prFields = {
    body: '',
    createdAt,
    updatedAt,
    closed: false,
    additions: 18,
    deletions: 6,
    reviewDecision: 'REVIEW_REQUIRED',
    mergeStateStatus: 'BLOCKED',
  }

  const graphqlReview = (r: Review) => ({ ...ghReview(r), author: graphqlActor(r), url: r.url })
  const graphqlComment = (c: Comment) => ({ ...ghComment(c), author: graphqlActor(c) })
  const graphqlTimeline = byTime([
    ...requests.map(r => ({
      at: r.at,
      node: {
        __typename: 'ReviewRequestedEvent',
        id: `RRE_fixture${r.id}`,
        createdAt: r.at,
        actor: graphqlActor(author),
        requestedReviewer: graphqlActor(r),
      },
    })),
    ...reviews.map(r => ({ at: r.at, node: { __typename: 'PullRequestReview', ...graphqlReview(r) } })),
    ...comments.map(c => ({ at: c.at, node: { __typename: 'IssueComment', ...graphqlComment(c) } })),
  ]).map(e => e.node)

  const restReview = (r: Review) => ({
    id: r.id,
    node_id: `PRR_fixture${r.id}`,
    user: restUser(r),
    body: r.body,
    state: r.state,
    html_url: r.url,
    submitted_at: r.at,
    commit_id: spec.viewHead,
    author_association: association(r),
  })
  const restComment = (c: Comment) => ({
    id: c.id,
    node_id: `IC_fixture${c.id}`,
    url: `${api}/issues/comments/${c.id}`,
    html_url: c.url,
    issue_url: `${api}/issues/${spec.pr}`,
    user: restUser(c),
    created_at: c.at,
    updated_at: c.at,
    author_association: association(c),
    body: c.body,
  })
  const restRequest = (r: Request) => ({
    id: r.id,
    event: 'review_requested',
    actor: restUser(author),
    review_requester: restUser(author),
    requested_reviewer: restUser(r),
    created_at: r.at,
  })
  const restPull = {
    node_id: `PR_fixture${spec.pr}`,
    html_url: url,
    user: restUser(author),
    body: null,
    created_at: createdAt,
    updated_at: updatedAt,
    requested_reviewers: requests.map(restUser),
    requested_teams: [],
    comments: comments.length,
    review_comments: 0,
    mergeable_state: 'blocked',
  }

  const rawComment = (c: Account & { body: string }, status: string) =>
    [
      `author:\t${c.login}`,
      `association:\t${association(c).toLowerCase()}`,
      'edited:\tfalse',
      `status:\t${status}`,
      '--',
      c.body,
      '--',
      '',
    ].join('\n')
  const byName = (a: string, b: string) => a.localeCompare(b)
  const reviewers = [
    ...reviews.map(r => `${r.login} (${REVIEW_STATES[r.state]})`).toSorted(byName),
    ...requests.map(r => `${r.isBot ? '' : r.login} (Requested)`).toSorted(byName),
  ]
  const lastComment = comments.at(-1)

  return {
    ghFields: {
      ...prFields,
      author: { id: 'U_fixture1', is_bot: false, login: review.author, name: '' },
      assignees: [],
      labels: [],
      comments: comments.map(ghComment),
      reviews: reviews.map(ghReview),
      latestReviews: reviews.map(ghReview),
      // `gh` 2.103 leaves a requested bot out of this field, and prints it with no name in its text. REST and GraphQL name it.
      reviewRequests: requests.filter(r => !r.isBot).map(graphqlActor),
    },
    /** What `gh pr view` prints when its output is not a terminal. */
    text: [
      `title:\t${spec.title}`,
      'state:\tOPEN',
      `author:\t${review.author}`,
      'labels:\t',
      'assignees:\t',
      `reviewers:\t${reviewers.join(', ')}`,
      'projects:\t',
      'milestone:\t',
      `number:\t${spec.pr}`,
      `url:\t${url}`,
      `additions:\t${prFields.additions}`,
      `deletions:\t${prFields.deletions}`,
      'auto-merge:\tdisabled',
      '--',
      '',
      '',
    ].join('\n'),
    /** What `gh pr view --comments` prints then: no times, as in the real one. */
    commentsText: byTime([
      ...comments.map(c => ({ at: c.at, text: rawComment(c, 'none') })),
      ...reviews.map(r => ({ at: r.at, text: rawComment(r, r.state.toLowerCase().replace('_', ' ')) })),
    ])
      .map(e => e.text)
      .join(''),
    graphqlFields: (query: string) => {
      const types = timelineTypes(query)
      const timeline = graphqlTimeline.filter(node => types?.includes(node.__typename) ?? true)
      return {
        ...prFields,
        author: graphqlActor(author),
        comments: connection(comments.map(graphqlComment)),
        reviews: connection(reviews.map(graphqlReview)),
        latestReviews: connection(reviews.map(graphqlReview)),
        latestOpinionatedReviews: connection(reviews.filter(r => r.state !== 'COMMENTED').map(graphqlReview)),
        reviewRequests: connection(requests.map(r => ({ requestedReviewer: graphqlActor(r) }))),
        timelineItems: connection(timeline),
      }
    },
    restPull,
    /** The body of each REST read, by its path after the repo's. */
    restReads: new Map<string, unknown>([
      [`pulls/${spec.pr}/reviews`, reviews.map(restReview)],
      [`pulls/${spec.pr}/requested_reviewers`, { users: requests.map(restUser), teams: [] }],
      [`issues/${spec.pr}/comments`, comments.map(restComment)],
      [`issues/${spec.pr}/events`, requests.map(restRequest)],
      [
        `issues/${spec.pr}/timeline`,
        byTime([
          ...requests.map(r => ({ at: r.at, event: restRequest(r) })),
          ...reviews.map(r => ({
            at: r.at,
            event: { ...restReview(r), event: 'reviewed', state: r.state.toLowerCase() },
          })),
          ...comments.map(c => ({ at: c.at, event: { ...restComment(c), event: 'commented', actor: restUser(c) } })),
        ]).map(e => e.event),
      ],
      [
        `issues/${spec.pr}`,
        { ...restPull, number: spec.pr, title: spec.title, state: 'open', pull_request: { html_url: url } },
      ],
    ]),
    viewer: restUser(author),
    /** What each way of posting answers with, for the newest comment. */
    postedAnswer: lastComment && {
      cli: `${lastComment.url}\n`,
      rest: restComment(lastComment),
      graphql: { data: { addComment: { commentEdge: { node: graphqlComment(lastComment) } } } },
    },
  }
}

export type ReviewPages = ReturnType<typeof reviewPages>
