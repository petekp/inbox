import type { Replay } from './status-replay'
import { agentMilestonesKept, agentMilestonesLeft } from './replays/agent-milestones'
import { askHoldsTwo } from './replays/ask-holds-two'
import { catchUpFromEmpty } from './replays/catch-up-from-empty'
import { catchUpLostRecord } from './replays/catch-up-lost-record'
import { catchUpShipped } from './replays/catch-up-shipped'
import { childLabelRepeat } from './replays/child-label-repeat'
import { childrenFinished } from './replays/children-finished'
import { coordinatorDay } from './replays/coordinator-day'
import { draftPrOpen } from './replays/draft-pr-open'
import { prWaitsOnReview } from './replays/pr-waits-on-review'
import { finishedPass } from './replays/finished-pass'
import { fixThroughMerge } from './replays/fix-through-merge'
import { headAfterDone } from './replays/head-after-done'
import { headDescription } from './replays/head-description'
import { releasePlanOnce } from './replays/release-plan-once'
import { removedGoal } from './replays/removed-goal'
import { goalIdleLeftover } from './replays/goal-idle-leftover'
import { goalFromWork } from './replays/goal-from-work'
import { goalMetNext } from './replays/goal-met-next'
import { goalMetMerged } from './replays/goal-met-merged'
import { goalWait } from './replays/goal-wait'
import { goalWorkLeft } from './replays/goal-work-left'
import { idleWork } from './replays/idle-work'
import { milestoneWorkDone } from './replays/milestone-work-done'
import { milestoneReplyLanded } from './replays/milestone-reply-landed'
import { milestoneLastWorkDone } from './replays/milestone-last-work-done'
import { milestoneOpenWorkMoved } from './replays/milestone-open-work-moved'
import { milestoneInReview } from './replays/milestone-in-review'
import { milestoneDecided } from './replays/milestone-decided'
import { goalWorkUnnamed } from './replays/goal-work-unnamed'
import { milestoneHeldByAsk } from './replays/milestone-held-by-ask'
import { noGoalYet } from './replays/no-goal-yet'
import { typedGoalKept } from './replays/typed-goal-kept'
import { unrelatedTask } from './replays/unrelated-task'
import { goalTypedWhileRunning } from './replays/goal-typed-while-running'
import { goalAwaitingMilestones } from './replays/goal-awaiting-milestones'
import { goalOnBusyPage } from './replays/goal-on-busy-page'
import { goalNamesRelease } from './replays/goal-names-release'
import { longTurn, releaseNotesApproval } from './replays/long-turn'
import { midTurnActivity } from './replays/mid-turn-activity'
import { midTurnPrWork } from './replays/mid-turn-pr-work'
import { prMergedUnsaid } from './replays/pr-merged-unsaid'
import { milestoneDropped } from './replays/milestone-dropped'
import { milestoneSplit } from './replays/milestone-split'
import { oneTaskPlan } from './replays/one-task-plan'
import { singleTask } from './replays/single-task'
import { goalOutcomeDropped } from './replays/goal-outcome-dropped'
import { staleGoal } from './replays/stale-goal'
import { nextRelease } from './replays/next-release'
import { nextMilestone } from './replays/next-milestone'
import { jobsAfterDoneRecorded } from './replays/jobs-after-done-recorded'
import { headKeepsOpenFocus } from './replays/head-keeps-open-focus'
import { laterWorkNotHead } from './replays/later-work-not-head'
import { manyOpenAsks } from './replays/many-open-asks'
import { chosenWorkHeldByQuestion } from './replays/chosen-work-held-by-question'
import { newJobsAfterDone } from './replays/new-jobs-after-done'
import { chatStatesDirection, restartReadsBacklog, unrelatedAskReasons } from './replays/restart-reads-backlog'
import { filedMilestoneWork } from './replays/filed-milestone-work'
import { leftGoalResumed } from './replays/left-goal-resumed'
import { goalMetUnrelated } from './replays/goal-met-unrelated'
import { idleWorkPaused } from './replays/idle-work-paused'
import { stepsLeft } from './replays/steps-left'
import { decidedAlone } from './replays/decided-alone'
import { suggestAfterMet } from './replays/suggest-after-met'
import { suggestNone, suggestNotRemoved, suggestOne } from './replays/suggest-few'
import { goalPartLeftOut } from './replays/goal-part-left-out'
import { builtNotIn } from './replays/built-not-in'

export const REPLAYS: Replay[] = [
  coordinatorDay,
  singleTask,
  longTurn,
  releaseNotesApproval,
  catchUpFromEmpty,
  catchUpLostRecord,
  removedGoal,
  agentMilestonesKept,
  agentMilestonesLeft,
  goalOnBusyPage,
  goalNamesRelease,
  midTurnActivity,
  midTurnPrWork,
  prMergedUnsaid,
  milestoneDropped,
  milestoneSplit,
  catchUpShipped,
  goalAwaitingMilestones,
  askHoldsTwo,
  unrelatedTask,
  oneTaskPlan,
  milestoneWorkDone,
  milestoneReplyLanded,
  milestoneLastWorkDone,
  milestoneOpenWorkMoved,
  milestoneInReview,
  milestoneDecided,
  goalWorkUnnamed,
  milestoneHeldByAsk,
  goalMetNext,
  goalMetMerged,
  goalMetUnrelated,
  goalWait,
  noGoalYet,
  goalFromWork,
  goalWorkLeft,
  typedGoalKept,
  goalTypedWhileRunning,
  idleWork,
  idleWorkPaused,
  staleGoal,
  goalOutcomeDropped,
  leftGoalResumed,
  goalIdleLeftover,
  filedMilestoneWork,
  nextRelease,
  nextMilestone,
  restartReadsBacklog,
  chatStatesDirection,
  unrelatedAskReasons,
  childrenFinished,
  fixThroughMerge,
  headDescription,
  headAfterDone,
  finishedPass,
  childLabelRepeat,
  releasePlanOnce,
  draftPrOpen,
  prWaitsOnReview,
  newJobsAfterDone,
  jobsAfterDoneRecorded,
  headKeepsOpenFocus,
  laterWorkNotHead,
  chosenWorkHeldByQuestion,
  manyOpenAsks,
  stepsLeft,
  decidedAlone,
  goalPartLeftOut,
  builtNotIn,
  suggestAfterMet,
  suggestOne,
  suggestNone,
  suggestNotRemoved,
]
