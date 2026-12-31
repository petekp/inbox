import { SIGHT_POST_MS } from '../mod/mod-pane-sight'
import type { PaneClient } from './pane-context'

/** A Client that draws nothing and posts while the app shows the pane (`mod-pane-sight.ts`). */
export function sightClient(client: PaneClient) {
  if (!client.hasClient) return null
  const { Box, Client } = client.elements

  return (
    <Box key="sight-place" position="absolute" top={0} left={0} width="100%" height={0} overflow="hidden">
      <Client key="sight" module="./sight-client.tsx" props={{ everyMs: SIGHT_POST_MS }} />
    </Box>
  )
}
