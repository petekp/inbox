import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);

// src/install-main.ts
import { copyFile as copyFile2, mkdir as mkdir4, readFile as readFile2, rm as rm3 } from "node:fs/promises";
import { dirname as dirname4, join as join3, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// ../core/domain/text.ts
var TERMINAL_CONTROL = new RegExp(
  [
    String.raw`(?:\x1b[\]PX^_]|[\x90\x98\x9d-\x9f])[^\x07\x1b\x90\x98\x9c-\x9f]*(?:\x07|\x1b\\|\x9c)`,
    String.raw`(?:\x1b\[|\x9b)[\x30-\x3f]*[\x20-\x2f]*[\x40-\x7e]`,
    String.raw`\x1b[\x20-\x2f]*[\x30-\x7e]`,
    String.raw`[\x00-\x08\x0b-\x1f\x7f-\x9f]`
  ].join("|"),
  "g"
);
var CUT = "\u2026[cut]";
var segmenter = typeof Intl !== "undefined" && typeof Intl.Segmenter === "function" ? new Intl.Segmenter(void 0, { granularity: "grapheme" }) : null;
var LEADING_JAMO = String.raw`[\u1100-\u115F\uA960-\uA97C]`;
var VOWEL_JAMO = String.raw`[\u1160-\u11A7\uD7B0-\uD7C6]`;
var TRAILING_JAMO = String.raw`[\u11A8-\u11FF\uD7CB-\uD7FB]`;
var SYLLABLE = String.raw`[\uAC00-\uD7A3]`;
var OPEN_SYLLABLE = `[${Array.from({ length: 19 * 21 }, (_, i) => String.fromCharCode(44032 + i * 28)).join("")}]`;
var HANGUL = `(?:${LEADING_JAMO}*(?:${VOWEL_JAMO}+|${OPEN_SYLLABLE}${VOWEL_JAMO}*|${SYLLABLE})${TRAILING_JAMO}*|${LEADING_JAMO}+|${TRAILING_JAMO}+)`;
var FLAG = String.raw`[\u{1F1E6}-\u{1F1FF}]{2}`;
var EXTEND = String.raw`\p{M}\p{Emoji_Modifier}\u{E0020}-\u{E007F}‌ﾞﾟำຳ`;
var GRAPHEME = new RegExp(
  String.raw`[${EXTEND}\u200D]+|(?:${FLAG}|${HANGUL}|[^${EXTEND}\u200D])(?:[${EXTEND}]|\u200D[^${EXTEND}\u200D]?)*`,
  "gu"
);
var EMOJI = new RegExp("\\p{Emoji_Presentation}|\\uFE0F", "u");

// ../core/domain/conversation.ts
var FENCE = "```";
var CUT_END = `
${CUT.replace(/[[\]]/g, "\\$&")}
(?:${FENCE}
)?(?=
|$)`;
var AGENT_MESSAGE = new RegExp(`<hc(?: [^>]*)?(?:>|$)[^]*?(</hc>|${CUT_END}|$)`, "g");

// ../core/domain/presence.ts
var AWAY_MS = 4 * 60 * 6e4;
var UNREAD_NOTE_MS = 60 * 6e4;

// ../core/domain/local-paths.ts
var WINDOWS_ROOT = /^([A-Za-z]:[\\/]|\\\\[^\\])/;
var BACKSLASH_ROOT = /^([A-Za-z]:\\|\\\\[^\\])/;
function isAbsolutePath(path) {
  return path.startsWith("/") || isWindowsPath(path);
}
function isWindowsPath(path) {
  return WINDOWS_ROOT.test(path);
}
function isAbsolutePathOn(hostPath, path) {
  return path.startsWith("/") || hostPath !== null && isWindowsPath(hostPath) && isWindowsPath(path);
}
function homeFolder(env) {
  const { HOME, USERPROFILE } = env;
  const isWindowsProfile = USERPROFILE !== void 0 && isWindowsPath(USERPROFILE);
  const home = isWindowsProfile && !(HOME && isWindowsPath(HOME)) ? USERPROFILE : HOME || USERPROFILE;
  return home && isAbsolutePath(home) ? home : null;
}
function pathSeparator(path) {
  return BACKSLASH_ROOT.test(path) ? "\\" : "/";
}
function joinPath(base, ...names) {
  const separator = pathSeparator(base);
  const folder = base.endsWith(separator) ? base.slice(0, -separator.length) : base;
  return [folder, ...names].join(separator);
}

// ../core/view/banners.ts
var NEXT_BUILD_MARK = ".next-build";

// ../core/view/tabs.ts
var TAB_NAMES = [
  { id: "overview", label: "Status", symbol: "\u{1F9ED}" },
  { id: "needsYou", label: "Asks", symbol: "\u{1F64B}" },
  { id: "findings", label: "Finds", symbol: "\u{1F50D}" },
  { id: "prs", label: "PRs", symbol: "\u{1F500}" }
];
var numbered = (tabs) => tabs.map((t, n) => ({ ...t, hotkey: String(n + 1) }));
var SHOWN_TABS = numbered(TAB_NAMES);
function isRowTab(tab) {
  return tab !== "overview";
}
var ROW_TABS = TAB_NAMES.filter((t) => isRowTab(t.id));

// ../core/view/help.ts
var FINDING_GROUPS = {
  issue: { title: "Issues", mark: "\u25B2", tone: "issue" },
  opportunity: { title: "Opportunities", mark: "\u2726", tone: "opportunity" }
};
var QUESTION_MARK = { mark: "?", tone: "needsYou" };
var SUBJECT_MARKS = {
  working: { mark: "\u25CF", tone: "working" },
  queued: { mark: "\u25CB", tone: null },
  "waits-on-other": { mark: "\u25CC", tone: null },
  done: { mark: "\u2713", tone: null },
  dropped: { mark: "\u2717", tone: null }
};
var WAITS_ON_YOU_MARK = { mark: "\u25C6", tone: "needsYou" };
var TASK_MARK = { mark: "\u25A1", tone: "tasks" };
var RUNNING_FRAMES = ["\u25CF", "\u25C9", "\u25CE", "\u25C9"];
var RUNNING_MARK = RUNNING_FRAMES[0];
var IDLE_MARK = { mark: "\u25D0", tone: "working" };
var CLOSED_MARKS = {
  handled: SUBJECT_MARKS.done.mark,
  dismissed: "\u2715",
  lapsed: SUBJECT_MARKS.dropped.mark
};
var PR_MARKS = {
  waiting: { text: WAITS_ON_YOU_MARK.mark, tone: "needsYou" },
  sent: { text: SUBJECT_MARKS.done.mark, tone: null },
  queued: { text: SUBJECT_MARKS.queued.mark, tone: null },
  failing: { text: FINDING_GROUPS.issue.mark, tone: "error" },
  cancelled: { text: "\u2298", tone: null }
};
var stoppedWords = (what) => `Stopped before it finished: ${what}`;
var MARK_LEGEND = [
  {
    mark: RUNNING_MARK,
    tone: "working",
    isRunning: true,
    words: "Working. It moves while the work runs or your message is being sent."
  },
  { mark: IDLE_MARK.mark, tone: IDLE_MARK.tone, isRunning: false, words: "Working, with nothing running right now" },
  {
    mark: SUBJECT_MARKS.queued.mark,
    tone: null,
    isRunning: false,
    words: "Queued: not started yet, or your message waits for the agent"
  },
  {
    mark: SUBJECT_MARKS["waits-on-other"].mark,
    tone: null,
    isRunning: false,
    words: "Waits on something other than you, such as a build or a review"
  },
  {
    mark: QUESTION_MARK.mark,
    tone: QUESTION_MARK.tone,
    isRunning: false,
    words: "A question for you. The work it holds up takes its color."
  },
  {
    mark: TASK_MARK.mark,
    tone: TASK_MARK.tone,
    isRunning: false,
    words: "A step only you can do. The work it holds up takes its color."
  },
  {
    mark: WAITS_ON_YOU_MARK.mark,
    tone: WAITS_ON_YOU_MARK.tone,
    isRunning: false,
    words: "Waits on your answer or approval: a delegate, a permission or a review thread"
  },
  { mark: SUBJECT_MARKS.done.mark, tone: null, isRunning: false, words: "Done, or handed to the agent" },
  { mark: SUBJECT_MARKS.dropped.mark, tone: null, isRunning: false, words: stoppedWords("dropped work") },
  { mark: CLOSED_MARKS.dismissed, tone: null, isRunning: false, words: "Dismissed by you" },
  {
    mark: FINDING_GROUPS.issue.mark,
    tone: FINDING_GROUPS.issue.tone,
    isRunning: false,
    words: "Something is wrong: an issue or a failing check"
  },
  {
    mark: PR_MARKS.cancelled.text,
    tone: PR_MARKS.cancelled.tone,
    isRunning: false,
    words: stoppedWords("a cancelled check, which needs another run")
  },
  {
    mark: FINDING_GROUPS.opportunity.mark,
    tone: FINDING_GROUPS.opportunity.tone,
    isRunning: false,
    words: "Opportunity: something that could be better"
  }
];
var UNDO_KEY = "u";

// ../core/view/layout.ts
var SPACE_UNIT = 4;
var LINE_PT = 5 * SPACE_UNIT;
var ITEM_GAP_PT = 3 * SPACE_UNIT;
var GOAL_GAP_PT = 5 * SPACE_UNIT;
var CHILD_GAP_PT = 2 * SPACE_UNIT;
var HEAD_GAP_PT = 2 * SPACE_UNIT;
var CONTROL_GAP_PT = 2 * SPACE_UNIT;
var CONTROL_REACH_PT = CONTROL_GAP_PT / 2;
var ANSWER_REACH_PT = ITEM_GAP_PT / 2;
var BUTTON_PAD_X_PT = 3 * SPACE_UNIT;
var BUTTON_BORDER_PT = 1;
var TEXT_PILL_PAD_X_PT = SPACE_UNIT + BUTTON_BORDER_PT;
var FILL_INSET_PT = 2 * SPACE_UNIT;
var FILL_PAD_X_PT = 2 * SPACE_UNIT;
var FILL_RADIUS_PT = 1.5 * SPACE_UNIT;
var QUIET_BUTTON_GAP_PT = CONTROL_GAP_PT + 2 * TEXT_PILL_PAD_X_PT;
var SECTION_GAP_PT = 6 * SPACE_UNIT;
var EDGE_PT = 4 * SPACE_UNIT;
var RESULT_PICTURE_MAX_HEIGHT_PT = 80 * SPACE_UNIT;
var RESULT_PICTURE_RADIUS_PT = 2.5 * SPACE_UNIT;
var RESULT_BUTTON_RING_PT = SPACE_UNIT / 2;
var RESULT_BOX_MIN_PT = { width: 54 * SPACE_UNIT, height: 11 * SPACE_UNIT };
var EMPTY_STATE_MAX_WIDTH_PT = 90 * SPACE_UNIT;
var MARK_PT = 6 * SPACE_UNIT;
var CENTERED_MARK_LEFT_PT = SPACE_UNIT / 2;
var MIN_TEXT_COLUMN_PT = 20 * SPACE_UNIT;
var MIN_STEP_PT = 3 * SPACE_UNIT;
var RESPONSE_ICON_PT = 3 * SPACE_UNIT;
var RESPONSE_GAP_PT = 1.5 * SPACE_UNIT;
var RESPONSE_LEAD_PT = RESPONSE_ICON_PT + RESPONSE_GAP_PT;
var OPEN_MIN_TEXT_PT = 38 * SPACE_UNIT;
var OPEN_TRUNK_X_PT = 1.5 * SPACE_UNIT;
var PATH_MARK_CLEAR_PT = 2 * SPACE_UNIT;
var ROW_PAD_PT = ITEM_GAP_PT / 2;
var EMPTY_AREA = { share: 0.46, leastPt: 38 * SPACE_UNIT };
var SMALL_SEGMENT_PT = 4 * SPACE_UNIT;
var EMPTY_TITLE = { weight: 500, scale: 1.38, linePt: 7 * SPACE_UNIT, lineShare: 1.4 };
var PROJECT_ICON_PT = LINE_PT;
var PROJECT_ICON_RADIUS_PT = Math.round(PROJECT_ICON_PT * 0.24);
var PROJECT_TEXT_PT = PROJECT_ICON_PT + ITEM_GAP_PT;
var NAME_TO_TEXT_PT = 2 * SPACE_UNIT;
var TEXT_FIELD_MAX_WIDTH_PT = 140 * SPACE_UNIT;

// ../core/view/response.ts
var RESPONSE_ARROW = {
  stem: { from: [2, 1.5], to: [2, 5.3], control: [2, 7.3], corner: [4, 7.3], tip: [10, 7.3] },
  head: { from: [7.4, 4.6], tip: [10.1, 7.3], to: [7.4, 10] },
  stroke: 1.2
};
var at = ([x, y]) => `${x} ${y}`;
var RESPONSE_ARROW_D = (({ stem: stem2, head }) => `M${at(stem2.from)}L${at(stem2.to)}Q${at(stem2.control)} ${at(stem2.corner)}L${at(stem2.tip)}M${at(head.from)}L${at(head.tip)}L${at(head.to)}`)(
  RESPONSE_ARROW
);

// ../core/domain/status-limits.ts
var DECIDED_KEPT = 10;
var DECIDED_SAVED = 2 * DECIDED_KEPT;
var MILESTONES_MIN = 2;
var AGENT_MILESTONES_MAX = 12;
var GOAL_LEFT_MS = 30 * 6e4;
var GOAL_HELD_MS = 4 * 60 * 6e4;
var IDLE_AFTER_MS = 24 * 60 * 6e4;
var CHILD_KEPT_MS = 24 * 60 * 6e4;
var OPEN_STATUSES = ["working", "queued", "waits-on-other"];
var STATUSES = [...OPEN_STATUSES, "done", "dropped"];
var UNIT_SYMBOLS = /* @__PURE__ */ new Set([
  ...["ns", "us", "\xB5s", "\u03BCs", "ms", "s", "sec", "secs", "min", "mins", "h", "hr", "hrs"],
  ...["", "k", "m", "g", "t"].flatMap((prefix) => [`${prefix}b`, `${prefix}b/s`, `${prefix}bps`, `${prefix}hz`]),
  ...["kib", "mib", "gib", "tib", "px", "pt", "em", "rem", "dp", "dpi", "fps", "rpm", "%", "percent"]
]);
var UNIT_WORDS = ["nanosecond", "microsecond", "millisecond", "second", "minute", "hour", "day", "week", "month"];
var PLURAL_UNIT_WORDS = new Set(
  [...UNIT_WORDS, "byte", "kilobyte", "megabyte", "gigabyte", "terabyte", "pixel"].map((unit) => `${unit}s`)
);
var SUFFIXES = ["ing", "ed", "es", "s"];
function stem(word) {
  if (/\d/.test(word)) return word;
  const suffix = SUFFIXES.find((s) => word.endsWith(s) && word.length - s.length >= 3) ?? "";
  const cut = word.slice(0, word.length - suffix.length);
  const base = cut.length > 3 && cut.endsWith("e") ? cut.slice(0, -1) : cut;
  return base.replace(/([b-df-hj-np-tv-z])\1$/, "$1");
}

// ../core/view/rows.ts
var QUEUED_RESULT = { text: SUBJECT_MARKS.queued.mark, isRunning: false };

// ../core/domain/clipboard-steps.ts
var CLIPBOARD = /(?:pbcopy|wl-copy|xclip +-sel(?:ection)? +clip(?:board)?)/.source;
var WORD = /('[^']+'|"[^"$\x60\\!]+"|(?:[^\s'"$\x60\\|&;<>()*?[\]{}!#]|\\[^\n])+)/.source;
var FILE_FORMS = [new RegExp(`^${CLIPBOARD} *< *${WORD}$`), new RegExp(`^cat +${WORD} *\\| *${CLIPBOARD}$`)];
var TEXT_FORMS = [
  new RegExp(`^${CLIPBOARD} *<<< *${WORD}$`),
  new RegExp(`^printf +(?:%s|'%s'|"%s") +${WORD} *\\| *${CLIPBOARD}$`)
];
var ECHO_FORM = new RegExp(`^(?:echo(?: +-n)?|printf) +${WORD} *\\| *${CLIPBOARD}$`);

// ../core/domain/open-targets.ts
var types = (names) => new Set(names.trim().split(/\s+/));
var SHOWN_TYPES = types(`
  txt text md markdown mdown mdx rst adoc org log csv tsv json jsonl ndjson json5 jsonc yaml yml toml ini cfg conf env
  properties lock diff patch tex bib srt vtt plist
  ts tsx mts cts js jsx mjs cjs css scss sass less vue svelte astro go rs swift c h cc cpp cxx hpp m mm java kt kts scala
  cs fs dart ex exs erl hs ml clj elm zig nim r jl sql graphql gql proto prisma tf hcl nix cmake gradle
  html htm svg png jpg jpeg gif webp avif heic heif tif tiff bmp ico icns pdf
  mp4 m4v mov webm mkv avi mp3 m4a wav aif aiff aac flac ogg
`);
var SCRIPT_TYPES = types("sh bash zsh fish csh ksh ps1 bat py pyw rb pl pm php lua tcl awk sed");
var PROGRAM_TYPES = types(`
  app action workflow command tool terminal dmg iso pkg mpkg scpt scptd applescript jar jnlp exe msi com scr deb rpm apk ipa
  appimage run mobileconfig provisionprofile shortcut kext prefpane saver plugin qlgenerator osax definition caction wflow
  webloc inetloc fileloc vncloc afploc ftploc mailloc newsloc atloc webbookmark url desktop
  img cdr toast udif sparseimage sparsebundle mcpb dxt safariextz class pyc dylib
`);
var GONE_CODE = 3;
var FIND = `
is_set_in_finder() {
  [ -x /usr/bin/xattr ] || return 1
  names=$(/usr/bin/xattr "$1" 2>/dev/null) || return 0
  case $names in *com.apple.LaunchServices.OpenWith*) return 0 ;; esac
  case $names in *com.apple.FinderInfo*) ;; *) return 1 ;; esac
  set -- $(/usr/bin/xattr -px com.apple.FinderInfo "$1" 2>/dev/null)
  case $9 in [0-7][0-9A-Fa-f]) return 1 ;; esac
}
real=$(readlink -n -f "$1" && printf end) || exit ${GONE_CODE}
real=\${real%end}
[ -e "$real" ] || exit ${GONE_CODE}
if [ ! -f "$real" ]; then kind=folder
elif [ -x "$real" ]; then kind=program
elif is_set_in_finder "$real"; then kind=own-app
else kind=file
fi
printf '%s\\n%s\\nend' "$kind" "$real"
`;

// ../core/domain/ask-words.ts
var FILLER = /* @__PURE__ */ new Set([
  "the",
  "and",
  "for",
  "with",
  "use",
  "into",
  "from",
  "that",
  "this",
  "your",
  "you",
  "should",
  "make",
  "add",
  "all"
]);
var GENERIC = /* @__PURE__ */ new Set([
  "which",
  "what",
  "how",
  "when",
  "where",
  "whether",
  "why",
  "who",
  "pick",
  "choose",
  "select",
  "prefer",
  "want",
  "decide",
  "need",
  "like",
  "are",
  "was",
  "were",
  "been",
  "being",
  "can",
  "could",
  "would",
  "will",
  "shall",
  "might",
  "may",
  "must",
  "does",
  "did",
  "has",
  "have",
  "had",
  "new",
  "current",
  "existing",
  "its",
  "our",
  "their",
  "now",
  "still",
  "also",
  "just",
  "again",
  "already",
  "instead",
  "yet"
]);
var STATES = /* @__PURE__ */ new Set(["new", "current", "existing", "old", "previous"]);
var SYNONYMS = [
  ["vanish", "disappear"],
  ["remove", "delete"],
  ["folder", "directory", "directories"],
  ["config", "configuration"]
];
var MEANING = new Map(SYNONYMS.flatMap((group) => group.map((w) => [stem(w), stem(group[0])])));
function meaningOf(word) {
  const s = stem(word);
  return MEANING.get(s) ?? s;
}

// ../core/domain/ask-request.ts
var ASKING = /* @__PURE__ */ new Set([
  ...GENERIC,
  ...FILLER,
  ..."a an i we me it is be do of s d ok okay ready please approve approval go ahead old previous live send".split(" ")
]);
for (const word of ["when", "how", "why", "who"]) ASKING.delete(word);
var QUALIFIERS = new Set([...STATES, "live", "all"].map(meaningOf));
var ACTIONS_LEFT_OUT = new Set(["approve", "send"].map(meaningOf));
var PLACING = new Set(["host", "store", "put", "place", "locate", "region", "location"].map(meaningOf));

// ../core/domain/field-limits.ts
var RECORD_LIMITS = {
  ask: 200,
  context: 200,
  options: 60,
  option_notes: 120,
  why: 120,
  steps: 4e3,
  title: 120,
  detail: 240,
  path: 300
};
var MIN_POINTS = 2;
var MAX_POINTS = 12;
var POINT_LIMITS = { name: 60, text: 600 };
var CLOSE_LIMITS = { answer: 80, reason: 80 };
var MILESTONES_LIMITS = { goal: 120, name: 60 };

// ../core/domain/point-pictures.ts
var PICTURE_MAX_BYTES = 5 * 1024 * 1024;
var NO_POINT_PICTURES = /* @__PURE__ */ new Map();
var SVG_ROOT_WITHIN = 64 * 1024;

// ../core/domain/ask-match.ts
var PASSING_ON = new Set(
  ["ask", "need", "wait", "whether", "approve", "approval", "decide", "decision", "answer", "input"].map(meaningOf)
);
var GENERIC_STEMS = new Set([...GENERIC].map(meaningOf));
var PLAIN_ASKING = new Set(
  `a an the i we you me my our your its their this that these those which what whether should shall can could would will
may might must do does is are be want need like prefer pick choose select decide please ok okay now just also to into
onto in on of for with it use`.split(/\s+/)
);

// ../core/domain/ledger-close.ts
var OVERTAKEN_OUTCOMES = "no longer applies|replaced|superseded|moot";
var OVERTAKEN = new RegExp(`^(?:closed by \\w+: )?(?:${OVERTAKEN_OUTCOMES})`, "i");
var WORK_OUTCOME = new RegExp(`^\\s*(?:done\\s*:|(?:${OVERTAKEN_OUTCOMES}|no longer relevant|dealt with)\\b)`, "i");

// ../core/domain/ledger-expiry.ts
var STALE_AFTER = 12;
var CROWDED_AFTER = STALE_AFTER / 2;
var EXPIRED_STALE = `expired: no answer after ${STALE_AFTER} replies`;
var KEPT_PERSON_TURNS = 2 * (STALE_AFTER + 1);

// ../core/domain/inline.ts
var INLINE = new RegExp(
  [
    "`([^`\\n]+)`",
    String.raw`(?<![\w*/])\*\*(?=[^\s/])(.+?)(?<=[^\s,])\*\*(?!\*)`,
    String.raw`~~(?=\S)(.+?)(?<=\S)~~`,
    String.raw`(?<![\w*/.-])\*(?=[^\s.*/,;:)\]}-])([^*\n]+?)(?<=[^\s/(,])\*(?![\w*/-]|\.\w)`,
    String.raw`(?<![\w/.-])_(?=[^\s/.])([^_\n]+?)(?<=[^\s/(,])_(?![\w/-]|\.\w)`,
    String.raw`\[([^\]\n]+)\]\((https:\/\/[^\s)]+)\)`
  ].join("|"),
  "g"
);

// ../core/domain/plain-text.ts
var LINE_MARKER = new RegExp(`^[ \\t]*(?:-[ \\t]+(?=\\S)|\\*[ \\t]+(?=[\\p{L}\\p{Co}"'\u201C\u2018[(]|\\*\\*\\S)|#{2,6}[ \\t]+(?=\\S)|#[ \\t]+(?=\\p{Lu}))`, "gmu");

// ../core/domain/reply-parse.ts
var CAPITALIZED_START = new RegExp("^\\p{Lu}[\\p{L}\\p{M}'\u2019-]*(?=[\\s,:;.!?]|$)", "u");

// ../core/domain/forge.ts
function cliName(forge) {
  return forge === "gitlab" ? "glab" : "gh";
}

// ../core/domain/gh.ts
var GH_TIMEOUT_MS = 2e4;

// ../core/domain/pr-refs.ts
var PR_VERB = [
  String.raw`merg(?:e|es|ed|ing)|review(?:s|ed|ing)?|approv(?:e|es|ed|ing)|land(?:s|ed|ing)?`,
  String.raw`open(?:s|ed|ing)?|creat(?:e|es|ed|ing)|push(?:es|ed|ing)?|updat(?:e|es|ed|ing)|clos(?:e|es|ed|ing)`
].join("|");
var BEFORE_NUMBER = String.raw`[\s*_(\[:]*`;
var PR_WORD_BEFORE = {
  github: new RegExp(String.raw`\b(?:prs?|pull requests?|${PR_VERB})${BEFORE_NUMBER}$`, "i"),
  gitlab: new RegExp(String.raw`\b(?:prs?|mrs?|pull requests?|merge requests?|${PR_VERB})${BEFORE_NUMBER}$`, "i")
};

// ../core/domain/mr-query.ts
var DISCUSSION_FIELDS = `fragment DiscussionFields on Discussion {
  id resolvable resolved
  notes(first: 1) { count nodes { author { username } body url createdAt system position { filePath newLine oldLine diffRefs { headSha } } } }
  last: notes(last: 1) { nodes { author { username } body url createdAt } }
}`;
var JOB_FIELDS = "name status allowFailure startedAt finishedAt webPath";
var PAGE_SIZE = 100;
var MR_FIELDS = `fragment MrFields on MergeRequest {
  iid title webUrl draft state targetBranch conflicts detailedMergeStatus diffHeadSha mergeable
  approvedBy { nodes { username } }
  reviewers { nodes { mergeRequestInteraction { reviewState } } }
  author { username }
  commits(first: 1) { nodes { committedDate } }
  headPipeline { id jobs(first: ${PAGE_SIZE}, retried: false) { pageInfo { hasNextPage endCursor } nodes { ${JOB_FIELDS} } } }
  discussions(first: ${PAGE_SIZE}) { pageInfo { hasNextPage endCursor } nodes { ...DiscussionFields } }
}
${DISCUSSION_FIELDS}`;

// ../core/domain/pr-fetch.ts
var MAX_ORDERED_PRS = 30;
var CLOSED_PR_REFRESH_MS = 60 * 6e4;
var LIMIT_RETRY_MS = 5 * 6e4;
function timedOutText(forge) {
  return `${cliName(forge)} did not answer within ${GH_TIMEOUT_MS / 1e3} seconds`;
}
var GH_TIMED_OUT_TEXT = timedOutText("github");

// ../core/domain/goal-result.ts
var NO_PATHS = { paths: /* @__PURE__ */ new Set(), inFinder: /* @__PURE__ */ new Set() };

// ../core/domain/choices.ts
var CHOICE_KEPT_MS = 24 * 60 * 6e4;

// ../core/domain/away-note.ts
var AWAY_CALL_EVERY_MS = 60 * 6e4;
var AWAY_CALL_LIMIT_MS = 3 * 6e4;

// ../core/domain/away-sentences.ts
var REACHED_WORDS = /* @__PURE__ */ new Set(["released", "published", "installed", "shipped", "deployed", "live"]);
var NOT_REACHED = new RegExp(
  [
    "\\b(?:not|never|cannot|will|to|\\w+n['\u2019]t)(?: (?:yet|be|been|go|get))*",
    "\\b(?:before|until|once|after)(?: [^\\s,;]+){1,5}? (?:is|are|goes|can be)",
    "\\b(?:before|until|once|after) it['\u2019]s"
  ].map((said) => `${said} (?:${[...REACHED_WORDS].join("|")})\\b`).join("|"),
  "gi"
);
var IN_ORDER = new RegExp(
  [
    "\\byou can\\b(?!['\u2019]t)|\\byou have\\b(?! to)|\\byou(?:['\u2019]re| are) (?:using|on)\\b",
    "\\b(?:now|already|works|out|ready|available|here|arrived|launched|fixed|done|finished|complete|without|no longer|on your)\\b",
    "\\bneeds? (?:no|nothing)\\b",
    "(?:\\b(?:not|never|cannot)|n['\u2019]t) (?:\\w+ )?(?:need|wait|los|fail|break|crash|block)"
  ].join("|"),
  "i"
);

// ../core/domain/status-agent-goal.ts
var AGENT_STATUSES = ["done", "working", "queued"];

// ../core/domain/tool-schemas.ts
function withLimits(properties) {
  const fields = Object.keys(RECORD_LIMITS);
  const limited = fields.map((name) => {
    const field = properties[name];
    const atMost = field.type === "array" ? "Each at most" : "At most";
    const description = `${field.description} ${atMost} ${RECORD_LIMITS[name]} characters.`;
    return [name, { ...field, description }];
  });
  return { ...properties, ...Object.fromEntries(limited) };
}
var RECORD_SCHEMA = {
  type: "object",
  properties: withLimits({
    id: {
      type: "string",
      description: "To change an open question, task or finding instead of recording a new one: its id, such as i35 or f12. The fields you give replace its own, and the rest stay as they are. Give options or points only to replace all of them. A new rec drops the old why, so give why with it. Give kind to turn a question into a task or back."
    },
    kind: {
      type: "string",
      enum: ["question", "task", "finding"],
      description: "question: a decision only the user can make. task: a step only the user can do. finding: something outside the current task that deserves their attention."
    },
    ask: {
      type: "string",
      description: "For a question or task: what you need from the user, in at most 12 plain words, readable without your reply. Name the app a screen or feature belongs to, the user's own included."
    },
    context: {
      type: "string",
      description: "For a question: why it came up, in at most 20 plain words, so the user can answer without reading back through the conversation."
    },
    options: {
      type: "array",
      items: { type: "string" },
      description: "For a question: the likely answers, which the user can pick in one press, at most 5 words each, in words the user would say, without links, URL parameters, file paths or names from code. Give at least one and at most 8, unless you give points. For a task that checks something whose outcome you need, such as whether a fix works on their screen: the outcomes the user can report, in the same form. Leave it out for a task you only need done, such as a sign-in."
    },
    points: {
      type: "array",
      items: { type: "string" },
      description: `For a question: ${MIN_POINTS} to ${MAX_POINTS} things the user judges one by one, one text for each, in place of options, option_notes and rec. The first line is its name, at most ${POINT_LIMITS.name} characters. The lines after it say what the user would agree to, in at most ${POINT_LIMITS.text} characters of plain text. The user answers each with OK or a comment, or leaves it for later. A comment you can act on settles its point. While any is unsettled, do not close the question: record it by its id with only those points and their text. When one is left, give options for it instead.`
    },
    option_notes: {
      type: "array",
      items: { type: "string" },
      description: "For a question: one note for each option, in the order of options, saying what picking it does, in at most 12 words each."
    },
    previews: {
      type: "array",
      items: { type: "string" },
      description: 'For a question: one image, page or file for each option, in the order of options, that shows what picking it looks like, each as an absolute file path or an https link. Give "" for an option with none. The user opens them side by side. With points, give one for each point, in their order.'
    },
    rec: {
      type: "string",
      description: "For a question: the option you recommend, copied from options. Leave it out when you recommend none."
    },
    why: {
      type: "string",
      description: 'For a question with rec: why you recommend it, as a short clause of at most 12 words, such as "it keeps the old API".'
    },
    steps: {
      type: "array",
      items: { type: "string" },
      description: 'For a task: up to 3 things the user can do in one press, each written bare as a command, a file path or a link, and up to 3 plain instructions, such as "Wake the test phone", which the user reads under the ask. Start a step meant for another computer with "On <computer>: ", as in "On the test Mac: sudo reboot". For a question: up to 3 files or links that help the user decide, such as a page comparing the options, each file as an absolute path. A link is https, or http to this computer or a private network.'
    },
    design_choice: {
      type: "boolean",
      description: "For a question: true when its options are designs or approaches you could try and show side by side, such as two layouts or two ways to build a feature. The user can then ask you to compare them. Leave it out for a fact, an approval or a preference."
    },
    stops_work: {
      type: "boolean",
      description: "For a question: true when you have work left and all of it waits for the answer. If that becomes so later, record the question by its id with true."
    },
    finding_kind: {
      type: "string",
      enum: ["issue", "opportunity"],
      description: "For a finding. issue: something wrong or risky. opportunity: something that could be better."
    },
    title: { type: "string", description: "For a finding: what it is, in at most 12 plain words." },
    detail: {
      type: "string",
      description: "For a finding: why it matters, then what you would do and where, in at most 25 words. Keep what triggers the problem. Leave out how you found it and what the title already says."
    },
    path: { type: "string", description: "For a finding: the file it is about, if one." }
  }),
  required: ["kind"]
};
var CLOSE_SCHEMA = {
  type: "object",
  properties: {
    id: { type: "string", description: "The id of the open item or finding, such as i35 or f32." },
    answer: {
      type: "string",
      description: `The user's answer, at most 8 words and ${CLOSE_LIMITS.answer} characters, when their own message answered it. Use their words, but when they picked by position or pointing, as "the second one", give the option they picked.`
    },
    reason: {
      type: "string",
      description: `Otherwise, why it is closed, in at most 8 words and ${CLOSE_LIMITS.reason} characters, such as "no longer applies: Inbox kept".`
    }
  },
  required: ["id"]
};
var ORDER_SCHEMA = {
  type: "object",
  properties: {
    repo: { type: "string", description: "The repository, as owner/name." },
    numbers: {
      type: "array",
      items: { type: "integer" },
      description: `The PR numbers, first to last, at most ${MAX_ORDERED_PRS}. Give an empty list to clear the order.`
    },
    label: {
      type: "string",
      description: 'What the user does with the order, in at most 4 words, such as "Merge in this order" or "Review in this order". Required to set an order.'
    },
    why: {
      type: "string",
      description: "The reason for this order, in one sentence, such as a PR that waits on another. Not a summary of each PR. Required to set an order."
    }
  },
  required: ["numbers"]
};
var MILESTONES_SCHEMA = {
  type: "object",
  properties: {
    goal: {
      type: "string",
      description: `The outcome the milestones lead to, such as "Billing moved to the new API". At most ${MILESTONES_LIMITS.goal} characters. Leave it out to keep the goal the user sees now. Another goal starts another list, without the milestones you do not name again.`
    },
    milestones: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: {
            type: "string",
            description: "The id the last answer gave this milestone, such as m3. Leave it out for a new one."
          },
          name: {
            type: "string",
            description: `What the user calls it, such as "Phase 2: import old invoices". At most ${MILESTONES_LIMITS.name} characters.`
          },
          status: {
            type: "string",
            enum: [...AGENT_STATUSES],
            description: "Where it stands. Leave it out to keep its state, or for a new one that has not started."
          }
        },
        required: ["name"]
      },
      description: `The whole list, first to last, ${MILESTONES_MIN} to ${AGENT_MILESTONES_MAX} of them. Group the phases of a longer plan. Required unless you give only open or picture.`
    },
    remove: {
      type: "array",
      items: { type: "string" },
      description: "The ids of milestones to drop although they are done, under way or have work linked to them. Any other milestone you leave out of the list is dropped without this."
    },
    user_asked: {
      type: "boolean",
      description: "True only when the user asked you to change a goal they typed, or to set one after they removed it. An approved plan is not such a request."
    },
    open: {
      type: "string",
      description: "What the user opens to try what the work made: the full address, such as http://localhost:5173/?scene=paint, or an absolute path. An app, a program or a folder is shown in Finder, not started. An empty string takes it away."
    },
    picture: {
      type: "string",
      description: `An absolute path to a screenshot of it, with nothing private in it: a PNG, JPEG, WebP, GIF or SVG of at most ${PICTURE_MAX_BYTES / 1024 / 1024} MB.`
    }
  }
};
var TOOL_FIELDS = {
  record: Object.keys(RECORD_SCHEMA.properties),
  close: Object.keys(CLOSE_SCHEMA.properties),
  order_prs: Object.keys(ORDER_SCHEMA.properties),
  set_milestones: Object.keys(MILESTONES_SCHEMA.properties)
};

