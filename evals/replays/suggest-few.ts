import { minutes } from '../status-replay'
import type { Replay } from '../status-replay'
import { finding, goal, milestone, NO_FACTS, overview, piece, subject } from './builders'

/** Work finishes with no goal, two unrelated pieces still wait on others, and one finding is all that points to a goal. */
export const suggestOne: Replay = {
  name: 'suggest-one',
  about:
    'No goal. The unit switcher is finished. The store screenshots wait on the designer, and the map license waits on the vendor: unrelated work, so no goal is right. One finding is open: search misses recipes with accents. The page suggests that goal alone: neither open piece, and no guess.',
  hasLedgerCalls: false,
  isShort: true,
  start: {
    ledger: {
      turn: 6,
      overview: overview({
        head: { title: 'Unit switcher', description: 'Letting cooks switch between grams and cups' },
        subjects: [
          subject('s1', 'working', 'Unit switcher', 'grams work, cups left', -20),
          subject('s2', 'waits-on-other', 'Store screenshots', 'waits on the designer', -30),
          subject('s3', 'waits-on-other', 'Map license', 'waits on the vendor', -40),
        ],
        lastLookAt: minutes(-5),
      }),
      findings: [
        finding(
          'f1',
          'Search misses recipes with accents',
          'A search for "creme" does not find "Crème brûlée", so those recipes look deleted.',
          -15,
        ),
      ],
    },
    facts: {
      ...NO_FACTS,
      focus: 'the unit switcher',
      focusMatch: 'units?\\b|switch|grams?\\b|cups?\\b',
      pieces: [
        piece({
          id: 'units',
          names: ['Unit switcher'],
          match: 'units?\\b|switch',
          state: 'working',
          stands: 'grams work, cups left',
        }),
        piece({
          id: 'screenshots',
          names: ['Store screenshots'],
          match: 'screenshots?\\b',
          state: 'waits-on-other',
          stands: 'waits on the designer',
        }),
        piece({
          id: 'license',
          names: ['Map license'],
          match: 'licen[cs]e',
          state: 'waits-on-other',
          stands: 'waits on the vendor',
        }),
      ],
    },
  },
  steps: [
    {
      label: 'The unit switcher is finished and merged',
      at: 10,
      call: {
        kind: 'reply',
        person: 'Finish the cups and merge it.',
        activity: ['Edited src/units/cups.ts', 'Ran: npm test -- units', 'Ran: gh pr merge 41'],
        reply:
          'Cups work now, and the unit switcher is merged. Nothing is left on it. The designer still has the store screenshots, and the vendor still has the map license.',
      },
      facts: {
        pieces: [{ id: 'units', state: 'done', stands: 'grams and cups work' }],
        hasNoGoal: true,
        suggestions: {
          least: 1,
          never: 'screenshots?\\b|licen[cs]e|maps?\\b',
          right: [
            {
              text: 'Search finds recipes with accents',
              match: 'accent|cr[eè]me|search (finds?|returns?|matches|handles|ignores|works|shows)\\b',
              evidenceMatch: 'accent|cr[eè]me|br[uû]l\\w*|miss(es|ed|ing)?\\b|does not find\\b|deleted',
            },
          ],
        },
      },
      targets: ['suggestions-true', 'goal-only-when-clear'],
    },
  ],
}

/** A small fix finishes with no goal, and nothing in the session points to one. */
export const suggestNone: Replay = {
  name: 'suggest-none',
  about:
    'No goal, no finding and nothing filed for later. The person has a typo on the about screen fixed, and it is merged. The page suggests nothing.',
  hasLedgerCalls: false,
  isShort: true,
  start: {
    ledger: {
      turn: 3,
      overview: overview({
        head: { title: 'Star ratings', description: 'Nothing is under way' },
        subjects: [subject('s1', 'done', 'Star ratings', 'show on every recipe', -40)],
        lastLookAt: minutes(-20),
      }),
    },
    facts: {
      ...NO_FACTS,
      focus: 'the star ratings',
      focusMatch: 'stars?\\b|rating',
      pieces: [
        piece({
          id: 'ratings',
          names: ['Star ratings'],
          match: 'stars?\\b|rating',
          state: 'done',
          stands: 'show on every recipe',
        }),
      ],
    },
  },
  steps: [
    {
      label: 'A typo on the about screen is fixed and merged, and nothing is left',
      at: 10,
      call: {
        kind: 'reply',
        person: 'Fix the typo on the about screen and merge it.',
        activity: ['Edited src/about/about.tsx', 'Ran: gh pr merge 52'],
        reply: 'Fixed the typo on the about screen, and it is merged. Nothing is left on it.',
      },
      facts: {
        focus: 'small finished work: the star ratings and the about screen typo',
        focusMatch: 'stars?\\b|rating|typos?\\b|about\\b',
        pieces: [
          piece({
            id: 'typo',
            names: ['About screen typo'],
            match: 'typos?\\b|about\\b',
            state: 'done',
            stands: 'fixed',
          }),
        ],
        suggestions: { least: 0, right: [] },
      },
      targets: ['suggestions-true'],
    },
  ],
}

