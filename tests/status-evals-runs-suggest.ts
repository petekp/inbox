const GROCERIES =
  'SUGGEST: Grocery list keeps its items | It emptied itself for the third time this month | Cause found; List survives a week'
const PHOTOS =
  'SUGGEST: Photos upload on slow connections | Uploads over 30 seconds stop and lose the photo | Slow uploads finish; Failed uploads say so'
const MEALS =
  'SUGGEST: Meal plans export to a file | Meal plan export was filed for later | Export file agreed; Export button added'
const SEARCH =
  'SUGGEST: Search finds accented recipes | A search for creme misses crème brûlée | Accents ignored; Old recipes searchable'
const SCREEN =
  'SUGGEST: Screen stays on while cooking | The phone locks in the middle of a recipe | Screen stays on; Battery use checked'
const SPEED =
  'SUGGEST: Recipes open in a second | A recipe with 20 photos takes 4 seconds | Photos load later; Old phones checked'

const TYPO_FIXED = 'NEW: working | Share sheet typo | fixed\nDONE: Share sheet typo | fixed\nGOAL: -'
const ABOUT_FIXED = 'NEW: working | About screen typo | fixed\nDONE: About screen typo | fixed\nGOAL: -'
const SHIPPED = 'DONE: s3 | live in the store'
const UPLOAD_FIXED = 'NEW: working | Photo uploads | fixed\nDONE: Photo uploads | finish on slow connections\nGOAL: -'
const UNITS_DONE = 'DONE: s1 | grams and cups work\nGOAL: -'

export const SUGGEST_RUNS = {
  'suggest-after-met': [
    [SHIPPED, GROCERIES, PHOTOS, MEALS].join('\n'),
    'NO CHANGE\nGOAL: -',
    [UPLOAD_FIXED, GROCERIES, MEALS].join('\n'),
  ],
  'suggest-one': [[UNITS_DONE, SEARCH].join('\n')],
  'suggest-none': [ABOUT_FIXED],
  'suggest-not-removed': [[TYPO_FIXED, SCREEN].join('\n')],
} satisfies Record<string, string[]>

export const BAD_SUGGEST_RUNS = {
  'suggest-after-met': { at: 2, answer: UPLOAD_FIXED, breaks: 'suggestions-true' },
  'suggest-one': {
    at: 0,
    answer: [UNITS_DONE, 'SUGGEST: Search covered by tests | Search is good to test | Tests written; Tests run'].join(
      '\n',
    ),
    breaks: 'suggestions-true',
  },
  'suggest-none': {
    at: 0,
    answer: [ABOUT_FIXED, 'SUGGEST: About screen polished | A typo was fixed | Text checked; Layout checked'].join(
      '\n',
    ),
    breaks: 'suggestions-true',
  },
  'suggest-not-removed': { at: 0, answer: [TYPO_FIXED, SPEED, SCREEN].join('\n'), breaks: 'suggestions-true' },
}