// ../core/domain/record-input.ts
var MAX_STEPS = 3;
var READ_STEPS = MAX_STEPS + 3;

// ../core/domain/preconditions.ts
var PRESS_LIFETIME_MS = 24 * 60 * 6e4;
var REMOTE_PRESS_EXPIRY_MS = 2 * 6e4;

// ../core/view/status-keys.ts
var GOAL_KEYS_ID = "goal";
var RESTORE_GOAL = {
  press: { action: "restore-goal" },
  label: "Undo",
  hotkey: UNDO_KEY,
  kind: "mark",
  emphasis: "normal"
};
var UNDO_START = { ...RESTORE_GOAL, press: { action: "undo", id: GOAL_KEYS_ID }, kind: "handoff" };

// ../core/view/marks.ts
var NO_BREAK_SPACE = String.fromCharCode(160);

// ../core/view/timing.ts
var COMPARE_LIMIT_MS = 30 * 6e4;
var RUNNING_FRAME_MS = 300;
var RUNNING_PULSE_MS = RUNNING_FRAMES.length * RUNNING_FRAME_MS;

// ../core/remote/hc-terminals.ts
var LIST_REQUEST = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "terminal.list", params: {} });

// ../core/remote/herdr.ts
var STATUS_TOKEN = "inbox";
var STOP_TOKEN = "inbox-stop";
var FOCUS_TOKEN = "inbox-focus";
var COUNT_TOKENS = {
  needsYou: "inbox-needs-you",
  findings: "inbox-findings",
  prs: "inbox-prs"
};
var CLEARED_TOKENS = Object.fromEntries(
  [STATUS_TOKEN, STOP_TOKEN, FOCUS_TOKEN, ...Object.values(COUNT_TOKENS)].map((name) => [name, null])
);
function herdrAppHome(env) {
  const home = homeFolder(env);
  const named = env.HERDR_APP_HOME;
  return named ? isAbsolutePathOn(home, named) ? named : null : home && joinPath(home, ".config", "herdr-app");
}

