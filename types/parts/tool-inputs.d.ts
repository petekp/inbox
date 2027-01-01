// Built by scripts/build-tool-inputs.mjs from the schemas in core/runtime/tools.ts. Edit a schema, then run it and
// scripts/build-types.mjs.

export {}

declare module 'claude-code' {
  /** The arguments of the agent's tools, as their schemas in `core/runtime/tools.ts` give them. */
  interface McpToolInputs {
    mcp__inbox__record: {
      id?: string
      kind: 'question' | 'task' | 'finding'
      ask?: string
      context?: string
      options?: string[]
      points?: string[]
      option_notes?: string[]
      previews?: string[]
      rec?: string
      why?: string
      steps?: string[]
      design_choice?: boolean
      stops_work?: boolean
      finding_kind?: 'issue' | 'opportunity'
      title?: string
      detail?: string
      path?: string
    }
    mcp__inbox__close: {
      id: string
      answer?: string
      reason?: string
    }
    mcp__inbox__order_prs: {
      repo?: string
      numbers: number[]
      label?: string
      why?: string
    }
    mcp__inbox__set_milestones: {
      goal?: string
      milestones?: { id?: string; name: string; status?: 'done' | 'working' | 'queued' }[]
      remove?: string[]
      user_asked?: boolean
      open?: string
      picture?: string
    }
  }
}