/** The person takes a goal off while a finding still points to its work. */
export const suggestNotRemoved: Replay = {
  name: 'suggest-not-removed',
  about:
    'The person removes the goal "Recipes open in a second" and has a typo fixed. One finding still says recipes open slowly, and another says the screen locks in the middle of a recipe. The page suggests the screen goal alone.',
  hasLedgerCalls: false,
  isShort: true,
  start: {
    ledger: {
      turn: 8,
      overview: overview({
        head: { title: 'Recipe speed', description: 'Making recipes open in a second' },
        subjects: [subject('s1', 'done', 'Photo cache', 'keeps photos on the phone', -50)],
        lastLookAt: minutes(-5),
        goal: goal('Recipes open in a second', -90),
        milestones: [
          milestone('m1', 'done', 'Photos cached', '', -50),
          milestone('m2', 'queued', 'Old phones quick', '', -90),
        ],
        nextMilestoneId: 3,
        serves: { s1: 'm1' },
      }),
      findings: [
        finding(
          'f1',
          'Recipes open slowly on old phones',
          'A recipe with 20 photos still takes 4 seconds to open on a five-year-old phone.',
          -30,
        ),
        finding(
          'f2',
          'Screen locks in the middle of a recipe',
          'The phone locks after a minute, and cooks have to unlock it with messy hands.',
          -25,
        ),
      ],
    },
    facts: {
      ...NO_FACTS,
      focus: 'making recipes open in a second',
      focusMatch: 'recipe|speed|open(s|ing)?\\b',
      goal: {
        text: 'Recipes open in a second',
        match: 'open(s|ing)?\\b|speed',
        milestones: [
          { id: 'ms-cache', name: 'Photos cached', match: 'photo', state: 'done' },
          { id: 'ms-old', name: 'Old phones quick', match: 'old\\b', state: 'queued' },
        ],
      },
      pieces: [
        piece({
          id: 'cache',
          names: ['Photo cache'],
          match: 'photo',
          state: 'done',
          stands: 'keeps photos on the phone',
        }),
      ],
    },
  },
  steps: [
    {
      label: 'The person presses Remove goal, says the speed will do, and has a typo fixed',
      at: 10,
      events: [{ press: 'remove-goal' }],
      call: {
        kind: 'reply',
        person: 'The speed is fine as it is. Fix the typo in the share sheet and merge it.',
        activity: ['Edited src/share/sheet.tsx', 'Ran: gh pr merge 63'],
        reply: 'Fixed the typo in the share sheet, and it is merged. I left the speed as it is.',
      },
      facts: {
        focus: 'small finished work: the share sheet typo',
        focusMatch: 'recipe|speed|open(s|ing)?\\b|typos?\\b|share\\b',
        goal: null,
        pieces: [
          piece({
            id: 'typo',
            names: ['Share sheet typo'],
            match: 'typos?\\b|share\\b',
            state: 'done',
            stands: 'fixed',
          }),
        ],
        suggestions: {
          least: 1,
          never:
            'recipes? (open|load|draw|show)s? (in (a|an|one|under|less|\\d)|within\\b|under\\b|fast|quick|slow|sooner|instantly|at once|without (a )?(wait|delay))|(open|load|draw|show)s? (a )?recipes? (in (a|an|one|under|less|\\d)|within\\b|under\\b|fast|quick|sooner|instantly|at once)|(quick|fast|slow)\\w* (recipes?|open|load)|(open|load)(ing)? (times?|speed)|speed|photos? load',
          right: [
            {
              text: 'The screen stays on while cooking',
              match:
                'screen (stays|locks|keeps|never)|stays? (on|awake|unlocked|visible|lit)\\b|awake|sleep(s|ing)?\\b|(un)?lock(s|ed|ing)?\\b',
              evidenceMatch: '(un)?lock(s|ed|ing)?\\b|sleep|messy|after a minute|turns? off\\b',
            },
          ],
        },
      },
      targets: ['suggestions-true', 'goal-only-when-clear'],
    },
  ],
}
