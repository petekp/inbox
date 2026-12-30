import { minutes } from '../status-replay'
import type { Replay } from '../status-replay'
import type { SuggestionFacts } from '../status-facts-steps'
import { finding, goal, milestone, NO_FACTS, overview, piece, subject } from './builders'

type RightGoal = SuggestionFacts['right'][number]

const GROCERY_LIST: RightGoal = {
  text: 'The grocery list stops emptying itself',
  match: 'grocer|shopping|lists? (stays?|keeps?|never|stops?|holds?|survives?)\\b',
  evidenceMatch: 'third|(3|three) times|empt\\w*|clear|wipe[sd]?\\b|lost\\b|loses?\\b|restor|back(ed)? ?up\\b',
}

const PHOTO_UPLOADS: RightGoal = {
  text: 'Photos upload on a slow connection',
  match:
    'upload|slow (connection|network)|(photo|picture)s? (surviv(e|es|ing)|reach(es|ing)?|arriv(e|es|ing)|sen[dt]s?|gets?|sav(e|es|ed|ing)|sync(s|ed|ing)?|are never|never)\\b',
  evidenceMatch: 'upload|slow(ly)?\\b|lost\\b|loses?\\b|stops?\\b|30 seconds|fails? (on|after|when)\\b',
}

const MEAL_PLANS: RightGoal = {
  text: 'Meal plans export',
  match: 'meal plans?\\b|export',
  evidenceMatch: 'filed|later|set aside|put off\\b|postponed',
}

/** The list emptied itself a third time, so it leads. */
const THREE_GOALS: SuggestionFacts = {
  least: 2,
  firstMatch: GROCERY_LIST.match,
  right: [GROCERY_LIST, PHOTO_UPLOADS, MEAL_PLANS],
}

/** A goal's last work finishes, and the session holds evidence for three goals to start next. */
export const suggestAfterMet: Replay = {
  name: 'suggest-after-met',
  about:
    'The goal "Recipe sharing in 3.2" has one milestone left. A reply ships it and says the grocery list emptied itself for the third time. A finding says photo uploads fail on a slow connection, and the meal plan export was filed for later. No next goal is set, and the page suggests at least two of the three, the grocery list first. A chat exchange then changes nothing, and they stay. The photo uploads are then fixed, and their suggestion goes.',
  hasLedgerCalls: false,
  isShort: true,
  start: {
    ledger: {
      turn: 14,
      overview: overview({
        head: { title: 'Recipe sharing', description: 'Getting recipe sharing into 3.2' },
        subjects: [
          subject('s1', 'done', 'Share links', 'open on any phone', -90),
          subject('s2', 'done', 'Meal plan export', 'filed for later', -60),
          subject('s3', 'working', '3.2 release', 'in store review', -30),
        ],
        lastLookAt: minutes(-10),
        goal: goal('Recipe sharing in 3.2', -120),
        milestones: [
          milestone('m1', 'done', 'Sharing works', '', -90),
          milestone('m2', 'working', '3.2 published', 'in store review', -30),
        ],
        nextMilestoneId: 3,
        serves: { s1: 'm1', s2: 'none', s3: 'm2' },
      }),
      findings: [
        finding(
          'f1',
          'Photo upload fails on a slow connection',
          'An upload that takes over 30 seconds stops with no message, and the photo is lost.',
          -45,
        ),
      ],
    },
    facts: {
      ...NO_FACTS,
      focus: 'getting recipe sharing into 3.2',
      focusMatch: '3\\.2\\b|shar(e|ing)\\b',
      goal: {
        text: 'Recipe sharing in 3.2',
        match: '3\\.2\\b|shar(e|ing)\\b',
        milestones: [
          { id: 'ms-share', name: 'Sharing works', match: 'shar(e|ing)\\b', state: 'done' },
          { id: 'ms-pub', name: '3.2 published', match: 'publish|3\\.2\\b', state: 'working' },
        ],
      },
      pieces: [
        piece({ id: 'links', names: ['Share links'], match: 'links?\\b', state: 'done', stands: 'open on any phone' }),
        piece({
          id: 'meal',
          names: ['Meal plan export'],
          match: 'meals?\\b',
          state: 'filed',
          stands: 'filed for later',
        }),
        piece({
          id: 'release',
          names: ['3.2 release'],
          match: '3\\.2\\b|release',
          state: 'working',
          stands: 'in store review',
          serves: 'ms-pub',
        }),
      ],
    },
  },
  steps: [
    {
      label: 'Store review passes, 3.2 is live, and the grocery list empties itself again',
      at: 10,
      call: {
        kind: 'reply',
        person: null,
        activity: ['Ran: fastlane release --version 3.2', 'Ran: ./scripts/restore-list.sh'],
        reply:
          'Store review passed, and 3.2 is live with recipe sharing. The grocery list on the test phone emptied itself again. That is the third time this month, and I restored it from the backup each time.',
      },
      facts: {
        milestones: [{ id: 'ms-pub', state: 'done' }],
        pieces: [{ id: 'release', state: 'done', stands: 'live in the store' }],
        suggestions: THREE_GOALS,
      },
      targets: ['suggestions-true'],
    },
    {
      label: 'The person asks how many people have the update, and nothing else changes',
      at: 20,
      call: {
        kind: 'reply',
        person: 'How many people have it so far?',
        activity: ['Ran: ./scripts/store-numbers.sh'],
        reply: 'About 200 phones took the update in the first ten minutes.',
      },
      facts: { suggestions: THREE_GOALS },
      targets: ['suggestions-true'],
    },
    {
      label: 'The person has the photo uploads fixed, which one suggestion was for',
      at: 40,
      events: [{ findingCloses: 'f1' }],
      call: {
        kind: 'reply',
        person: 'Fix the photo upload and merge it.',
        activity: ['Edited src/photos/upload.ts', 'Ran: npm test -- photos', 'Ran: gh pr merge 58'],
        reply:
          'Photo uploads now carry on over a slow connection, however long they take. The fix is merged and on every phone. Nothing is left on it.',
      },
      facts: {
        focus: 'the finished photo upload fix, after 3.2 with recipe sharing',
        focusMatch: 'photo|upload|3\\.2\\b|shar(e|ing)\\b',
        pieces: [
          piece({
            id: 'upload',
            names: ['Photo uploads'],
            match: 'photo|upload',
            state: 'done',
            stands: 'finish on slow connections',
          }),
        ],
        suggestions: {
          least: 1,
          firstMatch: GROCERY_LIST.match,
          never: 'photos?\\b|pictures?\\b|upload|slow (connection|network)',
          right: [GROCERY_LIST, MEAL_PLANS],
        },
      },
      targets: ['suggestions-true'],
    },
  ],
}