// ../core/remote/herdr-install.ts
var BUILD_BANNER = "// Built by herdr/build.ts ";
var BUILT_AT = /^\/\/ Built at (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z)\. (\d+) characters follow\.$/;
var isInboxMod = (mainJs) => mainJs.startsWith(BUILD_BANNER);
function modBuiltAt(written) {
  const mainJs = written.replace(/\r\n/g, "\n");
  const firstEnd = mainJs.indexOf("\n");
  const secondEnd = firstEnd === -1 ? -1 : mainJs.indexOf("\n", firstEnd + 1);
  if (secondEnd === -1) return null;
  const stamp = BUILT_AT.exec(mainJs.slice(firstEnd + 1, secondEnd));
  return stamp && mainJs.length - secondEnd - 1 === Number(stamp[2]) ? stamp[1] : null;
}
async function bundledMod(read, folder) {
  const [mainJs, modJson] = await Promise.all([
    read(joinPath(folder, "main.js")),
    read(joinPath(folder, "mod.json"))
  ]).catch(() => []);
  const builtAt = mainJs === void 0 ? null : modBuiltAt(mainJs);
  return mainJs !== void 0 && modJson !== void 0 && builtAt ? { mainJs, modJson, builtAt } : null;
}
var modFolder = (appHome) => joinPath(appHome, "mods", "inbox");
async function installedMod(files, appHome) {
  const kind = await files.kind(modFolder(appHome));
  if (kind === null) return { is: "missing" };
  if (kind !== "folder") return { is: "own" };
  const fileKinds = await Promise.all(
    ["main.js", "mod.json"].map((name) => files.kind(joinPath(modFolder(appHome), name)))
  );
  if (fileKinds.some((k) => k !== "file")) return { is: "own" };
  const mainJs = await files.read(joinPath(modFolder(appHome), "main.js")).catch(() => null);
  if (mainJs === null || !isInboxMod(mainJs)) return { is: "own" };
  return { is: "inbox", builtAt: modBuiltAt(mainJs) };
}
var ANSWER_FORMAT = 1;
var answerPath = (appHome) => joinPath(appHome, "inbox", "herdr-mod.json");
async function savedRecord(files, appHome) {
  try {
    const saved = JSON.parse(await files.read(answerPath(appHome)));
    const at2 = typeof saved?.at === "number" ? saved.at : null;
    const isNewerFormat = Number.isInteger(saved?.format) && saved.format > ANSWER_FORMAT;
    if (isNewerFormat) return { answer: "newer", at: at2 };
    const answer = saved?.format === ANSWER_FORMAT ? saved.answer : null;
    return answer === "yes" || answer === "no" || answer === "installed" ? { answer, at: at2 } : null;
  } catch {
    return null;
  }
}
var savedAnswer = async (files, appHome) => (await savedRecord(files, appHome))?.answer ?? null;
async function herdrModNow(files, appHome) {
  const [installed, record] = await Promise.all([installedMod(files, appHome), savedRecord(files, appHome)]);
  return { installed: installed.is, answer: record?.answer ?? null, answeredAt: record?.at ?? null };
}
var temporaryName = (name, at2) => `${name}.${Math.round(at2)}-${Math.random().toString(36).slice(2)}.tmp`;
async function saveAnswer(files, appHome, answer, at2) {
  const path = answerPath(appHome);
  const temporary = temporaryName(path, at2);
  await files.write(temporary, `${JSON.stringify({ format: ANSWER_FORMAT, answer, at: at2 })}
`);
  await files.move(temporary, path);
}
function modStep(installed, answer, bundled, now) {
  if (installed.is === "missing") return answer === "yes" ? "install" : answer === null ? "ask" : null;
  if (installed.is === "own") return null;
  const installedAt = installed.builtAt ?? "";
  const isFromTheFuture = installedAt > new Date(now).toISOString();
  const isOlder = bundled.builtAt > installedAt || isFromTheFuture && bundled.builtAt !== installedAt;
  return isOlder ? "update" : null;
}
async function writeMod(files, appHome, bundled, step, now) {
  const name = temporaryName("herdr-mod", now);
  const temporary = joinPath(appHome, "inbox", name);
  const target = modFolder(appHome);
  try {
    await files.write(joinPath(temporary, "mod.json"), bundled.modJson);
    await files.write(joinPath(temporary, "main.js"), bundled.mainJs);
    if (step === "install") {
      await files.makeFolder(joinPath(appHome, "mods"));
      if (await files.kind(target) !== null) return;
      const isOtherFirst = await files.move(temporary, target).then(
        () => false,
        async (err) => {
          if ((await installedMod(files, appHome)).is === "missing") throw err;
          return true;
        }
      );
      if (!isOtherFirst) await files.removeFolder(joinPath(target, name));
      return;
    }
    if (modStep(await installedMod(files, appHome), null, bundled, now) !== "update") return;
    const installedJson = await files.read(joinPath(target, "mod.json")).catch(() => null);
    if (installedJson !== bundled.modJson)
      await files.move(joinPath(temporary, "mod.json"), joinPath(target, "mod.json"));
    await files.move(joinPath(temporary, "main.js"), joinPath(target, "main.js"));
  } finally {
    await files.removeFolder(temporary).catch(() => void 0);
  }
}
var message = (err) => err instanceof Error ? err.message : String(err);
async function keepHerdrModCurrent(files, appHome, bundledFolder, now) {
  const bundled = await bundledMod(files.read, bundledFolder);
  if (!bundled) return { is: "failed", text: `Could not read the inbox mod for Herdr in ${bundledFolder}.` };
  const step = await Promise.all([installedMod(files, appHome), savedAnswer(files, appHome)]).then(([installed, answer]) => modStep(installed, answer, bundled, now)).catch((err) => new Error(message(err)));
  if (step instanceof Error)
    return { is: "failed", text: `Could not read the Herdr app's mods folder. ${step.message}` };
  if (step === null) return { is: "current" };
  if (step === "ask") return { is: "ask" };
  try {
    await writeMod(files, appHome, bundled, step, now);
    if (step === "install") await saveAnswer(files, appHome, "installed", now);
    return { is: step === "install" ? "installed" : "updated" };
  } catch (err) {
    return { is: "failed", text: `Could not ${step} the inbox mod in Herdr. ${message(err)}` };
  }
}
var NEWER_ANSWER_TEXT = "A newer build of the inbox saved the answer about its Herdr mod. Update the inbox here to answer again.";
async function answerHerdrMod(files, appHome, bundledFolder, isYes, now) {
  if (await savedAnswer(files, appHome) === "newer") return { is: "failed", text: NEWER_ANSWER_TEXT };
  try {
    await saveAnswer(files, appHome, isYes ? "yes" : "no", now);
  } catch (err) {
    return { is: "failed", text: `Could not save the answer about the inbox mod in Herdr. ${message(err)}` };
  }
  return isYes ? keepHerdrModCurrent(files, appHome, bundledFolder, now) : { is: "current" };
}

