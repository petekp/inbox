import { gitlabParts } from './forge'
import {
  DISCUSSION_FIELDS,
  type DiscussionNode,
  JOB_FIELDS,
  type JobNode,
  type MrNode,
  type Page,
  PAGE_SIZE,
} from './mr-query'
import { parseRef } from './pr-refs'

/** A list in a merge request's node that a read follows past its first page: its discussions, or its head pipeline's jobs. */
export type PagedList = 'discussions' | 'jobs'

const PAGE_INFO = 'pageInfo { hasNextPage endCursor }'

function listField(list: PagedList, cursor: string): string {
  const after = `first: ${PAGE_SIZE}, after: ${JSON.stringify(cursor)}`

  return list === 'discussions'
    ? `discussions(${after}) { ${PAGE_INFO} nodes { ...DiscussionFields } }`
    : `headPipeline { id jobs(${after}, retried: false) { ${PAGE_INFO} nodes { ${JOB_FIELDS} } } }`
}

/** A query that reads the page of a merge request's `list` after `cursor`. */
export function morePageQuery(ref: string, list: PagedList, cursor: string): string {
  const { repo, number } = parseRef(ref)
  const mr = `mergeRequest(iid: ${JSON.stringify(number)}) { ${listField(list, cursor)} }`
  const query = `query { project(fullPath: ${JSON.stringify(gitlabParts(repo).path)}) { ${mr} } }`

  return list === 'discussions' ? `${query}\n${DISCUSSION_FIELDS}` : query
}

const pageOf = (node: MrNode, list: PagedList): Page<unknown> | null | undefined =>
  list === 'discussions' ? node.discussions : node.headPipeline?.jobs

/** The cursor of the node's next page of `list`, or null when the node holds all of it. */
export function nextCursor(node: MrNode, list: PagedList): string | null {
  const info = pageOf(node, list)?.pageInfo

  return info?.hasNextPage && info.endCursor ? info.endCursor : null
}

/**
 * The node with a later page of `list` added, from that page's answer. Null when the answer holds no page, or holds
 * the jobs of another pipeline, as when a new pipeline started between the reads.
 */
export function withPage(node: MrNode, list: PagedList, json: string): MrNode | null {
  let mr: MrNode | undefined
  try {
    mr = (JSON.parse(json) as { data?: { project?: { mergeRequest?: MrNode } } }).data?.project?.mergeRequest
  } catch {
    return null
  }
  if (list === 'discussions') {
    const page = mr?.discussions
    if (!page?.nodes) return null
    const nodes: DiscussionNode[] = [...(node.discussions?.nodes ?? []), ...page.nodes]
    return { ...node, discussions: { pageInfo: page.pageInfo, nodes } }
  }
  const pipeline = node.headPipeline
  const page = mr?.headPipeline?.jobs
  const isSamePipeline = pipeline !== null && pipeline !== undefined && mr?.headPipeline?.id === pipeline.id
  if (!isSamePipeline || !page?.nodes) return null
  const nodes: JobNode[] = [...(pipeline.jobs?.nodes ?? []), ...page.nodes]

  return { ...node, headPipeline: { ...pipeline, jobs: { pageInfo: page.pageInfo, nodes } } }
}