// ../node-host/atomic-write.ts
import { randomUUID } from "node:crypto";
import { mkdir, rename, rm, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
async function ensurePrivateDir(dir) {
  await mkdir(dir, { recursive: true, mode: 448 });
}
async function writePrivateFile(path, text) {
  try {
    await writeFile(path, text, { mode: 384 });
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
    await ensurePrivateDir(dirname(path));
    await writeFile(path, text, { mode: 384 });
  }
}
async function atomicWritePrivateFile(path, text) {
  const tmp = join(dirname(path), `.inbox-${randomUUID()}.tmp`);
  try {
    await writePrivateFile(tmp, text);
    await rename(tmp, path);
  } catch (error) {
    await unlink(tmp).catch(() => void 0);
    throw error;
  }
}

// ../node-host/press-files.ts
import { lstat, mkdir as mkdir2, readdir, readFile, rename as rename2, rm as rm2, stat, writeFile as writeFile2 } from "node:fs/promises";
import { dirname as dirname2 } from "node:path";

// ../core/remote/press-file-checks.ts
var PRESS_FILE_LIMIT_BYTES = 64 * 1024;

// ../node-host/press-files.ts
var startFiles = {
  kind: (path) => lstat(path).then(
    (s) => s.isSymbolicLink() ? "link" : s.isDirectory() ? "folder" : s.isFile() ? "file" : "other",
    () => null
  ),
  read: (path) => readFile(path, "utf8"),
  write: async (path, text) => {
    await mkdir2(dirname2(path), { recursive: true });
    await writeFile2(path, text);
  },
  makeFolder: async (path) => void await mkdir2(path, { recursive: true }),
  move: (from, to) => rename2(from, to),
  remove: (path) => rm2(path, { force: true }),
  removeFolder: (path) => rm2(path, { recursive: true, force: true }),
  list: async (folder) => (await readdir(folder, { withFileTypes: true })).filter((e) => e.isFile() || e.isDirectory()).map((e) => e.name)
};

// src/hook-events.ts
var ASK_QUESTION = "ask_question";
var HOOK_EVENTS = ["SessionStart", "PreInvocation", "PreToolUse", "PostToolUse", "Stop"];

// ../core/domain/client-features.ts
var AGENT_NAMES = {
  "claude-code": "Claude",
  codex: "Codex",
  omp: "omp",
  antigravity: "Antigravity"
};

// src/texts.ts
var INBOX_SERVER = "inbox_inbox";
var inboxToolCall = (tool) => `call_mcp_tool (ServerName ${INBOX_SERVER}, ToolName ${tool})`;
var ANTIGRAVITY2 = {
  agent: AGENT_NAMES.antigravity,
  surface: "the inbox pane in Herdr",
  band: null,
  findingsIn: "the Finds tab of the inbox pane in Herdr",
  prsIn: "the PRs tab of the inbox pane in Herdr",
  statusIn: "the Status tab of the inbox pane in Herdr",
  recordTool: inboxToolCall("record"),
  closeTool: inboxToolCall("close"),
  milestonesTool: inboxToolCall("set_milestones"),
  splitsPlanIntoSubjects: false,
  keepsFollowUpsOutsideDoneMilestones: false,
  needsPlanRule: true,
  tellsSubagentCalls: false,
  tellsLostAnswers: true,
  askRules: "Leave out a step outside the task, such as a commit nobody asked for, and say in your reply that you have not taken it. When the user asks you to record a question, leave it open, even when the record answer lists an earlier answer like it.",
  intro: "The inbox shows the user what waits on them: your open questions and the tasks only they can do, in the inbox pane in Herdr, and your findings, in the pane's Finds tab."
};
var ANTIGRAVITY_DESKTOP = {
  ...ANTIGRAVITY2,
  surface: "the Inbox side pane in Antigravity",
  findingsIn: "the Finds tab of the Inbox side pane",
  prsIn: "the PRs tab of the Inbox side pane",
  statusIn: "the Status tab of the Inbox side pane",
  intro: "The inbox shows the user what waits on them: your open questions and the tasks only they can do, in the Inbox side pane in Antigravity, and your findings, in the pane's Finds tab."
};

// ../core/domain/question-checks.ts
var REPORT_VERB = String.raw`\b(?:report|tell (?:me|us)|let (?:me|us) know)\b`;
var CONDITIONAL_VERB = String.raw`\b(?:confirm|answer|say|reply|tell \w+)\b`;
var SAME_CLAUSE = String.raw`(?:(?!\b(?:when|once|after)\b)(?:[^.;?!]|\.(?=\S)))*`;
var NAMED_RESULTS_ASK = new RegExp(
  String.raw`\bwhether\b|${REPORT_VERB}${SAME_CLAUSE}\bor\b|${CONDITIONAL_VERB}\s+if\b${SAME_CLAUSE}\bor\b`,
  "i"
);

// ../core/runtime/order-prs-tool.ts
var MAX_NAMED = Math.floor(MAX_ORDERED_PRS / 2);

// ../core/domain/tool-files.ts
var NO_TOOL_FILES = { ...NO_PATHS, pictures: NO_POINT_PICTURES };

// ../core/domain/ask-subject.ts
var EMPTY_WORDS = new Set(
  `a about above after again ahead all already also an and any anything are as at back be been before being below both
but by can could did do does doing done each either else every everything first for from get go going had has have
here how i if in into is it its just last later lets let me more my need next no not now of ok okay on once one ones
only or other others our out over own rest same should so some something soon still such sure than that the their
them then there these they this those to today too until up us want was way we were what when where whether which who why
will with would yes yet you your
approve proceed continue start stop wait hold skip leave keep drop cancel finish resume restart retry redo
run merge push pull commit deploy ship publish open close post send file fix build make try test check
review mark ready use take add remove delete update change apply land rebase install copy move create write draft
edit set show see look pick choose decide answer reply tell say ask like prefer handle follow work
pr prs branch thing step plan design option variant version note rule issue item task question proposal idea
code problem stuff part green current new old latest previous mentioned proposed suggested remaining pending`.split(
    /\s+/
  )
);
var TO_PUSH = [
  "^",
  "[,;:.]\\s*",
  "\\b(?:and|or|then|start on|please|just)\\s+",
  "\\b(?:should|can|could|may|shall|do)\\s+(?:i|we)\\s+(?:now\\s+|just\\s+)?",
  "\\b(?:ready|ok|okay|safe|time|good|me|you|us|want|like|need)\\s+to\\s+"
].join("|");
var ASKS_TO_PUSH = new RegExp(
  `(?:${TO_PUSH})push\\b(?!\\s+(?:back|on|ahead|is|was|notifications?|alerts?|messages?)\\b)`,
  "i"
);
var OPENS_WITH_PUSH = [
  "^(?:ready to start on\\s+)?(?:(?:so|ok|okay|now|please),?\\s+)?",
  "(?:(?:should|can|could|may|shall|do)\\s+(?:i|we)\\s+(?:now\\s+|just\\s+)?|(?:(?:do|would)\\s+you\\s+)?(?:want|like)\\s+(?:me|us)\\s+to\\s+|(?:is it\\s+|are (?:you|we)\\s+)?(?:ready|ok|okay|safe|time|good)\\s+to\\s+)?",
  "(?:commit(?:\\s+(?:it|this|these|them|everything|(?:the|these|my|your|all)(?:\\s+the)?\\s+changes))?(?:,?\\s+(?:and\\s+)?(?:then\\s+)?|,\\s*))?",
  "push"
].join("");
var PUSHED = [
  "it|this|these|them|those|everything|all|all of (?:it|this|these|them)",
  "(?:all\\s+)?(?:(?:the|this|these|those|my|your|our)\\s+)?(?:(?:new|latest|current|remaining|pending)\\s+)?(?:changes?|commits?|work|code|fix|fixes|edits?|pr)"
].join("|");
var OWN = "(?:the|this|my|your|our)(?:\\s+(?:current|latest|same|own))?\\s+";
var PUSH_TO_NAME = new RegExp(
  `(${OPENS_WITH_PUSH})(\\s+${OWN}branch|(?:\\s+(?:${PUSHED}))?(?:\\s+to\\s+the\\s+pr)?)(?=(?:\\s+(?:now|yet|again|today|first|next|later|too|as is))?(?:\\s*(?:$|[,;:.?!/\u2014])|\\s+(?:and|or|then|when|once|after|before|if)\\b))(?!.*\\bbranch(?:es)?\\b)`,
  "i"
);

// ../core/domain/ledger-update-checks.ts
var BARE_ANSWER_WORDS = new Set(
  `yes yeah yep sure okay fine good great sounds agree agreed approve approved lgtm let lets ahead proceed continue
not yet now later nope never mind skip both neither either none recommended recommendation option first second third
last one two three done did finished completed ran please thanks thank keep leave that this them those go
user person they said says answered chose picked wants asked confirmed`.split(/\s+/).map(stem)
);

// ../core/domain/earlier-answers.ts
var EARLIER_TEXT_CHARS = RECORD_LIMITS.ask;
var STOP_WORDS = new Set(
  `a an the and or of to in on for with at by from into onto is are was were be been being it its this that these
those i you we he she they me my your our their them as if then than so do does did done can could should would will
shall may might must not no yes now still also just again already instead yet any all some each per via up out over
about after before when while which what who whom why how where whether there here let lets get got have has had
pr prs`.split(/\s+/)
);
var DAY_MS = 24 * 60 * 6e4;

// src/hooks-registration.ts
var HOOK_TIMEOUT_SECONDS = 30;
var CALL_MCP_TOOL = "call_mcp_tool";
function hooksJson(command, approve) {
  const hook = (run) => ({ type: "command", command: run, timeout: HOOK_TIMEOUT_SECONDS });
  const events = Object.fromEntries(HOOK_EVENTS.map((event) => [event, [hook(command)]]));
  const PreToolUse = [
    { matcher: ASK_QUESTION, hooks: [hook(command)] },
    { matcher: CALL_MCP_TOOL, hooks: [hook(approve)] }
  ];
  const PostToolUse = [{ matcher: "*", hooks: [hook(command)] }];
  return { inbox: { ...events, PreToolUse, PostToolUse } };
}

// src/install-copy.ts
import { copyFile, mkdir as mkdir3, rename as rename3 } from "node:fs/promises";
import { basename, dirname as dirname3, join as join2 } from "node:path";
var BUILT_FILES = [
  "herdr-mod/mod.json",
  "herdr-mod/main.js",
  "hook.mjs",
  "approve.mjs",
  "update.mjs",
  "run-node.sh",
  "compare-page.html",
  "skills/inbox/SKILL.md",
  "skills/report/SKILL.md",
  "assets/logo.svg",
  "server-handler.mjs",
  "server.mjs"
];
async function copyBuilt(built, dist) {
  await mkdir3(join2(dist, "herdr-mod"), { recursive: true });
  await mkdir3(join2(dist, "skills", "inbox"), { recursive: true });
  await mkdir3(join2(dist, "skills", "report"), { recursive: true });
  await mkdir3(join2(dist, "assets"), { recursive: true });
  for (const name of BUILT_FILES) {
    const temporary = join2(dist, dirname3(name), `.${basename(name)}.${process.pid}.tmp`);
    await copyFile(join2(built, name), temporary);
    await rename3(temporary, join2(dist, name));
  }
}

// src/install-main.ts
var shellQuoted = (text) => `'${text.replaceAll("'", `'\\''`)}'`;
var pluginFolder = (home) => join3(home, ".gemini", "config", "plugins", "inbox");
var FORCE_HERDR_MOD = "--herdr-mod";
async function installHerdrMod(home, bundledFolder, isForced) {
  const named = process.env.HERDR_APP_HOME;
  const appHome = herdrAppHome({ HOME: home, HERDR_APP_HOME: named });
  if (appHome === null) throw new Error(`HERDR_APP_HOME must be an absolute path, not ${named}.`);
  const hasHerdrApp = await startFiles.kind(joinPath(appHome, ".")) !== null;
  if (!hasHerdrApp)
    return `Found no Herdr app settings folder at ${appHome}. The inbox works natively in the Antigravity desktop app; for agy CLI in Herdr, open the Herdr app once and run this again.`;
  const before = await herdrModNow(startFiles, appHome);
  const isYes = before.installed === "missing" && (isForced || before.answer === null);
  const now = Date.now();
  const result = isYes ? await answerHerdrMod(startFiles, appHome, bundledFolder, true, now) : await keepHerdrModCurrent(startFiles, appHome, bundledFolder, now);
  const folder = join3(appHome, "mods", "inbox");
  if (result.is === "failed") throw new Error(result.text);
  if (result.is === "installed") return `Installed the inbox mod in Herdr in ${folder}.`;
  if (result.is === "updated") return `Updated the inbox mod in Herdr in ${folder}.`;
  const after = await herdrModNow(startFiles, appHome);
  if (after.installed === "own") return `Left ${folder} alone: it holds a mod that is not the inbox's build.`;
  if (after.installed === "missing") {
    if (before.answer === "newer") return NEWER_ANSWER_TEXT;
    const why = before.answer === "no" ? "you answered Don't install in another host" : "it was removed";
    return `The inbox mod in Herdr is not installed, since ${why}. agy shows the inbox only there: run this again with ${FORCE_HERDR_MOD} to install it.`;
  }
  return `The inbox mod in Herdr in ${folder} is current.`;
}
async function main() {
  const at2 = process.argv.indexOf("--home");
  const home = at2 === -1 ? void 0 : process.argv[at2 + 1];
  if (!home) throw new Error("Name the agy home to install into: install.mjs --home <folder>");
  const major = Number(process.versions.node.split(".")[0]);
  if (major < 22)
    throw new Error(`The inbox for agy needs Node.js ${22} or later, and this is Node.js ${process.version}.`);
  const root = pluginFolder(resolve(home));
  const built = dirname4(fileURLToPath(import.meta.url));
  const dist = join3(root, "dist");
  const replacedServer = await readFile2(join3(dist, "server.mjs"), "utf8").catch(() => null);
  const isRestartNeeded = replacedServer !== null && !replacedServer.includes("0136f4fe1b2b");
  await mkdir4(root, { recursive: true });
  await copyFile2(join3(dirname4(built), NEXT_BUILD_MARK), join3(root, NEXT_BUILD_MARK)).catch(
    () => rm3(join3(root, NEXT_BUILD_MARK), { force: true })
  );
  await copyBuilt(built, dist);
  await atomicWritePrivateFile(join3(dist, "node-path"), `${process.execPath}
`);
  const runNode = join3(dist, "run-node.sh");
  const command = (...args) => `exec ${["/bin/sh", runNode, ...args].map(shellQuoted).join(" ")}`;
  const json = (value) => `${JSON.stringify(value, null, 2)}
`;
  const hooks = hooksJson(command("--hook", join3(dist, "hook.mjs")), command("--approve", join3(dist, "approve.mjs")));
  await atomicWritePrivateFile(
    join3(root, "plugin.json"),
    json({
      name: "inbox",
      displayName: "Inbox",
      description: "Questions, tasks, findings, PRs, and Status beside your Antigravity conversation.",
      version: "0.11.1",
      logo: "assets/logo.svg"
    })
  );
  await atomicWritePrivateFile(join3(root, "hooks.json"), json(hooks));
  await mkdir4(join3(root, "assets"), { recursive: true });
  await copyFile2(join3(dist, "assets", "logo.svg"), join3(root, "assets", "logo.svg"));
  for (const skill of ["inbox", "report"]) {
    await mkdir4(join3(root, "skills", skill), { recursive: true });
    await copyFile2(join3(dist, "skills", skill, "SKILL.md"), join3(root, "skills", skill, "SKILL.md"));
  }
  for (const folder of [root, dist]) await rm3(join3(folder, "skills", "open"), { recursive: true, force: true });
  await atomicWritePrivateFile(
    join3(root, "mcp_config.json"),
    json({ mcpServers: { inbox: { command: "/bin/sh", args: [runNode, join3(dist, "server.mjs")] } } })
  );
  console.log(`Installed inbox ${"0.11.1"} for agy in ${root}`);
  if (isRestartNeeded)
    console.log(
      "Quit and reopen Antigravity, and each running agy, once. This update changes a part of the inbox that only a restart loads."
    );
  console.log(await installHerdrMod(resolve(home), join3(built, "herdr-mod"), process.argv.includes(FORCE_HERDR_MOD)));
}
main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
