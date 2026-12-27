// Built by herdr/build.ts with Bun 1.4.4 from herdr/src and core/. Do not edit.
// Built at 2026-12-27T01:08:41.519Z. 993751 characters follow.

// src/main.ts
import { View as View2 } from "gpui-kit";
import {
  appHome,
  exec,
  focused,
  hc,
  home,
  panes,
  readTextFile,
  settings,
  spaces,
  terminals,
  theme,
  watchFolder,
  window as herdrWindow,
  writeTextFile
} from "herdr";
import * as herdr from "herdr";

// ../core/domain/status-limits.ts
var OPEN_SUBJECTS = 6;
var NAME_KEPT = 20;
var TEXT_KEPT = 12;
var DESCRIPTION_KEPT = 14;
var MILESTONES_MAX = 5;
var GOAL_LEFT_MS = 30 * 60000;
var GOAL_HELD_MS = 4 * 60 * 60000;
var REMOVED_KEPT = 10;
var IDLE_AFTER_MS = 24 * 60 * 60000;
var CHILD_KEPT_MS = 24 * 60 * 60000;
var STOP_WORDS = new Set([
  "a",
  "an",
  "the",
  "of",
  "for",
  "to",
  "in",
  "on",
  "and",
  "or",
  "is",
  "it",
  "its",
  "now",
  "be",
  "by",
  "at",
  "with"
]);
var EMPTY_SESSION_STATUS = {
  head: null,
  subjects: [],
  children: [],
  askSubjects: {},
  prSubjects: {},
  nextId: 1,
  nextChildId: 1,
  lastLookAt: null,
  missedInLastLook: {},
  look: null,
  lastCallReadAt: null,
  goal: null,
  removedGoals: [],
  goalRemoved: null,
  milestones: [],
  nextMilestoneId: 1,
  serves: {},
  goalRefused: null,
  changedAt: null,
  quietCalls: 0
};
var OPEN_STATUSES = ["working", "queued", "waits-on-other"];
var STATUSES = [...OPEN_STATUSES, "done", "dropped"];
var UNIT_SYMBOLS = new Set([
  ...["ns", "us", "µs", "μs", "ms", "s", "sec", "secs", "min", "mins", "h", "hr", "hrs"],
  ...["", "k", "m", "g", "t"].flatMap((prefix) => [`${prefix}b`, `${prefix}b/s`, `${prefix}bps`, `${prefix}hz`]),
  ...["kib", "mib", "gib", "tib", "px", "pt", "em", "rem", "dp", "dpi", "fps", "rpm", "%", "percent"]
]);
var UNIT_WORDS = ["nanosecond", "microsecond", "millisecond", "second", "minute", "hour", "day", "week", "month"];
var PLURAL_UNIT_WORDS = new Set([...UNIT_WORDS, "byte", "kilobyte", "megabyte", "gigabyte", "terabyte", "pixel"].map((unit) => `${unit}s`));
function isUnitOf(word, before) {
  const number = /^[<>~≤≥]?(\d[\d.,]*)$/.exec(before)?.[1];
  const unit = word.toLowerCase().replace(/[.,;:!?)]+$/, "");
  if (number === undefined)
    return false;
  return UNIT_SYMBOLS.has(unit) || PLURAL_UNIT_WORDS.has(unit) || number === "1" && UNIT_WORDS.includes(unit);
}
function nameWords(text) {
  const words = [];
  let before = "";
  for (const word of text.trim().split(/\s+/).filter(Boolean)) {
    const last = words.length - 1;
    const isUnit = last >= 0 && isUnitOf(word, before);
    if (isUnit)
      words[last] = `${words[last]} ${word}`;
    else
      words.push(word);
    before = word;
  }
  return words;
}
function clipWords(text, limit) {
  const words = text.trim().split(/\s+/).filter(Boolean);
  return words.length <= limit ? words.join(" ") : `${words.slice(0, limit).join(" ")}…`;
}
function words(text) {
  const matches = text.toLowerCase().match(/[\p{L}\p{N}#.]+/gu) ?? [];
  return new Set(matches.map((w) => w.replace(/^\.+|\.+$/g, "")).filter((w) => w !== "" && !STOP_WORDS.has(w)));
}
var NUMBER_KINDS = new Set(["pr", "prs", "pull", "request", "issue", "issues", "ticket", "gh"]);
var VERSION = /^v?\d+(\.\d+)+$/;
function namesOtherVersion(name, other) {
  const versions = (text) => [...words(text)].filter((w) => VERSION.test(w)).map((w) => w.replace(/^v/, "").replace(/(\.0)+$/, ""));
  const mine = versions(name);
  const theirs = new Set(versions(other));
  return mine.length > 0 && theirs.size > 0 && !mine.some((v) => theirs.has(v));
}
function nameKey(name) {
  return [...words(name)].sort().join(" ");
}
var SUFFIXES = ["ing", "ed", "es", "s"];
function stem(word) {
  if (/\d/.test(word))
    return word;
  const suffix = SUFFIXES.find((s) => word.endsWith(s) && word.length - s.length >= 3) ?? "";
  const cut = word.slice(0, word.length - suffix.length);
  const base = cut.length > 3 && cut.endsWith("e") ? cut.slice(0, -1) : cut;
  return base.replace(/([b-df-hj-np-tv-z])\1$/, "$1");
}
function stems(text) {
  return new Set([...words(text)].map(stem));
}
function isNamedAlike(a, b) {
  const [x, y] = [stems(a), stems(b)];
  const [short, long] = x.size <= y.size ? [x, y] : [y, x];
  return short.size > 0 && [...short].every((w) => long.has(w));
}
function isOpen(s) {
  return s.status !== "done" && s.status !== "dropped";
}

// ../core/domain/ask-words.ts
function words2(text) {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}
var FILLER = new Set([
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
var GENERIC = new Set([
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
var STATES = new Set(["new", "current", "existing", "old", "previous"]);
var QUESTIONS = new Set(["how", "when", "where", "why", "who", "whether"]);
var PAST = new Set(["was", "were", "did", "had"]);
var FUTURE = new Set(["will", "shall"]);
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
var CLAUSE_OPENERS = new Set(["before", "after", "once", "when", "if", "because", "since", "until", "while"]);
var PREPOSITIONS = new Set(["to", "into", "onto", "in", "on", "for", "with", "via", "by", "from", "at", "as"]);
var JOINS = new Set(["and", "or", "then"]);
var ASKING = new Set([
  ...GENERIC,
  ...FILLER,
  ..."a an i we me it is be do of s d ok okay ready please approve approval go ahead old previous live send".split(" ")
]);
for (const word of ["when", "how", "why", "who"])
  ASKING.delete(word);
var QUALIFIERS = new Set([...STATES, "live", "all"].map(meaningOf));
var ACTIONS_LEFT_OUT = new Set(["approve", "send"].map(meaningOf));
var PLACING = new Set(["host", "store", "put", "place", "locate", "region", "location"].map(meaningOf));

// ../core/domain/ask-match.ts
var folded = (text) => text.normalize("NFKC").trim().toLowerCase();
function recommendedOption(options, rec) {
  if (!rec)
    return null;
  const exact = options.find((option) => option === rec) ?? options.find((option) => folded(option) === folded(rec));
  if (exact !== undefined)
    return exact;
  const named = new Set(words2(rec));
  let best = null;
  for (const option of options) {
    const w = words2(option);
    if (w.length > words2(best ?? "").length && w.every((x) => named.has(x)))
      best = option;
  }
  const label = (text) => text.match(/^\s*\(?([a-z]|\d{1,2})\s*[:.)]/i)?.[1]?.toLowerCase();
  const byLabel = /^\s*(?:option\s+)?([a-z]|\d{1,2})\s*[.!]?\s*$/i.exec(rec)?.[1]?.toLowerCase();
  return best ?? (byLabel ? options.find((o) => label(o) === byLabel) ?? null : null);
}
var QUESTION_WORD = /^\s*(?:what|why|how|which|where|when|who)\b/i;
function isQuestionBack(answer) {
  const text = answer.trim();
  return text.endsWith("?") && QUESTION_WORD.test(text);
}
var PASSING_ON = new Set(["ask", "need", "wait", "whether", "approve", "approval", "decide", "decision", "answer", "input"].map(meaningOf));
var GENERIC_STEMS = new Set([...GENERIC].map(meaningOf));
var PLAIN_ASKING = new Set(`a an the i we you me my our your its their this that these those which what whether should shall can could would will
may might must do does is are be want need like prefer pick choose select decide please ok okay now just also to into
onto in on of for with it use`.split(/\s+/));

// ../core/domain/ledger-close.ts
function closedRecord(item, closing, now) {
  const { id, kind, ask, label } = item;
  return { id, kind, ask, ...label ? { label } : {}, ...closing, at: now, item };
}
function closedFindingRecord(finding, closing, now, askedAs) {
  const { askedAs: _earlier, ...rest } = finding;
  return { ...rest, ...askedAs ? { askedAs } : {}, ...closing, closedAt: now };
}
function closeItem(ledger, id, closing, now) {
  const records = ledger.items.filter((i) => i.id === id).map((i) => closedRecord(i, closing, now));
  return reopenAskedFindings({ ...ledger, items: ledger.items.filter((i) => i.id !== id), closed: [...ledger.closed, ...records] }, records);
}
function closeFinding(ledger, id, closing, now, askedAs) {
  const finding = ledger.findings.find((f) => f.id === id);
  if (!finding)
    return ledger;
  return {
    ...ledger,
    findings: ledger.findings.filter((f) => f.id !== id),
    closedFindings: [...ledger.closedFindings, closedFindingRecord(finding, closing, now, askedAs)]
  };
}
var PUT_OFF = /\b(?:not (?:now|yet)|for later|put (?:it |this )?off|postpone|defer)/i;
var LATER = /^\W*(?:[\w'’]+\W+){0,2}later\W*$/i;
var NOT_PUT_OFF = /\b(?:do not|don['’]?t|never)\s+(?:defer\w*|postpone\w*|put (?:it |this )?off)/gi;
function putsOff(outcome) {
  const rest = outcome.replace(NOT_PUT_OFF, "");
  return PUT_OFF.test(rest) || LATER.test(rest);
}
function leavesWorkOpen(c) {
  return c.how !== "done" && (isLapsed(c) || putsOff(c.outcome));
}
function reopenAskedFindings(ledger, closes) {
  return closes.filter(leavesWorkOpen).reduce((l, c) => {
    const replaced = new Set(l.closedFindings.filter((f) => f.askedAs === c.id && f.how !== "dismissed").map((f) => f.id));
    const reopened = [...replaced].reduce(reopenFinding, l);
    return {
      ...reopened,
      findings: reopened.findings.map((f) => {
        if (!replaced.has(f.id))
          return f;
        const { askedAs: _askedAs, ...rest } = f;
        return { ...rest, reopenedAt: c.at, reopenedBy: c.id };
      })
    };
  }, ledger);
}
function idNumber(id) {
  return Number(id.match(/\d+/)?.[0] ?? Number.NaN);
}
function inIdOrder(open, entry) {
  const at = open.findIndex((x) => idNumber(x.id) > idNumber(entry.id));
  return at < 0 ? [...open, entry] : [...open.slice(0, at), entry, ...open.slice(at)];
}
function reopenItem(ledger, id) {
  const record = ledger.closed.findLast((c) => c.id === id);
  const item = record?.item;
  if (!record || !item || ledger.items.some((i) => i.id === id))
    return ledger;
  const restored = (f) => f.reopenedBy === id && f.reopenedAt === record.at;
  const reopened = {
    ...ledger,
    items: inIdOrder(ledger.items, item),
    closed: ledger.closed.filter((c) => c.id !== id),
    closedFindings: ledger.closedFindings.map((f) => f.how === "dismissed" && restored(f) ? { ...f, askedAs: id } : f)
  };
  return reopened.findings.filter(restored).reduce((l, f) => closeFinding(l, f.id, { outcome: `asked as ${id}`, how: "update" }, record.at, id), reopened);
}
function reopenFinding(ledger, id) {
  const record = ledger.closedFindings.findLast((f) => f.id === id);
  if (!record || ledger.findings.some((f) => f.id === id))
    return ledger;
  const { how: _how, outcome: _outcome, closedAt: _closedAt, ...finding } = record;
  return {
    ...ledger,
    findings: inIdOrder(ledger.findings, finding),
    closedFindings: ledger.closedFindings.filter((f) => f.id !== id)
  };
}
var OVERTAKEN_OUTCOMES = "no longer applies|replaced|superseded|moot";
var OVERTAKEN = new RegExp(`^(?:closed by \\w+: )?(?:${OVERTAKEN_OUTCOMES})`, "i");
var WORK_OUTCOME = new RegExp(`^\\s*(?:done\\s*:|(?:${OVERTAKEN_OUTCOMES}|no longer relevant|dealt with)\\b)`, "i");
function closedState(d) {
  if (d.how === "dismissed")
    return "dismissed";
  if (d.how === "expired")
    return "lapsed";
  const isOvertaken = OVERTAKEN.test(d.outcome);
  return (d.how === "claude" || d.how === "update") && isOvertaken ? "lapsed" : "handled";
}
function closedAt(c) {
  return "closedAt" in c ? c.closedAt : c.at;
}
function isLapsed(d) {
  return closedState(d) !== "handled";
}

// ../core/domain/text.ts
var TERMINAL_CONTROL = new RegExp([
  String.raw`(?:\x1b[\]PX^_]|[\x90\x98\x9d-\x9f])[^\x07\x1b\x90\x98\x9c-\x9f]*(?:\x07|\x1b\\|\x9c)`,
  String.raw`(?:\x1b\[|\x9b)[\x30-\x3f]*[\x20-\x2f]*[\x40-\x7e]`,
  String.raw`\x1b[\x20-\x2f]*[\x30-\x7e]`,
  String.raw`[\x00-\x08\x0b-\x1f\x7f-\x9f]`
].join("|"), "g");
var HAS_CONTROL = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/;
function drawableText(text) {
  return HAS_CONTROL.test(text) ? text.replace(TERMINAL_CONTROL, "") : text;
}
function isPlainObject(value) {
  if (typeof value !== "object" || value === null)
    return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
function withDrawableText(value, isKept) {
  if (typeof value === "string")
    return drawableText(value);
  if (Array.isArray(value)) {
    let drawn = null;
    for (let i = 0;i < value.length; i++) {
      const item = value[i];
      const next = withDrawableText(item, isKept);
      if (next !== item)
        (drawn ??= value.slice())[i] = next;
    }
    return drawn ?? value;
  }
  if (!isPlainObject(value))
    return value;
  let drawn = null;
  for (const key of Object.keys(value)) {
    if (isKept(key))
      continue;
    const item = value[key];
    const next = withDrawableText(item, isKept);
    if (next !== item)
      (drawn ??= { ...value })[key] = next;
  }
  return drawn ?? value;
}
function clipLabel(text, max) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
function cutForEllipsis(line, fits) {
  const parts = graphemesOf(line);
  while (parts.length > 0 && !fits(`${parts.join("")}…`))
    parts.pop();
  return parts.join("").replace(/[\s.,;:]+$/, "");
}
function wordCuts(line) {
  const words = line.split(" ");
  const cuts = words.map((_, n) => words.slice(0, words.length - n).join(" ").replace(/[\s.,;:]+$/, ""));
  return [...new Set(cuts.filter(Boolean).map((head) => `${head}…`))];
}
function cutAtWord(line, fits) {
  return wordCuts(line).find(fits)?.slice(0, -1) ?? null;
}
function cutLine(line, fits) {
  if (fits(line))
    return line;
  return `${cutAtWord(line, fits) ?? cutForEllipsis(line, fits)}…`;
}
var PHRASE_END = /[,;](?=\s)|\s(?=and\s)/g;
function cutAtPhrase(text, fits) {
  if (fits(text))
    return text;
  const heads = [...text.matchAll(PHRASE_END)].map((m) => `${text.slice(0, m.index).replace(/[\s.,;:]+$/, "")}…`);
  return heads.findLast(fits) ?? heads[0] ?? text;
}
var CUT = "…[cut]";
var segmenter = typeof Intl !== "undefined" && typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;
var LEADING_JAMO = String.raw`[\u1100-\u115F\uA960-\uA97C]`;
var VOWEL_JAMO = String.raw`[\u1160-\u11A7\uD7B0-\uD7C6]`;
var TRAILING_JAMO = String.raw`[\u11A8-\u11FF\uD7CB-\uD7FB]`;
var SYLLABLE = String.raw`[\uAC00-\uD7A3]`;
var OPEN_SYLLABLE = `[${Array.from({ length: 19 * 21 }, (_, i) => String.fromCharCode(44032 + i * 28)).join("")}]`;
var HANGUL = `(?:${LEADING_JAMO}*(?:${VOWEL_JAMO}+|${OPEN_SYLLABLE}${VOWEL_JAMO}*|${SYLLABLE})${TRAILING_JAMO}*|${LEADING_JAMO}+|${TRAILING_JAMO}+)`;
var FLAG = String.raw`[\u{1F1E6}-\u{1F1FF}]{2}`;
var EXTEND = String.raw`\p{M}\p{Emoji_Modifier}\u{E0020}-\u{E007F}‌ﾞﾟำຳ`;
var GRAPHEME = new RegExp(String.raw`[${EXTEND}\u200D]+|(?:${FLAG}|${HANGUL}|[^${EXTEND}\u200D])(?:[${EXTEND}]|\u200D[^${EXTEND}\u200D]?)*`, "gu");
var SINGLE_CELL_TEXT = /^[ -~·…←↑→↓↵❯\u2500-\u257f]*$/;
function graphemesOf(text) {
  if (SINGLE_CELL_TEXT.test(text))
    return text.split("");
  return segmenter ? Array.from(segmenter.segment(text), (s) => s.segment) : text.match(GRAPHEME) ?? [];
}
var ZERO_WIDTH = /^[\p{Mn}\p{Me}\p{Cc}\p{Cf}]+$/u;
var EMOJI = /\p{Emoji_Presentation}|\uFE0F/u;
var WIDE = /^[\u1100-\u115F\u2E80-\u303E\u3041-\u33FF\u3400-\u4DBF\u4E00-\u9FFF\uA000-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6\u{20000}-\u{3FFFD}]/u;
var cellsOf = graphemeCells;
function cellWidth(text) {
  if (cellsOf === graphemeCells && SINGLE_CELL_TEXT.test(text))
    return text.length;
  let cells = 0;
  for (const segment of graphemesOf(text))
    cells += cellsOf(segment);
  return cells;
}
function graphemeCells(grapheme) {
  if (ZERO_WIDTH.test(grapheme))
    return 0;
  return EMOJI.test(grapheme) || WIDE.test(grapheme) ? 2 : 1;
}
function duration(ms) {
  const min = Math.max(1, Math.round(ms / 60000));
  if (min < 60)
    return `${min}m`;
  const h = Math.round(min / 60);
  if (h < 48)
    return `${h}h`;
  return `${Math.round(h / 24)}d`;
}
function ago(ms) {
  return Math.round(ms / 60000) < 1 ? "just now" : `${duration(ms)} ago`;
}
function plural(count, one, many) {
  return `${count} ${count === 1 ? one : many}`;
}
function clockTime(ms) {
  return new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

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
function pathSeparator(path) {
  return BACKSLASH_ROOT.test(path) ? "\\" : "/";
}
function joinPath(base, ...names) {
  const separator = pathSeparator(base);
  const folder = base.endsWith(separator) ? base.slice(0, -separator.length) : base;
  return [folder, ...names].join(separator);
}

// ../core/domain/other-machine.ts
var LOOPBACK_HOST = /^(localhost|.+\.localhost|127(\.\d{1,3}){3}|0\.0\.0\.0|\[::1\]|\[::ffff:(7f[0-9a-f]{2}:[0-9a-f]{1,4}|127(\.\d{1,3}){3})\])$/i;
function isLoopbackLink(url) {
  const host = /^https?:\/\/(?:[^@/?#]*@)?(\[[^\]]*\]|[^:/?#]*)/i.exec(url)?.[1];
  return host !== undefined && LOOPBACK_HOST.test(host.replace(/\.$/, ""));
}
function pathThere(path, folder) {
  const isFromAnywhere = isAbsolutePathOn(folder, path) || path.startsWith("~/") || folder === null;
  return isFromAnywhere ? path : joinPath(folder, path.replace(/^\.\//, ""));
}
var pathCopy = (path, name, there) => ({
  text: pathThere(path, there.projectFolder),
  name: `path to ${name}`
});
var linkCopy = (url, name) => isLoopbackLink(url) || !/^https?:\/\//i.test(url) ? { text: url, name: `link to ${name}` } : null;

// ../core/domain/option-previews.ts
var OPEN_PREVIEWS_LABEL = "Open previews";
var previewsLabel = (there) => there === null || there.canOpenFiles ? OPEN_PREVIEWS_LABEL : "Copy path to previews";
function previewEffects(item, there = null) {
  if (!item.previewPage)
    return [];
  return there === null || there.canOpenFiles ? [{ kind: "open", target: item.previewPage, name: "previews" }] : [{ kind: "copy", ...pathCopy(item.previewPage, "previews", there), isCommand: false }];
}

// ../core/domain/press-labels.ts
function actionId(p) {
  return p.action === "step" ? `step-${p.step}` : p.action;
}
function pressText(p) {
  switch (p.action) {
    case "answer":
      return p.option;
    case "type":
      return "Reply";
    case "issue":
      return ISSUE_LABEL;
    case "show-explanation":
      return SHOW_EXPLANATION_LABEL;
    case "step":
      return p.label;
    case "previews":
      return OPEN_PREVIEWS_LABEL;
    case "remove-goal":
      return "Remove";
    case "restore-goal":
      return "Undo";
    default:
      return capitalized(p.action);
  }
}
function capitalized(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
var ISSUE_LABEL = "File issue";
var SHOW_EXPLANATION_LABEL = "Show explanation";

// ../core/domain/step-forms.ts
var CONTENT_SCHEMES = /^(?:javascript|data|vbscript|blob|about)$/i;
var APP_LINK = /^([a-z][a-z0-9+.-]*):(\/\/)?\S+$/i;
function isAppLink(text) {
  const [, scheme = "", slashes] = APP_LINK.exec(text) ?? [];
  const isOtherScheme = scheme !== "" && !/^(?:https?|file)$/i.test(scheme) && !CONTENT_SCHEMES.test(scheme);
  return isOtherScheme && (slashes !== undefined || scheme.includes("."));
}
var APP_NAMES = new Map([["x-apple.systempreferences", "System Settings"]]);
function linkName(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  const { protocol, host } = parsed;
  if (/^https?:$/.test(protocol))
    return host;
  const scheme = protocol.slice(0, -1);
  return APP_NAMES.get(scheme.toLowerCase()) ?? `${scheme} link`;
}
var PROMPT_COMMAND = /^\/[a-z][\w-]*(?::[\w-]+)*(?=\s|$)/;
var isPromptCommand = (text) => PROMPT_COMMAND.test(text.trim());
var ON_COMPUTER = /^on\s+([^:\s][^:]{0,39}):\s+(\S.*)$/i;
function onComputer(step) {
  const [, computer, rest] = ON_COMPUTER.exec(step.trim()) ?? [];
  return computer && rest ? { computer: computer.trim(), step: rest } : null;
}
function commandStepForm(help) {
  const isCommandHere = help.kind === "run" || help.kind === "terminal" && help.computer === undefined;
  if (!isCommandHere)
    return help;
  const elsewhere = onComputer(help.command);
  if (elsewhere !== null)
    return { kind: "terminal", command: elsewhere.step, name: help.name, computer: elsewhere.computer };
  if (!isAppLink(help.command))
    return help;
  try {
    return { kind: "link", url: new URL(help.command).href, name: help.name };
  } catch {
    return help;
  }
}

// ../core/domain/open-targets.ts
function baseName(path) {
  return path.replace(/\/+$/, "").split("/").pop() ?? path;
}
function localPath(raw, root, home) {
  if (raw.startsWith("~/"))
    return home + raw.slice(1);
  if (isAbsolutePathOn(root, raw))
    return raw;
  return joinPath(root, raw.replace(/^\.\//, ""));
}
var LAUNCHES = /\.(app|command|tool|terminal|workflow|scpt|scptd|applescript|pkg|mpkg|dmg|webloc|inetloc|fileloc|prefpane|kext)$/i;
function openCommands(path, isFile, isExecutable) {
  if (!isFile || isExecutable || LAUNCHES.test(path))
    return { argv: ["open", "-R", path], fallback: null };
  return { argv: ["open", path], fallback: ["open", "-t", path] };
}
var OPEN_TIMEOUT_MS = 1e4;
async function openTarget(run, probe, target, root, home) {
  const open = (argv) => run(argv, { cwd: "/", timeoutMs: OPEN_TIMEOUT_MS });
  const failure = (r) => r.stderr.trim() || `open exited ${r.code}`;
  if (/^https?:\/\//.test(target) || isAppLink(target)) {
    const r = await open(["open", target]);
    return r.code === 0 ? null : failure(r);
  }
  const path = localPath(target, root || "/", home);
  const info = await probe.stat(path);
  if (!info)
    return "it no longer exists";
  const isFile = info.isFile();
  const isExecutable = isFile && await probe.isExecutable(path);
  const { argv, fallback } = openCommands(path, isFile, isExecutable);
  const r = await open(argv);
  const retry = r.code !== 0 && fallback ? await open(fallback) : r;
  return retry.code === 0 ? null : failure(retry);
}

// ../core/domain/press-messages.ts
function findingBody(finding) {
  return [
    `${finding.kind === "issue" ? "Issue" : "Opportunity"}: ${finding.title}`,
    finding.detail,
    ...finding.path ? [`File: ${finding.path}`] : []
  ];
}
var EXPLAIN_REPLY_FORM = "Keep it under 80 words of plain language, not counting a diagram: no jargon, and name each thing by what it does. Call each choice by its name as listed. When a small ASCII diagram would show it faster than words, such as steps in order or a before-and-after, put one in a code block in your reply.";
var COMPARE_IN_BACKGROUND = "Compare the choices in this question you asked me by trying them against the code, not from memory. If you can run a subagent in the background, hand it this work and tell me in one line that it started, so we can keep talking. Otherwise do it now.";
var COMPARE_IN_TURN = "Compare the choices in this question you asked me by trying them against the code, not from memory. Do it now, and reply with the result before this turn ends, because a background subagent's report after your turn ends may not reach this chat.";
var compareRequest = (texts) => [
  texts.compareInBackground ? COMPARE_IN_BACKGROUND : COMPARE_IN_TURN,
  "For each choice, find out what it would change: read the code it touches, and where it is cheap, prototype it and run the tests or a small script. Work only in a folder Git ignores or a temporary folder. Leave every tracked file as it was, and never commit or push. Ask me before you call another model, or before you read my files or another session's data outside this repo.",
  `Then make a page from the inbox's comparison template. Write the comparison as JSON in the shape the comment at the top of the template shows, with the few measures that tell the choices apart. Put first the measures I would notice when using it, and judge the choices by those, not by how much code each takes. Build the page with: cat "${texts.comparePage}" <your JSON file> > <your page>.html`,
  "When the comparison is done, reply without a table, since the page holds the measures. Give your pick and say whether it changed, your reason in one line, one line on anything you did not expect, and the page's absolute path.",
  "Also call the inbox's record tool yourself with this question's ask and options as listed below, and the page's absolute path in steps. That updates the open question and marks it compared. It stays open, so do not close it. Call each choice by its name as listed."
].join(`

`);
function quotedAsk(item) {
  return `"${item.ask}"${item.options.length > 0 ? `
Options: ${item.options.join(" / ")}` : ""}`;
}
function questionBackMessage(item, answer) {
  const about = item.kind === "task" ? "this task you left for me" : "this question you asked me";
  return `About ${about}:
${quotedAsk(item)}

My question about it: ${answer}`;
}
var messages = {
  answer: (item, answer) => isQuestionBack(answer) ? questionBackMessage(item, answer) : `Re "${item.ask}": ${answer}`,
  explain: (item) => {
    const what = item.kind === "task" ? "this task you left for me is about: why it came up, and what doing it involves" : "this question you asked me is about: why it came up, what each choice would do, and which you would pick";
    return `Remind me what ${what}. ${EXPLAIN_REPLY_FORM} Don't act on it yet.
${quotedAsk(item)}`;
  },
  compare: (item, texts) => `${compareRequest(texts)}
${quotedAsk(item)}`,
  run: (item, command) => `For "${item.ask}", run this:
\`\`\`
${command}
\`\`\``,
  taskReply: (item, words) => isQuestionBack(words) ? questionBackMessage(item, words) : `Re the task you left for me, "${item.ask}": ${words}`,
  done: (asks) => asks.length === 1 ? `Done: ${asks[0]}` : `Done:
${asks.map((a) => `- ${a}`).join(`
`)}`,
  finding: (finding, how, words = "") => {
    const opening = how === "address" ? "Please address this finding you recorded:" : how === "issue" ? "Please file an issue for this finding you recorded, in the issue tracker this project uses. If the project's docs, such as AGENTS.md, CONTRIBUTING or the README, name a tracker, use that one. If they name none, check each tracker you can reach for this project's issues, open or closed, through an issue tracker's tools or a command-line tool such as gh issue list --state all. Use a tracker only if it is the one that holds them. If none or more than one does, say which you found and leave the finding open. Also say so and leave it open if no tool you have reaches the tracker. Otherwise check whether an issue already exists, and if it does, use it instead of filing a duplicate. Then close the finding with the issue's key or number as the reason, and give me its link." : how === "explain" ? `Remind me what this finding you recorded is about: why it matters, what fixing it would involve, and whether you would fix it now. ${EXPLAIN_REPLY_FORM} Don't act on it yet.` : how === "discuss" ? "Let's talk through this finding you recorded before changing anything:" : "About this finding you recorded:";
    return [opening, ...findingBody(finding), ...how === "typed" ? ["", words] : []].join(`
`);
  }
};

// ../core/domain/forge.ts
function forgeOfRepo(repo) {
  return repo.split("/").length > 2 ? "gitlab" : "github";
}
var SEPARATORS = { github: "#", gitlab: "!" };
function refOf(repo, number) {
  return `${repo}${SEPARATORS[forgeOfRepo(repo)]}${number}`;
}
function forgeOfRef(ref) {
  return ref.includes("!") ? "gitlab" : "github";
}
function splitRef(ref) {
  const at = ref.lastIndexOf(SEPARATORS[forgeOfRef(ref)]);
  return at === -1 ? { repo: ref, number: "" } : { repo: ref.slice(0, at), number: ref.slice(at + 1) };
}
function prNumberText(ref, number = splitRef(ref).number) {
  return `${SEPARATORS[forgeOfRef(ref)]}${number}`;
}
function prNoun(ref) {
  return forgeOfRef(ref) === "gitlab" ? "merge request" : "PR";
}
function prName(ref, number) {
  return `${prNoun(ref)} ${prNumberText(ref, number)}`;
}
function forgeName(forge) {
  return forge === "gitlab" ? "GitLab" : "GitHub";
}
function cliName(forge) {
  return forge === "gitlab" ? "glab" : "gh";
}
function gitlabParts(repo) {
  const [host = "", ...path] = repo.split("/");
  return { host, path: path.join("/") };
}
function glabHostname(host) {
  return host.replace(/:\d+$/, "");
}
function prUrlOf(ref) {
  const { repo, number } = splitRef(ref);
  if (forgeOfRef(ref) === "github")
    return `https://github.com/${repo}/pull/${number}`;
  const { host, path } = gitlabParts(repo);
  return `https://${host}/${path}/-/merge_requests/${number}`;
}
function prPageOf(url, ref, schemes = ["https:", "http:"]) {
  return [url ?? "", prUrlOf(ref)].map((text) => webLinkOf(text, schemes)).find(Boolean) ?? "";
}
function webLinkOf(text, schemes) {
  try {
    const link = new URL(text);
    return schemes.includes(link.protocol) && !link.username && !link.password ? link.href : "";
  } catch {
    return "";
  }
}

// ../core/domain/pr-refs.ts
var PR_URL = /https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/g;
var MR_URL = /https?:\/\/([\w.-]+(?::\d+)?)\/((?:[\w.-]+\/)+[\w.-]+)\/-\/merge_requests\/(\d+)/g;
function prLinks(text) {
  const github = [...text.matchAll(PR_URL)].map((m) => ({ m, ref: `${m[1]}#${m[2]}`, number: m[2] ?? "" }));
  const gitlab = [...text.matchAll(MR_URL)].map((m) => ({ m, ref: `${m[1]}/${m[2]}!${m[3]}`, number: m[3] ?? "" }));
  return [...github, ...gitlab].map(({ m, ref, number }) => ({ at: m.index, end: m.index + m[0].length, ref, number })).toSorted((a, b) => a.at - b.at);
}
var PR_MENTION = /(?<![\w./-])(?:([\w.-]+\/[\w.-]+))?#([1-9]\d*)\b/g;
var MR_MENTION = /(?<![\w./!-])(?:((?:[\w.-]+\/)+[\w.-]+))?!([1-9]\d*)\b/g;
var PR_VERB = [
  String.raw`merg(?:e|es|ed|ing)|review(?:s|ed|ing)?|approv(?:e|es|ed|ing)|land(?:s|ed|ing)?`,
  String.raw`open(?:s|ed|ing)?|creat(?:e|es|ed|ing)|push(?:es|ed|ing)?|updat(?:e|es|ed|ing)|clos(?:e|es|ed|ing)`
].join("|");
var BEFORE_NUMBER = String.raw`[\s*_(\[:]*`;
var PR_WORD_BEFORE = {
  github: new RegExp(String.raw`\b(?:prs?|pull requests?|${PR_VERB})${BEFORE_NUMBER}$`, "i"),
  gitlab: new RegExp(String.raw`\b(?:prs?|mrs?|pull requests?|merge requests?|${PR_VERB})${BEFORE_NUMBER}$`, "i")
};
var LIST_JOIN = /^[\s*_)\]]*,?[\s*_(\[]*(?:(?:and|or|then|&)[\s*_(\[]*)?$/i;
function namedPrs(text, known, repo) {
  return uniqueRefs(mentionedPrs(text, known, repo).map((m) => m.ref));
}
function uniqueRefs(refs) {
  return [...new Map(refs.map((ref) => [ref.toLowerCase(), ref])).values()];
}
function mentionedPrs(text, known, repo) {
  const links = prLinks(text).map((l) => ({ ...l, isBare: false, forge: forgeOfRef(l.ref) }));
  const linked = new Set(links.map((l) => `${l.forge}:${l.number}`));
  const onForge = (forge) => known.filter((ref) => forgeOfRef(ref) === forge);
  const tracked = (n, forge) => {
    const [first, ...others] = onForge(forge).filter((ref) => parseRef(ref).number === n);
    return first && others.length === 0 ? first : null;
  };
  const github = [...text.matchAll(PR_MENTION)].map((m) => ({
    at: m.index,
    end: m.index + m[0].length,
    ref: m[1] ? `${m[1]}#${m[2]}` : null,
    isBare: !m[1],
    number: m[2] ?? "",
    forge: "github"
  }));
  const gitlab = [...text.matchAll(MR_MENTION)].map((m) => {
    const project = m[1] ? gitlabProjectOf(m[1], known, repo) : null;
    return {
      at: m.index,
      end: m.index + m[0].length,
      ref: project ? `${project}!${m[2]}` : null,
      isBare: !m[1],
      number: m[2] ?? "",
      forge: "gitlab"
    };
  });
  const repoForge = repo ? forgeOfRepo(repo) : null;
  let lastEnd = -1;
  const named = [];
  for (const m of [...links, ...github, ...gitlab].toSorted((a, b) => a.at - b.at)) {
    const isListed = lastEnd >= 0 && LIST_JOIN.test(text.slice(lastEnd, m.at));
    const isPrWord = PR_WORD_BEFORE[m.forge].test(text.slice(0, m.at)) || isListed;
    const isLinked = linked.has(`${m.forge}:${m.number}`);
    const isInRepo = isPrWord && repo !== null && repoForge === m.forge && !hasTwinIn(onForge(m.forge), m.number);
    const ref = !m.isBare ? m.ref : isLinked ? null : tracked(m.number, m.forge) ?? (isInRepo && repo ? refOf(repo, m.number) : null);
    if (ref)
      named.push({ ref, isBare: m.isBare });
    if (ref || isLinked)
      lastEnd = m.end;
  }
  return named;
}
function gitlabProjectOf(path, known, repo) {
  const host = gitlabHostOf(path, known, repo);
  if (host)
    return `${host}/${path}`;
  const [first = "", ...rest] = path.split("/");
  const isProjectPath = rest.length > 1;
  const named = isProjectPath ? gitlabHostsIn(known, repo).find((h) => glabHostname(h) === first.toLowerCase()) : undefined;
  return named ? `${named}/${rest.join("/")}` : null;
}
function gitlabHostsIn(known, repo) {
  const repos = [...repo ? [repo] : [], ...known.map((ref) => splitRef(ref).repo)];
  const hosts = repos.filter((r) => forgeOfRepo(r) === "gitlab").map((r) => r.split("/")[0]?.toLowerCase() ?? "");
  return ["gitlab.com", ...hosts];
}
function gitlabHostOf(path, known, repo) {
  const isSame = (r) => forgeOfRepo(r) === "gitlab" && gitlabParts(r).path.toLowerCase() === path.toLowerCase();
  const repos = [...repo ? [repo] : [], ...known.map((ref) => splitRef(ref).repo)];
  return repos.find(isSame)?.split("/")[0] ?? null;
}
function hasTwinIn(known, n) {
  return known.filter((ref) => parseRef(ref).number === n).length > 1;
}
function parseRef(ref) {
  const { repo, number } = splitRef(ref);
  const parts = repo.split("/");
  return { repo, owner: parts.slice(0, -1).join("/"), name: parts.at(-1) ?? "", number, forge: forgeOfRef(ref) };
}

// ../core/domain/help-steps.ts
var COMMAND_LABEL_CHARS = 64;
var commandLabel = (command) => clipLabel(command, COMMAND_LABEL_CHARS);
function copiedCommandLabel(help) {
  return help.computer === undefined ? help.name ?? commandLabel(help.command) : commandLabel(`for ${help.computer}: ${help.name ?? help.command}`);
}
function helpLabel(help) {
  return help.kind === "open" ? `Open ${baseName(help.path)}` : help.kind === "copy" ? `Copy ${help.name ?? "snippet"}` : help.kind === "run" ? `Run ${help.name ?? commandLabel(help.command)}` : help.kind === "terminal" ? `Copy ${copiedCommandLabel(help)}` : `Open ${help.name ?? linkName(help.url)}`;
}
function steps(helps) {
  const copy = helps.find((h) => h.kind === "copy" && !isPromptCommand(h.text));
  const open = helps.find((h) => h.kind === "open");
  if (!copy || !open || copy.kind !== "copy" || open.kind !== "open")
    return helps.map((h) => ({ label: helpLabel(h), step: [h] }));
  return helps.filter((h) => h !== copy).map((h) => h === open ? { label: `Copy ${copy.name ?? "snippet"} and open ${baseName(open.path)}`, step: [copy, open] } : { label: helpLabel(h), step: [h] });
}
function prLinkName(ref, isTracked, repo) {
  const { repo: refRepo, name } = parseRef(ref);
  const isSessionRepo = refRepo.toLowerCase() === repo?.toLowerCase();
  return isTracked ? prName(ref) : isSessionRepo ? prNumberText(ref) : `${name}${prNumberText(ref)}`;
}
var GITHUB_PR_OR_ISSUE_URL = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/(?:pull|issues)\/(\d+)/;
var GITLAB_MR_URL = /^https?:\/\/([\w.-]+(?::\d+)?\/(?:[\w.-]+\/)+[\w.-]+)\/-\/merge_requests\/(\d+)/;
function linkRef(url) {
  const github = url.match(GITHUB_PR_OR_ISSUE_URL);
  const gitlab = github ? null : url.match(GITLAB_MR_URL);
  if (github)
    return `${github[1]}#${github[2]}`;
  return gitlab ? `${gitlab[1]}!${gitlab[2]}` : null;
}
var GITHUB_PR_OR_ISSUE_PAGE = /^(?:https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:pull|issues)|https?:\/\/[\w.-]+(?::\d+)?\/(?:[\w.-]+\/)+[\w.-]+\/-\/merge_requests)\/\d+\/?(?:\?[^#]*)?$/;
var isSameRef = (a, b) => a.toLowerCase() === b.toLowerCase();
var LEADING_OPEN = /^open(?:\s+|$)/i;
function withLinkName(help, { tracked, repo }) {
  if (help.kind !== "link")
    return help;
  const ref = linkRef(help.url);
  if (ref && (GITHUB_PR_OR_ISSUE_PAGE.test(help.url) || !help.name)) {
    const isTracked = tracked.some((pr) => isSameRef(pr.ref, ref));
    return { ...help, name: prLinkName(ref, isTracked, repo) };
  }
  const name = help.name?.replace(LEADING_OPEN, "") || null;
  return name === help.name ? help : { ...help, name };
}
function prSteps(item, { tracked, repo }) {
  const urls = new Map(tracked.map((pr) => [pr.ref, pr.url]));
  const isLinked = (ref, url) => item.helps.some((h) => {
    const linked = h.kind === "link" ? linkRef(h.url) : null;
    return h.kind === "link" && (h.url === url || linked !== null && isSameRef(linked, ref));
  });
  const named = namedPrs([item.ask, item.context ?? "", item.instructions ?? ""].join(`
`), [...urls.keys()], repo).flatMap((ref) => {
    const url = urls.get(ref) ?? prUrlOf(ref);
    return isLinked(ref, url) ? [] : [{ ref, url }];
  });
  const links = named.map(({ ref, url }) => ({
    kind: "link",
    url,
    name: prLinkName(ref, urls.has(ref), repo)
  }));
  const [only] = links;
  if (!only)
    return [];
  const isAllTracked = named.every(({ ref }) => urls.has(ref));
  const label = links.length === 1 ? helpLabel(only) : isAllTracked ? `Open ${links.length} PRs` : clipLabel(`Open ${links.map((l) => l.name).join(", ")}`, COMMAND_LABEL_CHARS);
  return [{ label, step: links }];
}
function helpThere(help, there) {
  const copy = help.kind === "open" ? there.canOpenFiles ? null : pathCopy(help.path, baseName(help.path), there) : help.kind === "link" ? linkCopy(help.url, help.name ?? linkName(help.url)) : null;
  return copy ? { kind: "copy", ...copy } : help;
}
function stepThere(s, there) {
  const step = s.step.map((h) => helpThere(h, there));
  if (step.every((h, n) => h === s.step[n]))
    return s;
  const [first, second] = s.step;
  const kept = s.step.length === 2 && first?.kind === "copy" && second?.kind === "open" ? [first] : step;
  const [only] = kept;
  return { label: only && kept.length === 1 ? helpLabel(only) : s.label, step: kept, hostLabel: s.label };
}
function stepsOf(item, prs, there = null) {
  const all = [...steps(item.helps.map((h) => withLinkName(h, prs))), ...prSteps(item, prs)];
  return there === null ? all : all.map((s) => stepThere(s, there));
}
function stepIconKind(step) {
  if (!step)
    return;
  if (step.step.some((h) => h.kind === "run"))
    return "run";
  const first = step.step[0]?.kind;
  return first === "copy" || first === "terminal" ? "copy" : first === "open" || first === "link" ? "open" : undefined;
}
function helpEffect(item, help) {
  switch (help.kind) {
    case "run":
      return { kind: "send", text: messages.run(item, help.command), by: { id: item.id, action: "run" } };
    case "open":
      return { kind: "open", target: help.path, name: baseName(help.path) };
    case "link":
      return { kind: "open", target: help.url, name: help.name ?? linkName(help.url) };
    case "copy":
      return { kind: "copy", text: help.text, name: help.name ?? "snippet", isCommand: false };
    case "terminal": {
      const name = help.name ?? clipLabel(help.command, 32);
      return help.computer === undefined ? { kind: "copy", text: help.command, name, isCommand: true } : { kind: "copy", text: help.command, name: `${name} for ${help.computer}`, isCommand: false };
    }
  }
}
function stepEffects(item, step) {
  return step.step.map((h) => helpEffect(item, h));
}
function localEffects(row, press) {
  if (!row.item)
    return [];
  if (press.action === "previews")
    return previewEffects(row.item, row.otherMachine);
  const step = press.action === "step" && press.step !== undefined ? row.steps[press.step] : undefined;
  return step ? stepEffects(row.item, step) : [];
}

// ../core/domain/status-freshness.ts
var STALE_AFTER_CALLS = 5;
var STATUS_FAILED = "The inbox couldn't update this page from one of the agent's replies. What changed in that reply may be missing. It will read the whole conversation to fix this after the next reply. If that fails, it waits longer before each new try.";
function pageWords(o) {
  if (o === null)
    return "";
  const subjects = o.subjects.map((s) => [s.id, s.status, s.name, s.text]);
  const milestones = o.milestones.map((m) => [m.id, m.status, m.text]);
  return JSON.stringify([o.head, subjects, o.goal?.text, o.goal?.metAt, milestones]);
}
function withChangeNoted(before, after, isActive, now) {
  if (after === null)
    return null;
  if (pageWords(before) !== pageWords(after))
    return { ...after, changedAt: now, quietCalls: 0 };
  return isActive ? { ...after, quietCalls: after.quietCalls + 1 } : after;
}
function isStatusQuiet(o) {
  return o.changedAt !== null && o.quietCalls >= STALE_AFTER_CALLS;
}
function statusSyncText(sync, now) {
  if (sync.is !== "stale")
    return null;
  return sync.why === "failed" || sync.since === null ? STATUS_FAILED : `Not updated in ${duration(now - sync.since)}`;
}

// ../core/domain/status-children.ts
function isChildRunning(c, now) {
  return c.startedAt <= now && (c.endedAt === null || c.endedAt > now);
}
function isEndedAfter(c, at) {
  return c.endedAt !== null && (at === null || c.endedAt > at);
}
function isFinishedAfter(c, at) {
  return c.delegateState === "finished" && isEndedAfter(c, at);
}
function isChildShown(c, now, seenAt) {
  return isChildRunning(c, now) || isFinishedAfter(c, seenAt);
}
var LOOK_MIN_MS = 5000;
function workSeenAt(o, id) {
  return id in o.missedInLastLook ? o.missedInLastLook[id] ?? null : o.lastLookAt;
}
function isSubjectSeen(o, s) {
  const seenAt = workSeenAt(o, s.id);
  return seenAt !== null && s.changedAt <= seenAt;
}

// ../core/domain/status-work-links.ts
function changedLinks(links, change) {
  const changed = Object.entries(links).map(([key, ids]) => [key, change(ids)]);
  return Object.fromEntries(changed.filter(([, ids]) => ids.length > 0));
}
var withWorkLinks = (o, change) => ({
  askSubjects: changedLinks(o.askSubjects, change),
  prSubjects: changedLinks(o.prSubjects, change)
});
function savedWorkLinks(saved, gone = new Set) {
  const links = typeof saved === "object" && saved !== null && !Array.isArray(saved) ? Object.entries(saved) : [];
  const lists = links.map(([key, to]) => [key, [to].flat()]);
  const kept = lists.map(([key, ids]) => [
    key,
    ids.filter((id) => typeof id === "string" && !gone.has(id))
  ]);
  return Object.fromEntries(kept.filter(([, ids]) => ids.length > 0));
}

// ../core/domain/status-milestone-work.ts
function withoutLinksTo(o, milestones) {
  const ids = new Set(milestones.map((m) => m.id));
  const isKept = (to) => to === "none" || !/^m\d+$/.test(to) || ids.has(to);
  return {
    ...o,
    serves: Object.fromEntries(Object.entries(o.serves).filter(([, to]) => isKept(to))),
    ...withWorkLinks(o, (ids) => ids.filter(isKept))
  };
}

// ../core/domain/status-goal-ops.ts
function hasSameWords(a, b) {
  const x = words(a);
  const y = words(b);
  return x.size === y.size && [...x].every((w) => y.has(w));
}
function withoutGoal(o) {
  return withoutLinksTo({ ...o, goal: null, goalRefused: null, milestones: [], serves: {} }, []);
}
function removeGoal(o, now) {
  const g = o.goal;
  if (g === null)
    return o;
  const removedGoals = [...o.removedGoals.filter((k) => k !== nameKey(g.text)), nameKey(g.text)];
  const goalRemoved = {
    goal: g,
    removedAt: now,
    milestones: o.milestones,
    serves: o.serves,
    askSubjects: o.askSubjects,
    prSubjects: o.prSubjects
  };
  return { ...withoutGoal(o), removedGoals: removedGoals.slice(-REMOVED_KEPT), goalRemoved };
}
function restoreGoal(o) {
  const r = o.goalRemoved;
  if (r === null || o.goal !== null)
    return o;
  const key = nameKey(r.goal.text);
  const subjectIds = new Set(o.subjects.map((s) => s.id));
  const serves = Object.fromEntries(Object.entries(r.serves).filter(([id]) => subjectIds.has(id)));
  return {
    ...o,
    goal: r.goal,
    milestones: r.milestones,
    serves,
    askSubjects: r.askSubjects,
    prSubjects: r.prSubjects,
    removedGoals: o.removedGoals.filter((k) => k !== key),
    goalRemoved: null
  };
}
function setTypedGoal(o, text, now) {
  const typed = clipWords(text, DESCRIPTION_KEPT);
  if (typed === "")
    return o;
  const isReworded = o.goal !== null && o.goal.metAt === null && hasSameWords(o.goal.text, typed);
  if (isReworded)
    return { ...o, goal: { ...o.goal, text: typed, source: "typed" } };
  const goal = {
    text: typed,
    setAt: now,
    metAt: null,
    was: o.goal?.text ?? null,
    isAwaitingMilestones: true,
    source: "typed"
  };
  return { ...o, goal, goalRemoved: null, goalRefused: null, serves: {} };
}

// ../core/domain/status-next-goal.ts
function nextGoalWork(o, askIds) {
  const goal = o.goal ? `${o.goal.text} ${o.goal.metAt === null ? "running" : "met"}` : "none";
  const open = o.subjects.filter(isOpen).map((s) => `${s.id} ${s.status}`);
  return [goal, open.sort().join(", "), [...askIds].sort().join(", ")].join(" | ");
}
var withNoGoalFor = (o, askIds) => ({
  ...o,
  noGoalFor: nextGoalWork(o, askIds)
});

// ../core/domain/goal-press.ts
function goalPressed(ledger, p, record, now) {
  const o = ledger.overview ?? EMPTY_SESSION_STATUS;
  const unchanged = { ledger, last: null, effects: [] };
  const changed = (to) => ({
    ledger: { ...ledger, overview: withChangeNoted(o, to, false, now) },
    last: record("mark"),
    effects: []
  });
  if (p.action === "remove-goal") {
    if (o.goal === null)
      return { stale: true };
    return changed(withNoGoalFor(removeGoal(o, now), new Set(ledger.items.map((i) => i.id))));
  }
  if (p.action === "restore-goal") {
    const restored = restoreGoal(o);
    if (restored === o)
      return { stale: true };
    return changed(restored);
  }
  if (p.action !== "type")
    return { stale: true };
  const typed = setTypedGoal(o, p.text, now);
  if (typed === o)
    return unchanged;
  return changed(typed);
}

// ../core/view/banners.ts
function isResumable(stop) {
  return stop.kind === "api-error";
}
function resumeOf(stop, lastActions, turnsStarted, sent = []) {
  const last = lastActions.session;
  const isForStop = stop !== null && last !== undefined && last.action === "resume" && last.at >= stop.at && last.turnsStarted === turnsStarted;
  const delivery = isForStop ? last.delivery : undefined;
  const isSending = delivery?.state === "unconfirmed" && delivery.id !== undefined && sent.some((x) => x.deliveryId === delivery.id && x.phase === "attempting");
  return {
    pressedAt: isForStop ? last.at : null,
    isSent: isForStop && delivery?.state !== "failed" && (delivery?.state !== "unconfirmed" || isSending),
    isUnconfirmed: delivery?.state === "unconfirmed" && !isSending,
    failure: delivery?.state === "failed" ? delivery.reason : null
  };
}
function stopText(stop) {
  switch (stop.kind) {
    case "sign-in":
      return "not signed in";
    case "billing":
      return "billing problem";
    case "usage-limit":
      return "usage limit reached";
    default:
      return stop.apiError?.cause === "rate-limit" ? "the API is limiting requests" : stop.apiError?.cause === "overloaded" ? "the API is overloaded" : `API error (${drawableText(stop.apiError?.text ?? "unknown")})`;
  }
}
var SIGN_IN_STEP = {
  "claude-code": "Run /login",
  codex: "Sign in to Codex",
  omp: "Run /login",
  antigravity: "Sign in to agy"
};
function signInStep(client) {
  if (typeof client === "string")
    return SIGN_IN_STEP[client];
  const agent = drawableText(client.agent).trim();
  return agent ? `Sign in to ${agent}` : "Sign in";
}
function stopFix(stop, client) {
  switch (stop.kind) {
    case "sign-in":
      return `${signInStep(client)}, then send a message.`;
    case "billing":
      return "Check billing in the Claude console, then resume.";
    case "usage-limit":
      return stop.resets ? `Resume after ${stop.resets}.` : "Resume when the limit resets.";
    default:
      return "Send a message to resume.";
  }
}
var BANNER_TONES = {
  demo: "notice",
  "update-failed": "warning",
  "tools-refused": "error",
  "read-failed": "error",
  stopped: "error",
  "signed-out": "error",
  "gh-missing": "warning",
  "gh-signed-out": "warning",
  "gh-limited": "warning",
  "gh-failed": "warning",
  "press-note": "notice",
  "press-failed": "error",
  "hooks-trust": "error",
  "server-gone": "error",
  "server-load-failed": "error",
  "server-restart-needed": "warning",
  "server-builds-differ": "warning",
  "tab-update-failed": "warning",
  "herdr-mod-failed": "warning",
  "herdr-mod-ask": "ask",
  "not-taking-presses": "warning"
};
function bannerOf(kind, hostText) {
  const text = drawableText(hostText);
  const end = text.indexOf(". ");
  const lead = end < 0 ? text : text.slice(0, end + 1);
  const body = end < 0 ? null : text.slice(end + 2);
  return { kind, tone: BANNER_TONES[kind], lead, body };
}
function stopBanner(stop, client, canResume = isResumable(stop)) {
  const why = `${capitalized(stopText(stop))}.`;
  return {
    kind: "stopped",
    tone: BANNER_TONES.stopped,
    lead: "Stopped",
    body: canResume ? why : `${why} ${stopFix(stop, client)}`
  };
}
function asksStop(stop) {
  return stop?.kind === "sign-in" ? null : stop;
}
var SIGN_IN_LEAD = "Not signed in.";
function signInBanner(stop, client) {
  if (stop?.kind !== "sign-in")
    return null;
  return { kind: "signed-out", tone: BANNER_TONES["signed-out"], lead: SIGN_IN_LEAD, body: stopFix(stop, client) };
}
function tabBarBanners(signIn, host, statusError, pressNote) {
  return [
    ...signIn ? [signIn] : [],
    ...host,
    ...statusError ? [bannerOf("update-failed", statusError)] : [],
    ...pressNote ? [bannerOf(pressNote.isError ? "press-failed" : "press-note", pressNote.text)] : []
  ];
}
var READING_TEXT = "Reading the inbox…";
function versionLabel(version, isNextBuild) {
  return isNextBuild ? `v${version} · next` : `v${version}`;
}
var NOTHING_NEEDED_TEXT = "Nothing needed";
var MAYBE_STALE_TEXT = "May be out of date";

// ../core/view/tabs.ts
var TAB_NAMES = [
  { id: "overview", label: "Status", symbol: "\uD83E\uDDED" },
  { id: "needsYou", label: "Asks", symbol: "\uD83D\uDE4B" },
  { id: "findings", label: "Finds", symbol: "\uD83D\uDD0D" },
  { id: "prs", label: "PRs", symbol: "\uD83D\uDD00" }
];
var numbered = (tabs) => tabs.map((t, n) => ({ ...t, hotkey: String(n + 1) }));
var SHOWN_TABS = numbered(TAB_NAMES);
function shownTabs() {
  return SHOWN_TABS;
}
var TAB_NAMINGS = ["words", "symbols"];
function tabName(tab, naming) {
  return naming === "words" ? tab.label : tab.symbol;
}
function fitTabs(layouts, fits) {
  for (const naming of TAB_NAMINGS)
    for (const layout of layouts)
      if (fits(naming, layout))
        return { naming, layout };
  return { naming: "symbols", layout: layouts.at(-1) };
}
function tabBadge(id, counts) {
  return isRowTab(id) && counts[id] > 0 ? String(counts[id]) : null;
}
function isRowTab(tab) {
  return tab !== "overview";
}
function screenTabOf(tab) {
  return { label: TAB_NAMES.find((t) => t.id === tab)?.label ?? tab, isPage: !isRowTab(tab) };
}
var ROW_TABS = TAB_NAMES.filter((t) => isRowTab(t.id));

// ../core/view/help.ts
var FINDING_GROUPS = {
  issue: { title: "Issues", mark: "▲", tone: "issue" },
  opportunity: { title: "Opportunities", mark: "✦", tone: "opportunity" }
};
var QUESTION_MARK = { mark: "?", tone: "needsYou" };
var SUBJECT_MARKS = {
  working: { mark: "●", tone: "working" },
  queued: { mark: "○", tone: null },
  "waits-on-other": { mark: "◌", tone: null },
  done: { mark: "✓", tone: null },
  dropped: { mark: "✗", tone: null }
};
var WAITS_ON_YOU_MARK = { mark: "◆", tone: "needsYou" };
var TASK_MARK = { mark: "□", tone: "tasks" };
var askMarkOf = (kind) => kind === "task" ? TASK_MARK : QUESTION_MARK;
var heldToneOf = (kinds) => kinds.some((k) => k === "question") ? QUESTION_MARK.tone : TASK_MARK.tone;
var RUNNING_FRAMES = ["●", "◉", "◎", "◉"];
var RUNNING_MARK = RUNNING_FRAMES[0];
var IDLE_MARK = { mark: "◐", tone: "working" };
var CLOSED_MARKS = {
  handled: SUBJECT_MARKS.done.mark,
  dismissed: "✕",
  lapsed: SUBJECT_MARKS.dropped.mark
};
var PR_MARKS = {
  waiting: { text: WAITS_ON_YOU_MARK.mark, tone: "needsYou" },
  sent: { text: SUBJECT_MARKS.done.mark, tone: null },
  queued: { text: SUBJECT_MARKS.queued.mark, tone: null },
  failing: { text: FINDING_GROUPS.issue.mark, tone: "error" },
  cancelled: { text: "⊘", tone: null }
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
var HELP_COPY = {
  name: "Help",
  icon: "?",
  keys: "Keys",
  indicators: "Indicators",
  version: "Inbox"
};
var helpVersionText = (version, isNextBuild) => `${HELP_COPY.version} ${versionLabel(version, isNextBuild)}`;
var UNDO_KEY = "u";
var COLLAPSE_KEY = "z";
var FOLD_ALL_KEY = "w";
var PR_TAB_HELP_KEYS = [
  { keys: "g", does: "On PRs, rank the PRs again, once a ranked PR changed" },
  { keys: "m", does: "On PRs, clear the merged and closed PRs" }
];
function helpKeys(look) {
  const tabKeys = shownTabs().map((t) => t.hotkey).join(" ");
  const switchTabs = { keys: tabKeys, does: "Switch tabs" };
  const undoKey = { keys: UNDO_KEY, does: "Undo the last close, or cancel the last send" };
  const collapseKey = { keys: COLLAPSE_KEY, does: "Collapse or expand the selected row" };
  const foldAllKey = { keys: FOLD_ALL_KEY, does: "Fold every fold on the tab, or open them all" };
  switch (look) {
    case "desktop":
      return [];
    case "terminal":
      return [
        switchTabs,
        { keys: "j k", does: "Select the next or previous row" },
        collapseKey,
        foldAllKey,
        undoKey,
        ...PR_TAB_HELP_KEYS,
        { keys: "ctrl+x tab", does: "Move focus to the line above the prompt, then the pane, then the prompt" }
      ];
    case "codex":
      return [
        switchTabs,
        { keys: "j k ↑ ↓", does: "Select the next or previous row" },
        collapseKey,
        foldAllKey,
        undoKey,
        ...PR_TAB_HELP_KEYS,
        { keys: "?", does: "Open or close help" },
        { keys: "esc", does: "Close help, or leave a reply field" }
      ];
    case "omp":
      return [
        { keys: `tab ${tabKeys}`, does: "Switch tabs" },
        { keys: "↑ ↓ j k", does: "Move between rows, or scroll a page" },
        { keys: "← →", does: "Pick a button" },
        { keys: "↵", does: "Press the picked button" },
        { keys: "t", does: "Reply to the selected row" },
        collapseKey,
        foldAllKey,
        undoKey,
        ...PR_TAB_HELP_KEYS,
        { keys: "?", does: "Open or close help" },
        { keys: "esc", does: "Close help, then the panel" }
      ];
    case "herdr":
      return [
        { keys: "← →", does: "Switch tabs" },
        { keys: "j k", does: "Select the next or previous row" },
        { keys: "↵", does: "Open the session the selected row names" },
        { keys: "⌫", does: "Go back to the page above" },
        collapseKey,
        foldAllKey,
        undoKey,
        ...PR_TAB_HELP_KEYS,
        { keys: "?", does: "Open or close help" },
        { keys: "esc", does: "Close help, or move focus back to the agent's terminal" }
      ];
  }
}

// ../core/view/status-folds.ts
function waitingUnderParents(ledger) {
  const o = ledger.overview;
  if (!o)
    return new Map;
  const blockedOf = (subjectId) => o.children.filter((c) => c.subjectId === subjectId && c.endedAt === null && c.delegateState === "blocked").map((c) => c.id);
  const asksOf = (subjectId) => ledger.items.filter((i) => o.askSubjects[i.id]?.includes(subjectId)).map((i) => i.id);
  const subjects = o.subjects.filter((x) => x.into === null);
  const delegating = subjects.filter((x) => o.children.some((c) => c.subjectId === x.id));
  const milestones = o.goal ? o.milestones.filter((m) => subjects.some((x) => o.serves[x.id] === m.id)) : [];
  return new Map([
    ...delegating.map((x) => [x.id, blockedOf(x.id)]),
    ...milestones.map((m) => {
      const serving = subjects.filter((x) => o.serves[x.id] === m.id);
      return [m.id, [...new Set(serving.flatMap((x) => [...asksOf(x.id), ...blockedOf(x.id)]))]];
    })
  ]);
}
var NONE_COLLAPSED = () => false;
function withoutCollapsed(rows, isCollapsed) {
  let hiddenBelow = null;
  return rows.flatMap((r) => {
    if (hiddenBelow !== null && r.depth > hiddenBelow)
      return r.kind === "ask" && r.depth === hiddenBelow + 1 ? [{ ...r, branch: "last" }] : [];
    hiddenBelow = r.kind === "subject" && isParentCollapsed(r, isCollapsed) ? r.depth : null;
    return [r];
  });
}
var askRowsOf = (rows) => rows.filter((r) => r.kind === "ask" && r.depth === 1);
var hasTreeDown = (r, isCollapsed) => r.ask !== null || r.hasChildren && !isParentCollapsed(r, isCollapsed);
function unfoldedRows(rows, isUnfolded, isCollapsed = NONE_COLLAPSED) {
  const opened = rows.flatMap((r) => r.kind === "work-fold" && isUnfolded(r.id) ? [r, ...r.rows] : [r]);
  return withoutCollapsed(opened, isCollapsed);
}
var shownMilestones = (g) => g === null || g.milestonesLine !== null ? [] : g.milestones;
var isParentCollapsed = (p, isCollapsed) => p.foldCount > 0 && isCollapsed(p.id);
function milestoneRows(m, isCollapsed = NONE_COLLAPSED) {
  return isParentCollapsed(m, isCollapsed) ? askRowsOf(m.rows) : withoutCollapsed(m.rows, isCollapsed);
}
function statusListRows(page, isCollapsed = NONE_COLLAPSED) {
  const underGoal = shownMilestones(page.goal).flatMap((m) => [
    ...m.subject ? [{ ...m.subject, foldCount: 0 }] : [],
    ...milestoneRows(m, isCollapsed)
  ]);
  return [...underGoal, ...withoutCollapsed(page.rows, isCollapsed)];
}
function everyStatusRow(page) {
  return unfoldedRows(statusListRows(page), () => true);
}

// ../core/view/status-keys.ts
var GOAL_KEYS_ID = "goal";
var VIEW_ASK_LABELS = { question: "View question", task: "View task" };
var viewRow = (tab, id, label) => ({
  press: { action: "show-row", tab, id },
  label,
  hotkey: "v",
  kind: "view",
  emphasis: "normal"
});
function statusKeyPlan(row) {
  if (row.kind === "work-fold")
    return [toggleFold(row.id, row.text)];
  if (row.kind === "ask")
    return [viewRow("needsYou", row.ask.id, VIEW_ASK_LABELS[row.ask.kind])];
  return row.kind === "link" && row.viewLabel !== null ? [viewRow(row.to.tab, row.to.id, row.viewLabel)] : [];
}
var toggleFold = (foldId, label) => ({
  press: { action: "toggle-fold", foldId },
  label,
  hotkey: "f",
  kind: "view",
  emphasis: "quiet"
});
var REMOVE_GOAL = {
  press: { action: "remove-goal" },
  label: "Remove",
  hotkey: "r",
  kind: "mark",
  emphasis: "quiet"
};
var RESTORE_GOAL = {
  press: { action: "restore-goal" },
  label: "Undo",
  hotkey: UNDO_KEY,
  kind: "mark",
  emphasis: "normal"
};
var setAGoal = (emphasis) => ({
  press: { action: "type-goal", text: "" },
  label: "Set a goal",
  hotkey: "s",
  kind: "view",
  emphasis
});
function goalKeyPlan(page) {
  const g = page.goal;
  if (g === null)
    return [...page.canRestoreGoal ? [RESTORE_GOAL] : [], setAGoal(page.isEmpty ? "primary" : "quiet")];
  if (g.isMet)
    return [setAGoal("normal"), REMOVE_GOAL];
  return [
    { press: { action: "type-goal", text: g.text }, label: "Edit", hotkey: "e", kind: "view", emphasis: "quiet" },
    REMOVE_GOAL
  ];
}
var GOAL_FIELD = { placeholder: "An outcome to work toward" };
var goalSubmitLabel = (page) => page.goal === null || page.goal.isMet ? "Set" : "Save";

// ../core/view/pressed.ts
function offersUndo(c) {
  return c.how === "done" || c.how === "dismissed";
}
function isUndoable(c) {
  return offersUndo(c) && !c.isSentToAgent;
}
function pendingResult(effects, at, pressId) {
  return {
    state: "pending",
    parts: effects.flatMap((e) => e.kind === "send" ? [] : [{ kind: e.kind, name: e.name, isCommand: e.kind === "copy" && e.isCommand, error: null }]),
    at,
    ...pressId ? { pressId } : {}
  };
}
function localLast(last, pressed, pending) {
  const result = { ...pending, action: pressed.action };
  return last && last.kind !== "local" ? { ...last, result } : { kind: "local", ...pressed, at: result.at, result, ...keptExplanation(last) };
}
function keptExplanation(previous) {
  const replyId = previous?.explanation?.replyId;
  return replyId ? { explanation: { replyId } } : {};
}
function retryOf(id, last) {
  if (!/^[if]\d+$/.test(id))
    return null;
  const step = /^step-(\d+)$/.exec(last.action);
  if (step)
    return { action: "step", id, step: Number(step[1]), label: last.text };
  switch (last.action) {
    case "previews":
      return { action: "previews", id };
    case "answer":
      return { action: "answer", id, option: last.text };
    case "explain":
    case "compare":
    case "address":
    case "issue":
    case "discuss":
      return { action: last.action, id };
    default:
      return null;
  }
}
function withLasts(lastActions, lasts, drop, pressOrder) {
  const merged = { ...lastActions };
  for (const [id, last] of Object.entries(lasts)) {
    const current = merged[id];
    if (pressOrder !== undefined && current?.pressOrder !== undefined && current.pressOrder > pressOrder)
      continue;
    merged[id] = last;
  }
  for (const id of drop) {
    const current = merged[id];
    if (pressOrder !== undefined && current?.pressOrder !== undefined && current.pressOrder > pressOrder)
      continue;
    delete merged[id];
  }
  return merged;
}
function isRepeatOf(last, action) {
  return last?.action === action && last.kind !== "local" && last.delivery?.state !== "failed";
}
function recordPress(kind, action, text, ctx, previous) {
  const priorReply = previous?.action === "type" && previous.delivery?.state === "unconfirmed" && previous.delivery.id ? { id: previous.delivery.id, arrived: false } : previous?.priorReply;
  return {
    kind,
    action,
    text,
    at: ctx.now,
    ...action !== "type" && priorReply && { priorReply },
    turnsStarted: ctx.turnsStarted,
    ...isRepeatOf(previous, action) ? { isRepeat: true } : {},
    ...keptExplanation(previous)
  };
}
var setsAge = (last) => last.kind !== "local" && last.delivery?.state !== "failed";
function isOver(last) {
  const hasArrived = last.delivery === undefined || last.delivery.state === "arrived";
  return last.kind !== "local" && hasArrived && !last.explanation?.isAwaitingReply;
}
function held(last, message, by, ctx, previous) {
  const kept = previous && isOver(previous) ? { previous } : {};
  return { ...last, delivery: { state: "held", message, until: ctx.now + ctx.holdMs, by, ...kept } };
}
function lastBeforeHeld(last) {
  const previous = last.delivery?.state === "held" ? last.delivery.previous : undefined;
  return previous ? { last: previous } : { dropLast: true };
}
var fixSentOutcome = (findingId) => `fix sent for ${findingId}`;
function isHeldSend(last) {
  return last?.delivery?.state === "held";
}
function isHeldHandoff(last) {
  return last?.kind === "handoff" && isHeldSend(last);
}
var SAVES_LAST_ACTION = new Set([
  "answer",
  "type",
  "explain",
  "compare",
  "discuss",
  "address",
  "issue"
]);
var savesLastAction = (p) => p.id !== GOAL_KEYS_ID && SAVES_LAST_ACTION.has(p.action);
function pressed(ledger, last, p, ctx) {
  const stale = { stale: true };
  const answerMessage = ctx.answerMessage ?? messages.answer;
  const record = (kind) => ({
    ...recordPress(kind, actionId(p), pressText(p), ctx, last),
    ...last && setsAge(last) ? { priorAgeAt: last.at } : {},
    ...p.action === "type" ? { reply: p.text.trim() } : {}
  });
  const unchanged = { ledger, last: null, effects: [] };
  if (p.id === GOAL_KEYS_ID)
    return goalPressed(ledger, p, record, ctx.now);
  if (p.action === "undo") {
    const isOpenFinding = ledger.findings.some((f) => f.id === p.id);
    if (last && isHeldSend(last)) {
      const isClosedByPress = (c) => c.at === last.at && (c.id === p.id ? c.how === "answered" : c.outcome === fixSentOutcome(p.id));
      const closedByPress = ledger.closed.findLast(isClosedByPress);
      const takenBack = { ...unchanged, ...lastBeforeHeld(last) };
      return closedByPress ? { ...takenBack, ledger: reopenItem(ledger, closedByPress.id), reopenedId: closedByPress.id } : takenBack;
    }
    if (ledger.items.some((i) => i.id === p.id) || isOpenFinding)
      return stale;
    const closed = ledger.closed.findLast((c) => c.id === p.id);
    if (closed?.item && isUndoable(closed))
      return { ...unchanged, ledger: reopenItem(ledger, p.id), reopenedId: p.id };
    const closedFinding = ledger.closedFindings.findLast((f) => f.id === p.id);
    if (closedFinding && isUndoable(closedFinding))
      return { ...unchanged, ledger: reopenFinding(ledger, p.id), reopenedId: p.id };
    return stale;
  }
  if (p.action === "show-explanation") {
    const replyId = last?.explanation?.replyId;
    if (!replyId)
      return stale;
    const effects = [{ kind: "scroll", requestId: replyId, name: "the explanation" }];
    const pressedAs = { action: actionId(p), text: pressText(p) };
    return { ledger, last: localLast(last, pressedAs, pendingResult(effects, ctx.now, ctx.localPressId)), effects };
  }
  const handOff = (text, by = null) => ({
    ledger,
    last: held(record("handoff"), text, by, ctx, last),
    effects: []
  });
  const finding = ledger.findings.find((f) => f.id === p.id);
  if (finding) {
    const askAbout = (action) => ({
      ledger,
      last: record("talk"),
      effects: [{ kind: "send", text: messages.finding(finding, action), by: null }]
    });
    switch (p.action) {
      case "address": {
        const sent = handOff(messages.finding(finding, "address"));
        const asker = ledger.items.find((i) => i.id === finding.askedAs);
        return asker ? {
          ...sent,
          ledger: closeItem(ledger, asker.id, { how: "update", outcome: fixSentOutcome(finding.id) }, ctx.now)
        } : sent;
      }
      case "issue":
        return handOff(messages.finding(finding, "issue"));
      case "explain":
      case "discuss":
        return askAbout(p.action);
      case "type": {
        const words = p.text.trim();
        return words ? handOff(messages.finding(finding, "typed", words)) : unchanged;
      }
      case "dismiss":
        return {
          ledger: closeFinding(ledger, p.id, { how: "dismissed", outcome: "dismissed" }, ctx.now),
          last: null,
          effects: []
        };
      default:
        return stale;
    }
  }
  const item = ledger.items.find((i) => i.id === p.id);
  if (!item) {
    const text = p.action === "type" ? replyToClosed(ledger, p, answerMessage) : null;
    if (p.action !== "type" || text === null)
      return stale;
    return p.text.trim() ? handOff(text) : unchanged;
  }
  const answered = (answer) => ({
    ledger: closeItem(ledger, item.id, { how: "answered", outcome: answer }, ctx.now),
    last: held(record("mark"), answerMessage(item, answer), { id: item.id, action: "answer" }, ctx, last),
    effects: []
  });
  switch (p.action) {
    case "answer":
      return item.options.includes(p.option) ? answered(p.option) : stale;
    case "type": {
      const words = p.text.trim();
      if (!words)
        return unchanged;
      return handOff(item.kind === "question" ? answerMessage(item, words) : messages.taskReply(item, words));
    }
    case "explain":
      return {
        ledger,
        last: record("talk"),
        effects: [{ kind: "send", text: messages.explain(item), by: { id: item.id, action: "explain" } }]
      };
    case "compare":
      return {
        ledger,
        last: record("talk"),
        effects: [{ kind: "send", text: messages.compare(item, ctx), by: { id: item.id, action: "compare" } }]
      };
    case "done":
      return { ledger: closeItem(ledger, item.id, { how: "done", outcome: "done" }, ctx.now), last: null, effects: [] };
    case "dismiss":
      return {
        ledger: closeItem(ledger, item.id, { how: "dismissed", outcome: "dismissed" }, ctx.now),
        last: null,
        effects: []
      };
    case "step": {
      const step = stepsOf(item, ctx.sessionPrs)[p.step];
      if (!step || step.label !== p.label)
        return stale;
      const effects = stepEffects(item, step);
      const send = effects.find((e) => e.kind === "send");
      if (send)
        return { ...handOff(send.text, send.by), effects: effects.filter((e) => e.kind !== "send") };
      return {
        ledger,
        last: localLast(last, { action: actionId(p), text: pressText(p) }, pendingResult(effects, ctx.now, ctx.localPressId)),
        effects
      };
    }
    case "previews": {
      const effects = previewEffects(item);
      if (effects.length === 0)
        return stale;
      const pending = pendingResult(effects, ctx.now, ctx.localPressId);
      return { ledger, last: localLast(last, { action: actionId(p), text: pressText(p) }, pending), effects };
    }
    default:
      return stale;
  }
}
function replyToClosed(ledger, p, answerMessage) {
  const words = p.text.trim();
  const closed = ledger.closed.findLast((c) => c.id === p.id)?.item;
  const record = ledger.closedFindings.findLast((f) => f.id === p.id);
  if (closed)
    return closed.kind === "question" ? answerMessage(closed, words) : messages.taskReply(closed, words);
  return record ? messages.finding(record, "typed", words) : null;
}

// ../core/domain/presses.ts
function isPrRowId(id) {
  return id.startsWith("pr:") || id.includes(" ");
}

// ../core/view/timing.ts
var SETTLED_MS = 5120;
var PRESS_GUARD_MS = 400;
var QUEUED_AFTER_MS = 1000;
var COMPARE_LIMIT_MS = 30 * 60000;
var PR_READ_WAIT_MS = 60000;
function timedChangeAt(lastActions, now) {
  const ends = Object.entries(lastActions).flatMap(([id, l]) => {
    if (l.action === "compare")
      return [l.at + COMPARE_LIMIT_MS];
    return l.kind === "handoff" && isPrRowId(id) && l.repliedAt !== undefined ? [l.repliedAt + PR_READ_WAIT_MS] : [];
  }).filter((at) => at > now);
  return ends.length > 0 ? Math.min(...ends) : null;
}
function queuedSentAt(last) {
  return last.delivery?.state === "queued" ? last.delivery.sentAt ?? last.at : last.at;
}
function isQueuedAt(last, now) {
  return last?.delivery?.state === "queued" && now - queuedSentAt(last) >= QUEUED_AFTER_MS;
}
function pendingDeliveryAt(last, now) {
  if (last?.delivery?.state === "held")
    return "held";
  if (last?.delivery?.state === "unconfirmed")
    return "unconfirmed";
  if (last?.delivery?.state !== "queued")
    return null;
  return isQueuedAt(last, now) ? "queued" : "sending";
}
var FOLD_QUIET_MS = 1000;
function withListInput(input, at) {
  const isSameRun = input !== null && at - input.last < FOLD_QUIET_MS;
  return isSameRun ? { since: input.since, last: Math.max(at, input.last) } : { since: at, last: at };
}
function isListInUseSince(input, at, now) {
  return input !== null && now - input.last < FOLD_QUIET_MS && input.since <= at;
}
function isUnseenAt(at, timesAway) {
  return timesAway?.some(({ from, to }) => at >= from && (to === null || at < to)) ?? false;
}
var NO_HOLDS = { replies: {}, discarded: {}, shownSince: null, listInput: null };
function isShownSince(at, shownSince) {
  return shownSince !== null && at >= shownSince;
}
function isSeenAt(at, { shownSince, timesAway }) {
  return isShownSince(at, shownSince) && !isUnseenAt(at, timesAway);
}
function foldDueAt(state, lastTypedMessageAt, settleWindowMs) {
  const windowEndsAt = state.at + settleWindowMs;
  const isTypedSince = lastTypedMessageAt !== null && lastTypedMessageAt > state.at;
  return isTypedSince && !state.canUndo ? Math.min(lastTypedMessageAt, windowEndsAt) : windowEndsAt;
}
function isPressOutSince(pressOutSince, at) {
  return pressOutSince !== null && pressOutSince <= at;
}
function earliestOf(times) {
  const known = times.filter((t) => t !== null);
  return known.length > 0 ? Math.min(...known) : null;
}
function isSendOnItsWay(delivery) {
  return delivery === "held" || delivery === "sending" || delivery === "queued";
}
function isSettledInPlace(state, { shownSince, timesAway, lastTypedMessageAt, listInput, now, settleWindowMs, undoShown, pressOutSince }, id) {
  const dueAt = foldDueAt(state, lastTypedMessageAt, settleWindowMs);
  const isUndoShown = id !== undefined && (undoShown ?? []).includes(id);
  const isWaitingOnItsMessage = isSendOnItsWay(state.delivery) && (state.sentAt ?? state.at) <= dueAt;
  const isWaiting = now < dueAt || isUndoShown || isPressOutSince(pressOutSince, dueAt) || isListInUseSince(listInput, dueAt, now);
  return isWaitingOnItsMessage || isSeenAt(state.at, { shownSince, timesAway }) && isWaiting;
}
function nextFoldAt(settled, {
  lastTypedMessageAt,
  listInput,
  now,
  settleWindowMs
}) {
  const times = settled.flatMap((state) => {
    const dueAt = foldDueAt(state, lastTypedMessageAt, settleWindowMs);
    if (dueAt > now)
      return [dueAt];
    const quietAt = listInput === null ? null : listInput.last + FOLD_QUIET_MS;
    const isQuietLater = quietAt !== null && quietAt > now;
    return !isSendOnItsWay(state.delivery) && isQuietLater ? [quietAt] : [];
  });
  return times.length > 0 ? Math.min(...times) : null;
}
function isDrawnInPlace({ state }, shownSince, timesAway) {
  return state.is !== "settled" || isSendOnItsWay(state.delivery) || isSeenAt(state.at, { shownSince, timesAway });
}
function keptDiscards(discarded, shownSince) {
  return Object.fromEntries(Object.entries(discarded).filter(([, at]) => isShownSince(at, shownSince)));
}
var hasWords = (d) => d.text.trim() !== "";
function draftedRows(drafts) {
  return Object.keys(drafts).filter((id) => drafts[id] !== undefined && hasWords(drafts[id]));
}
function heldReplies(typing, drafts) {
  return Object.fromEntries(Object.entries(drafts).flatMap(([id, d]) => id === typing || hasWords(d) ? [[id, d.since]] : []));
}
function isUndoLeft(at, now, settleWindowMs) {
  return now - at < settleWindowMs;
}
function canUndoClose(closed, at, now, settleWindowMs) {
  return isUndoable(closed) && isUndoLeft(at, now, settleWindowMs);
}
var RUNNING_FRAME_MS = 300;
var RUNNING_PULSE_MS = RUNNING_FRAMES.length * RUNNING_FRAME_MS;
function hasRunningMark(page) {
  return everyStatusRow(page).some((r) => (r.kind === "subject" || r.kind === "child") && r.isRunning);
}

// ../core/view/rows.ts
var OPTIONS_FOLD_AT = 5;
var DOT = " · ";
var NEEDS_YOU_GROUPS = [
  { kind: "question", title: "Questions", list: "questions" },
  { kind: "task", title: "Tasks", list: "tasks" }
];
function closedRowState(closed, at, now, settleWindowMs, delivery, isPressedAnswer = false) {
  const canUndoAnswer = isPressedAnswer && delivery === "held" && isUndoLeft(at, now, settleWindowMs);
  return {
    is: "settled",
    label: outcomeLabel(closed),
    at,
    canUndo: canUndoAnswer || canUndoClose(closed, at, now, settleWindowMs),
    offersUndo: isPressedAnswer || offersUndo(closed),
    undoLabel: isPressedAnswer ? ROW_COPY.cancel : ROW_COPY.undo,
    closedAs: closedState(closed),
    delivery
  };
}
var isTerminalLike = (look) => look === "terminal" || look === "omp";
var ROW_COPY = {
  retry: "Try again",
  goToSession: "Go to session",
  send: "Send",
  cancel: "Cancel",
  newLine: "new line",
  discard: "Discard",
  draftKept: "Your draft is kept",
  clickField: "Click the field to type",
  relevantFile: "Relevant file: ",
  allOptions: (count) => `All ${count} options`,
  undo: "Undo"
};
var STOPPED_REASON = "you stopped this session. It takes inbox messages again after you write to it.";
function sessionKeyOf(reason, outside) {
  return outside && reason === STOPPED_REASON ? { label: ROW_COPY.goToSession, emphasis: "normal" } : null;
}
function isRetryRefused(reason, outside) {
  return outside?.isSendHeld === true && reason === STOPPED_REASON;
}
function resumeLabel(isSending) {
  return isSending ? "Resuming…" : "Resume";
}
function answerDescriptionOf(ask, option) {
  const { optionDescriptions: descriptions } = ask;
  const description = descriptions && Object.hasOwn(descriptions, option) ? descriptions[option] ?? null : null;
  const reason = ask.rec === option && ask.recReason ? ask.recReason : null;
  return description === null && reason === null ? null : { option, description, reason };
}
function optionDescriptionsOf(item, actions) {
  return actions.flatMap((a) => {
    if (item === null || a.press.action !== "answer")
      return [];
    const described = answerDescriptionOf(item, a.press.option);
    return described ? [{ ...described, isFolded: a.isFolded }] : [];
  });
}
function optionBody(o) {
  if (o.description === null)
    return null;
  if (o.reason === null)
    return o.description;
  return `${o.description}${/[.!?]$/.test(o.description) ? "" : "."} ${recommendedLine(o.reason)}`;
}
function optionReasonLine(o) {
  return o.description === null && o.reason !== null ? recommendedLine(o.reason) : null;
}
var recommendedLine = (reason) => `Recommended: ${reason}`;
function optionNote(o) {
  return o ? optionBody(o) ?? optionReasonLine(o) : null;
}
function rowHandle(row) {
  return row.number === null ? "•" : `${row.number})`;
}
function rowTitle(row, look) {
  return isTerminalLike(look) && row.number !== null ? `${rowHandle(row)} ${row.title}` : row.title;
}
function replyHint(row, agent) {
  return row.replyKind === "answer" ? "Your answer" : `Your reply to ${agent}`;
}
function actionLabel(action, fits) {
  if (!action.isPrimary || action.isOut === true)
    return action.label;
  const marked = `${action.label} (recommended)`;
  return fits && !fits(marked) ? action.label : marked;
}
function fieldExit(row) {
  return row.state.is === "held" ? "discard" : "cancel";
}
function isWaitingRow(row) {
  return row.state.is === "open";
}
function waitingCount(rows) {
  return rows.filter((r) => r !== undefined && isWaitingRow(r) && r.type !== "dialog").length;
}
function isHandedOffDone(row) {
  const f = row.feedback;
  return row.state.is === "handedOff" && (f?.is === "done" || f?.is === "local" && f.result.state === "done");
}
var RUNNING_RESULT = { text: RUNNING_MARK, isRunning: true };
var QUEUED_RESULT = { text: SUBJECT_MARKS.queued.mark, isRunning: false };
function rowResultMark(row) {
  if (row.state.is === "settled")
    return settledMark(row.state);
  const f = row.feedback;
  if (row.state.is === "open" && f?.is === "working")
    return RUNNING_RESULT;
  if (row.state.is !== "handedOff" || !f)
    return null;
  if (f.is === "sending")
    return RUNNING_RESULT;
  if (f.is === "queued")
    return QUEUED_RESULT;
  return { text: isHandedOffDone(row) ? SUBJECT_MARKS.done.mark : "", isRunning: false };
}
function openMark(row) {
  const waitsMark = row.type === "task" ? TASK_MARK : row.type === "dialog" ? WAITS_ON_YOU_MARK : QUESTION_MARK;
  const m = row.finding ? FINDING_GROUPS[row.finding.kind] : waitsMark;
  return { text: m.mark, isRunning: false, tone: m.tone };
}
function rowMark(row) {
  return rowResultMark(row) ?? (row.state.is === "open" ? openMark(row) : null);
}
function allRows(v) {
  return [...v.needsYou.questions, ...v.needsYou.tasks, ...v.findings.rows];
}
function shortAgo(ms) {
  const age = ago(ms);
  return age === "just now" ? "now" : age.replace(/ ago$/, "");
}
function sendStepOf(delivery) {
  if (delivery === "held")
    return "sending";
  return delivery === "queued" || delivery === "unconfirmed" || delivery === "sending" ? delivery : "arrived";
}
function replyLine(words) {
  return words.replace(/\s+/g, " ").trim();
}
function deliveryLabel(step, label, reply) {
  if (reply !== undefined) {
    const words = replyLine(reply);
    switch (step) {
      case "sending":
        return `Sending reply: ${words}`;
      case "queued":
        return `Queued reply: ${words}`;
      case "unconfirmed":
        return `Reply not confirmed: ${words}`;
      case "arrived":
        return `Replied: ${words}`;
    }
  }
  switch (step) {
    case "sending":
      return `Sending: ${label}`;
    case "queued":
      return `Queued: ${label}`;
    case "unconfirmed":
      return `Not confirmed: ${label}`;
    default:
      return label;
  }
}
function settledMark({ closedAs, delivery }) {
  if (sendStepOf(delivery) === "sending")
    return RUNNING_RESULT;
  if (delivery === "queued")
    return QUEUED_RESULT;
  return { text: delivery === null ? CLOSED_MARKS[closedAs] : "", isRunning: false };
}
function closedMarkTone(state) {
  return state.closedAs === "handled" ? "done" : "muted";
}
function settledLabel(label, delivery, reply) {
  return deliveryLabel(sendStepOf(delivery), label, reply);
}
var MAX_OUTCOME_CHARS = 120;
function shortOutcome(outcome) {
  return cutLine(outcome, (t) => t.length <= MAX_OUTCOME_CHARS);
}
function outcomeLabel(c) {
  const isReplaced = c.askedAs !== undefined && c.how !== "dismissed";
  return isReplaced ? "Now a question in Asks" : capitalized(shortOutcome(c.outcome));
}

// ../core/domain/pr-checks.ts
function failingChecks(pr) {
  return pr.checks.filter((c) => c.bucket === "fail");
}
function cancelledChecks(pr) {
  return pr.checks.filter((c) => c.bucket === "cancelled");
}
var ACTIONS_RUN_URL = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/actions\/runs\/(\d+)/;
var GITLAB_JOB_URL = /^https:\/\/([\w.-]+(?::\d+)?\/(?:[\w.-]+\/)+[\w.-]+)\/-\/jobs\/\d+/;
function runOf(c) {
  const job = c.run ? GITLAB_JOB_URL.exec(c.url ?? "") : null;
  if (job?.[1] && c.run)
    return { repo: job[1], run: c.run };
  const m = ACTIONS_RUN_URL.exec(c.url ?? "");
  return m?.[1] && m[2] ? { repo: m[1], run: m[2] } : null;
}
function isSameRun(a, b) {
  return b !== null && a.repo === b.repo && a.run === b.run;
}
function failedSibling(pr, c) {
  const run = c.bucket === "cancelled" ? runOf(c) : null;
  return run ? pr.checks.find((f) => f.bucket === "fail" && isSameRun(run, runOf(f))) ?? null : null;
}
function listedChecks(pr) {
  return [...failingChecks(pr), ...cancelledChecks(pr)];
}
function blockingChecks(pr) {
  return listedChecks(pr).filter((c) => !failedSibling(pr, c));
}

// ../core/domain/prs.ts
function checkKey(c) {
  return drawableText(c.workflow ? `${c.workflow} / ${c.name}` : c.name);
}
function isKeptPr(pr, isMade = false) {
  return (pr.isYours !== false || isMade) && pr.wasSeenOpen;
}
function waitingThreads(pr) {
  return pr.threads.filter((t) => t.isWaiting);
}
function threadsOnYou(pr, isSent) {
  return waitingThreads(pr).filter((t) => !t.isLinesChanged && !isSent(pr, t));
}
function prNeedsYou(pr, isSent) {
  return pr.state === "OPEN" && (pr.mergeable === "CONFLICTING" || blockingChecks(pr).length > 0 || threadsOnYou(pr, isSent).length > 0);
}
function checkCounts(pr) {
  const counts = { pass: 0, fail: 0, cancelled: 0, pending: 0, skip: 0 };
  for (const c of pr.checks)
    counts[c.bucket] += 1;
  return counts;
}
function threadsWaiting(count) {
  return `${count} ${count === 1 ? "thread" : "threads"} waiting on you`;
}
function readiness(pr, isSent = () => false, agent = "Claude") {
  const result = (status, head, reasonList = [], joint = ": ") => {
    const reasons = reasonList.join(", ");
    const unlisted = status === "ready" ? [] : reasonList.filter((r) => !listed.includes(r));
    const [first] = status === "ready" ? [] : reasonList;
    const summary = first === undefined ? head : `${head}${joint}${first}`;
    return { status, text: reasons ? `${head}${joint}${reasons}` : head, head, summary, unlisted };
  };
  const listed = [];
  if (pr.state === "MERGED")
    return result("merged", "Merged");
  if (pr.state !== "OPEN")
    return result("closed", "Closed");
  const { pass: passing, fail: failing, pending } = checkCounts(pr);
  const cancelled = blockingChecks(pr).length - failing;
  const waiting = waitingThreads(pr);
  const open = threadsOnYou(pr, isSent).length;
  const sent = waiting.filter((t) => isSent(pr, t)).length;
  const changed = waiting.filter((t) => t.isLinesChanged && !isSent(pr, t)).length;
  const isPresent = (b) => b !== null;
  const row = (r) => r === null ? r : (listed.push(r), r);
  const blocker = pr.mergeBlocker;
  const checksAndConflicts = [
    pr.mergeable === "CONFLICTING" ? `conflicts with ${pr.base}` : null,
    row(failing > 0 ? plural(failing, "failing check", "failing checks") : null),
    row(cancelled > 0 ? plural(cancelled, "cancelled check", "cancelled checks") : null),
    blocker?.isOnPerson ? blocker.text : null
  ];
  const threadsOnPerson = row(open > 0 ? threadsWaiting(open) : null);
  const isChangesRequested = pr.reviewDecision === "CHANGES_REQUESTED";
  const isAnythingOnPerson = [...checksAndConflicts, threadsOnPerson].some(isPresent);
  const changes = isChangesRequested ? "changes requested" : null;
  const onYou = isAnythingOnPerson ? [...checksAndConflicts, changes, threadsOnPerson].filter(isPresent) : [];
  const onOthers = [
    row(sent > 0 ? `${plural(sent, "thread", "threads")} sent to ${agent}` : null),
    row(changed > 0 ? `${plural(changed, "thread", "threads")} on changed lines` : null),
    pr.reviewDecision === "REVIEW_REQUIRED" ? "needs approval" : null,
    pending > 0 ? `${pending} ${pending === 1 ? "check" : "checks"} running` : null,
    pr.mergeable === "UNKNOWN" ? `${forgeName(forgeOfRef(pr.ref))} is still checking for conflicts` : null,
    blocker && !blocker.isOnPerson ? blocker.text : null
  ].filter(isPresent);
  if (pr.isDraft)
    return result("draft", "Draft", [...isAnythingOnPerson ? onYou : [changes].filter(isPresent), ...onOthers]);
  if (onYou.length > 0)
    return result("blocked", "Blocked", onYou);
  if (isChangesRequested)
    return result("waiting", "Waiting on the reviewer", ["changes requested", ...onOthers]);
  if (onOthers.length > 0)
    return result("waiting", "Waiting", onOthers);
  const isApproved = pr.reviewDecision === "APPROVED";
  return result("ready", "Ready to merge", [...isApproved ? ["approved"] : [], passing > 0 ? "checks pass" : "no checks ran", "no threads waiting on you"], isApproved ? ": " : ", ");
}
var STATUS_ORDER = { blocked: 0, ready: 1, draft: 2, waiting: 3, merged: 4, closed: 5 };
function rankOf(pr, ranked) {
  const at = ranked.indexOf(pr.ref);
  return at === -1 || pr.state !== "OPEN" ? null : at;
}
function inPrOrder(prs, ranked = []) {
  const place = (pr) => rankOf(pr, ranked) ?? Infinity;
  const status = new Map(prs.map((pr) => [pr, STATUS_ORDER[readiness(pr).status]]));
  const byPlace = (a, b) => {
    const [x, y] = [place(a), place(b)];
    return x === y ? 0 : x < y ? -1 : 1;
  };
  return [...prs].sort((a, b) => byPlace(a, b) || status.get(a) - status.get(b) || b.number - a.number || a.ref.localeCompare(b.ref));
}
var HTML_TAG = /<\/?(?:a|b|br|code|details|div|em|h[1-6]|hr|i|img|kbd|li|ol|p|pre|span|strong|sub|summary|sup|table|tbody|td|th|thead|tr|ul)\b[^>]*>/g;
function readableComment(body) {
  return body.replace(/<!--[\s\S]*?-->/g, "").replace(HTML_TAG, "").replace(/^[^\S\n]*Useful\?[^\S\n]+React[^\S\n]+with[^\S\n]+👍[^\S\n]*\/[^\S\n]*👎\.?[^\S\n]*$/gmu, "").replace(/!\[([^\]]*)\]\([^)]*\)/g, (_, alt) => alt.replace(/\s*badge$/i, "")).trim();
}
function commentLine(body) {
  return readableComment(body).replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/^\s*(?:#{1,6}|>)\s*/gm, "").replace(/\*\*|__|`/g, "").replace(/\s+/g, " ");
}
var THREAD_TITLE_CHARS = 120;
function commentParts(body) {
  const text = readableComment(body);
  const [first = "", ...more] = text.split(`
`);
  const head = commentLine(first).trim();
  return { head, rest: head.length > THREAD_TITLE_CHARS ? text : more.join(`
`).trim() };
}
function threadWhere(t, path = t.path) {
  return `${path}${t.line ? `:${t.line}` : ""}`;
}
function took(ms) {
  const secs = Math.max(0, Math.round(ms / 1000));
  return secs < 60 ? `${secs}s` : `${Math.floor(secs / 60)}m ${secs % 60}s`;
}

// ../core/domain/gh.ts
var GH_TIMEOUT_MS = 20000;
var DEFAULT_GLAB_HOSTS = { hosts: new Set(["gitlab.com"]), ssh: new Map };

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
var STATUSES_ON_PERSON = new Set([
  "DISCUSSIONS_NOT_RESOLVED",
  "NEED_REBASE",
  "JIRA_ASSOCIATION",
  "SECURITY_POLICIES_VIOLATIONS",
  "TITLE_NOT_MATCHING",
  "COMMITS_STATUS",
  "CI_MUST_PASS"
]);

// ../core/domain/pr-fetch.ts
var MAX_PRS = 12;
var PR_SHARED_MS = 120000;
var PRS_REFRESH_MS = 120000;
var PR_POLL_MS = 15000;
var CLOSED_PR_REFRESH_MS = 60 * 60000;
var LIMIT_RETRY_MS = 5 * 60000;
function tabPrs(links) {
  const order = links.prOrder;
  const ranked = (order?.refs ?? []).filter((ref) => !links.prs.includes(ref) && !order?.dismissed.includes(ref));
  return [...links.prs, ...ranked];
}
function sessionPrs(s) {
  const { branchRef, views } = s.prViews;
  const linked = tabPrs(s.ledger);
  const refs = branchRef ? [...linked, branchRef] : linked;
  return {
    tracked: refs.map((ref) => ({ ref, url: views[ref]?.url ?? null })),
    repo: branchRef ? parseRef(branchRef).repo : s.place?.repo ?? null
  };
}
function isLeftOut(prState, ref, made = []) {
  const view = prState.views[ref];
  return view !== undefined && !isKeptPr(view, made.includes(ref));
}
function splitLinked(prState, links) {
  const ranked = new Set(links.prOrder?.refs ?? []);
  const shown = tabPrs(links).filter((ref) => !isLeftOut(prState, ref, links.madePrs));
  if (shown.length <= MAX_PRS)
    return { tracked: shown, older: [] };
  const unranked = shown.filter((ref) => !ranked.has(ref));
  const older = unranked.slice(0, Math.max(0, unranked.length - MAX_PRS));
  const olderRefs = new Set(older);
  return { tracked: shown.filter((ref) => !olderRefs.has(ref)), older };
}
function olderPrsText(prState, links) {
  const { older } = splitLinked(prState, links);
  if (older.length === 0)
    return null;
  const numbers = older.map((ref) => prNumberText(ref)).reverse();
  return `${older.length} older ${older.length === 1 ? "PR" : "PRs"} not shown: ${numbers.join(", ")}`;
}
function fetchFailureWords(f) {
  const forge = forgeName(f.forge ?? "github");
  switch (f.kind) {
    case "limit":
      return f.resetsAt === null ? `${forge}'s limit is used up` : `${forge}'s limit resets at ${clockTime(f.resetsAt)}`;
    case "unreachable":
      return `could not reach ${forge}`;
    case "timed-out":
      return timedOutText(f.forge ?? "github");
    case "error":
      return f.text;
  }
}
function timedOutText(forge) {
  return `${cliName(forge)} did not answer within ${GH_TIMEOUT_MS / 1000} seconds`;
}
var GH_TIMED_OUT_TEXT = timedOutText("github");

// ../core/domain/last-actions.ts
function isAwaitingReply(last, turns) {
  const pressed = last?.delivery?.state !== "failed" ? last?.turnsStarted : undefined;
  return pressed !== undefined && pressed <= turns.turnsStarted && turns.turnsApplied <= pressed;
}
function isHandedOff(last, turns) {
  return last?.kind === "handoff" && isAwaitingReply(last, turns);
}
function isUnconfirmedSendRunning(last, sent) {
  const { delivery } = last;
  return delivery?.state === "unconfirmed" && sent.some((x) => x.deliveryId === delivery.id && x.phase === "attempting");
}
function isFoldingPress(id, last) {
  return !id.startsWith("pr:") && last?.kind === "handoff" && last.action !== "address";
}
function isFixSent(last, sent) {
  if (last?.action !== "address" || last.isKept || last.delivery?.state === "failed")
    return false;
  return last.delivery?.state !== "unconfirmed" || isUnconfirmedSendRunning(last, sent);
}
var HANDOFF_IDS = /^(address|type|step-\d+|thread-address|pr-conflicts|pr-address-all)$/;
var PR_RENAMES = [
  [/^address-all-/, "pr-address-all"],
  [/^resolve-/, "pr-conflicts"]
];
var THREAD_RENAMES = [
  [/^address-/, "thread-address"],
  [/^draft-/, "thread-draft"],
  [/^discuss-/, "thread-discuss"]
];
var ROW_RENAMES = [
  [/^explain(-|$)/, "explain"],
  [/^(help-.+-|step-)\d+$/, (old) => `step-${old.split("-").pop()}`],
  [/^typed$/, "type"],
  [/^address(-|$)/, "address"],
  [/^discuss(-|$)/, "discuss"]
];
function upgradedLastAction(key, old) {
  const renames = key.startsWith("pr:") ? PR_RENAMES : key.includes(" thread ") ? THREAD_RENAMES : ROW_RENAMES;
  const found = renames.find(([pattern]) => pattern.test(old.action));
  const action = found ? typeof found[1] === "function" ? found[1](old.action) : found[1] : null;
  if (action === null)
    return null;
  const { isHandoff, ...kept } = old;
  const isHandedOff = isHandoff ?? HANDOFF_IDS.test(action);
  return {
    ...kept,
    kind: isHandedOff ? "handoff" : "talk",
    action,
    text: /^Sent to (Claude|Codex) to /.test(old.text) ? "Address" : old.text.replace(/ sent$/, "")
  };
}
function upgradeLastActions(saved) {
  return Object.fromEntries(Object.entries(saved).flatMap(([key, entry]) => {
    const {
      tab: _tab,
      title: _title,
      index: _index,
      ...last
    } = entry;
    if ("kind" in last && last.kind)
      return [[key, last]];
    const upgraded = upgradedLastAction(key, last);
    return upgraded ? [[key, upgraded]] : [];
  }));
}

// ../core/view/pr-rows.ts
function prThreadId(pr, t) {
  return threadRowId(pr.ref, t.id);
}
function prCheckId(pr, check) {
  return checkRowId(pr.ref, checkKey(check));
}
function threadRowId(ref, thread) {
  return `${ref} thread ${thread}`;
}
function checkRowId(ref, check) {
  return `${ref} check ${check}`;
}
function prMarkId(ref) {
  return `pr:${ref}`;
}
function isBlockPressShown(pr, lastActions) {
  const result = lastActions[prMarkId(pr.ref)]?.result;
  if (result?.action !== "check-rerun")
    return true;
  const isSamePress = (r) => r !== undefined && (r.pressId !== undefined ? r.pressId === result.pressId : r.at === result.at);
  return !blockingChecks(pr).some((c) => isSamePress(lastActions[prCheckId(pr, c)]?.result));
}
var GH_MISSING_TEXT = "The inbox could not find gh. It needs gh to read your PRs.";
var GH_SIGNED_OUT_TEXT = "gh is not signed in to GitHub. Run gh auth login so the inbox can read your PRs.";
var GLAB_MISSING_TEXT = "The inbox could not find glab. It needs glab to read your merge requests.";
var GLAB_SIGNED_OUT_TEXT = "glab is not signed in to GitLab. Run glab auth login so the inbox can read your merge requests.";
var UNAVAILABLE_NOTICES = {
  "gh-missing": { kind: "gh-missing", text: GH_MISSING_TEXT },
  "glab-missing": { kind: "gh-missing", text: GLAB_MISSING_TEXT },
  "gh-signed-out": { kind: "gh-signed-out", text: GH_SIGNED_OUT_TEXT },
  "glab-signed-out": { kind: "gh-signed-out", text: GLAB_SIGNED_OUT_TEXT }
};
function fetchFailureNotice(f) {
  const forge = f.forge ?? "github";
  switch (f.kind) {
    case "limit":
      return f.resetsAt === null ? `${forgeName(forge)}'s limit is used up. The PRs refresh once it resets.` : `${forgeName(forge)}'s limit is used up. The PRs refresh after it resets at ${clockTime(f.resetsAt)}.`;
    case "unreachable":
      return `Could not reach ${forgeName(forge)}. The PRs show as last read.`;
    case "timed-out":
      return `${timedOutText(forge)}. The PRs show as last read.`;
    case "error":
      return `Could not read the PRs: ${f.text}. They show as last read.`;
  }
}
function ghNoticeOf(gh) {
  if (gh.is === "unavailable")
    return UNAVAILABLE_NOTICES[gh.why];
  if (gh.is !== "stale")
    return null;
  const { failure } = gh.why;
  return { kind: failure.kind === "limit" ? "gh-limited" : "gh-failed", text: fetchFailureNotice(failure) };
}
function prSyncOf(sync, ref) {
  return sync.prs[ref] ?? { is: "unavailable", why: "dropped" };
}
function shownReadiness(pr, sync, isSent, agent) {
  const shown = readiness(pr, isSent, agent);
  return shown.status === "ready" && sync.is !== "fresh" ? null : shown;
}
var prSummary = (pr, sync, isSent) => shownReadiness(pr, sync, isSent, "the agent")?.summary ?? null;
function prRefreshFailedText(error) {
  return `Last refresh failed: ${error}`;
}
var RANK_AGAIN_ID = "pr:order";
var PR_REFRESH_ID = "pr:refresh";
var CLEAR_FINISHED_ID = "pr:finished";
var PR_GROUP_TITLES = { threads: "Review threads", checks: "Failing checks", cancelled: "Cancelled checks" };
function prBlockRows(pr, isSettled, rowOf) {
  const threads = isSettled ? [] : waitingThreads(pr).map(rowOf.thread);
  const checks = isSettled ? [] : failingChecks(pr).map(rowOf.check);
  const cancelled = isSettled ? [] : cancelledChecks(pr).map(rowOf.check);
  return { threads, checks, cancelled, rows: [...threads, ...checks, ...cancelled] };
}
function threadRowText(pr, t, lastActions, now) {
  const isSent = threadSentIn(lastActions)(pr, t);
  const isChanged = !isSent && t.isLinesChanged;
  return {
    mark: threadMark(isSent, lastActions[prThreadId(pr, t)], now),
    fold: isSent || isChanged ? t.isLinesChanged ? { note: `Lines changed since this comment${DOT}still open on ${forgeName(forgeOfRef(pr.ref))}` } : {} : null,
    title: clipLabel(commentParts(t.body).head, THREAD_TITLE_CHARS),
    meta: [
      threadWhere(t, baseName(t.path)),
      isChanged ? "Lines changed" : "",
      t.reply ? `@${t.reply.author}: ${commentLine(t.reply.body)}` : `@${t.author}`
    ].filter(Boolean).join(DOT)
  };
}
function threadMark(isSent, last, now) {
  if (!isSent)
    return { ...PR_MARKS.waiting, isDone: false, isRunning: false };
  switch (pendingDeliveryAt(last, now)) {
    case "held":
    case "sending":
      return { text: RUNNING_MARK, tone: null, isDone: false, isRunning: true };
    case "queued":
      return { ...PR_MARKS.queued, isDone: false, isRunning: false };
    case "unconfirmed":
      return { text: "", tone: null, isDone: false, isRunning: false };
    case null:
      return { ...PR_MARKS.sent, isDone: true, isRunning: false };
  }
}
function checkRowText(pr, c, actions) {
  const sibling = failedSibling(pr, c);
  const isFixOut = actions.some((a) => a.press.action === "check-fix" && a.isOut);
  return {
    mark: { ...c.bucket === "cancelled" ? PR_MARKS.cancelled : PR_MARKS.failing, isDone: false, isRunning: false },
    lead: c.workflow || null,
    title: c.name,
    meta: checkRunText(c),
    fold: sibling ? { note: `Stopped when ${checkKey(sibling)} failed. Fixing that one runs this again.` } : isFixOut ? {} : null
  };
}
var PR_QUOTE_CHARS = 1200;
function splitFollowUps(actions) {
  return { keys: actions.filter((a) => !a.isFollowUp), more: actions.filter((a) => a.isFollowUp) };
}
function checkRunText(c) {
  const ended = c.bucket === "cancelled" ? "Cancelled" : "Failed";
  return c.startedAt !== undefined && c.finishedAt !== undefined ? `${ended} after ${took(c.finishedAt - c.startedAt)}` : ended;
}
function threadSentIn(lastActions) {
  return (pr, t) => {
    const last = lastActions[prThreadId(pr, t)];
    return last?.kind === "handoff" && last.delivery?.state !== "failed" && last.at > ((t.reply ?? t).at ?? 0);
  };
}
function isPrTabRunning(prs, lastActions, now) {
  return prs.some((pr) => waitingThreads(pr).some((t) => threadRowText(pr, t, lastActions, now).mark.isRunning));
}
function prRowWaits(prs, lastActions, collapsed = []) {
  const isSent = threadSentIn(lastActions);
  const isCollapsed = (id) => collapsed.includes(id);
  return prs.flatMap((pr) => [
    ...waitingThreads(pr).map((t) => {
      const id = prThreadId(pr, t);
      return { id, isWaiting: !isSent(pr, t), isCollapsed: isCollapsed(id) };
    }),
    ...listedChecks(pr).map((c) => {
      const id = prCheckId(pr, c);
      const last = lastActions[id];
      const isFixWaiting = !isFoldingPress(id, last) || last?.delivery?.state === "failed";
      return {
        id,
        isWaiting: failedSibling(pr, c) === null && isFixWaiting,
        isCollapsed: isCollapsed(id)
      };
    })
  ]);
}
var PR_TONES = {
  ready: "success",
  blocked: "needsYou",
  waiting: null,
  draft: null,
  merged: "findings",
  closed: "error"
};

// ../core/domain/ask-subject.ts
var EMPTY_WORDS = new Set(`a about above after again ahead all already also an and any anything are as at back be been before being below both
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
code problem stuff part green current new old latest previous mentioned proposed suggested remaining pending`.split(/\s+/));

// ../core/domain/conversation.ts
var FENCE = "```";
var CUT_END = `
${CUT.replace(/[[\]]/g, "\\$&")}
(?:${FENCE}
)?(?=
|$)`;
var AGENT_MESSAGE = new RegExp(`<hc(?: [^>]*)?(?:>|$)[^]*?(</hc>|${CUT_END}|$)`, "g");

// ../core/domain/reply-parse.ts
function readKind(kind) {
  return kind === "task" || kind === "do" ? "task" : "question";
}

// ../core/domain/ledger-update-checks.ts
var BARE_ANSWER_WORDS = new Set(`yes yeah yep sure okay fine good great sounds agree agreed approve approved lgtm let lets ahead proceed continue
not yet now later nope never mind skip both neither either none recommended recommendation option first second third
last one two three done did finished completed ran please thanks thank keep leave that this them those go
user person they said says answered chose picked wants asked confirmed`.split(/\s+/).map(stem));

// ../core/view/press-reducer.ts
var STALE_TEXT = "This changed before your press. Nothing was sent.";
function noteText() {
  return STALE_TEXT;
}
function isPressConfirmed(outcome) {
  return outcome.error === null && outcome.note === null && !outcome.isUnconfirmed;
}
function applyPress(ledger, last, p, ctx) {
  const r = pressed(ledger, last, p, ctx);
  return "stale" in r || !r.last ? r : { ...r, last: withQueued(r.last, r.effects) };
}
function withQueued(last, effects) {
  const send = effects.find((e) => e.kind === "send");
  return send ? { ...last, delivery: { state: "queued", message: send.text } } : last;
}
var PERSONS_CLOSES = new Set(["answered", "done", "dismissed"]);

// ../core/view/feedback.ts
function markedFeedbackText(f, isMarkDone, look) {
  return f.is === "done" && isMarkDone ? f.label : feedbackText(f, look);
}
function rowFeedbackText(row, look) {
  const f = row.feedback;
  if (!f)
    return null;
  const there = row.otherMachine?.name ?? null;
  if (!isHandedOffDone(row))
    return feedbackText(f, look, there);
  return f.is === "done" ? f.label : f.is === "local" ? localText(f.result, look, there) : feedbackText(f, look, there);
}
function pressUnderWaySince(f) {
  if (f?.is === "sending")
    return f.sentAt;
  if (f?.is === "working")
    return f.at;
  if (f?.is !== "local")
    return null;
  return f.talkOutSince ?? (f.result.state === "pending" ? f.result.at : null);
}
function prTabHoldSince(f) {
  return f?.is === "working" && f.isHandoff === true ? null : pressUnderWaySince(f);
}
function feedbackOf(id, last, note, turns, now, reportedAt) {
  const result = last?.result;
  if (note && now - note.at < SETTLED_MS && note.at >= Math.max(last?.at ?? 0, result?.at ?? 0))
    return { is: "note", note: note.note, at: note.at };
  if (result && (result.state !== "done" || now - result.at < SETTLED_MS)) {
    const under = last.kind === "talk" ? feedbackOf(id, { ...last, result: undefined }, undefined, turns, now, reportedAt) : null;
    const isTalkOut = under?.is === "working" || under?.is === "sending" || under?.is === "queued";
    const talkOutSince = isTalkOut ? under.is === "sending" ? under.sentAt : under.at : undefined;
    return { is: "local", result, ...talkOutSince === undefined ? {} : { talkOutSince } };
  }
  if (!last || last.kind === "local")
    return null;
  const delivery = last.delivery;
  const pending = pendingDeliveryAt(last, now);
  if (pending === "queued" || pending === "unconfirmed")
    return { is: pending, label: deliveryLabel(pending, last.text, last.reply), at: last.at };
  if (delivery?.state === "failed")
    return { is: "notSent", reason: delivery.reason, retry: retryOf(id, last) };
  const isAwaiting = isAwaitingReply(last, turns);
  const isUnreported = last.action === "compare" && !(reportedAt !== undefined && reportedAt >= last.at);
  const isPastLimit = now - last.at >= COMPARE_LIMIT_MS;
  const working = WORKING_LABELS[last.action];
  const isHandoffWorking = last.kind === "handoff" && isPrRowId(id) && last.repliedAt === undefined;
  const isWorking = last.kind === "talk" || isHandoffWorking;
  if (isWorking && working && (isAwaiting || isUnreported && !isPastLimit))
    return {
      is: "working",
      label: working,
      at: last.at,
      ...last.kind === "handoff" ? { isHandoff: true } : {}
    };
  if (pending === "sending")
    return {
      is: "sending",
      label: deliveryLabel("sending", last.text, last.reply),
      at: last.at,
      sentAt: queuedSentAt(last)
    };
  if (isUnreported)
    return { is: "noComparison", at: last.at };
  if (!isAwaiting && !isPrRowId(id) && isFoldingPress(id, last))
    return { is: "stillOpen", at: last.at };
  const isHandedStep = last.kind === "handoff" && last.action.startsWith("step-");
  return {
    is: "done",
    label: deliveryLabel("arrived", doneLabel(last), last.reply),
    at: last.at,
    ...isHandedStep ? { isHandedStep: true } : {},
    ...STILL_WAITING_AFTER.has(last.action) ? { isStillWaiting: true } : {}
  };
}
function feedbackIn(id, state, last, note, turns, now, reportedAt) {
  if (state.is === "settled")
    return null;
  const f = feedbackOf(id, last, note, turns, now, reportedAt);
  if (state.is !== "held")
    return f;
  const isFailedReply = f?.is === "notSent" && last?.action === "type" && last.at >= state.at;
  return f?.is === "note" || isFailedReply ? f : { is: "closed", label: state.label, at: state.at };
}
function pressFeedbackIn(id, state, last, turns, now, reportedAt) {
  return feedbackIn(id, state, last, undefined, turns, now, reportedAt);
}
var fixLabel = (f) => f.kind === "opportunity" ? "Do it" : "Fix";
var WORKING_LABELS = {
  explain: "Explaining…",
  compare: "Comparing…",
  discuss: "Discussing…",
  "thread-discuss": "Discussing…",
  "thread-draft": "Drafting a reply…",
  "pr-rank-again": "Ranking…",
  "pr-conflicts": "Resolving conflicts…",
  "pr-address-all": "Addressing…",
  "pr-merge": "Merging…",
  "thread-address": "Addressing…",
  "check-fix": "Fixing…"
};
var DONE_LABELS = {
  address: () => "Handed off",
  issue: () => "Asked to file",
  discuss: () => "Discussed",
  explain: () => "Explained",
  compare: () => "Compared",
  dismiss: () => "Dismissed",
  type: () => "Replied",
  "thread-address": () => "Addressed",
  "thread-discuss": () => "Discussed",
  "thread-draft": () => "Drafted a reply",
  "pr-conflicts": () => "Asked to resolve conflicts",
  "pr-merge": () => "Asked to merge",
  "pr-address-all": (text) => text.replace(/^Address\b/, "Addressed"),
  "check-fix": () => "Asked to fix",
  "pr-rank-again": () => "Ranked"
};
function doneLabel(last) {
  return DONE_LABELS[last.action]?.(last.text) ?? last.text;
}
var STILL_WAITING_AFTER = new Set(["check-fix"]);
function isFailure(f) {
  return f?.is === "notSent" || f?.is === "local" && f.result.state === "failed";
}
var feedbackTone = (f) => isFailure(f) ? "error" : "muted";
function isDoneResult(f) {
  return f?.is === "done" || f?.is === "local" && f.result.state === "done";
}
function hasAge(f) {
  return f.is === "done" || f.is === "working" || f.is === "stillOpen" || f.is === "noComparison" || f.is === "sending" || f.is === "queued" || f.is === "unconfirmed" || f.is === "closed";
}
function rowAgeAt(last, arrivedAt) {
  return last && hasAge(last) ? last.at : arrivedAt;
}
function isPressOut(f) {
  return f?.is === "working" || f?.is === "sending" || f?.is === "queued" || f?.is === "unconfirmed" || f?.is === "local" && f.result.state === "pending";
}
function pressOutAction(last, f) {
  if (f?.is === "local" && f.result.state !== "pending" && f.talkOutSince !== undefined)
    return last?.action ?? null;
  if (!isPressOut(f))
    return null;
  return (f?.is === "local" ? f.result.action : last?.action) ?? null;
}
function outAction(last, f) {
  const action = f?.is === "unconfirmed" ? null : pressOutAction(last, f);
  return action === "type" ? null : action;
}
function isAgain(last, action, isOut) {
  return isRepeatOf(last, action) && (!isOut || last?.isRepeat === true);
}
function isStatusUnderActions(f, isOpen) {
  const isDoneStillWaiting = f?.is === "done" && f.isStillWaiting === true;
  return isOpen && (isPressOut(f) || f?.is === "local" || isDoneStillWaiting);
}
var holdsStatusWhileOut = (kind) => kind === "mark";
var runIt = (look, there) => there !== null ? `Run it on ${there}.` : isTerminalLike(look) ? "Run it in a terminal, or type ! and paste." : "Run it in Terminal.";
var VERBS = {
  open: { pending: "Opening", done: "Opened", failed: "open" },
  copy: { pending: "Copying", done: "Copied", failed: "copy" },
  "refresh-prs": { pending: "Refreshing", done: "Refreshed", failed: "refresh" },
  rerun: { pending: "Starting a re-run of", done: "Started a re-run of", failed: "start a re-run of" },
  scroll: { pending: "Showing", done: "Shown", failed: "show" }
};
var doneText = (p) => p.kind === "scroll" ? "Shown in the conversation" : `${VERBS[p.kind].done} ${p.name}`;
function localText(r, look, there) {
  const isPrs = r.parts.length > 1 && r.parts.every((p) => p.kind === "open" && p.error === null && /^(?:PR #|merge request !)\d+$/.test(p.name));
  const isMrs = r.parts.every((p) => p.name.startsWith("merge request"));
  const parts = isPrs ? [{ ...r.parts[0], name: `${r.parts.length} ${isMrs ? "merge requests" : "PRs"}` }] : r.parts;
  if (r.state === "pending")
    return `${parts.map((p) => `${VERBS[p.kind].pending} ${p.name}`).join(DOT)}…`;
  const text = parts.map((p) => p.error === null ? doneText(p) : `Could not ${VERBS[p.kind].failed} ${p.name}: ${p.error}`).join(DOT);
  if (r.state === "failed")
    return text;
  const isCommand = parts.some((p) => p.kind === "copy" && p.isCommand);
  return `${text}${isCommand ? `. ${runIt(look, there)}` : ""}`;
}
var STOPPED_WARNING = "Not sent until you write to Claude: you stopped this session.";
var warningOf = (isSendHeld, sends, shown) => {
  const isRefusalShown = shown?.includes(STOPPED_REASON) ?? false;
  return isSendHeld && sends && !isRefusalShown ? STOPPED_WARNING : null;
};
var stoppedWarningOf = (isSendHeld, buttons, shown) => warningOf(isSendHeld, buttons.some((b) => b.kind === "talk" || b.kind === "handoff" || b.kind === "mark"), shown);
var prStoppedWarningOf = (isSendHeld, buttons, shown) => warningOf(isSendHeld, buttons.some((b) => b.kind === "talk" || b.kind === "handoff"), shown);
function feedbackText(f, look, there = null) {
  switch (f.is) {
    case "note":
      return noteText();
    case "local":
      return f.result.state === "done" ? `✓ ${localText(f.result, look, there)}` : localText(f.result, look, there);
    case "sending":
      return f.label;
    case "queued":
      return f.label;
    case "unconfirmed":
      return f.label;
    case "notSent":
      return `Not sent: ${f.reason}`;
    case "done":
      return f.isHandedStep ? `✓ Handed off: ${f.label}` : `✓ ${f.label}`;
    case "working":
      return f.label;
    case "stillOpen":
      return "Still open";
    case "noComparison":
      return "No comparison came back";
    case "closed":
      return f.label;
  }
}

// ../core/view/arrivals.ts
function recordRows(seen, listed) {
  const next = { ...seen };
  const added = {};
  for (const tab of Object.keys(listed)) {
    const ids = listed[tab];
    const before = seen[tab];
    added[tab] = ids && before ? ids.filter((id) => !before.has(id)) : [];
    if (ids)
      next[tab] = new Set(ids);
  }
  return { seen: next, added };
}
var ARRIVAL_TABS = ROW_TABS.map((t) => t.id);
function listedRowIds(v) {
  return {
    needsYou: [...v.needsYou.questions, ...v.needsYou.tasks].map((r) => r.id),
    findings: v.findings.rows.map((r) => r.id)
  };
}
function openRowIds(v) {
  const open = (rows) => rows.filter((r) => r.state.is !== "settled").map((r) => r.id);
  return { needsYou: open([...v.needsYou.questions, ...v.needsYou.tasks]), findings: open(v.findings.rows) };
}
function isRowTabRunning(v, tab) {
  const rows = tab === "needsYou" ? [...v.needsYou.questions, ...v.needsYou.tasks] : v.findings.rows;
  return rows.some((r) => rowResultMark(r)?.isRunning);
}
function followTo(tabs, shown, isShownEmpty, rows) {
  return isShownEmpty ? tabs.find((t) => t !== shown && rows[t].length > 0) ?? null : null;
}
function prRowIds(drawn) {
  return drawn.flatMap(({ pr, state }) => [
    prMarkId(pr.ref),
    ...state.is === "settled" ? [] : [...waitingThreads(pr).map((t) => prThreadId(pr, t)), ...listedChecks(pr).map((c) => prCheckId(pr, c))]
  ]);
}
function isPrsTabEmpty(drawnCount, isFetching) {
  return drawnCount === 0 && !isFetching;
}
var NEW_HOLD_MS = 1500;
var NEW_FADE_MS = 3000;
var TINT_MS = NEW_HOLD_MS + NEW_FADE_MS;
var NEW_STEPS = 6;
function addNewRows(rows, added) {
  const next = new Map(rows);
  for (const [tab, ids] of Object.entries(added))
    for (const id of ids ?? [])
      if (!next.has(id))
        next.set(id, { tab, shownAt: null });
  return next;
}
function showNewRows(rows, tab, now) {
  const next = new Map;
  for (const [id, row] of rows) {
    const shown = row.tab === tab && row.shownAt === null ? { ...row, shownAt: now } : row;
    if (newRowShare(shown, now) > 0)
      next.set(id, shown);
  }
  return next;
}
function newRowIn(rows, id, tab) {
  const row = rows.get(id);
  return row?.tab === tab ? row : undefined;
}
function newRowShare(row, now) {
  if (!row)
    return 0;
  if (row.shownAt === null)
    return 1;
  const p = (now - row.shownAt - NEW_HOLD_MS) / NEW_FADE_MS;
  if (p >= 1)
    return 0;
  if (p <= 0)
    return 1;
  return (1 + Math.cos(Math.PI * p)) / 2;
}
function steppedShare(row, now, steps = NEW_STEPS) {
  if (row?.shownAt == null)
    return newRowShare(row, now);
  const step = NEW_FADE_MS / steps;
  const faded = Math.max(0, now - row.shownAt - NEW_HOLD_MS);
  return newRowShare(row, row.shownAt + NEW_HOLD_MS + Math.floor(faded / step) * step);
}
function tintStepsAfter(shownAt, now) {
  const step = NEW_FADE_MS / NEW_STEPS;
  return Array.from({ length: NEW_STEPS + 1 }, (_, k) => shownAt + NEW_HOLD_MS + k * step).filter((at) => at > now);
}
var TITLE_TINT = 0.65;
var RESULT_KEY = "result ";
var resultAt = (f) => f.is === "local" ? f.result.at : f.at;
var resultKey = (id, f) => f.is === "local" ? `${RESULT_KEY}${id}:${f.result.at}` : ("at" in f) ? `${RESULT_KEY}${id}:${f.at}` : null;
function closedMarkClock(seen, id, closedAt, now) {
  const key = `${id}:${closedAt}`;
  let shownAt = seen.get(key);
  if (shownAt === undefined) {
    if (now - closedAt >= TINT_MS)
      return;
    shownAt = now;
    seen.set(key, shownAt);
  }
  return clockFrom(shownAt, now);
}
var clockFrom = (shownAt, now) => now - shownAt < TINT_MS ? { tab: "", shownAt } : undefined;
function resultClock(seen, id, f, now) {
  if (!isDoneResult(f))
    return;
  const key = resultKey(id, f);
  const shownAt = (key === null ? undefined : seen.get(key)) ?? (f.is === "local" ? resultAt(f) : undefined);
  return shownAt === undefined ? undefined : clockFrom(shownAt, now);
}
function seenResults(was, results, isVisible, now) {
  const seen = {};
  const pending = [];
  for (const { id, f, coveredAt } of results) {
    const key = resultKey(id, f);
    const coveredKey = coveredAt === undefined ? null : `${RESULT_KEY}${id}:${coveredAt}`;
    if (coveredKey !== null && coveredKey !== key && was.pending.includes(coveredKey))
      pending.push(coveredKey);
    if (key === null)
      continue;
    const wasPending = was.pending.includes(key);
    if (!isDoneResult(f) || wasPending && !isVisible) {
      pending.push(key);
      continue;
    }
    const isJustDone = isVisible && (wasPending || now - resultAt(f) < TINT_MS);
    const startsAt = f.is === "local" ? resultAt(f) : now;
    const at = was.seen.get(key) ?? (isJustDone ? startsAt : undefined);
    if (at !== undefined && clockFrom(at, now))
      seen[key] = at;
  }
  return { seen, pending };
}
function steppedTitleTint(clock, now) {
  return steppedShare(clock, now) * TITLE_TINT;
}
function titleTintEndsAt(rows, v, seen, now) {
  const ends = [
    ...[...rows.values()].flatMap((r) => r.shownAt === null ? [] : [r.shownAt + TINT_MS]),
    ...[...seen].flatMap(([key, at]) => key.startsWith(RESULT_KEY) ? [at + TINT_MS] : [])
  ];
  for (const r of [...v.needsYou.questions, ...v.needsYou.tasks, ...v.findings.rows]) {
    if (r.state.is !== "settled" || closedMarkTone(r.state) === "muted")
      continue;
    const shownAt = seen.get(`${r.id}:${r.state.at}`) ?? (now - r.state.at < TINT_MS ? now : undefined);
    if (shownAt !== undefined)
      ends.push(shownAt + TINT_MS);
  }
  const next = Math.min(...ends.filter((at) => at > now), Infinity);
  return next === Infinity ? null : next;
}

// ../core/view/pr-views.ts
var PR_DISMISSED_LABEL = "Dismissed";
var PR_MERGED_LABEL = "Merged";
var PR_CLOSED_LABEL = "Closed";
function trackedPrRefs(prState, links) {
  const refs = new Set(splitLinked(prState, links).tracked);
  if (prState.branchRef !== null)
    refs.add(prState.branchRef);
  return refs;
}
function dismissal(lastActions, ref) {
  const mark = lastActions[prMarkId(ref)];
  return mark?.action === "pr-dismiss" ? mark : null;
}
function dismissedAt(lastActions, ref) {
  return dismissal(lastActions, ref)?.at ?? null;
}
function isDismissed(lastActions, ref) {
  return dismissedAt(lastActions, ref) !== null;
}
function openPrViews(drawn) {
  return drawn.filter((d) => d.state.is === "open").map((d) => d.pr);
}
function prCloseOf(mark) {
  if (mark.text === PR_MERGED_LABEL)
    return { how: "update", outcome: PR_MERGED_LABEL };
  if (mark.text === PR_CLOSED_LABEL)
    return { how: "expired", outcome: PR_CLOSED_LABEL };
  return { how: "dismissed", outcome: PR_DISMISSED_LABEL };
}
function settledPrState(mark, now, settleWindowMs, isUndoOut) {
  const state = closedRowState(prCloseOf(mark), mark.at, now, settleWindowMs, null);
  return { ...state, canUndo: isUndoOut || isUndoLeft(mark.at, now, settleWindowMs), offersUndo: true };
}
function drawnPrs(prState, links, lastActions, placing) {
  const { now, settleWindowMs } = placing;
  const ranked = links.prOrder?.refs ?? [];
  const views = Object.values(prState.views);
  if (views.length === 0)
    return [];
  const tracked = trackedPrRefs(prState, links);
  const candidates = views.filter((pr) => tracked.has(pr.ref) || dismissal(lastActions, pr.ref) !== null);
  const drawn = inPrOrder(candidates, ranked).flatMap((pr) => {
    if (tracked.has(pr.ref))
      return [{ pr, state: { is: "open" } }];
    const mark = dismissal(lastActions, pr.ref);
    if (mark === null)
      return [];
    const state = settledPrState(mark, now, settleWindowMs, (placing.undoOut ?? []).includes(prMarkId(pr.ref)));
    return isSettledInPlace(state, placing, prMarkId(pr.ref)) ? [{ pr, state }] : [];
  });
  return drawn.map((d) => ({ ...d, isRanked: rankOf(d.pr, ranked) !== null }));
}

// ../core/view/pr-press.ts
var PR_REFRESH = { kind: "refresh-prs", name: "PRs" };
function isPrPress(p) {
  return "ref" in p || p.action === "pr-rank-again" || p.action === "pr-refresh" || p.action === "pr-clear-finished";
}
function commentEffect(pr, t) {
  return { kind: "open", target: t.reply?.url || t.url || pr.url, name: "the comment" };
}
function prPageEffect(pr) {
  return { kind: "open", target: pr.url, name: prName(pr.ref, pr.number) };
}
function logEffect(pr, check) {
  return { kind: "open", target: check.url ?? pr.url, name: check.url ? "the log" : prName(pr.ref, pr.number) };
}
var RERUN_LABEL = "Re-run";
function rerunEffect(pr, c) {
  const run = c.bucket === "cancelled" ? runOf(c) : null;
  if (!run)
    return null;
  return failedSibling(pr, c) ? null : { kind: "rerun", ...run, name: c.workflow || c.name };
}
function sameRunChecks(pr, c) {
  const run = runOf(c);
  return run ? pr.checks.filter((o) => checkKey(o) !== checkKey(c) && isSameRun(run, runOf(o)) && rerunEffect(pr, o)) : [];
}
function openPrLabel(ref) {
  return `Open ${prNoun(ref)}`;
}
var PR_FIX_LABELS = {
  "pr-conflicts": "Resolve conflicts",
  "check-fix": "Fix"
};
var PR_READ_FIRST_LABELS = {
  ...PR_FIX_LABELS,
  "check-rerun": RERUN_LABEL,
  "pr-address-all": "Address all",
  "pr-merge": "Merge",
  "thread-address": "Address"
};
function isPrReadFirstPress(p) {
  return p.action === "pr-conflicts" || p.action === "check-fix" || p.action === "check-rerun";
}
function readFirstEffect(pr) {
  return { kind: "refresh-prs", name: prName(pr.ref, pr.number) };
}
function prPressEffect(pr, p) {
  if (p.action === "pr-refresh")
    return PR_REFRESH;
  if (!pr)
    return null;
  if (isPrReadFirstPress(p))
    return readFirstEffect(pr);
  switch (p.action) {
    case "thread-open": {
      const t = pr.threads.find((x) => x.id === p.thread);
      return t ? commentEffect(pr, t) : null;
    }
    case "pr-open":
      return prPageEffect(pr);
    case "log": {
      const check = pr.checks.find((c) => checkKey(c) === p.check);
      return check ? logEffect(pr, check) : null;
    }
    default:
      return null;
  }
}
function prRowId(p) {
  if (p.action === "pr-rank-again")
    return RANK_AGAIN_ID;
  if (p.action === "pr-refresh")
    return PR_REFRESH_ID;
  if (p.action === "pr-clear-finished")
    return CLEAR_FINISHED_ID;
  if ("check" in p)
    return checkRowId(p.ref, p.check);
  if ("thread" in p)
    return threadRowId(p.ref, p.thread);
  return prMarkId(p.ref);
}
function pressRowId(p) {
  return isPrPress(p) ? prRowId(p) : p.id;
}
function prRetryOf(last, ref, thread, check = null) {
  if (last?.delivery?.state !== "failed")
    return null;
  const a = last.action;
  if (check !== null)
    return a === "check-fix" ? { press: { action: a, ref, check }, kind: last.kind } : null;
  if (thread !== null && (a === "thread-address" || a === "thread-draft" || a === "thread-discuss"))
    return { press: { action: a, ref, thread }, kind: last.kind };
  if (thread === null && (a === "pr-conflicts" || a === "pr-address-all" || a === "pr-merge"))
    return { press: { action: a, ref }, kind: last.kind };
  return null;
}
function isViewBeforeReply(last, fetchedAt) {
  return last?.repliedAt !== undefined && fetchedAt !== undefined && fetchedAt <= last.repliedAt;
}
function isAwaitingFreshRead(last, fetchedAt, now) {
  return isViewBeforeReply(last, fetchedAt) && now - last.repliedAt < PR_READ_WAIT_MS;
}
function lastPressOf(presses, rowId, fetchedAt) {
  const last = presses.lastActions[rowId];
  const feedback = pressFeedbackIn(rowId, { is: "open" }, last, presses.turns, presses.now);
  const pressing = pressOutAction(last, feedback);
  const out = outAction(last, feedback);
  const isChecking = last?.kind === "handoff" && pressing === null && isAwaitingFreshRead(last, fetchedAt, presses.now);
  return isChecking ? { last, pressing: last.action, out: last.action } : { last, pressing, out };
}
function again(row, action, label) {
  return isAgain(row.last, action, row.pressing === action) ? `${label} again` : label;
}
function withOut(row, actions) {
  return actions.map((a) => ({ ...a, isOut: a.press.action === row.out }));
}
function prPlan(row, actions, outside) {
  const delivery = row.last?.delivery;
  const reason = delivery?.state === "failed" ? delivery.reason : null;
  const shown = isRetryRefused(reason, outside) ? actions.filter((a) => a.isRetry !== true) : actions;
  return { actions: shown, sessionKey: sessionKeyOf(reason, outside) };
}
function retryAction(retry) {
  return retry ? [{ press: retry.press, label: "Try again", kind: retry.kind, emphasis: "normal", icon: "retry", isRetry: true }] : [];
}

// ../core/view/pr-order.ts
var RANK_AGAIN_LABEL = "Rank again";
var OTHER_PRS_TEXT = "Other PRs";
function otherPrsStart(drawn) {
  const at = drawn.findIndex((d) => !d.isRanked);
  return at > 0 && drawn[at - 1]?.isRanked ? drawn[at] ?? null : null;
}
function prOrderText(order, drawn, now) {
  const isRanking = drawn.some((d) => d.isRanked);
  if (!order || !isRanking)
    return null;
  return `${order.label ?? "Order"}${DOT}set by ${order.by} ${ago(now - order.at)}`;
}
function rankedStatusOf(pr) {
  return {
    status: readiness(pr).status,
    threads: waitingThreads(pr).map((t) => t.id),
    failing: blockingChecks(pr).map(checkKey)
  };
}
function hasChanged(was, is) {
  return is.status !== was.status || is.threads.some((id) => !was.threads.includes(id)) || is.failing.some((name) => !was.failing.includes(name));
}
function changedRankedPrs(order, prs) {
  const statuses = order.statuses ?? {};
  return inPrOrder(prs, order.refs).filter((pr) => {
    const was = statuses[pr.ref];
    return rankOf(pr, order.refs) !== null && was !== undefined && hasChanged(was, rankedStatusOf(pr));
  });
}
function prOrderView(order, drawn, presses, shownSince) {
  const title = prOrderText(order, drawn, presses.now);
  if (!order || title === null)
    return null;
  const count = changedRankedPrs(order, openPrViews(drawn)).length;
  const row = lastPressOf(presses, RANK_AGAIN_ID);
  const last = row.last;
  const isPressShownHere = last !== undefined && (row.pressing !== null || isShownSince(last.at, shownSince));
  const isForThisOrder = last !== undefined && last.at >= order.at;
  const showsPress = row.pressing !== null || isForThisOrder || isPressShownHere && count === 0;
  const isChangedShown = count > 0 || isPressShownHere;
  return {
    title,
    why: order.why,
    changed: isChangedShown ? {
      text: count > 0 ? `${count} ${count === 1 ? "PR" : "PRs"} changed since` : null,
      actions: count > 0 ? prOrderActions(row) : [],
      showsPress
    } : null
  };
}
function rankAgainPlan(actions, presses, outside) {
  return prPlan(lastPressOf(presses, RANK_AGAIN_ID), actions, outside);
}
function prOrderActions(row) {
  return withOut(row, [
    {
      press: { action: "pr-rank-again" },
      label: RANK_AGAIN_LABEL,
      kind: "talk",
      emphasis: "normal",
      hotkey: "g"
    }
  ]);
}

// ../core/view/pr-refresh.ts
var PR_REFRESH_LABEL = "Refresh PRs";
function tabWideProblem(prs) {
  if (prs.isGhMissing)
    return "gh was not found";
  if (prs.isGlabMissing)
    return "glab was not found";
  if (prs.isGhSignedOut)
    return "gh is not signed in";
  if (prs.isGlabSignedOut)
    return "glab is not signed in";
  return prs.failure ? fetchFailureWords(prs.failure) : null;
}
function unreadPrs(prs, links) {
  const { tracked } = splitLinked(prs, links);
  const refs = prs.branchRef && !tracked.includes(prs.branchRef) ? [...tracked, prs.branchRef] : tracked;
  return refs.flatMap((ref) => {
    const view = prs.views[ref];
    if (view?.error)
      return [{ ref, why: view.error, hasBlock: true }];
    const why = view ? null : prs.unread?.[ref];
    return why ? [{ ref, why, hasBlock: false }] : [];
  });
}
function refreshProblem(prs, links) {
  const tabWide = tabWideProblem(prs);
  if (tabWide)
    return tabWide;
  const unread = unreadPrs(prs, links);
  const [only] = unread;
  if (!only)
    return null;
  if (unread.length === 1)
    return `${prNumberText(only.ref)} could not be read${only.hasBlock ? "" : `: ${only.why}`}`;
  const numbers = unread.map((u) => prNumberText(u.ref));
  const last = numbers.pop();
  return `${numbers.join(", ")} and ${last} could not be read`;
}
function prRefreshView(prs, links, presses, shownSince) {
  const problem = refreshProblem(prs, links);
  const row = lastPressOf(presses, PR_REFRESH_ID);
  const feedback = pressFeedbackIn(PR_REFRESH_ID, { is: "open" }, row.last, presses.turns, presses.now);
  const isMadeGood = problem === null && feedback?.is === "local" && feedback.result.state === "failed";
  const isPressShown = feedback !== null && !isMadeGood && row.last !== undefined && (row.pressing !== null || isShownSince(row.last.at, shownSince));
  if (problem === null && !isPressShown)
    return null;
  return {
    text: problem !== null && tabWideProblem(prs) === null ? problem : null,
    actions: problem === null && row.pressing === null ? [] : prRefreshActions(row),
    showsPress: isPressShown
  };
}
function prRefreshActions(row) {
  return withOut(row, [
    { press: { action: "pr-refresh" }, label: PR_REFRESH_LABEL, kind: "local", emphasis: "normal", icon: "retry" }
  ]);
}

// ../core/view/pr-tab.ts
function threadActions(pr, t, presses, outside = null) {
  const row = lastPressOf(presses, threadRowId(pr.ref, t.id), pr.fetchedAt);
  const on = { ref: pr.ref, thread: t.id };
  const actions = withOut(row, [
    ...retryAction(prRetryOf(row.last, pr.ref, t.id)),
    {
      press: { action: "thread-address", ...on },
      label: again(row, "thread-address", "Address"),
      kind: "handoff",
      emphasis: "primary",
      hotkey: "a"
    },
    {
      press: { action: "thread-draft", ...on },
      label: again(row, "thread-draft", "Draft reply"),
      kind: "talk",
      emphasis: "normal",
      hotkey: "r"
    },
    {
      press: { action: "thread-open", ...on },
      label: "Open comment",
      kind: "local",
      emphasis: "normal",
      icon: "open",
      hotkey: "o"
    },
    {
      press: { action: "thread-discuss", ...on },
      label: again(row, "thread-discuss", "Discuss"),
      kind: "talk",
      emphasis: "quiet",
      hotkey: "d",
      isFollowUp: true
    }
  ]);
  return prPlan(row, actions, outside);
}
function checkActions(pr, c, presses, outside = null) {
  const row = lastPressOf(presses, prCheckId(pr, c), pr.fetchedAt);
  const on = { ref: pr.ref, check: checkKey(c) };
  const isCancelled = c.bucket === "cancelled";
  const isRunRerunOut = sameRunChecks(pr, c).some((o) => lastPressOf(presses, prCheckId(pr, o)).out === "check-rerun");
  const mainMove = isCancelled ? rerunEffect(pr, c) ? [
    {
      press: { action: "check-rerun", ...on },
      label: RERUN_LABEL,
      kind: "local",
      emphasis: "primary",
      hotkey: "a"
    }
  ] : [] : [
    {
      press: { action: "check-fix", ...on },
      label: again(row, "check-fix", PR_FIX_LABELS["check-fix"]),
      kind: "handoff",
      emphasis: "primary",
      hotkey: "a"
    }
  ];
  const actions = withOut(row, [
    ...retryAction(prRetryOf(row.last, pr.ref, null, on.check)),
    ...mainMove,
    {
      press: { action: "log", ...on },
      label: "Open log",
      kind: "local",
      emphasis: "normal",
      icon: "open",
      hotkey: "o"
    }
  ]);
  const shown = isRunRerunOut ? actions.map((a) => a.press.action === "check-rerun" ? { ...a, isOut: true } : a) : actions;
  return prPlan(row, shown, outside);
}
function prBlockActions(pr, isThreadSent, branchRef, presses, sync, outside = null) {
  const row = lastPressOf(presses, prMarkId(pr.ref), pr.fetchedAt);
  const isReadyShown = shownReadiness(pr, sync, isThreadSent, "Claude")?.status === "ready";
  const waitingOn = threadsOnYou(pr, isThreadSent).length;
  const moves = [
    ...isReadyShown ? [
      {
        press: { action: "pr-merge", ref: pr.ref },
        label: again(row, "pr-merge", "Merge"),
        kind: "handoff"
      }
    ] : [],
    ...pr.state === "OPEN" && pr.mergeable === "CONFLICTING" ? [
      {
        press: { action: "pr-conflicts", ref: pr.ref },
        label: again(row, "pr-conflicts", PR_FIX_LABELS["pr-conflicts"]),
        kind: "handoff"
      }
    ] : [],
    ...waitingOn > 1 ? [
      {
        press: { action: "pr-address-all", ref: pr.ref },
        label: again(row, "pr-address-all", `Address all ${waitingOn} threads`),
        kind: "handoff"
      }
    ] : []
  ];
  const actions = withOut(row, [
    ...retryAction(prRetryOf(row.last, pr.ref, null)),
    ...moves.map((m, n) => ({ ...m, emphasis: n === 0 ? "primary" : "normal" })),
    {
      press: { action: "pr-open", ref: pr.ref },
      label: openPrLabel(pr.ref),
      kind: "local",
      emphasis: "normal",
      icon: "open"
    },
    ...pr.ref === branchRef ? [] : [
      {
        press: { action: "pr-dismiss", ref: pr.ref },
        label: "Dismiss",
        kind: "mark",
        emphasis: "quiet"
      }
    ]
  ]);
  return prPlan(row, actions, outside);
}
function finishedTabPrs(prState, links) {
  return splitLinked(prState, links).tracked.filter((ref) => {
    const view = prState.views[ref];
    return view !== undefined && view.state !== "OPEN" && ref !== prState.branchRef;
  });
}
function prClearActions(prState, links) {
  if (finishedTabPrs(prState, links).length === 0)
    return [];
  return [
    {
      press: { action: "pr-clear-finished" },
      label: "Clear merged and closed",
      kind: "mark",
      emphasis: "normal",
      hotkey: "m",
      isOut: false
    }
  ];
}

// ../core/view/pr-ended.ts
function endedLinkedPrs(s) {
  return Object.keys(s.ledger.overview?.prSubjects ?? {}).flatMap((ref) => {
    const view = s.prViews.views[ref];
    if (view !== undefined)
      return view.state === "OPEN" ? [] : [{ ref, title: view.title, how: view.state === "MERGED" ? "merged" : "closed" }];
    const mark = dismissal(s.lastActions, ref);
    if (mark === null)
      return [];
    const { how } = prCloseOf(mark);
    return how === "dismissed" ? [] : [{ ref, title: mark.prTitle ?? null, how: how === "update" ? "merged" : "closed" }];
  });
}

// ../core/view/status-links.ts
var NO_LINK_TARGETS = { prs: [], endedPrs: [], knownPrs: [], findings: [], repo: null };
var LINK_ROWS = 2;
var MIN_SHARED_WORDS = 2;
function namesFinding(name, title) {
  const [a, b] = [[...stems(name)], [...stems(title)]];
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  const isRunIn = long.some((_, at) => short.every((word, n) => long[at + n] === word));
  return short.length >= MIN_SHARED_WORDS && short.length * 2 >= long.length && isRunIn;
}
var COUNTED_NUMBER = /\b(?:options?|phases?|steps?|parts?|stages?|rounds?|attempts?|choices?|items?)\s+[#!]\d+/gi;
function linksOf(work, targets, waitsOn = []) {
  const text = `${work.name} ${work.text}`.replace(COUNTED_NUMBER, " ");
  const named = namedPrs(text, targets.knownPrs, targets.repo);
  const prsFor = (refs, among) => refs.flatMap((ref) => among.filter((pr) => pr.ref.toLowerCase() === ref.toLowerCase()));
  const linked = new Set([...prsFor(waitsOn, [...targets.prs, ...targets.endedPrs]), ...prsFor(named, targets.prs)]);
  const prs = [...linked].map((pr) => ({
    mark: "",
    tone: null,
    text: `${prNumberText(pr.ref, pr.number)} ${pr.title}`.trimEnd(),
    state: pr.summary === null ? null : { text: pr.summary, tone: "muted" },
    to: { tab: "prs", id: pr.id },
    viewLabel: pr.isOnTab ? `View ${prNoun(pr.ref)}` : null
  }));
  const findings = targets.findings.filter((f) => namesFinding(work.name, f.title)).map((f) => {
    const { mark, tone } = FINDING_GROUPS[f.kind];
    return { mark, tone, text: f.title, state: null, to: { tab: "findings", id: f.id }, viewLabel: "View finding" };
  });
  return [...prs, ...findings].slice(0, LINK_ROWS);
}
function subjectLinksOf(x, isHeld, targets, waitsOn) {
  const isWaiting = x.status === "waits-on-other" || isHeld;
  const drafts = new Set(targets.prs.filter((pr) => pr.isDraft).map((pr) => pr.ref.toLowerCase()));
  const holding = isWaiting ? waitsOn : waitsOn.filter((ref) => !drafts.has(ref.toLowerCase()));
  return linksOf(x, targets, holding);
}
var linkRowId = (parentId, toId) => `${parentId}-${toId}`;
var linkRows = (parentId, links, depth, lastBranch) => links.map((link, n) => ({
  kind: "link",
  id: linkRowId(parentId, link.to.id),
  depth,
  ...link,
  branch: lastBranch !== null && n < links.length - 1 ? "mid" : lastBranch
}));

// ../core/view/status-page-parts.ts
var LISTED_NAMES = 2;
var namedFoldMore = (n) => `+${n} more`;
function namedList(names) {
  const hidden = names.length - LISTED_NAMES;
  return [...names.slice(0, LISTED_NAMES), ...hidden > 0 ? [namedFoldMore(hidden)] : []].join(", ");
}
var NAMED_FOLD_TEXT = { done: "Done: ", dropped: "Dropped: " };
var closedAtOf = (w) => w.kind === "subject" ? w.subject.closedAt ?? w.subject.changedAt : w.child.endedAt ?? w.child.startedAt;
var newestClosedFirst = (work) => [...work].sort((x, y) => closedAtOf(y) - closedAtOf(x));
var namedFolds = (prefix, named, depth) => ["done", "dropped"].flatMap((status) => {
  const closed = named.filter((w) => (w.kind === "subject" ? w.subject.status : "done") === status).map((w) => w.kind === "subject" ? w.subject : w.child);
  return closed.length === 0 ? [] : [
    {
      kind: "fold",
      id: `${prefix}also-${status}`,
      depth,
      ...SUBJECT_MARKS[status],
      text: `${NAMED_FOLD_TEXT[status]}${namedList(closed.map((x) => x.name))}`,
      workIds: closed.slice(0, LISTED_NAMES).map((x) => x.id)
    }
  ];
});
var CHILD_ROWS = 3;
var CHILD_MARK = SUBJECT_MARKS.working;
var MERGED_PREFIX = "merged in: ";
function mergedLine(merged, fits) {
  return `${MERGED_PREFIX}${cutAtPhrase(merged, (names) => fits(`${MERGED_PREFIX}${names}`))}`;
}
var STALL_GAP = " · ";
var DAY_MS = 24 * 60 * 60000;
function subjectStall(x, isHeld, isWorkRunning, now) {
  if (isHeld)
    return null;
  const idleMs = now - x.changedAt;
  const isIdle = isOpen(x) && !isWorkRunning && idleMs >= IDLE_AFTER_MS;
  return isIdle ? { text: `idle ${Math.floor(idleMs / DAY_MS)}d`, tone: "muted" } : null;
}
function isChildWorking(c) {
  return c.endedAt === null && c.delegateState !== "blocked";
}
var comparableName = (name) => name.toLowerCase().replace(/[\s\-_]+/g, "").replace(/[.!?:;,…]+$/, "");
var isSettled = (row) => row.mark === SUBJECT_MARKS.done.mark;
var textLevelOf = (row) => isSettled(row) ? "faint" : "muted";
var foldLevelOf = (row) => isSettled(row) ? "faint" : "muted";
var WAS_LEVEL = "faint";
var nameLevelOf = (row, otherwise) => isSettled(row) ? "faint" : otherwise;
var isSameName = (a, b) => comparableName(a) === comparableName(b);
var textBeyondName = (name, text) => text && comparableName(text) !== comparableName(name) ? text : null;
var childrenOf = (children, x) => children.filter((c) => c.subjectId === x.id);
function isNamedLikeSubject(x, under) {
  return under.length === 1 && isSameName(under[0].name, x.name);
}
function carriedByChild(c, isHeld) {
  if (c.delegateState === "blocked")
    return { ...WAITS_ON_YOU_MARK, isRunning: false };
  if (c.delegateState === "finished" && !isHeld)
    return { ...SUBJECT_MARKS.done, isRunning: false };
  if (isChildWorking(c) && !isHeld)
    return { ...SUBJECT_MARKS.working, isRunning: true };
  return null;
}
function finishedLine(c, now) {
  if (c.summary)
    return c.summary;
  if (c.endedAt === null)
    return null;
  const finished = ago(now - c.endedAt);
  return `Ran ${duration(c.endedAt - c.startedAt)}, finished ${finished}`;
}
function childRow(c, branch, depth, text = null) {
  const marks = c.delegateState === "finished" ? SUBJECT_MARKS.done : c.delegateState === "blocked" ? WAITS_ON_YOU_MARK : CHILD_MARK;
  return {
    kind: "child",
    id: c.id,
    depth,
    ...marks,
    isRunning: isChildWorking(c),
    name: c.name,
    text,
    branch
  };
}
function askWords(items, ask) {
  const item = items.find((i) => i.id === ask?.id);
  if (item === undefined)
    return null;
  return item.ask.replace(/\s+/g, " ").trim() || item.label?.trim() || (item.kind === "task" ? "Open task" : "Open question");
}
function askRows(parentId, ask, items, depth, branch) {
  const text = askWords(items, ask);
  if (ask === null || text === null)
    return [];
  return [{ kind: "ask", id: `${parentId}-ask`, depth, ...askMarkOf(ask.kind), text, ask, branch }];
}
function partRows(shown, c, depth) {
  const rows = [];
  for (const x of shown) {
    const children = childrenOf(c.running, x);
    const isFinishedDrawn = !c.isFinishedApart || !isOpen(x);
    const under = isFinishedDrawn ? children : children.filter((ch) => ch.delegateState !== "finished");
    const shownUnder = under.slice(0, CHILD_ROWS);
    const isMore = under.length > CHILD_ROWS;
    const isRunning = x.status === "working" && !c.isHeld(x) && (c.isTurnRunning || under.some(isChildWorking));
    const isIdle = x.status === "working" && !isRunning;
    const isWorkRunning = isRunning || under.some((ch) => ch.endedAt === null);
    const lone = isOpen(x) && isNamedLikeSubject(x, children) ? children[0] ?? null : null;
    const isLoneDrawn = lone !== null && (isFinishedDrawn || lone.delegateState !== "finished");
    const carried = isLoneDrawn ? carriedByChild(lone, c.isHeld(x)) : null;
    const hasChildRows = under.length > 0 && lone === null;
    const links = linkRows(x.id, c.linksOf(x), depth + 1, hasChildRows ? "mid" : "last");
    const hasChildren = hasChildRows || links.length > 0;
    const asks = askRows(x.id, c.askSettingMarkOf(x), c.items, depth + 1, hasChildren ? "mid" : "last");
    const ownMark = isIdle ? IDLE_MARK : SUBJECT_MARKS[x.status];
    const ownStall = subjectStall(x, c.isHeld(x), isWorkRunning, c.now);
    rows.push({
      kind: "subject",
      id: x.id,
      depth,
      ...ownMark,
      ...c.isHeld(x) ? { tone: heldToneOf(c.holdKindsOf(x)) } : {},
      isRunning,
      ...carried,
      name: x.name,
      text: c.isNew(x) || isOpen(x) ? textBeyondName(x.name, x.text) : null,
      stall: asks.length === 0 && !carried ? ownStall : null,
      merged: c.isNew(x) ? x.merged : null,
      was: c.isNew(x) ? x.was : null,
      hasChildren,
      foldCount: lone === null ? under.length : 0,
      standsFor: lone?.id ?? null,
      ask: asks[0]?.ask ?? null
    });
    rows.push(...asks, ...links);
    if (lone === null)
      rows.push(...shownUnder.map((ch, n) => childRow(ch, n === shownUnder.length - 1 && !isMore ? "last" : "mid", depth + 1)));
    const hidden = under.slice(CHILD_ROWS);
    const live = hidden.filter((ch) => ch.delegateState !== "finished");
    const isEveryHiddenRunning = live.length === hidden.length;
    if (isMore)
      rows.push({
        kind: "more",
        id: `${x.id}-more`,
        depth: depth + 1,
        text: `+ ${hidden.length} more${isEveryHiddenRunning ? " running" : ""}`,
        branch: "last",
        live: live.map((ch, n) => childRow(ch, n === hidden.length - 1 ? "last" : "mid", depth + 1)),
        finishedCount: hidden.length - live.length
      });
  }
  return rows;
}

// ../core/view/status-milestone-mark.ts
var servingOf = (m, o) => o.subjects.filter((x) => x.into === null && o.serves[x.id] === m.id);
var isChildWorkingFor = (m, o) => {
  const serving = servingOf(m, o);
  return o.children.some((c) => isChildWorking(c) && serving.some((x) => x.id === c.subjectId));
};
function withStatusOfWork(m, o) {
  if (!isOpen(m))
    return m;
  const openWork = servingOf(m, o).filter(isOpen);
  const isWaiting = (x) => x.status === "waits-on-other";
  const isAnyWorking = isChildWorkingFor(m, o) || openWork.some((x) => x.status === "working");
  const isEveryWaiting = openWork.length > 0 && openWork.every(isWaiting);
  const hasStartedByWaiting = m.status === "queued" && openWork.some(isWaiting);
  if (isAnyWorking)
    return { ...m, status: "working" };
  return isEveryWaiting || hasStartedByWaiting ? { ...m, status: "waits-on-other" } : m;
}
function isWorkRunningFor(m, o, items, isTurnRunning) {
  const serving = servingOf(m, o);
  const isHeld = (id) => items.some((i) => o.askSubjects[i.id]?.includes(id));
  const isWorkFree = serving.some((x) => x.status === "working" && !isHeld(x.id));
  const isOnlyMilestoneFree = !serving.some(isOpen) && ![m.id, ...serving.map((x) => x.id)].some(isHeld);
  return isChildWorkingFor(m, o) || isTurnRunning && (isWorkFree || isOnlyMilestoneFree);
}

// ../core/view/status-path.ts
var LATER_TEXT = "Later";
function milestonePath(shown) {
  const done = shown.filter((m) => m.status === "done").sort((x, y) => (x.closedAt ?? x.changedAt) - (y.closedAt ?? y.changedAt));
  const underWay = shown.filter((m) => m.status === "working" || m.status === "waits-on-other");
  const [next, ...later] = shown.filter((m) => m.status === "queued");
  const dropped = shown.filter((m) => m.status === "dropped");
  const onPath = [...done, ...underWay, ...next ? [next] : []];
  const lineBelow = (n) => n >= onPath.length - 1 ? null : onPath[n + 1] === next ? "to-next" : "continues";
  const pathSteps = onPath.map((m, n) => ({
    milestone: m,
    place: m === next ? "next" : m.status === "done" ? "done" : "now",
    line: lineBelow(n),
    startsLater: false
  }));
  const afterPath = [...later, ...dropped].map((m, n) => ({
    milestone: m,
    place: m.status === "dropped" ? "dropped" : "later",
    line: null,
    startsLater: n === 0 && later.length > 0
  }));
  return [...pathSteps, ...afterPath];
}
function namesOnlyMilestoneUnderWay(nowText, milestones) {
  const said = stems(nowText);
  return said.size > 0 && milestones.filter((m) => m.status === "working").some((m) => {
    const row = stems(`${m.name} ${m.text}`);
    return [...said].every((w) => row.has(w));
  });
}
function workJoints(rows, line) {
  const top = Math.min(...rows.map((r) => r.depth));
  const last = rows.findLastIndex((r) => r.depth === top);
  return rows.map((r, n) => {
    const arm = r.depth !== top ? null : line === null && n === last ? "elbow" : "tee";
    if (line !== null)
      return { arm, beside: line };
    return { arm, beside: n < last ? "connector" : null };
  });
}
function isSpacedAbove(milestones, n, isCollapsed = () => false) {
  const drawsNameOnly = (m) => m.text === null && m.was === null && milestoneRows(m, isCollapsed).length === 0;
  const above = milestones[n - 1];
  const m = milestones[n];
  return above === undefined || m === undefined || m.startsLater || !drawsNameOnly(above);
}

// ../core/view/status-goal-page.ts
var goalNotes = (g) => [
  ...g?.now ? [{ kind: "now", text: g.now }] : [],
  ...g?.was ? [{ kind: "was", text: g.was }] : []
];
var GOAL_HEADING = "Goal";
var NO_GOAL_TEXT = "No goal yet. The inbox sets one when the work shows where it's headed.";
var MET_LABEL = "Goal met";
function metMilestonesLine(milestones) {
  const isEveryDone = milestones.length > 0 && milestones.every((m) => m.place === "done");
  return isEveryDone ? namedList(milestones.map((m) => m.name)) : null;
}
function askSettingMark(holds) {
  const oldestFirst = [...holds].sort((i, j) => (i.at ?? -Infinity) - (j.at ?? -Infinity));
  const setter = oldestFirst.find((i) => i.kind === "question") ?? oldestFirst[0];
  return setter ? { id: setter.id, kind: setter.kind } : null;
}
var asksLinkedTo = (items, links, id) => items.filter((i) => links[i.id]?.includes(id));
function workCountText(m, o) {
  const work = o.subjects.filter((s) => s.status !== "dropped" && o.serves[s.id] === m.id);
  const done = work.filter((s) => s.status === "done").length;
  const isUnsaid = isOpen(m) && m.text.trim() === "" && done < work.length;
  return isUnsaid ? `${done} of ${work.length} done` : null;
}
function heldWorkOf(o, askId) {
  const links = o?.askSubjects[askId];
  if (!o || !links?.length)
    return [];
  const milestones = o.goal && !o.goal.isAwaitingMilestones ? o.milestones.filter(isOpen) : [];
  const targets = [...o.subjects.filter((s) => s.into === null && isOpen(s)), ...milestones];
  const direct = links.flatMap((id) => targets.filter((work) => work.id === id));
  if (direct.length)
    return direct;
  const owner = milestones.find((m) => links.some((id) => o.serves[id] === m.id));
  return owner ? [owner] : [];
}
function milestoneRow(step, o, items, heldWork, isTurnRunning) {
  const m = step.milestone;
  const isOpen2 = isOpen(m);
  const servingIds = new Set(Object.entries(o.serves).flatMap(([id, to]) => to === m.id ? [id] : []));
  const openServing = new Set(o.subjects.filter((s) => servingIds.has(s.id) && isOpen(s)).map((s) => s.id));
  const holds = items.filter((i) => {
    const to = o.askSubjects[i.id] ?? [];
    return to.some((id) => id === m.id || servingIds.has(id));
  });
  const isHeld = isOpen2 && holds.length > 0;
  const ownHolds = holds.filter((i) => {
    const owners = heldWork.get(i.id) ?? [];
    return owners.some((work) => work.id === m.id) && !owners.some((work) => openServing.has(work.id));
  });
  const lastChangeAt = Math.max(m.changedAt, m.madeNextAt ?? -Infinity);
  const isIdle = m.status === "working" && !isWorkRunningFor(m, o, items, isTurnRunning);
  const isChanged = o.lastLookAt !== null && lastChangeAt > o.lastLookAt && lastChangeAt > (o.goal?.setAt ?? 0);
  return {
    id: m.id,
    ...isIdle ? IDLE_MARK : SUBJECT_MARKS[m.status],
    ...isHeld ? { tone: heldToneOf(holds.map((i) => i.kind)) } : {},
    name: m.name,
    place: step.place,
    line: step.line,
    startsLater: step.startsLater,
    isBold: isOpen2,
    isMuted: step.place === "later" || step.place === "dropped" || step.place === "done",
    foldCount: 0,
    text: textBeyondName(m.name, m.text) ?? workCountText(m, o),
    was: isChanged ? m.was : null,
    rows: isHeld ? askRows(m.id, askSettingMark(ownHolds), items, 1, null) : [],
    subject: null
  };
}
function goalPage(o, items, isTurnRunning) {
  const g = o?.goal ?? null;
  if (o === null || g === null)
    return { goal: null, canRestoreGoal: o?.goalRemoved != null };
  const isWasShown = g.was !== null && (o.lastLookAt === null || g.setAt > o.lastLookAt);
  const drawn = o.milestones.map((m) => withStatusOfWork(m, o));
  const kept = drawn.filter((m) => m.status !== "dropped");
  const isDropUnseen = (m) => {
    const seenAt = workSeenAt(o, m.id);
    return seenAt !== null && m.changedAt > seenAt;
  };
  const shown = drawn.filter((m) => m.status !== "dropped" || isDropUnseen(m));
  const isMet = g.metAt !== null;
  const head = o.head;
  const nowText = head ? head.description || head.title : null;
  const isNowSaid = nowText !== null && namesOnlyMilestoneUnderWay(nowText, g.isAwaitingMilestones ? [] : kept);
  const heldWork = new Map(items.map((i) => [i.id, heldWorkOf(o, i.id)]));
  const milestones = g.isAwaitingMilestones ? [] : milestonePath(shown).map((step) => milestoneRow(step, o, items, heldWork, isTurnRunning));
  return {
    goal: {
      label: isMet ? MET_LABEL : GOAL_HEADING,
      mark: isMet ? { mark: SUBJECT_MARKS.done.mark, tone: "success" } : null,
      text: g.text,
      isMet,
      was: isWasShown ? g.was : null,
      now: nowText !== null && !isNowSaid && !isMet ? `Now: ${nowText}` : null,
      milestonesLine: null,
      bar: null,
      milestones
    },
    canRestoreGoal: false
  };
}

// ../core/domain/ledger-expiry.ts
var STALE_AFTER = 12;
var CROWDED_AFTER = STALE_AFTER / 2;
var EXPIRED = "expired, unanswered";
var EXPIRED_STALE = `expired: no answer after ${STALE_AFTER} replies`;
var KEPT_PERSON_TURNS = 2 * (STALE_AFTER + 1);

// ../core/domain/inbox-text.ts
function latestBatch(ledger) {
  return ledger.batchTurn === 0 ? [] : ledger.items.filter((i) => i.turn === ledger.batchTurn);
}
function numberOf(label) {
  const m = label?.match(/(?:^|[^A-Za-z\d])(?:[QqDd#]\s?)?(\d{1,2})(?!\d)/);
  return m ? Number(m[1]) : null;
}
function answerableBatch(ledger, promptTurn) {
  return ledger.batchTurn === promptTurn - 1 ? latestBatch(ledger) : [];
}
function batchNumbers(batch) {
  const hasLabels = batch.some((i) => numberOf(i.label) !== null);
  const byNumber = new Map;
  batch.forEach((item, at) => {
    const n = hasLabels ? numberOf(item.label) : at + 1;
    if (n !== null && !byNumber.has(n))
      byNumber.set(n, item);
  });
  return byNumber;
}
function questionNumbers(ledger, promptTurn) {
  const numbers = new Map;
  for (const [n, item] of batchNumbers(answerableBatch(ledger, promptTurn)))
    if (item.kind === "question")
      numbers.set(item.id, n);
  return numbers;
}
var TOLD_NOTHING = { inbox: null, closed: [] };

// ../core/view/other-machine-last.ts
function lastThere(last, row) {
  const result = last?.result;
  if (last === undefined || result === undefined || row.otherMachine === null)
    return last;
  if (row.otherMachine.recordsLookCopies)
    return last;
  const action = result.action ?? last.action;
  const stepIndex = /^step-(\d+)$/.exec(action)?.[1];
  const step = stepIndex === undefined ? null : Number(stepIndex);
  const hostLabel = step === null ? undefined : row.steps[step]?.hostLabel;
  const matchesStep = hostLabel !== undefined && (last.kind === "local" ? hostLabel === last.text : result.action === action && result.parts.some((p) => p.kind === "open"));
  const isDrawnOtherwise = action === "previews" && !row.otherMachine.canOpenFiles || matchesStep;
  if (!isDrawnOtherwise)
    return last;
  const error = result.parts.find((p) => p.error !== null)?.error ?? null;
  const press = step === null ? { action: "previews" } : { action: "step", step };
  const parts = pendingResult(localEffects(row, press), result.at).parts.map((p) => ({ ...p, error }));
  return { ...last, result: { ...result, parts } };
}

// ../core/view/action-plan.ts
var CHOICE_KEYS = [..."abcfghilm"];
function showsCompare(item) {
  return item.kind === "question" && item.isDesignChoice === true && item.options.length >= 2;
}
function stepKind(step) {
  return step.step.some((h) => h.kind === "run") ? "handoff" : "local";
}
var FOLLOW_UPS = new Set([
  "type",
  "show-explanation",
  "explain",
  "compare",
  "discuss",
  "dismiss",
  "discard"
]);
var ACTION_KEYS = {
  done: "d",
  address: "a",
  issue: "i",
  type: "t",
  "show-explanation": "s",
  explain: "e",
  compare: "p",
  previews: "o",
  discuss: "d",
  dismiss: "x",
  discard: "x"
};
function latestUndo(undos) {
  return undos.reduce((latest, u) => latest === null || u.at >= latest.at ? u : latest, null);
}
function tabUndos(tab, lists, prs) {
  return tab === "prs" ? prUndos(prs) : listUndos(tab === "needsYou" ? [...lists.questions, ...lists.tasks] : lists.findings);
}
function listUndos(entries) {
  return entries.flatMap((x) => {
    const undo = "settled" in x ? x.settled.actions.find((a) => a.press.action === "undo") : undefined;
    return undo && "settled" in x ? [{ press: undo.press, at: x.state.at }] : [];
  });
}
function prUndos(prs) {
  return prs.flatMap((d) => d.state.is === "settled" && d.state.canUndo ? [{ press: { action: "pr-undo", ref: d.pr.ref }, at: d.state.at }] : []);
}
function actionsOf(row, last, state, feedback, isUndoOut = false, canScrollConversation = false) {
  const { id, item, steps } = row;
  const pressing = pressOutAction(last, feedback);
  const out = outAction(last, feedback);
  const isFirstExplanationOut = last?.explanation?.isFirstReply === true && pressing === "explain";
  const isExplanationShown = canScrollConversation && last?.explanation?.replyId !== undefined && !isFirstExplanationOut;
  const action = (press, label, kind, flags = {}) => {
    const pressAction = actionId(press);
    const icon = press.action === "done" ? "done" : press.action === "step" ? stepIconKind(steps[press.step]) : undefined;
    return {
      press,
      label: press.action !== "type" && isAgain(last, pressAction, pressing === pressAction) ? `${label} again` : label,
      kind,
      emphasis: flags.isPrimary || press.action === "address" ? "primary" : press.action === "type" || press.action === "discuss" || press.action === "explain" || press.action === "show-explanation" || press.action === "compare" || press.action === "dismiss" || press.action === "discard" ? "quiet" : "normal",
      ...icon ? { icon } : {},
      isPrimary: flags.isPrimary ?? false,
      isFolded: flags.isFolded ?? false,
      isFollowUp: FOLLOW_UPS.has(press.action),
      ...ACTION_KEYS[press.action] ? { hotkey: ACTION_KEYS[press.action] } : {},
      isOut: out === pressAction || press.action === "undo" && isUndoOut
    };
  };
  if (state.is === "settled")
    return state.canUndo || state.offersUndo && isUndoOut ? [action({ action: "undo", id }, state.undoLabel, "view")] : [];
  if (state.is === "held")
    return [
      action({ action: "type", id, text: "" }, "Reply", "handoff"),
      action({ action: "discard", id }, ROW_COPY.discard, "view")
    ];
  const stepActions = steps.map((s, n) => action({ action: "step", id, step: n, label: s.hostLabel ?? s.label }, s.label, stepKind(s)));
  const explainActions = [
    ...isExplanationShown ? [action({ action: "show-explanation", id }, SHOW_EXPLANATION_LABEL, "local")] : [],
    action({ action: "explain", id }, "Explain", "talk")
  ];
  if (!item)
    return [
      action({ action: "address", id }, row.finding ? fixLabel(row.finding) : "Fix", "handoff"),
      action({ action: "issue", id }, ISSUE_LABEL, "handoff"),
      action({ action: "type", id, text: "" }, "Reply", "handoff"),
      ...explainActions,
      action({ action: "discuss", id }, "Discuss", "talk"),
      action({ action: "dismiss", id }, "Dismiss", "mark")
    ];
  if (item.kind === "task")
    return [
      ...stepActions,
      ...item.options.length > 0 ? item.options.map((option, n) => action({ action: "answer", id, option }, option, "mark", {
        isFolded: isOptionFolded(n, item.options.length)
      })) : [action({ action: "done", id }, "Done", "mark")],
      action({ action: "type", id, text: "" }, "Reply", "handoff"),
      ...explainActions,
      action({ action: "dismiss", id }, "Dismiss", "mark")
    ];
  const options = item.rec && item.options.includes(item.rec) ? [item.rec, ...item.options.filter((o) => o !== item.rec)] : item.options;
  return [
    ...options.map((option, n) => action({ action: "answer", id, option }, option, "mark", {
      isPrimary: option === item.rec,
      isFolded: isOptionFolded(n, item.options.length)
    })),
    ...item.previewPage ? [action({ action: "previews", id }, previewsLabel(row.otherMachine), "local")] : [],
    ...stepActions,
    action({ action: "type", id, text: "" }, "Reply", "mark"),
    ...explainActions,
    ...showsCompare(item) ? [action({ action: "compare", id }, "Compare", "talk")] : [],
    action({ action: "dismiss", id }, "Dismiss", "mark")
  ];
}
function drawnLists(v, isSettledDrawn, toRow) {
  const entries = (rows) => rows.flatMap((r) => {
    if (r.state.is === "settled")
      return isSettledDrawn(r.id) ? [{ settled: r, state: r.state }] : [];
    const row = toRow(r);
    return row === null ? [] : [{ row }];
  });
  const questions = entries(v.needsYou.questions);
  const tasks = entries(v.needsYou.tasks);
  const findingGroups = Object.keys(FINDING_GROUPS).map((kind) => ({
    kind,
    title: FINDING_GROUPS[kind].title,
    entries: entries(v.findings.rows.filter((r) => r.finding?.kind === kind))
  }));
  const findings = findingGroups.flatMap((g) => g.entries);
  return {
    questions,
    tasks,
    findings,
    findingGroups,
    byTab: { needsYou: [...rowsIn(questions), ...rowsIn(tasks)], findings: rowsIn(findings) }
  };
}
var opensFor = (r) => r.isWaiting && !r.isCollapsed;
function listWaits(v) {
  const lists = drawnLists(v, () => true, (r) => r);
  const collapsed = new Set(v.collapsed);
  const waits = (entries) => entries.map((x) => ("row" in x) ? {
    id: x.row.id,
    isWaiting: isWaitingRow(x.row),
    isCollapsed: collapsed.has(x.row.id),
    isHeld: x.row.state.is === "held"
  } : { id: x.settled.id, isWaiting: false });
  return { needsYou: waits([...lists.questions, ...lists.tasks]), findings: waits(lists.findings) };
}
function firstWaiting(rows, among) {
  return rows.find((row) => opensFor(row) && (!among || among.has(row.id)))?.id ?? null;
}
function openOnArrival(rows, picked, added) {
  if (added.length === 0)
    return null;
  if (picked === null)
    return keptOpen(rows, added);
  const current = rows.find((row) => row.id === picked);
  if (!current?.isCollapsed && !current?.isHeld)
    return null;
  return firstWaiting(rows, new Set(added));
}
function steppedIndex(at, step, count) {
  if (count === 0)
    return -1;
  const from = at < 0 ? step > 0 ? -1 : 0 : at;
  return ((from + step) % count + count) % count;
}
function keptOpen(rows, added) {
  const arrivals = new Set(added);
  return rows.find((row) => opensFor(row) && !arrivals.has(row.id))?.id ?? null;
}
function rowAfterClose(rows, closedId) {
  const at = rows.findIndex((r) => r.id === closedId);
  if (at < 0)
    return null;
  for (let i = at + 1;i < rows.length; i++) {
    const row = rows[i];
    if (row && opensFor(row))
      return row.id;
  }
  for (let i = at - 1;i >= 0; i--) {
    const row = rows[i];
    if (row && opensFor(row))
      return row.id;
  }
  return null;
}
function rowsIn(entries) {
  return entries.flatMap((x) => ("row" in x) ? [x.row] : []);
}
var isOptionFolded = (n, count) => count > OPTIONS_FOLD_AT && n >= OPTIONS_FOLD_AT - 1;
function rowKeyPlan(r, isAllShown, outside = null) {
  const actions = r.actions;
  const shown = isAllShown ? actions : actions.filter((a) => !a.isFolded);
  const hasFolded = shown.length < actions.length;
  const lastOption = hasFolded ? shown.findLastIndex((a) => a.press.action === "answer") : -1;
  const options = [];
  const described = [];
  const keys = [];
  const more = [];
  const retry = r.feedback?.is === "notSent" && !isRetryRefused(r.feedback.reason, outside) ? r.feedback.retry : null;
  if (retry) {
    const retryId = actionId(retry);
    const kind = actions.find((a) => actionId(a.press) === retryId)?.kind ?? "talk";
    keys.push({ slot: "retry", press: retry, kind, label: ROW_COPY.retry, emphasis: "normal", icon: "retry" });
  }
  let letters = 0;
  for (const [n, a] of shown.entries()) {
    const { press } = a;
    if (press.action === "answer" || press.action === "step") {
      const letter = CHOICE_KEYS[letters++];
      const hotkey = letter === undefined ? {} : { hotkey: letter };
      if (press.action === "answer" && r.type !== "task") {
        const detail = r.optionDescriptions.find((d) => d.option === press.option);
        described.push(detail);
        const note = optionNote(detail);
        options.push({ action: { ...a, press }, note, ...hotkey });
      } else
        keys.push({ slot: "choice", action: { ...a, press }, ...hotkey });
      if (n === lastOption) {
        const count = actions.filter((x) => x.press.action === "answer").length;
        keys.push({ slot: "allOptions", count, label: ROW_COPY.allOptions(count), emphasis: "quiet" });
      }
    } else if (a.hotkey)
      (a.isFollowUp ? more : keys).push({
        slot: "action",
        action: a,
        hotkey: a.hotkey
      });
  }
  const refusal = r.feedback?.is === "notSent" ? r.feedback.reason : null;
  const sessionKey = sessionKeyOf(refusal, outside);
  return { options, keys, more, answerRow: answerRowOf(described), sessionKey };
}
function rowPlanWarning(plan, isSendHeld, shown) {
  if (!isSendHeld)
    return null;
  const buttons = [
    ...plan.options.map((o) => o.action),
    ...plan.keys.flatMap((k) => {
      if (k.slot === "allOptions")
        return [];
      return [k.slot === "retry" ? k : k.action];
    }),
    ...plan.more.map((m) => m.action)
  ];
  return stoppedWarningOf(isSendHeld, buttons, shown);
}
function answerRowOf(described) {
  if (described.length < 2)
    return null;
  let recLine = null;
  for (const detail of described) {
    if (!detail)
      continue;
    if (detail.description !== null)
      return null;
    recLine ??= optionReasonLine(detail);
  }
  return { recLine };
}
function answersFitLine(widths, gap, room) {
  return widths.reduce((sum, w) => sum + w, 0) + gap * Math.max(0, widths.length - 1) <= room;
}

// ../core/domain/field-limits.ts
var RECORD_LIMITS = {
  ask: 200,
  context: 200,
  options: 60,
  option_notes: 120,
  why: 120,
  steps: 4000,
  title: 120,
  detail: 240,
  path: 300
};
var MAX_OPTIONS = 8;

// ../core/domain/earlier-answers.ts
var EARLIER_TEXT_CHARS = RECORD_LIMITS.ask;
var shortText = (text) => cutLine(text.trim(), (t) => t.length <= EARLIER_TEXT_CHARS);
var STOP_WORDS2 = new Set(`a an the and or of to in on for with at by from into onto is are was were be been being it its this that these
those i you we he she they me my your our their them as if then than so do does did done can could should would will
shall may might must not no yes now still also just again already instead yet any all some each per via up out over
about after before when while which what who whom why how where whether there here let lets get got have has had
pr prs`.split(/\s+/));
var DAY_MS2 = 24 * 60 * 60000;
function agoText(ms) {
  const minutes = Math.max(1, Math.round(ms / 60000));
  if (minutes < 60)
    return minutes === 1 ? "a minute ago" : `${minutes} minutes ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24)
    return hours === 1 ? "an hour ago" : `${hours} hours ago`;
  const days = Math.round(ms / DAY_MS2);
  return days === 1 ? "yesterday" : `${days} days ago`;
}
function earlierLineOf(earlier, now) {
  if (!earlier?.isShown)
    return null;
  const where = earlier.repo ? `, in ${earlier.repo},` : "";
  return {
    lead: "You answered ",
    answer: shortText(earlier.answer),
    rest: ` ${agoText(now - earlier.at)}${where} to “${shortText(earlier.ask)}”`
  };
}
function earlierLineText(line) {
  return `${line.lead}${line.answer}${line.rest}`;
}

// ../core/view/view.ts
var HOLDS_UP_TEXT = "Holds up";
function needsYouOrder(ledger) {
  const questions = [];
  const tasks = [];
  for (const item of ledger.items) {
    if (item.kind === "question")
      questions.push(item);
    else if (item.kind === "task")
      tasks.push(item);
  }
  const newestReplyFirst = (a, b) => b.turn - a.turn;
  return { questions: questions.sort(newestReplyFirst), tasks: tasks.sort(newestReplyFirst) };
}
var withSentAt = (state, send) => {
  const sentAt = send?.delivery?.state === "queued" ? send.delivery.sentAt : undefined;
  return sentAt !== undefined ? { ...state, sentAt } : state;
};
function inboxView({
  ledger,
  lastActions,
  sent,
  notes,
  turns,
  sessionPrs,
  settleWindowMs,
  status,
  now,
  replies,
  drafted = [],
  discarded,
  shownSince,
  timesAway,
  lastTypedMessageAt,
  listInput,
  undoShown,
  undoOut = [],
  collapsed = [],
  canScrollConversation = false,
  otherMachine = null
}) {
  const actions = Object.entries(lastActions);
  const hasClosed = ledger.closed.length > 0 || ledger.closedFindings.length > 0;
  const openIds = new Set;
  const items = new Map;
  const findingIds = new Set;
  if (hasClosed || actions.length > 0) {
    for (const item of ledger.items) {
      if (hasClosed)
        openIds.add(item.id);
      if (actions.length && !items.has(item.id))
        items.set(item.id, item);
    }
    if (actions.length)
      for (const { id, item } of ledger.closed) {
        if (!items.has(id))
          items.set(id, item);
      }
    for (const { id } of ledger.findings) {
      if (hasClosed)
        openIds.add(id);
      findingIds.add(id);
    }
    for (const { id } of ledger.closedFindings)
      findingIds.add(id);
  }
  const itemPresses = [];
  const findingPresses = [];
  for (const [id, last] of actions) {
    const isItem = items.has(id);
    const isFinding = findingIds.has(id);
    if (!isItem && !isFinding)
      continue;
    const since = pressUnderWaySince(feedbackOf(id, last, undefined, turns, now, items.get(id)?.reportedAt));
    if (isItem)
      itemPresses.push(since);
    if (isFinding)
      findingPresses.push(since);
  }
  const placingOn = (pressOutSince) => ({
    shownSince,
    timesAway,
    lastTypedMessageAt,
    listInput,
    now,
    settleWindowMs,
    undoShown,
    pressOutSince
  });
  const placingFor = {
    needsYou: placingOn(earliestOf(itemPresses)),
    findings: placingOn(earliestOf(findingPresses))
  };
  const deliveryOf = (last) => last && isUnconfirmedSendRunning(last, sent) ? "sending" : pendingDeliveryAt(last, now);
  const isInPlace = (id, at, canUndo, last, sentAt) => isSettledInPlace({ at, canUndo, delivery: deliveryOf(last), ...sentAt !== undefined && { sentAt } }, findingIds.has(id) ? placingFor.findings : placingFor.needsYou, id);
  const pressedSend = (c) => {
    const last = lastActions[c.id];
    return (c.how === "answered" || c.how === "done") && last?.kind === "mark" && last.at === closedAt(c) ? last : undefined;
  };
  const doneSentAt = (c) => {
    const delivery = c.how === "done" ? pressedSend(c)?.delivery : undefined;
    return delivery && "sentAt" in delivery ? delivery.sentAt : undefined;
  };
  const unconfirmedReply = (c) => {
    const last = lastActions[c.id];
    return last?.action === "type" && last.at >= closedAt(c) && last.delivery?.state === "unconfirmed" ? last : null;
  };
  const replyAfter = (c) => {
    const last = lastActions[c.id];
    return last?.action === "type" && last.at >= closedAt(c) && last.delivery?.state !== "failed" && !(unconfirmedReply(c) && isHeld(c)) && isInPlace(c.id, last.at, false, last) ? last : null;
  };
  const isPressedAnswer = (c) => c.how === "answered" && lastActions[c.id]?.kind === "mark" && lastActions[c.id]?.at === closedAt(c);
  const isOwnClose = (c) => c.how === "done" || c.how === "dismissed" || isPressedAnswer(c);
  const isAnswerHeld = (c) => isPressedAnswer(c) && isHeldSend(lastActions[c.id]) && isUndoLeft(closedAt(c), now, settleWindowMs);
  const isHeld = (c) => {
    const since = replies[c.id];
    return since !== undefined && since <= closedAt(c) && !isOwnClose(c);
  };
  const isDiscarded = (c) => (discarded[c.id] ?? -Infinity) >= closedAt(c);
  const isHeldPressPlaced = (id) => {
    const last = lastActions[id];
    return last !== undefined && isHeldHandoff(last) && isInPlace(id, last.at, true, last);
  };
  const isPlaced = (c) => {
    const at = closedAt(c);
    return isHeldPressPlaced(c.id) || replyAfter(c) !== null || !isDiscarded(c) && (isHeld(c) || isInPlace(c.id, at, isAnswerHeld(c) || canUndoClose(c, at, now, settleWindowMs), pressedSend(c), doneSentAt(c)));
  };
  const placedItems = new Map(ledger.closed.filter((d) => d.item && !openIds.has(d.id) && isPlaced(d)).map((d) => [d.id, d]));
  const isFixSettled = (id) => {
    const last = lastActions[id];
    const hasLeft = isFixSent(last, sent) && !isHeldSend(last);
    return hasLeft && !isInPlace(id, last.at, isUndoLeft(last.at, now, settleWindowMs), last);
  };
  const placedFindings = new Map(ledger.closedFindings.filter((f) => !openIds.has(f.id) && !isFixSettled(f.id) && isPlaced(f)).map((f) => [f.id, f]));
  const placed = [...placedFindings.keys()].reduce(reopenFinding, [...placedItems.keys()].reduce(reopenItem, ledger));
  const { questions, tasks } = needsYouOrder(placed);
  const numbers = questionNumbers(ledger, ledger.turn + 1);
  const handOffState = (last, label) => ({
    is: "settled",
    label,
    at: last.at,
    canUndo: isHeldSend(last) && isUndoLeft(last.at, now, settleWindowMs),
    offersUndo: true,
    undoLabel: ROW_COPY.cancel,
    delivery: deliveryOf(last),
    closedAs: "handled",
    ...last.reply !== undefined ? { reply: last.reply } : {}
  });
  const stateOf = (id) => {
    const last = lastActions[id];
    const finding = last?.action === "address" ? placed.findings.find((f) => f.id === id) : undefined;
    const pressedLabel = finding ? fixLabel(finding) : last?.text;
    if (last && pressedLabel !== undefined && isHeldHandoff(last))
      return handOffState(last, pressedLabel);
    const closed = placedItems.get(id) ?? placedFindings.get(id);
    if (closed) {
      const at = closedAt(closed);
      const reply = replyAfter(closed);
      if (reply)
        return {
          is: "settled",
          label: doneLabel(reply),
          at: reply.at,
          canUndo: false,
          offersUndo: true,
          undoLabel: ROW_COPY.cancel,
          delivery: deliveryOf(reply),
          closedAs: closedState(closed),
          ...reply.reply !== undefined ? { reply: reply.reply } : {}
        };
      if (isHeld(closed))
        return { is: "held", label: heldLabel(closed, unconfirmedReply(closed), drafted.includes(id)), at };
      const send = pressedSend(closed);
      const state = closedRowState(closed, at, now, settleWindowMs, deliveryOf(send), isPressedAnswer(closed));
      return withSentAt(state, send);
    }
    if (finding && isFixSent(last, sent))
      return withSentAt(handOffState(last, fixLabel(finding)), last);
    return isHandedOff(last, turns) ? { is: "handedOff" } : { is: "open" };
  };
  const rowOf = (row) => {
    const state = stateOf(row.id);
    const last = lastThere(lastActions[row.id], row);
    const feedback = feedbackIn(row.id, state, last, notes[row.id], turns, now, row.item?.reportedAt);
    const actions = actionsOf(row, last, state, pressFeedbackIn(row.id, state, last, turns, now, row.item?.reportedAt), undoOut.includes(row.id), canScrollConversation);
    const held = state.is === "open" ? heldWorkOf(ledger.overview, row.id) : [];
    const isSettledByLast = state.is === "settled" && last?.at === state.at;
    const lastWhileOpen = isSettledByLast ? null : feedbackOf(row.id, last, undefined, turns, now, row.item?.reportedAt);
    const openAgeAt = (isSettledByLast ? last?.priorAgeAt : undefined) ?? rowAgeAt(lastWhileOpen, row.at);
    return {
      ...row,
      state,
      openAgeAt: state.is === "settled" ? openAgeAt : null,
      feedback,
      actions,
      optionDescriptions: optionDescriptionsOf(row.item, actions),
      holdsUpLine: held.length > 0 ? `${HOLDS_UP_TEXT} ${held.map((s) => s.name).join(", ")}` : null,
      contextLine: state.is === "open" ? row.item?.context ?? row.item?.instructions ?? null : null,
      earlierLine: state.is === "open" ? earlierLineOf(row.item?.earlier, now) : null
    };
  };
  const itemRow = (item) => {
    const n = numbers.get(item.id);
    return rowOf({
      id: item.id,
      type: item.kind,
      number: n ?? null,
      title: item.ask,
      at: item.at,
      detail: null,
      fileName: null,
      replyKind: item.kind === "question" ? "answer" : "reply",
      item,
      finding: null,
      steps: stepsOf(item, sessionPrs, otherMachine),
      otherMachine
    });
  };
  const questionRows = questions.map(itemRow);
  const taskRows = tasks.map(itemRow);
  const counted = [...questionRows, ...taskRows].filter(isWaitingRow);
  const kinds = Object.keys(FINDING_GROUPS);
  const byGroup = (a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind);
  const findingRows = [...placed.findings].filter((f) => !isFixSettled(f.id)).reverse().sort(byGroup).map((finding) => rowOf({
    id: finding.id,
    type: "finding",
    number: null,
    title: finding.title,
    at: finding.at,
    detail: finding.detail,
    fileName: finding.path ? baseName(finding.path) : null,
    replyKind: "reply",
    item: null,
    finding,
    steps: [],
    otherMachine
  }));
  return {
    needsYou: {
      count: counted.length,
      questions: questionRows,
      tasks: taskRows,
      pressOutSince: placingFor.needsYou.pressOutSince
    },
    findings: {
      count: findingRows.filter(isWaitingRow).length,
      pressOutSince: placingFor.findings.pressOutSince,
      rows: findingRows
    },
    status,
    collapsed
  };
}
function heldLabel(c, unconfirmed, isDrafted) {
  if (unconfirmed)
    return deliveryLabel("unconfirmed", doneLabel(unconfirmed), unconfirmed.reply);
  const why = c.how === "answered" ? `Answered: ${shortOutcome(c.outcome)}` : c.how === "claude" ? capitalized(shortOutcome(c.outcome)) : `Closed: ${shortOutcome(c.outcome)}`;
  return isDrafted ? `${why} · ${ROW_COPY.draftKept}` : why;
}
function footerError(tab, status, page) {
  if (tab === "prs")
    return null;
  if (tab !== "overview")
    return status.error;
  const isPageFailed = page?.sync.is === "stale" && page.sync.why === "failed";
  return isPageFailed ? page.syncText : status.error ?? page?.syncText ?? null;
}
var NEXT_TRY = " It tries again after the next reply.";
var FAILED_UPDATE_TEXT = {
  failed: `The inbox couldn't update from the agent's last reply. Questions, tasks and findings from it may be missing.${NEXT_TRY}`,
  "failed-again": `The inbox couldn't update from the agent's recent replies, even on a retry. Questions, tasks and findings from them may be missing.${NEXT_TRY}`,
  unreadable: `The inbox couldn't read this conversation. Questions, tasks and findings from the agent's last reply may be missing.${NEXT_TRY}`
};
function perTurnStatus(sync) {
  const why = sync.is === "stale" || sync.is === "unavailable" ? sync.why : null;
  const isQuiet = why === null || why === "read-failed" || why === "retrying" || why === "signed-out";
  const error = isQuiet ? null : FAILED_UPDATE_TEXT[why];
  return { error };
}

// ../core/view/sync-state.ts
var NO_SYNC_INPUTS = {
  isReadFailed: false,
  isFetchingPrs: false,
  turnReadFailedAt: null,
  isDemo: false
};
var FRESH = { is: "fresh" };
var PR_FRESH_MS = PR_SHARED_MS + PRS_REFRESH_MS + PR_POLL_MS + GH_TIMEOUT_MS;
function isRefusedForSignIn(record) {
  return record?.lastFailure?.cause === "sign-in" && record.recoveredAt === null;
}
function ledgerSync(s, inputs) {
  const p = s.presence;
  if (inputs.isReadFailed)
    return { is: "unavailable", why: "read-failed" };
  if (p.ledgerState === "current")
    return FRESH;
  const isUnreadable = !p.isUpdating && s.pending.length === 0 && p.isConversationUnreadable;
  if (isUnreadable)
    return { is: "unavailable", why: "unreadable" };
  if (p.ledgerState === "behind")
    return { is: "checking" };
  const isSignedOut = s.stop?.kind === "sign-in" || isRefusedForSignIn(s.callFailures.ledger);
  const why = p.isUpdating ? "retrying" : isSignedOut ? "signed-out" : p.failedAttempts > 1 ? "failed-again" : "failed";
  return { is: "stale", since: null, why };
}
function statusSync(s) {
  const isSignedOut = s.stop?.kind === "sign-in" || isRefusedForSignIn(s.callFailures?.status);
  if (s.overviewFailure && !isSignedOut)
    return { is: "stale", since: s.overviewFailure.at, why: "failed" };
  const o = s.ledger.overview;
  return o !== null && isStatusQuiet(o) ? { is: "stale", since: o.changedAt, why: "quiet" } : FRESH;
}
function turnSync(s, inputs) {
  const isUnknown = inputs.turnReadFailedAt !== null && s.presence.isTurnRunning;
  return isUnknown ? { is: "stale", since: inputs.turnReadFailedAt, why: "rollout-unread" } : FRESH;
}
function ghSync(prViews) {
  if (prViews.isGhMissing)
    return { is: "unavailable", why: "gh-missing" };
  if (prViews.isGlabMissing)
    return { is: "unavailable", why: "glab-missing" };
  if (prViews.isGhSignedOut)
    return { is: "unavailable", why: "gh-signed-out" };
  if (prViews.isGlabSignedOut)
    return { is: "unavailable", why: "glab-signed-out" };
  const { failure } = prViews;
  return failure ? { is: "stale", since: failure.at, why: { kind: "fetch-failed", failure } } : FRESH;
}
function prSync(view, failure, isFetching, now) {
  const readAt = view.fetchedAt ?? null;
  const isFailedSince = failure != null && (readAt === null || failure.at > readAt);
  const why = view.error ? "error" : isFailedSince ? "fetch-failed" : readAt === null || now - readAt >= PR_FRESH_MS ? "old" : null;
  if (why === null)
    return FRESH;
  return isFetching ? { is: "checking" } : { is: "stale", since: readAt, why };
}
function viewSync(s, now, inputs) {
  const isFetchingPrs = inputs.isFetchingPrs || s.prViews.isFetching === true;
  const prs = Object.fromEntries(Object.values(s.prViews.views).map((v) => [
    v.ref,
    inputs.isDemo ? FRESH : prSync(v, s.prViews.failure, isFetchingPrs, now)
  ]));
  return {
    ledger: ledgerSync(s, inputs),
    status: statusSync(s),
    turn: turnSync(s, inputs),
    gh: ghSync(s.prViews),
    prs
  };
}

// ../core/domain/preconditions.ts
var PRESS_LIFETIME_MS = 24 * 60 * 60000;
var REMOTE_PRESS_EXPIRY_MS = 2 * 60000;
function withRemoteExpiry(when, now, expiryMs = REMOTE_PRESS_EXPIRY_MS) {
  const deadline = now + expiryMs;
  let hasExpiry = false;
  const next = when.map((c) => {
    if (c.kind !== "expires-at")
      return c;
    hasExpiry = true;
    return { kind: "expires-at", at: Math.min(c.at, deadline) };
  });
  return hasExpiry ? next : [...next, { kind: "expires-at", at: deadline }];
}
var isRecord = (x) => typeof x === "object" && x !== null && !Array.isArray(x);
function canonical(value) {
  if (Array.isArray(value))
    return `[${value.map((v) => v === undefined ? "null" : canonical(v)).join(",")}]`;
  if (!isRecord(value))
    return JSON.stringify(value) ?? "null";
  const fields = Object.keys(value).filter((key) => value[key] !== undefined).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`);
  return `{${fields.join(",")}}`;
}
function hash(text) {
  let h1 = 3735928559;
  let h2 = 1103547991;
  for (let i = 0;i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ h1 >>> 16, 2246822507) ^ Math.imul(h2 ^ h2 >>> 13, 3266489909);
  h2 = Math.imul(h2 ^ h2 >>> 16, 2246822507) ^ Math.imul(h1 ^ h1 >>> 13, 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
}
function indexedRows(ledger) {
  const byId = (rows, which) => {
    const found = new Map;
    for (const row of rows)
      if (which === "last" || !found.has(row.id))
        found.set(row.id, row);
    return found;
  };
  return {
    items: byId(ledger.items, "first"),
    findings: byId(ledger.findings, "first"),
    closed: byId(ledger.closed, "last"),
    closedFindings: byId(ledger.closedFindings, "last")
  };
}
function fieldsOf(s, id, rows) {
  if (id === "session")
    return [s.stop, s.presence.turnsStarted];
  const l = s.ledger;
  if (id === "goal") {
    const o = l.overview;
    return [o?.goal?.text ?? null, o?.goalRemoved?.goal.text ?? null];
  }
  const item = rows ? rows.items.get(id) : l.items.find((row) => row.id === id);
  return [
    item ? { ...item, dialog: undefined } : null,
    (rows ? rows.findings.get(id) : l.findings.find((row) => row.id === id)) ?? null,
    (rows ? rows.closed.get(id) : l.closed.findLast((row) => row.id === id)) ?? null,
    (rows ? rows.closedFindings.get(id) : l.closedFindings.findLast((row) => row.id === id)) ?? null
  ];
}
var versionOf = (fields) => hash(canonical(fields));
function rowFieldReader(s, ids) {
  const ordinary = ids.size - Number(ids.has("session")) - Number(ids.has("goal"));
  const rows = ordinary > 1 ? indexedRows(s.ledger) : undefined;
  return (id) => fieldsOf(s, id, rows);
}
function rowVersions(s, ids) {
  const unique = new Set(ids);
  const read = rowFieldReader(s, unique);
  return Object.fromEntries(Array.from(unique, (id) => [id, versionOf(read(id))]));
}

// ../core/view/press-preconditions.ts
function drawnVersions(s, rowIds, prs) {
  return {
    rows: rowVersions(s, rowIds),
    prHeads: Object.fromEntries(prs.flatMap((pr) => pr.headSha === undefined ? [] : [[pr.ref, pr.headSha]]))
  };
}
function drawnPreconditions(view, p) {
  if (isPrPress(p)) {
    const sha = "ref" in p && p.action === "pr-merge" ? view.drawnVersions.prHeads[p.ref] : undefined;
    return "ref" in p && sha !== undefined ? [{ kind: "pr-head-sha", ref: p.ref, sha }] : [];
  }
  const version = view.drawnVersions.rows[p.id];
  return version === undefined ? [] : [{ kind: "row-version", row: p.id, version }];
}

// ../core/view/collapse.ts
var latest = (...times) => Math.max(-Infinity, ...times.filter((t) => typeof t === "number"));
function newsByRow({ ledger, prViews, lastActions }) {
  const pressed = (id) => lastActions[id]?.at;
  const prs = Object.values(prViews.views);
  const timed = (at, untimedUrl = null) => ({ at, untimedUrl, waiting: [] });
  return new Map([
    ...ledger.items.map((i) => [i.id, timed(latest(i.reportedAt, pressed(i.id)))]),
    ...ledger.findings.map((f) => [f.id, timed(latest(f.reopenedAt, pressed(f.id)))]),
    ...prs.flatMap((pr) => waitingThreads(pr).map((t) => {
      const id = prThreadId(pr, t);
      const untimedUrl = t.reply && t.reply.at === null ? t.reply.url : null;
      return [id, timed(latest(t.reply?.at, pressed(id)), untimedUrl)];
    })),
    ...prs.flatMap((pr) => listedChecks(pr).map((c) => {
      const id = prCheckId(pr, c);
      const untimedUrl = c.finishedAt === undefined ? c.url ?? "" : null;
      return [id, timed(latest(c.finishedAt, pressed(id)), untimedUrl)];
    })),
    ...[...waitingUnderParents(ledger)].map(([id, waiting]) => [id, { at: -Infinity, untimedUrl: null, waiting }])
  ]);
}
var isUnchanged = (news, c) => news !== undefined && news.at <= c.at && news.untimedUrl === (c.untimedUrl ?? null) && news.waiting.every((id) => c.waiting?.includes(id));
function collapsedRows(s) {
  if (!s.collapsed)
    return [];
  const entries = Object.entries(s.collapsed);
  if (entries.length === 0)
    return [];
  const news = newsByRow(s);
  return entries.flatMap(([id, c]) => isUnchanged(news.get(id), c) ? [id] : []);
}

// ../core/domain/status-prs.ts
var NO_PRS = { open: [], ended: new Set };
var prsHolding = (o, id) => Object.entries(o?.prSubjects ?? {}).flatMap(([ref, ids]) => ids.includes(id) ? [ref] : []);

// ../core/view/status-repeats.ts
function holdsEveryWordOf(text, name) {
  const said = stems(text);
  const words = stems(name);
  return words.size > 0 && [...words].every((w) => said.has(w));
}
function withoutRepeatedNow(page, o, isCollapsed) {
  const g = page.goal;
  const nowText = o?.head ? o.head.description || o.head.title : null;
  if (g === null || g.now === null || o === null || nowText === null)
    return page;
  const goalRows = statusListRows({ ...page, rows: [] }, isCollapsed);
  const drawnIds = new Set(goalRows.flatMap((r) => r.kind === "subject" ? [r.id] : []));
  const isRepeated = o.subjects.some((x) => drawnIds.has(x.id) && x.status === "working" && holdsEveryWordOf(`${x.name} ${x.text}`, nowText));
  return isRepeated ? { ...page, goal: { ...g, now: null } } : page;
}
function subjectInPlaceOf(o, m, items) {
  if (m.status === "dropped" || items.some((i) => o.askSubjects[i.id]?.includes(m.id)))
    return null;
  const isInStep = (x) => isOpen(m) ? isOpen(x) : x.status === "done";
  const alike = o.subjects.filter((x) => x.into === null && o.serves[x.id] === m.id && isInStep(x) && isNamedAlike(m.name, x.name));
  const [one, ...others] = alike;
  return one && others.length === 0 ? one : null;
}
var widerName = (milestoneName, subjectName) => stems(subjectName).size > stems(milestoneName).size ? subjectName : milestoneName;
function isTitleRepeated(title, subjects, rows) {
  const drawnIds = new Set(rows.flatMap((r) => r.kind === "subject" ? [r.id] : []));
  const work = subjects.filter((x) => x.into === null);
  if (work.filter(isOpen).length > 1)
    return false;
  return work.some((x) => isOpen(x) ? isNamedAlike(title, x.name) : drawnIds.has(x.id) && holdsEveryWordOf(title, x.name));
}
function headPart(head, goal, subjects, rows) {
  if (head === null || goal !== null && !goal.isMet)
    return [];
  const title = goal === null && isTitleRepeated(head.title, subjects, rows) ? null : head.title;
  const isPageSubject = goal === null && (head.description !== null || subjects.length > 0);
  return (rows.length > 0 || isPageSubject) && (title ?? head.description) !== null ? [{ kind: "part", id: "head", depth: 0, text: title, description: head.description }] : [];
}
var isHeldTone = (tone) => tone === "needsYou" || tone === "tasks";
function milestoneAsSubject(m, subjectRows, rest = [], restCount = 0, others = []) {
  const [row, ...under] = subjectRows;
  if (row?.kind !== "subject")
    return m;
  const isDelegateBlocked = row.mark === WAITS_ON_YOU_MARK.mark;
  const hasNoPieceStarted = row.mark === SUBJECT_MARKS.queued.mark && others.every((x) => x.status === "queued" || x.status === "dropped");
  const isUnstarted = hasNoPieceStarted && m.mark !== SUBJECT_MARKS.working.mark;
  const { mark, tone } = isDelegateBlocked || isUnstarted ? row : m;
  const work = [...under.map((r) => ("branch" in r) ? { ...r, branch: null } : r), ...rest];
  return {
    ...m,
    mark,
    tone: isHeldTone(m.tone) ? m.tone : tone,
    name: widerName(m.name, row.name),
    foldCount: work.length === 0 ? 0 : row.foldCount + restCount,
    text: row.text,
    was: row.was,
    rows: work,
    subject: row
  };
}

// ../core/view/goal-bar.ts
var stateOf = (m) => m.place === "done" ? "done" : m.place === "now" ? "under-way" : "to-come";
var heldTone = (m) => m.tone === "needsYou" || m.tone === "tasks" ? m.tone : null;
function goalBar(milestones, isMet) {
  const kept = milestones.filter((m) => m.place !== "dropped");
  if (kept.length === 0)
    return null;
  const done = kept.filter((m) => m.place === "done").length;
  return {
    segments: kept.map((m) => ({ state: stateOf(m), tone: isMet ? "success" : heldTone(m) })),
    slots: Math.max(MILESTONES_MAX, kept.length),
    label: `${done} of ${kept.length} ${kept.length === 1 ? "milestone" : "milestones"} done`
  };
}

// ../core/view/status-page-build.ts
function openWorkRows(prefix, { open, foldedOpen }, ctx, depth) {
  const rows = partRows(open, ctx, depth);
  if (foldedOpen.length < 2)
    return [...rows, ...partRows(foldedOpen, ctx, depth)];
  return [
    ...rows,
    {
      kind: "fold",
      id: `${prefix}open`,
      depth,
      ...SUBJECT_MARKS.queued,
      text: `${foldedOpen.length} more`,
      workIds: []
    }
  ];
}
function closedWorkRows(prefix, p, ctx, depth) {
  const rows = p.closed.flatMap((w) => w.kind === "subject" ? partRows([w.subject], ctx, depth) : [childRow(w.child, null, depth, finishedLine(w.child, ctx.now))]);
  return [...rows, ...namedFolds(prefix, p.named, depth)];
}
function partWithFolds(prefix, p, ctx, depth) {
  return [...openWorkRows(prefix, p, ctx, depth), ...closedWorkRows(prefix, p, ctx, depth)];
}
function buildGoalWithRows(args) {
  const { o, items, g, openMilestones, hasUnseenWork, ctx } = args;
  const savedOf = (m) => o?.milestones.find((x) => x.id === m.id);
  const isSeen = (m) => {
    const seenAt = o ? workSeenAt(o, m.id) : null;
    return seenAt !== null && (savedOf(m)?.changedAt ?? Infinity) <= seenAt;
  };
  const withRows = ({ milestone: m, work, loose }) => {
    const saved = savedOf(m);
    const workRows = (w) => openWorkRows(`${m.id}-`, w, ctx, 1);
    const ownLinks = (drawn) => linkRows(m.id, saved ? ctx.milestoneLinksOf(saved) : [], 1, null).filter((link) => !drawn.some((r) => r.kind === "link" && r.to.id === link.to.id));
    const hasOwnAsk = m.rows.length > 0;
    const inPlace = o && saved && loose.length === 0 && !hasOwnAsk ? subjectInPlaceOf(o, saved, items) : null;
    if (inPlace) {
      const isOther = (x) => x.id !== inPlace.id;
      const rest = { open: work.open.filter(isOther), foldedOpen: work.foldedOpen.filter(isOther) };
      const subjectRows = partRows([inPlace], ctx, 0);
      const restRows = workRows(rest);
      return milestoneAsSubject(m, subjectRows, [...ownLinks([...subjectRows, ...restRows]), ...restRows], rest.open.length + rest.foldedOpen.length, o?.subjects.filter((x) => x.into === null && isOther(x) && o.serves[x.id] === m.id));
    }
    const drawn = workRows(work);
    const rows = [...m.rows, ...ownLinks(drawn), ...loose, ...drawn];
    const workCount = work.open.length + work.foldedOpen.length + loose.length;
    return { ...m, rows, foldCount: rows.length === 0 ? 0 : workCount };
  };
  const milestones = openMilestones.map(withRows);
  const isAllSeen = g.isMet && !hasUnseenWork && g.milestones.every(isSeen);
  return {
    ...g,
    milestonesLine: isAllSeen ? metMilestonesLine(g.milestones) : null,
    bar: goalBar(g.milestones.map((m) => milestones.find((x) => x.id === m.id) ?? m), g.isMet),
    milestones
  };
}

// ../core/view/status-work-folds.ts
var FINISHED_ID = "finished-work";
var MORE_OPEN_ID = "more-open-work";
var isFinishedMilestone = (m) => m.place === "done" || m.place === "dropped";
function finishedText(counted) {
  const dropped = counted.filter((r) => r.kind === "subject" && r.mark === SUBJECT_MARKS.dropped.mark).length;
  const done = counted.length - dropped;
  return [...done > 0 ? [`${done} done`] : [], ...dropped > 0 ? [`${dropped} dropped`] : []].join(", ");
}
function workFold(id, rows) {
  const counted = rows.filter((r) => r.depth === 0);
  if (counted.length < 2)
    return rows;
  const text = id === FINISHED_ID ? finishedText(counted) : `${counted.length} more open`;
  return [{ kind: "work-fold", id, depth: 0, text, rows }];
}
function finishedFold(args) {
  const { o, items, milestones, work, ctx } = args;
  const saved = milestones.flatMap((row) => {
    const milestone = o.milestones.find((m) => m.id === row.id);
    return milestone ? [{ row, milestone }] : [];
  });
  const newestFirst = saved.sort((x, y) => (y.milestone.closedAt ?? y.milestone.changedAt) - (x.milestone.closedAt ?? x.milestone.changedAt));
  const sharing = new Set;
  const milestoneRows = newestFirst.flatMap(({ row, milestone }) => {
    const alike = subjectInPlaceOf(o, milestone, items);
    const isAlikeUnseen = work.some((w) => w.kind === "subject" && w.subject.id === alike?.id);
    if (alike && isAlikeUnseen) {
      sharing.add(alike.id);
      return partRows([alike], ctx, 0).map((r) => r.kind === "subject" && r.id === alike.id ? { ...r, id: milestone.id, name: widerName(milestone.name, r.name), standsFor: alike.id } : r);
    }
    const seenAt = workSeenAt(o, milestone.id);
    const isSeen = seenAt !== null && milestone.changedAt <= seenAt;
    return [
      {
        kind: "subject",
        id: row.id,
        depth: 0,
        mark: row.mark,
        tone: row.tone,
        isRunning: false,
        name: row.name,
        text: isSeen ? null : row.text,
        stall: null,
        merged: null,
        was: isSeen ? null : row.was,
        hasChildren: false,
        foldCount: 0,
        standsFor: null,
        ask: null
      }
    ];
  });
  const workRows = work.flatMap((w) => w.kind === "delegate" ? [childRow(w.child, null, 0, finishedLine(w.child, ctx.now))] : sharing.has(w.subject.id) ? [] : partRows([w.subject], ctx, 0));
  return workFold(FINISHED_ID, [...milestoneRows, ...workRows]);
}

// ../core/view/status-page.ts
var NEW_CLOSED_ROWS = 2;
var WAS_LABEL = "Prev: ";
var WAS_MARK = "↩";
var WAS_PREFIX = `${WAS_MARK} ${WAS_LABEL}`;
var STATUS_PLACES = ["held", "working", "waits-on-other", "queued", "closed"];
function statusPage(s, now, turn = { is: "fresh" }, collapsed = [], targets = NO_LINK_TARGETS) {
  const o = s.ledger.overview;
  const sync = statusSync(s);
  const subjects = (o?.subjects ?? []).filter((x) => x.into === null);
  const isNew = (x) => o === null || !isSubjectSeen(o, x);
  const heldIds = new Set(s.ledger.items.flatMap((i) => o?.askSubjects[i.id] ?? []));
  const isHeld = (x) => isOpen(x) && heldIds.has(x.id);
  const holdKindsOf = (x) => s.ledger.items.filter((i) => o?.askSubjects[i.id]?.includes(x.id)).map((i) => i.kind);
  const askSettingMarkOf = (x) => isHeld(x) ? askSettingMark(asksLinkedTo(s.ledger.items, o?.askSubjects ?? {}, x.id)) : null;
  const placeOf = (x) => isHeld(x) ? "held" : x.status === "done" || x.status === "dropped" ? "closed" : x.status;
  const pageOrder = (x, y) => STATUS_PLACES.indexOf(placeOf(x)) - STATUS_PLACES.indexOf(placeOf(y)) || y.changedAt - x.changedAt;
  const isTurnRunning = s.presence.isTurnRunning && turn.is === "fresh";
  const goalParts = goalPage(o, s.ledger.items, isTurnRunning);
  const finishedMilestones = (goalParts.goal?.milestones ?? []).filter(isFinishedMilestone);
  const openMilestones = (goalParts.goal?.milestones ?? []).filter((m) => !isFinishedMilestone(m));
  const servedBy = (x) => o?.goal ? o.serves[x.id] : undefined;
  const milestoneOf = (x) => openMilestones.find((m) => m.id === servedBy(x))?.id ?? null;
  const servesFinished = (x) => finishedMilestones.some((m) => m.id === servedBy(x));
  const isGoalOpen = goalParts.goal !== null && !goalParts.goal.isMet;
  const isGoalWork = (holder) => isGoalOpen || holder !== undefined && (milestoneOf(holder) !== null || !isOpen(holder) && servesFinished(holder));
  const isOutsideGoal = (holder) => {
    if (!isGoalOpen || holder !== undefined && milestoneOf(holder) !== null)
      return false;
    const isUnneeded = holder !== undefined && (servedBy(holder) === "none" || servesFinished(holder));
    return isUnneeded || openMilestones.length > 0;
  };
  const holderOf = (c) => subjects.find((x) => x.id === c.subjectId);
  const shownChildren = (o?.children ?? []).filter((c) => isChildShown(c, now, o === null ? null : workSeenAt(o, c.id))).sort((x, y) => (y.lastActivityAt ?? y.startedAt) - (x.lastActivityAt ?? x.startedAt));
  const live = shownChildren.filter((c) => isChildRunning(c, now));
  const finished = shownChildren.filter((c) => !isChildRunning(c, now));
  const hasChildRow = (x) => (isGoalWork(x) ? live : shownChildren).some((c) => c.subjectId === x.id);
  const canFold = (x) => !isHeld(x) && !isNew(x) && !hasChildRow(x);
  const laterIds = new Set(openMilestones.filter((m) => m.place === "later").map((m) => m.id));
  const isFoldedUnderLater = (x) => laterIds.has(milestoneOf(x) ?? "") && canFold(x);
  const open = subjects.filter((x) => isOpen(x) && !isOutsideGoal(x) && !isFoldedUnderLater(x)).sort(pageOrder);
  const foldable = open.filter(canFold);
  const folded = foldable.slice(Math.max(0, OPEN_SUBJECTS - (open.length - foldable.length)));
  const isFolded = (x) => folded.includes(x) || isFoldedUnderLater(x);
  const openIn = (part) => ({
    open: part.filter((x) => isOpen(x) && !isFolded(x)).sort(pageOrder),
    foldedOpen: part.filter((x) => isOpen(x) && isFolded(x)).sort(pageOrder)
  });
  const closedWork = (isIncluded) => {
    const isStoodFor = (x) => isNamedLikeSubject(x, childrenOf(shownChildren, x));
    const isApart = (c) => {
      const holder = holderOf(c);
      if (holder === undefined)
        return true;
      return isOpen(holder) ? isGoalWork(holder) && !isStoodFor(holder) : !isNew(holder);
    };
    return newestClosedFirst([
      ...subjects.filter((x) => !isOpen(x) && isNew(x) && isIncluded(x)).map((subject) => ({ kind: "subject", subject })),
      ...finished.filter((c) => isApart(c) && isIncluded(holderOf(c))).map((child) => ({ kind: "delegate", child }))
    ]);
  };
  const ctx = {
    isNew,
    isHeld,
    holdKindsOf,
    askSettingMarkOf,
    items: s.ledger.items,
    linksOf: (x) => isOpen(x) ? subjectLinksOf(x, isHeld(x), targets, prsHolding(o, x.id)) : [],
    milestoneLinksOf: (m) => isOpen(m) ? linksOf(m, targets, prsHolding(o, m.id)) : [],
    running: shownChildren,
    isFinishedApart: false,
    isTurnRunning,
    now
  };
  const goalCtx = { ...ctx, isFinishedApart: true };
  const listClosed = closedWork((holder) => !isGoalWork(holder));
  const drawnClosed = listClosed.slice(0, NEW_CLOSED_ROWS);
  const loose = live.filter((c) => {
    const holder = holderOf(c);
    const isHolderDrawn = drawnClosed.some((w) => w.kind === "subject" && w.subject === holder);
    return holder === undefined || !isOpen(holder) && !isHolderDrawn;
  });
  const looseRows = (children, depth) => children.map((c) => childRow(c, null, depth));
  const looseUnder = (milestoneId) => loose.filter((c) => {
    const holder = holderOf(c);
    return (holder === undefined ? null : milestoneOf(holder)) === milestoneId;
  });
  const goalWork = closedWork(isGoalWork);
  const goal = goalParts.goal && buildGoalWithRows({
    o,
    items: s.ledger.items,
    g: goalParts.goal,
    openMilestones: openMilestones.map((m) => ({
      milestone: m,
      work: openIn(subjects.filter((x) => milestoneOf(x) === m.id)),
      loose: looseRows(looseUnder(m.id), 1)
    })),
    hasUnseenWork: goalWork.length > 0,
    ctx: goalCtx
  });
  const finishedRows = o === null || goal === null ? [] : finishedFold({
    o,
    items: s.ledger.items,
    milestones: goal.milestonesLine === null ? finishedMilestones : [],
    work: goalWork,
    ctx: { ...goalCtx, running: finished }
  });
  const isBlocked = (c) => c.delegateState === "blocked";
  const apart = looseUnder(null);
  const looseOutside = apart.filter((c) => isOutsideGoal(holderOf(c)));
  const outside = subjects.filter((x) => isOpen(x) && isOutsideGoal(x)).sort(pageOrder);
  const waitsOnPerson = (x) => isHeld(x) || childrenOf(live, x).some(isBlocked);
  const listed = openIn(subjects.filter((x) => milestoneOf(x) === null && !isOutsideGoal(x)));
  const looseListed = looseRows(apart.filter((c) => !isOutsideGoal(holderOf(c))), 0);
  const goalRows = () => [
    ...looseListed,
    ...partRows(listed.open, goalCtx, 0),
    ...looseRows(looseOutside.filter(isBlocked), 0),
    ...partRows(outside.filter(waitsOnPerson), goalCtx, 0),
    ...workFold(MORE_OPEN_ID, [
      ...looseRows(looseOutside.filter((c) => !isBlocked(c)), 0),
      ...partRows([...listed.foldedOpen, ...outside.filter((x) => !waitsOnPerson(x))].sort(pageOrder), goalCtx, 0)
    ]),
    ...finishedRows
  ];
  const head = o?.head ? { title: o.head.title, description: textBeyondName(o.head.title, o.head.description) } : null;
  const headedRows = () => {
    const part = { ...listed, closed: drawnClosed, named: listClosed.slice(NEW_CLOSED_ROWS) };
    const list = [...looseListed, ...partWithFolds("", part, ctx, 0)];
    return [...finishedRows, ...headPart(head, goalParts.goal, subjects, list), ...list];
  };
  const rows = isGoalOpen ? goalRows() : headedRows();
  return withoutRepeatedNow({
    isEmpty: rows.length === 0 && goal === null && !goalParts.canRestoreGoal,
    head,
    ...goalParts,
    goal,
    rows,
    sync,
    syncText: statusSyncText(sync, now)
  }, o, (id) => collapsed.includes(id));
}
function seenWorkIds(row) {
  if (row.kind === "fold")
    return row.workIds;
  if (row.kind === "child")
    return [row.id];
  if (row.kind !== "subject")
    return [];
  return row.standsFor === null ? [row.id] : [row.id, row.standsFor];
}
function seenMilestoneIds(m) {
  return [m.id, ...m.subject ? seenWorkIds(m.subject) : []];
}

// ../core/view/session-view.ts
var PRESS_TIMEOUT_MS = 60000;
function withoutStaleResult(last, now) {
  if (last.result?.state !== "pending" || now - last.result.at < PRESS_TIMEOUT_MS)
    return last;
  const { result: _result, ...rest } = last;
  return rest;
}
function withoutStalePending(lastActions, now) {
  return Object.fromEntries(Object.entries(lastActions).map(([id, last]) => [id, withoutStaleResult(last, now)]));
}
var STORED_KEYS = new Set([
  "id",
  "collapsed",
  "press",
  "drawnVersions",
  "sendingReplies",
  "item",
  "finding",
  "option"
]);
function sessionView(...session) {
  return drawableView(undrawableView(...session));
}
function drawableView({ undrawable }) {
  return withDrawableText(undrawable, (key) => STORED_KEYS.has(key));
}
function undrawableView(s, now, settleWindowMs, holds = NO_HOLDS, notes = {}, canScrollConversation = false, inputs = NO_SYNC_INPUTS, otherMachine = null, versionsOf = s) {
  const l = s.ledger;
  const lastActions = withoutStalePending(s.lastActions, now);
  const sync = viewSync(s, now, inputs);
  const collapsed = collapsedRows(s);
  const linked = sessionPrs(s);
  const inbox = inboxView({
    ledger: l,
    lastActions,
    sent: s.sent,
    notes,
    turns: s.presence,
    sessionPrs: linked,
    settleWindowMs,
    status: perTurnStatus(sync.ledger),
    now,
    ...holds,
    lastTypedMessageAt: s.presence.lastTypedMessageAt,
    collapsed,
    canScrollConversation,
    otherMachine
  });
  const prs = prTabOf(s, lastActions, now, holds, settleWindowMs, sync.gh);
  const { tracked, repo } = linked;
  const rowIds = [...allRows(inbox).map((r) => r.id), GOAL_KEYS_ID, "session"];
  const sendingReplies = s.sent.flatMap((send) => {
    const last = send.row ? lastActions[send.row] : undefined;
    const isSending = send.phase === "attempting" && last?.action === "type" && last.delivery?.state === "unconfirmed" && last.delivery.id === send.deliveryId;
    return isSending && send.row ? [send.row] : [];
  });
  const undrawable = {
    ...sendingReplies.length > 0 && { sendingReplies },
    ...inbox,
    lastActions,
    turns: { turnsStarted: s.presence.turnsStarted, turnsApplied: s.presence.turnsApplied },
    prs,
    statusPage: statusPage(s, now, sync.turn, collapsed, {
      prs: openPrViews(prs.drawn).filter((pr) => pr.state === "OPEN").map((pr) => ({
        id: prMarkId(pr.ref),
        ref: pr.ref,
        number: pr.number,
        title: pr.title,
        isDraft: pr.isDraft,
        summary: prSummary(pr, prSyncOf(sync, pr.ref), threadSentIn(lastActions)),
        isOnTab: true
      })),
      endedPrs: endedLinkedPrs(s).map((pr) => ({
        id: prMarkId(pr.ref),
        ref: pr.ref,
        number: Number(parseRef(pr.ref).number),
        title: pr.title ?? "",
        isDraft: false,
        summary: pr.how === "merged" ? PR_MERGED_LABEL : PR_CLOSED_LABEL,
        isOnTab: prs.drawn.some((d) => d.pr.ref === pr.ref)
      })),
      knownPrs: [...new Set(tracked.map((pr) => pr.ref))],
      findings: inbox.findings.rows.flatMap((r) => r.finding && r.state.is !== "settled" ? [r.finding] : []),
      repo
    }),
    sync,
    drawnVersions: drawnVersions(versionsOf, rowIds, prs.drawn.map((d) => d.pr))
  };
  return { undrawable };
}
function showsRunningMark(v, shown, isHelpShown, now) {
  if (isHelpShown)
    return MARK_LEGEND.some((m) => m.isRunning);
  if (!isRowTab(shown))
    return hasRunningMark(v.statusPage);
  if (shown === "prs")
    return isPrTabRunning(openPrViews(v.prs.drawn), v.lastActions, now);
  return isRowTabRunning(v, shown) || v.sync.ledger.is === "checking";
}
function prTabOf(s, lastActions, now, { shownSince, timesAway, listInput, undoShown, undoOut }, settleWindowMs, gh) {
  const pressOutSince = earliestOf(Object.entries(lastActions).map(([id, last]) => isPrRowId(id) ? prTabHoldSince(feedbackOf(id, last, undefined, s.presence, now)) : null));
  const drawn = drawnPrs(s.prViews, s.ledger, lastActions, {
    shownSince,
    timesAway,
    lastTypedMessageAt: s.presence.lastTypedMessageAt,
    listInput,
    now,
    settleWindowMs,
    undoShown,
    undoOut,
    pressOutSince
  });
  const isSent = threadSentIn(lastActions);
  return {
    drawn,
    branchRef: s.prViews.branchRef,
    count: drawn.filter((d) => d.state.is === "open" && prNeedsYou(d.pr, isSent)).length,
    olderText: olderPrsText(s.prViews, s.ledger),
    order: prOrderView(s.ledger.prOrder, drawn, { lastActions, turns: { turnsStarted: s.presence.turnsStarted, turnsApplied: s.presence.turnsApplied }, now }, shownSince),
    gh,
    refresh: prRefreshView({ ...s.prViews, isGhMissing: s.prViews.isGhMissing === true }, s.ledger, { lastActions, turns: { turnsStarted: s.presence.turnsStarted, turnsApplied: s.presence.turnsApplied }, now }, shownSince),
    clear: prClearActions(s.prViews, s.ledger),
    pressOutSince
  };
}
var lastActionKey = (view, id) => JSON.stringify(view?.lastActions[id] ?? null);

// ../core/view/fold-all.ts
var statusFoldsOf = (view) => {
  const page = view.statusPage;
  const milestones = shownMilestones(page.goal);
  const rows = [...milestones.flatMap((m) => m.rows), ...page.rows];
  const workFolds = rows.filter((r) => r.kind === "work-fold");
  const parentsIn = (list) => list.filter((r) => r.kind === "subject" && r.foldCount > 0).map((r) => r.id);
  const inWorkFolds = parentsIn(workFolds.flatMap((f) => f.rows));
  const parentIds = [...milestones.filter((m) => m.foldCount > 0).map((m) => m.id), ...parentsIn(rows), ...inWorkFolds];
  return {
    statusFolds: workFolds.map((f) => f.id),
    parents: [...new Set(parentIds)],
    parentsInWorkFolds: inWorkFolds
  };
};
function tabFolds(view, tab) {
  const none = { statusFolds: [], parents: [], rows: [] };
  if (tab === "overview")
    return { ...none, ...statusFoldsOf(view) };
  if (tab === "prs") {
    return {
      ...none,
      rows: prRowWaits(openPrViews(view.prs.drawn), view.lastActions).map((r) => r.id)
    };
  }
  const live = new Set((tab === "needsYou" ? [...view.needsYou.questions, ...view.needsYou.tasks] : view.findings.rows).filter((r) => r.state.is !== "settled").map((r) => r.id));
  return {
    ...none,
    rows: listWaits(view)[tab].flatMap((r) => live.has(r.id) ? [r.id] : [])
  };
}
function isAnyFoldOpen(folds, state) {
  const isOpen = (id) => !state.collapsed.includes(id);
  const shownParents = folds.parents.filter((id) => !folds.parentsInWorkFolds?.includes(id));
  return folds.statusFolds.some((id) => state.statusUnfolded.includes(id)) || shownParents.some(isOpen) || folds.rows.some(isOpen);
}
function isFoldAllOpening(isAnyOpen, isOpening) {
  return isOpening ?? !isAnyOpen;
}
function foldAll(folds, state, isOpening) {
  const opening = isFoldAllOpening(isAnyFoldOpen(folds, state), isOpening);
  const set = (list, these) => opening ? [...list, ...these.filter((t) => !list.includes(t))] : list.filter((t) => !these.includes(t));
  const collapsible = [...folds.parents, ...folds.rows];
  return {
    statusUnfolded: set(state.statusUnfolded, folds.statusFolds),
    collapses: collapsible.flatMap((id) => state.collapsed.includes(id) === opening ? [{ id, isCollapsed: !opening }] : [])
  };
}
function foldAllOn(view, tab, drawn, isOpening) {
  return foldAll(tabFolds(view, tab), drawn, isOpening);
}

// ../core/view/ui-controller-types.ts
var DEMO_REPLY_MS = SETTLED_MS;
var COLLAPSE_WAIT_MS = 30000;
var MAX_KEPT_UI = 20;
var ROW_TAB_IDS = ["needsYou", "findings", "prs"];
var NO_UI_CURSOR = { id: null, index: -1, guard: null };
var NO_FACTS = { isFetchingPrs: false, hasAsksBlocker: false, lastTypedMessageAt: null };
function freshUi(config, tab = "needsYou") {
  return {
    config,
    host: NO_FACTS,
    tab,
    isHelpShown: false,
    shownSince: null,
    timesAway: [],
    isVisible: true,
    isOpening: false,
    opensOnAsks: false,
    isFirstOpen: false,
    rowsSeen: {},
    heldArrivals: {},
    newRows: {},
    closedSeen: {},
    pendingResults: [],
    selection: { needsYou: NO_UI_CURSOR, findings: NO_UI_CURSOR, prs: NO_UI_CURSOR },
    statusSelection: null,
    waitingSeen: {},
    heldClose: {},
    restoring: null,
    collapses: {},
    handOffOpened: null,
    repliedOn: null,
    statusUnfolded: [],
    optionsShown: [],
    typing: null,
    drafts: {},
    discarded: {},
    pressesOut: {},
    nextPressId: 1,
    sentReplies: {},
    notes: {},
    errors: {},
    notice: null,
    listInput: null,
    undoSeen: {},
    demoReplies: []
  };
}
var withCommands = (ui, ...commands) => ({ ui, commands });
function chain(start, ...steps) {
  return steps.reduce((acc, step) => {
    const next = step(acc.ui);
    return { ui: next.ui, commands: [...acc.commands, ...next.commands] };
  }, start);
}

// ../core/view/ui-controller-sent-reply.ts
var isReplySaved = (sent, last) => last !== undefined && last.at !== sent.atBefore && last.reply?.trim() === sent.text;
function isReplyWaiting(sent, last) {
  const state = last?.delivery?.state;
  return isReplySaved(sent, last) && (state === "held" || state === "queued");
}
function replyDeliveryId(sent, last) {
  if (sent.deliveryId || !isReplySaved(sent, last))
    return sent.deliveryId;
  return last?.delivery?.state === "unconfirmed" ? last.delivery.id : undefined;
}
function opensWithoutSentText(sent, view, row, isOut) {
  if (sent.isDraftCleared)
    return false;
  const last = view?.lastActions[row];
  if (!isReplySaved(sent, last))
    return isOut;
  const sending = sent.isDraftCleared === undefined && last?.delivery?.state === "unconfirmed" && (isOut || view?.sendingReplies?.includes(row) === true);
  return isReplyWaiting(sent, last) || sending;
}
var isReplyUnsent = (sent, last) => isReplySaved(sent, last) || !sent.isConfirmed || sent.deliveryId !== undefined && last?.priorReply?.id === sent.deliveryId && !last.priorReply.arrived;
function isReplyTaken(ui, view, r) {
  const sent = ui.sentReplies[r.id];
  const last = view.lastActions[r.id];
  const isRead = r.feedback?.is === "queued" || r.feedback?.is === "done";
  const out = Object.values(ui.pressesOut).findLast((p) => p.isReply && p.rowId === r.id);
  const isSaved = sent === undefined ? last?.at !== out?.atBefore : isReplySaved(sent, last);
  return isRead && isSaved;
}

// ../core/view/ui-controller-selection.ts
var opensFor2 = (r) => r.isWaiting && !r.isCollapsed;
function handedOffIds(ui, view) {
  const replying = new Set(Object.values(ui.pressesOut).flatMap((p) => p.isReply ? [p.rowId] : []));
  const isWaitingOnHost = (r) => replying.has(r.id) && !isReplyTaken(ui, view, r);
  return allRows(view).flatMap((r) => r.state.is === "handedOff" && !isWaitingOnHost(r) ? [r.id] : []);
}
function savedCollapsedOf(ui, view) {
  const collapsed = new Set(view.collapsed);
  for (const [id, c] of Object.entries(ui.collapses)) {
    if (c.isCollapsed)
      collapsed.add(id);
    else
      collapsed.delete(id);
  }
  return collapsed;
}
function collapsedOf(ui, view) {
  const collapsed = savedCollapsedOf(ui, view);
  const shownOpen = [ui.handOffOpened?.id, ui.typing];
  for (const id of handedOffIds(ui, view))
    if (!shownOpen.includes(id))
      collapsed.add(id);
  return [...collapsed];
}
function tabWaits(ui, view, tab) {
  const collapsed = collapsedOf(ui, view);
  if (tab === "prs")
    return prRowWaits(openPrViews(view.prs.drawn), view.lastActions, collapsed);
  return listWaits({ ...view, collapsed })[tab];
}
function isListInUse(ui, now) {
  return ui.listInput !== null && now - ui.listInput.last < FOLD_QUIET_MS;
}
function selectedOf(ui, view, tab) {
  if (!isRowTab(tab))
    return ui.statusSelection;
  const cursor = ui.selection[tab];
  return cursor.id ?? tabWaits(ui, view, tab).find(opensFor2)?.id ?? null;
}
function openRowOf(ui, view, tab) {
  if (!isRowTab(tab))
    return null;
  const id = selectedOf(ui, view, tab);
  return id !== null && !collapsedOf(ui, view).includes(id) ? id : null;
}
function isGuardedRow(ui, tab, id, now) {
  if (!isRowTab(tab))
    return false;
  const { id: cursorId, guard } = ui.selection[tab];
  return cursorId === id && guard !== null && now < guard.at + PRESS_GUARD_MS;
}
function isGuardedPress(ui, tab, id, by, now) {
  if (!isRowTab(tab))
    return false;
  const { id: cursorId, guard, pressMovedAt } = ui.selection[tab];
  const isJustMoved = pressMovedAt !== undefined && now < pressMovedAt + PRESS_GUARD_MS;
  const isKeyHeld = by === "key" && cursorId === id && isJustMoved;
  return isKeyHeld || isGuardedRow(ui, tab, id, now) && guard?.by === by;
}
var withCursor = (ui, tab, cursor) => {
  const opened = ui.handOffOpened ?? null;
  const repliedOn = ui.repliedOn ?? null;
  const isLeft = opened !== null && opened.tab === tab && opened.id !== cursor.id;
  const isReplyLeft = repliedOn !== null && repliedOn.tab === tab && repliedOn.id !== cursor.id;
  const isSecondClickDropped = cursor.guard?.by === "click" && ui.config.countsClicks;
  const guard = isSecondClickDropped ? null : cursor.guard;
  const selection = { ...ui.selection, [tab]: { ...cursor, guard } };
  return { ...ui, selection, handOffOpened: isLeft ? null : opened, repliedOn: isReplyLeft ? null : repliedOn };
};
function waitingFrom(waits, index) {
  const opening = waits.flatMap((r, i) => opensFor2(r) ? [{ id: r.id, index: i }] : []);
  return opening.find((r) => r.index >= index) ?? opening.filter((r) => r.index < index).pop() ?? { id: null, index: -1 };
}
function isClosedByPerson(ui, view, id, now) {
  const lastAt = view.lastActions[id]?.at;
  return Object.values(ui.pressesOut).some((p) => p.rowId === id) || lastAt !== undefined && lastAt >= now - SETTLED_MS;
}
function movedOff(ui, view, tab, closedId, index, now) {
  const next = waitingFrom(tabWaits(ui, view, tab), index);
  const isClosedByClick = Object.values(ui.pressesOut).some((p) => p.rowId === closedId && p.by === "click");
  const isRepliedByClick = ui.repliedOn?.id === closedId && ui.repliedOn.by === "click";
  const guard = isClosedByClick || isRepliedByClick ? { by: "click", at: now } : null;
  const isMovedByPress = ui.repliedOn?.id === closedId || isClosedByPerson(ui, view, closedId, now);
  const cursor = { ...next, guard, ...isMovedByPress ? { pressMovedAt: now } : {} };
  const moved = withCursor(ui, tab, cursor);
  const isShown = ui.tab === tab && next.id !== null;
  return withCommands(moved, ...isShown ? [{ kind: "reveal", tab, id: next.id, closedId }] : []);
}
function moveOnFromReply(ui, view, now) {
  const repliedOn = ui.repliedOn ?? null;
  if (repliedOn === null || !handedOffIds(ui, view).includes(repliedOn.id))
    return withCommands(ui);
  const { tab, id } = repliedOn;
  const index = tabWaits(ui, view, tab).findIndex((r) => r.id === id);
  return movedOff(ui, view, tab, id, index, now);
}
var hasMovedSinceReply = (ui, id) => ui.repliedOn?.id !== id && Object.values(ui.pressesOut).some((p) => p.isReply && p.rowId === id);
function readCursors(ui, view, added, now) {
  const opened = ui.handOffOpened ?? null;
  const isOpenedDone = opened !== null && !handedOffIds(ui, view).includes(opened.id);
  let step = settleHeldClose(isOpenedDone ? { ...ui, handOffOpened: null } : ui, view, now);
  for (const tab of ROW_TAB_IDS) {
    const waits = tabWaits(step.ui, view, tab);
    const cursor = step.ui.selection[tab];
    const index = cursor.id === null ? -1 : waits.findIndex((r) => r.id === cursor.id);
    const wasOnRow = cursor.index >= 0;
    const isGone = cursor.id !== null && wasOnRow && index < 0;
    const wasWaiting = cursor.id !== null && (step.ui.waitingSeen[tab] ?? []).includes(cursor.id);
    const hasStopped = !isGone && wasWaiting && waits[index]?.isWaiting === false;
    const isFieldOpen = cursor.id !== null && step.ui.typing === cursor.id;
    const isHeldForReply = cursor.id !== null && allRows(view).some((r) => r.id === cursor.id && r.state.is === "held");
    let next = step.ui;
    let commands = step.commands;
    const isBackOnReply = hasStopped && cursor.id !== null && hasMovedSinceReply(step.ui, cursor.id);
    if ((isGone || hasStopped) && !isFieldOpen && !isHeldForReply && !isBackOnReply && cursor.id !== null) {
      const isHeld = hasStopped && !isClosedByPerson(next, view, cursor.id, now) && isListInUse(next, now);
      if (isHeld)
        next = { ...next, heldClose: { ...next.heldClose, [tab]: cursor.id } };
      else {
        const moved = movedOff(next, view, tab, cursor.id, isGone ? cursor.index : index, now);
        next = moved.ui;
        commands = [...commands, ...moved.commands];
      }
    } else if (index >= 0 && index !== cursor.index)
      next = withCursor(next, tab, { ...cursor, index });
    const picked = next.selection[tab].id;
    const isOpenRowUnseen = picked === null && next.shownSince === null;
    const isPickedFieldOpen = picked !== null && next.typing === picked;
    const arrived = isOpenRowUnseen || isPickedFieldOpen ? null : openOnArrival(waits, picked, added[tab] ?? []);
    if (arrived !== null)
      next = withCursor(next, tab, { id: arrived, index: waits.findIndex((r) => r.id === arrived), guard: null });
    next = { ...next, waitingSeen: { ...next.waitingSeen, [tab]: waits.filter((r) => r.isWaiting).map((r) => r.id) } };
    step = { ui: next, commands };
  }
  return step;
}
var without = (byKey, key) => {
  const { [key]: _gone, ...rest } = byKey;
  return rest;
};
function settleHeldClose(ui, view, now) {
  let step = withCommands(ui);
  for (const tab of ROW_TAB_IDS) {
    const id = step.ui.heldClose[tab];
    if (id === undefined)
      continue;
    const cleared = { ...step.ui, heldClose: without(step.ui.heldClose, tab) };
    const cursor = step.ui.selection[tab];
    const waits = tabWaits(step.ui, view, tab);
    const index = waits.findIndex((r) => r.id === id);
    const isStillWaiting = waits[index]?.isWaiting === true;
    if (cursor.id !== id || isStillWaiting)
      step = { ui: cleared, commands: step.commands };
    else if (index < 0 || !isListInUse(step.ui, now)) {
      const moved = movedOff(cleared, view, tab, id, index >= 0 ? index : cursor.index, now);
      step = { ui: moved.ui, commands: [...step.commands, ...moved.commands] };
    }
  }
  return step;
}
function selectRow(ui, view, tab, id, by, now) {
  if (!isRowTab(tab))
    return { ...ui, statusSelection: id };
  const index = id === null ? -1 : tabWaits(ui, view, tab).findIndex((r) => r.id === id);
  const guard = by === "click" ? { by, at: now } : null;
  const typing = ui.typing !== null && ui.typing !== id ? null : ui.typing;
  const heldClose = without(ui.heldClose, tab);
  return { ...withCursor(ui, tab, { id, index, guard }), typing, heldClose };
}
function stepStartOnPr(view, id, by, ids) {
  const prs = openPrViews(view.prs.drawn);
  const at = prs.findIndex((pr) => prMarkId(pr.ref) === id);
  if (at < 0)
    return null;
  const rowsOf = (views) => new Set(prRowWaits(views, view.lastActions).map((r) => r.id));
  const [before, after] = [rowsOf(prs.slice(0, at)), rowsOf(prs.slice(at))];
  const firstAfter = ids.findIndex((x) => after.has(x));
  const gap = firstAfter >= 0 ? firstAfter : ids.findLastIndex((x) => before.has(x)) + 1;
  return by === 1 ? gap - 1 : gap;
}
function stepSelection(ui, view, by, ids, now) {
  const selected = selectedOf(ui, view, ui.tab) ?? "";
  const listedAt = ids.indexOf(selected);
  const at = listedAt < 0 ? stepStartOnPr(view, selected, by, ids) ?? listedAt : listedAt;
  const next = steppedIndex(at, by, ids.length);
  const id = ids[next];
  return id === undefined ? ui : selectRow(ui, view, ui.tab, id, "key", now);
}
function collapseRow(ui, view, id, isCollapsed, now) {
  const tab = ui.tab;
  const isHandedOff = isRowTab(tab) && handedOffIds(ui, view).includes(id);
  if (isHandedOff && !savedCollapsedOf(ui, view).has(id)) {
    const opened = isCollapsed ? null : { tab, id };
    return withCommands({ ...ui, handOffOpened: opened, typing: isCollapsed && ui.typing === id ? null : ui.typing });
  }
  let next = { ...ui, collapses: { ...ui.collapses, [id]: { isCollapsed, at: now } } };
  if (isCollapsed && next.repliedOn?.id === id)
    next = { ...next, repliedOn: null };
  if (isHandedOff && isRowTab(tab))
    next = { ...next, handOffOpened: isCollapsed ? null : { tab, id } };
  if (isCollapsed && next.typing === id)
    next = { ...next, typing: null };
  if (isCollapsed && isRowTab(tab) && ui.selection[tab].id === null && selectedOf(ui, view, tab) === id)
    next = withCursor(next, tab, { id, index: tabWaits(ui, view, tab).findIndex((r) => r.id === id), guard: null });
  return withCommands(next, { kind: "save-collapse", id, isCollapsed });
}
function titlePress(ui, view, id, by, now) {
  const tab = ui.tab;
  if (!isRowTab(tab))
    return withCommands(ui);
  if (collapsedOf(ui, view).includes(id)) {
    const expanded = collapseRow(ui, view, id, false, now);
    return { ...expanded, ui: selectRow(expanded.ui, view, tab, id, by, now) };
  }
  if (selectedOf(ui, view, tab) !== id)
    return withCommands(selectRow(ui, view, tab, id, by, now));
  return isGuardedPress(ui, tab, id, by, now) ? withCommands(ui) : collapseRow(ui, view, id, true, now);
}
var withOnly = (list, x, isIn) => isIn ? list.includes(x) ? [...list] : [...list, x] : list.filter((y) => y !== x);
function setStatusFold(ui, id, isOpen) {
  return { ...ui, statusUnfolded: withOnly(ui.statusUnfolded, id, isOpen) };
}
function foldAll2(ui, view, isOpening, now) {
  const drawn = { statusUnfolded: ui.statusUnfolded, collapsed: collapsedOf(ui, view) };
  const change = foldAllOn(view, ui.tab, drawn, isOpening);
  const waiting = handedOffIds(ui, view);
  const collapses = change.collapses.filter((c) => c.isCollapsed || !waiting.includes(c.id));
  const start = { ...ui, statusUnfolded: change.statusUnfolded };
  return collapses.reduce((acc, c) => {
    const next = collapseRow(acc.ui, view, c.id, c.isCollapsed, now);
    return { ui: next.ui, commands: [...acc.commands, ...next.commands] };
  }, withCommands(start));
}
function selectRestored(ui, view, now) {
  const restoring = ui.restoring;
  if (restoring === null)
    return withCommands(ui);
  const tab = ROW_TAB_IDS.find((t) => tabWaits(ui, view, t).some((r) => r.id === restoring.id && r.isWaiting));
  if (tab === undefined)
    return withCommands(ui);
  const { id, reply } = restoring;
  const draft = ui.drafts[id];
  const isKept = reply === undefined || draft !== undefined && hasWords(draft);
  const drafts = isKept ? ui.drafts : { ...ui.drafts, [id]: { text: reply, since: now } };
  const cleared = { ...ui, drafts, restoring: null };
  if (ui.typing !== null && ui.typing !== id)
    return withCommands(cleared);
  const index = tabWaits(ui, view, tab).findIndex((r) => r.id === id);
  const guard = restoring.by === "click" ? { by: "click", at: now } : null;
  const typing = reply === undefined ? ui.typing : id;
  const moved = withCursor({ ...cleared, typing }, tab, { id, index, guard });
  const focus = reply === undefined ? [] : [{ kind: "focus-field", id }];
  return withCommands(moved, ...ui.tab === tab ? [{ kind: "reveal", tab, id, closedId: null }] : [], ...focus);
}

// ../core/view/ui-controller-reply.ts
function holdsOf(ui, now) {
  const undoOut = Object.values(ui.pressesOut).flatMap((p) => p.action === "undo" || p.action === "pr-undo" ? [p.rowId] : []);
  const undoShown = ui.config.undoClock === "first-read" ? Object.entries(ui.undoSeen).flatMap(([id, at]) => at + SETTLED_MS > now ? [id] : []) : undefined;
  return {
    replies: heldReplies(ui.typing, ui.drafts),
    drafted: draftedRows(ui.drafts),
    discarded: keptDiscards(ui.discarded, ui.shownSince),
    shownSince: ui.shownSince,
    timesAway: ui.timesAway,
    listInput: ui.listInput,
    ...undoShown === undefined ? {} : { undoShown },
    undoOut
  };
}
var isListed = (view, id) => allRows(view).some((r) => r.id === id) || prRowIds(view.prs.drawn).includes(id);
var isSentDraft = (ui, id) => ui.sentReplies[id] !== undefined && ui.drafts[id]?.text.trim() === ui.sentReplies[id].text;
function openField(ui, view, id, seed, now) {
  const sent = ui.sentReplies[id];
  const isWaitingReply = sent !== undefined && isSentDraft(ui, id) && opensWithoutSentText(sent, view, id, ui.pressesOut[sent.pressId]?.rowId === id);
  const kept = isWaitingReply ? undefined : ui.drafts[id];
  const draft = seed !== undefined ? { text: seed, since: now } : kept ?? { text: "", since: now };
  const sentReplies = isWaitingReply ? { ...ui.sentReplies, [id]: { ...sent, isDraftCleared: true } } : ui.sentReplies;
  let next = { ...ui, typing: id, drafts: { ...ui.drafts, [id]: draft }, sentReplies, repliedOn: null };
  const tab = ui.tab;
  if (isRowTab(tab) && ui.selection[tab].id === null && selectedOf(ui, view, tab) === id)
    next = withCursor(next, tab, { id, index: tabWaits(ui, view, tab).findIndex((r) => r.id === id), guard: null });
  return withCommands(next, { kind: "focus-field", id });
}
function editDraft(ui, id, text, now) {
  return { ...ui, drafts: { ...ui.drafts, [id]: { text, since: ui.drafts[id]?.since ?? now } } };
}
function closeField(ui, view, id, isDiscard, now) {
  const typing = ui.typing === id ? null : ui.typing;
  if (!isDiscard)
    return withCommands(releasedDrafts({ ...ui, typing }, view, now));
  const { [id]: _draft, ...drafts } = ui.drafts;
  const { [id]: _sent, ...others } = ui.sentReplies;
  const sentReplies = isSentDraft(ui, id) ? others : ui.sentReplies;
  const next = releasedDrafts({ ...ui, typing, drafts, sentReplies }, view, now);
  const isReplyBack = next.drafts[id] !== undefined;
  return withCommands(isReplyBack ? next : { ...next, discarded: { ...keptDiscards(ui.discarded, ui.shownSince), [id]: now } });
}
function heldReplyOf(view, id) {
  const last = view.lastActions[id];
  return last?.reply !== undefined && isHeldHandoff(last) ? { reply: last.reply } : {};
}
function undoEnded(ui, id, isConfirmed, now) {
  const isRestoring = ui.restoring?.id === id;
  if (isConfirmed) {
    const { [id]: _sent, ...sentReplies } = ui.sentReplies;
    return { ...ui, sentReplies, restoring: ui.restoring && isRestoring ? { ...ui.restoring, at: now } : ui.restoring };
  }
  const typing = ui.typing === id && isSentDraft(ui, id) ? null : ui.typing;
  return { ...ui, typing, restoring: isRestoring ? null : ui.restoring };
}
var isUndoPress = (p) => p.action === "undo" || p.action === "pr-undo";
function press(ui, view, p, by, now) {
  const rowId = pressRowId(p);
  const action = actionId(p);
  const isReply = p.action === "type";
  const isOtherReply = isReply && ui.sentReplies[rowId]?.text !== p.text.trim();
  const isRepeat = !isOtherReply && Object.values(ui.pressesOut).some((o) => o.rowId === rowId && o.action === action);
  const isBlank = isReply && p.text.trim() === "";
  if (isRepeat || isBlank || isGuardedPress(ui, ui.tab, rowId, by, now))
    return withCommands(ui);
  const holds = holdsOf(ui, now);
  const pressId = ui.nextPressId;
  const atBefore = view.lastActions[rowId]?.at ?? null;
  const lastBefore = lastActionKey(view, rowId);
  const out = { pressId, rowId, tab: ui.tab, action, isReply, at: now, atBefore, lastBefore, by };
  const { [rowId]: _error, ...errors } = ui.errors;
  const { [rowId]: _note, ...notes } = ui.notes;
  let next = {
    ...ui,
    nextPressId: pressId + 1,
    pressesOut: { ...ui.pressesOut, [pressId]: out },
    errors,
    notes,
    ...p.action === "undo" ? { restoring: { id: rowId, at: now, by, ...heldReplyOf(view, rowId) } } : {}
  };
  if (isReply) {
    const text = p.text.trim();
    const sent = { pressId, text, atBefore, isConfirmed: false };
    next = {
      ...next,
      typing: next.typing === rowId ? null : next.typing,
      handOffOpened: next.handOffOpened?.id === rowId ? null : next.handOffOpened,
      drafts: { ...next.drafts, [rowId]: { text: p.text, since: next.drafts[rowId]?.since ?? now } },
      sentReplies: { ...next.sentReplies, [rowId]: sent }
    };
  }
  const tab = ui.tab;
  const isPinning = !isUndoPress(p) && !isPrPress(p);
  if (isPinning && isRowTab(tab) && ui.selection[tab].id === null) {
    const index = tabWaits(ui, view, tab).findIndex((r) => r.id === rowId);
    if (index >= 0)
      next = withCursor(next, tab, { id: rowId, index, guard: null });
  }
  const isReplyAtCursor = isReply && isRowTab(tab) && selectedOf(next, view, tab) === rowId;
  next = { ...next, repliedOn: isReplyAtCursor ? { tab, id: rowId, pressId, by } : null };
  return withCommands(next, { kind: "press", pressId, press: p, holds, when: drawnPreconditions(view, p) });
}
function settledAt(view, id) {
  const row = allRows(view).find((r) => r.id === id)?.state;
  const pr = view.prs.drawn.find((d) => prMarkId(d.pr.ref) === id)?.state;
  const state = row ?? pr;
  return state?.is === "settled" ? state.at : null;
}
function isUndoShown(ui, view, id, now) {
  const at = ui.config.undoClock === "first-read" ? ui.undoSeen[id] ?? null : settledAt(view, id);
  return at !== null && now < at + SETTLED_MS;
}
function undoKey(ui, view, now) {
  if (!isRowTab(ui.tab))
    return withCommands(ui);
  const lists = drawnLists(view, () => true, (r) => r);
  const isStillShown = (id) => ui.config.undoClock === "session" || isUndoShown(ui, view, id, now);
  const undos = tabUndos(ui.tab, lists, view.prs.drawn).filter((u) => isStillShown(pressRowId(u.press)));
  const latest = latestUndo(undos);
  return latest === null ? withCommands(ui) : press(ui, view, latest.press, "key", now);
}
function hasNotMoved(ui, out) {
  const isQuiet = ui.listInput === null || ui.listInput.last <= out.at;
  const isLastPress = ui.nextPressId === out.pressId + 1;
  return ui.tab === out.tab && ui.typing === null && isQuiet && isLastPress;
}
var isNotSentShown = (view, id) => allRows(view).find((r) => r.id === id)?.feedback?.is === "notSent";
function pressSettled(ui, view, pressId, outcome, now) {
  const out = ui.pressesOut[pressId];
  if (out === undefined)
    return withCommands(ui);
  const { [pressId]: _out, ...pressesOut } = ui.pressesOut;
  let next = { ...ui, pressesOut };
  if (out.action === "resume")
    return withCommands(next);
  const row = out.rowId;
  const isUndo = out.action === "undo" || out.action === "pr-undo";
  const hasUndoTimeEnded = isUndo && !isUndoShown(ui, view, row, now);
  const isRowListed = isListed(view, row) && !hasUndoTimeEnded;
  if (outcome.note === "stale")
    next = isRowListed ? { ...next, notes: { ...next.notes, [row]: { note: "stale", at: now } } } : { ...next, notice: { text: noteText(), at: now, isError: false } };
  const errorShown = outcome.isMadeAgain || isNotSentShown(view, row) ? null : outcome.error;
  if (errorShown !== null)
    next = isRowListed ? { ...next, errors: { ...next.errors, [row]: { text: errorShown, at: now } } } : { ...next, notice: { text: errorShown, at: now, isError: true } };
  const isConfirmed = isPressConfirmed(outcome);
  if (!isConfirmed && next.repliedOn?.pressId === pressId)
    next = { ...next, repliedOn: null };
  const sent = next.sentReplies[row];
  if (sent?.pressId === pressId) {
    const isRefused = outcome.error !== null || outcome.note !== null;
    next = isRefused ? replyKept(next, view, row, true, now) : { ...next, sentReplies: { ...next.sentReplies, [row]: { ...sent, isConfirmed } } };
  }
  if (out.action === "undo")
    next = undoEnded(next, row, isConfirmed, now);
  const restored = selectRestored(next, view, now);
  next = restored.ui;
  if (outcome.isDemoSent)
    next = { ...next, demoReplies: [...next.demoReplies, { pressId, dueAt: now + DEMO_REPLY_MS }] };
  const isReplyRefused = out.isReply && (outcome.error !== null || outcome.note === "stale");
  const isReplyBack = isReplyRefused && !outcome.isMadeAgain;
  if (!(isReplyBack || outcome.isRowFailed) || !hasNotMoved(next, out))
    return withCommands(next, ...restored.commands);
  const index = isRowTab(out.tab) ? tabWaits(next, view, out.tab).findIndex((r) => r.id === row) : -1;
  const back = isRowTab(out.tab) ? withCursor(next, out.tab, { id: row, index, guard: null }) : next;
  return isReplyBack ? withCommands({ ...back, typing: row }, ...restored.commands, { kind: "focus-field", id: row }) : withCommands(back, ...restored.commands);
}
function isWaitingOnDelivery(view, out) {
  const state = view.lastActions[out.rowId]?.delivery?.state;
  return state === "held" || state === "queued";
}
function pressEndsAt(ui, view) {
  return Object.values(ui.pressesOut).flatMap((o) => isWaitingOnDelivery(view, o) ? [] : [o.at + PRESS_TIMEOUT_MS]);
}
function expirePresses(ui, view, now) {
  const isEnded = (o) => now >= o.at + PRESS_TIMEOUT_MS && !isWaitingOnDelivery(view, o);
  const ended = Object.values(ui.pressesOut).filter(isEnded);
  if (ended.length === 0)
    return ui;
  const pressesOut = Object.fromEntries(Object.entries(ui.pressesOut).filter(([, o]) => !isEnded(o)));
  const isReplyEnded = ended.some((o) => o.pressId === ui.repliedOn?.pressId);
  return { ...ui, pressesOut, repliedOn: isReplyEnded ? null : ui.repliedOn };
}
function sentFate(ui, view, row) {
  const sent = ui.sentReplies[row];
  if (sent === undefined)
    return "keep";
  const isOut = ui.pressesOut[sent.pressId]?.rowId === row;
  return replyFate(sent, view.lastActions[row], isOut);
}
function replyFate(sent, last, isOut) {
  if (last === undefined)
    return sent.atBefore === null && isOut ? "wait" : sent.isConfirmed ? "release" : "keep";
  if (sent.deliveryId && last.priorReply?.id === sent.deliveryId)
    return last.priorReply.arrived ? "release" : "unconfirmed";
  if (!isReplySaved(sent, last))
    return isOut ? "wait" : "keep";
  if (isReplyWaiting(sent, last))
    return "wait";
  const state = last.delivery?.state;
  if (state === "unconfirmed")
    return state;
  return state === "failed" ? "keep" : "release";
}
function replyKept(ui, view, row, isOver, now) {
  const sent = ui.sentReplies[row];
  const isUnchanged = !isOver && !sent?.isDraftCleared;
  if (sent === undefined || ui.typing === row || isUnchanged)
    return ui;
  const { [row]: _sent, ...others } = ui.sentReplies;
  const draft = ui.drafts[row];
  const last = view.lastActions[row];
  const savedAt = isReplySaved(sent, last) ? last?.at : undefined;
  const isReplaced = draft !== undefined && hasWords(draft);
  if (!sent.isDraftCleared || !isReplyUnsent(sent, last) || isReplaced)
    return isOver ? { ...ui, sentReplies: others } : ui;
  const sentReplies = isOver ? others : { ...others, [row]: { ...sent, isDraftCleared: false } };
  return { ...ui, sentReplies, drafts: { ...ui.drafts, [row]: { text: sent.text, since: savedAt ?? now } } };
}
function releasedDrafts(ui, view, now) {
  let next = ui;
  for (const row of Object.keys(ui.sentReplies)) {
    const isTakingBack = Object.values(ui.pressesOut).some((o) => o.rowId === row && o.action === "undo");
    if (isTakingBack || ui.restoring?.id === row)
      continue;
    const prior = next.sentReplies[row];
    if (!prior)
      continue;
    const deliveryId = replyDeliveryId(prior, view.lastActions[row]);
    if (deliveryId && deliveryId !== prior.deliveryId)
      next = { ...next, sentReplies: { ...next.sentReplies, [row]: { ...prior, deliveryId } } };
    const fate = sentFate(next, view, row);
    if (fate === "keep" || fate === "unconfirmed")
      next = replyKept(next, view, row, fate === "keep", now);
    const sent = next.sentReplies[row];
    const last = view.lastActions[row];
    const isQueued = sent !== undefined && isReplySaved(sent, last) && last?.delivery?.state === "queued";
    if (!(fate === "release" || isQueued) || next.typing === row)
      continue;
    const isCleared = !sent?.isDraftCleared && isSentDraft(next, row);
    if (isQueued && !isCleared)
      continue;
    const { [row]: _sent, ...others } = next.sentReplies;
    const { [row]: _draft, ...without } = next.drafts;
    const queued = isQueued && isCleared ? { ...others, [row]: { ...sent, isDraftCleared: true } } : next.sentReplies;
    next = { ...next, drafts: isCleared ? without : next.drafts, sentReplies: isQueued ? queued : others };
  }
  return next;
}

// ../core/view/ui-controller-tabs.ts
var newRowsOf = (ui) => new Map(Object.entries(ui.newRows));
var asRecord = (rows) => Object.fromEntries(rows);
function isShownEmpty(ui, view, tab) {
  if (tab === "prs")
    return isPrsTabEmpty(view.prs.drawn.length, ui.host.isFetchingPrs);
  const rows = tab === "needsYou" ? [...view.needsYou.questions, ...view.needsYou.tasks] : view.findings.rows;
  const hasBlocker = tab === "needsYou" && ui.host.hasAsksBlocker;
  return rows.length === 0 && !hasBlocker;
}
function moveTo(ui, tab, now) {
  const selection = isRowTab(tab) ? { ...ui.selection, [tab]: NO_UI_CURSOR } : ui.selection;
  return withCommands(shownTab({ ...ui, selection }, tab, now), { kind: "tab-shown", tab, startsOver: true });
}
var MOST_TIMES_AWAY = 8;
var firstTimesAway = (isSeen, now) => isSeen ? [] : [{ from: now, to: null }];
function outOfSight(ui, now) {
  const isAway = ui.timesAway.at(-1)?.to === null;
  if (isAway || ui.shownSince === null)
    return ui;
  const [oldest, ...newer] = ui.timesAway;
  const isFull = ui.timesAway.length >= MOST_TIMES_AWAY;
  const kept = isFull ? { shownSince: oldest?.to ?? ui.shownSince, timesAway: newer } : ui;
  return { ...ui, shownSince: kept.shownSince, timesAway: [...kept.timesAway, { from: now, to: null }] };
}
function shownTab(ui, tab, now) {
  if (ui.isHelpShown)
    return shownTab(helpShown(ui, false, now), tab, now);
  const isChanged = tab !== ui.tab;
  const newRows = ui.isVisible && isRowTab(tab) ? asRecord(showNewRows(newRowsOf(ui), tab, now)) : ui.newRows;
  return {
    ...ui,
    tab,
    shownSince: isChanged && ui.shownSince !== null ? now : ui.shownSince,
    timesAway: isChanged ? firstTimesAway(ui.isVisible, now) : ui.timesAway,
    typing: isChanged ? null : ui.typing,
    heldArrivals: {},
    heldClose: isChanged ? {} : ui.heldClose,
    newRows
  };
}
function opened(ui, now, isFirst = false) {
  return {
    ...ui,
    shownSince: now,
    timesAway: firstTimesAway(ui.isVisible && !ui.isHelpShown, now),
    isOpening: true,
    opensOnAsks: true,
    isFirstOpen: isFirst,
    rowsSeen: {},
    newRows: {},
    closedSeen: {},
    pendingResults: [],
    heldArrivals: {}
  };
}
function closed(ui) {
  return {
    ...ui,
    shownSince: null,
    timesAway: [],
    typing: null,
    isHelpShown: false,
    isOpening: false,
    opensOnAsks: false,
    isFirstOpen: false,
    heldArrivals: {},
    heldClose: {}
  };
}
var isTabSeen = (ui) => ui.isVisible && !ui.isHelpShown && ui.shownSince !== null;
function backInSight(ui, now) {
  if (!isTabSeen(ui))
    return ui;
  const newRows = isRowTab(ui.tab) ? asRecord(showNewRows(newRowsOf(ui), ui.tab, now)) : ui.newRows;
  return { ...ui, timesAway: ui.timesAway.map((time) => ({ from: time.from, to: time.to ?? now })), newRows };
}
function helpShown(ui, isShown, now) {
  if (ui.isHelpShown === isShown)
    return ui;
  const next = { ...ui, isHelpShown: isShown };
  return isShown ? outOfSight(next, now) : backInSight(next, now);
}
function visible(ui, isVisible, now) {
  if (ui.isVisible === isVisible)
    return ui;
  const next = { ...ui, isVisible };
  return isVisible ? { ...backInSight(next, now), opensOnAsks: true } : outOfSight(next, now);
}
function seenClosed(ui, view, now) {
  const seen = {};
  for (const r of allRows(view)) {
    if (r.state.is !== "settled")
      continue;
    const key = `${r.id}:${r.state.at}`;
    const isSeenNow = isTabSeen(ui) && isDrawnInPlace(r, ui.shownSince, ui.timesAway);
    const isSeen = isSeenAt(r.state.at, ui) || isSeenNow;
    const at = ui.closedSeen[key] ?? (isSeen && now - r.state.at < TINT_MS ? now : undefined);
    if (at !== undefined && now - at < TINT_MS)
      seen[key] = at;
  }
  return seen;
}
var withSeenClosed = (ui, view, now) => ({
  ...ui,
  closedSeen: { ...ui.closedSeen, ...seenClosed(ui, view, now) }
});
function resultsIn(view, now) {
  const rows = allRows(view).map((r) => ({ id: r.id, f: r.feedback }));
  const prs = Object.entries(view.lastActions).filter(([id]) => isPrRowId(id)).map(([id, last]) => ({ id, f: feedbackOf(id, last, undefined, view.turns, now) }));
  return [...rows, ...prs].flatMap(({ id, f }) => {
    if (!f)
      return [];
    const isCovering = f.is === "local" || f.is === "note";
    return [isCovering ? { id, f, coveredAt: view.lastActions[id]?.at } : { id, f }];
  });
}
function seenTints(ui, view, now) {
  const was = { seen: new Map(Object.entries(ui.closedSeen)), pending: ui.pendingResults };
  const results = seenResults(was, resultsIn(view, now), isTabSeen(ui), now);
  return { closedSeen: { ...seenClosed(ui, view, now), ...results.seen }, pendingResults: results.pending };
}
function recordTabs(ui, view, host, now) {
  const listed = { ...listedRowIds(view), prs: host.isFetchingPrs ? null : prRowIds(view.prs.drawn) };
  const seen = Object.fromEntries(Object.entries(ui.rowsSeen).map(([t, ids]) => [t, new Set(ids)]));
  const recorded = recordRows(seen, listed);
  const isOpen = ui.shownSince !== null;
  const added = addNewRows(newRowsOf(ui), isOpen ? recorded.added : {});
  const newRows = isTabSeen(ui) && isRowTab(ui.tab) ? showNewRows(added, ui.tab, now) : added;
  const rowsSeen = Object.fromEntries(Object.entries(recorded.seen).map(([t, ids]) => [t, [...ids ?? []]]));
  return {
    ui: { ...ui, host, rowsSeen, newRows: asRecord(newRows), ...seenTints(ui, view, now) },
    added: recorded.added
  };
}
var hasAsksWaiting = (view) => view.needsYou.count > 0;
function openingMove(ui, view, now) {
  const settled = { ...ui, isOpening: false, opensOnAsks: false, isFirstOpen: false };
  const isFree = !ui.isHelpShown && ui.typing === null;
  const isOnRowTab = isRowTab(ui.tab) && isFree;
  const isOnFirstStatus = ui.tab === "overview" && ui.isFirstOpen && isFree;
  if (!isOnRowTab && !isOnFirstStatus)
    return withCommands(settled);
  if (ui.opensOnAsks && ui.tab !== "needsYou" && hasAsksWaiting(view))
    return moveTo(settled, "needsYou", now);
  if (!isOnRowTab || !ui.isOpening || !isShownEmpty(ui, view, ui.tab))
    return withCommands(settled);
  const to = followTo(ARRIVAL_TABS, ui.tab, true, { ...openRowIds(view), prs: [] });
  return to === null ? withCommands(settled) : moveTo(settled, to, now);
}
var merged = (a, b) => Object.fromEntries(ROW_TAB_IDS.map((t) => [t, [...new Set([...a[t] ?? [], ...b[t] ?? []])]]));
function follow(ui, view, added, now) {
  const tab = ui.tab;
  const isFollowing = isRowTab(tab) && ui.shownSince !== null && !ui.isHelpShown;
  if (!isFollowing || !isShownEmpty(ui, view, tab))
    return withCommands({ ...ui, heldArrivals: {} });
  const all = merged(ui.heldArrivals, added);
  const arrivals = Object.fromEntries(ROW_TAB_IDS.map((t) => {
    const candidates = all[t];
    if (!candidates.length)
      return [t, candidates];
    const waiting = new Set(tabWaits(ui, view, t).filter((row) => row.isWaiting).map((row) => row.id));
    return [t, candidates.filter((id) => waiting.has(id))];
  }));
  if (isListInUse(ui, now))
    return withCommands({ ...ui, heldArrivals: arrivals });
  const to = followTo(ARRIVAL_TABS, tab, true, arrivals);
  const cleared = { ...ui, heldArrivals: {} };
  return to === null ? withCommands(cleared) : moveTo(cleared, to, now);
}
function readTabs(ui, view, added, now) {
  if (ui.host.keepsTab)
    return withCommands({ ...ui, isOpening: false, opensOnAsks: false, isFirstOpen: false, heldArrivals: {} });
  if (!ui.isOpening && !ui.opensOnAsks)
    return follow(ui, view, added, now);
  const opening = openingMove(ui, view, now);
  return opening.commands.length > 0 ? opening : follow(opening.ui, view, added, now);
}
var hasHeldArrivals = (ui) => Object.values(ui.heldArrivals).some((ids) => (ids ?? []).length > 0);

// ../core/view/ui-controller-clock.ts
function settledStates(view) {
  const rows = allRows(view).flatMap((r) => r.state.is === "settled" ? [{ id: r.id, state: r.state }] : []);
  const prs = view.prs.drawn.flatMap((d) => d.state.is === "settled" ? [{ id: prMarkId(d.pr.ref), state: d.state }] : []);
  return [...rows, ...prs];
}
function seenSettled(ui, view, now) {
  if (ui.config.undoClock !== "first-read")
    return {};
  const firstSeenAt = ({ at }) => isSeenAt(at, ui) ? now : at;
  return Object.fromEntries(settledStates(view).map(({ id, state }) => [id, ui.undoSeen[id] ?? firstSeenAt(state)]));
}
var nextBoundary = (now, step) => (Math.floor(now / step) + 1) * step;
function tintWakeAt(ui, view, now) {
  if (ui.config.titleTint === "self")
    return null;
  const seen = new Map(Object.entries(ui.closedSeen));
  const endsAt = titleTintEndsAt(newRowsOf(ui), view, seen, now);
  if (ui.config.titleTint === "end" || endsAt === null)
    return endsAt;
  const starts = [...Object.values(ui.newRows).flatMap((r) => r.shownAt === null ? [] : [r.shownAt]), ...seen.values()];
  return earliestOf([...starts.flatMap((at) => tintStepsAfter(at, now)), endsAt]);
}
function frameWakeAt(ui, view, now) {
  if (ui.config.runningMarks !== "frames" || ui.shownSince === null)
    return null;
  const isRunning = showsRunningMark(view, ui.tab, ui.isHelpShown, now);
  return isRunning ? nextBoundary(now, RUNNING_FRAME_MS) : null;
}
function readWakeAt(ui, view, now) {
  const lasts = Object.values(view.lastActions);
  const settled = settledStates(view);
  const isFirstRead = ui.config.undoClock === "first-read";
  const cursor = isRowTab(ui.tab) ? ui.selection[ui.tab] : null;
  const isHolding = hasHeldArrivals(ui) || Object.keys(ui.heldClose).length > 0;
  const folding = settled.map(({ id, state }) => isFirstRead ? { ...state, at: ui.undoSeen[id] ?? now } : state);
  const times = [
    ...lasts.flatMap((l) => l.delivery?.state === "queued" ? [queuedSentAt(l) + QUEUED_AFTER_MS] : []),
    ...lasts.flatMap((l) => l.result === undefined ? [] : [l.result.at + (l.result.state === "pending" ? PRESS_TIMEOUT_MS : SETTLED_MS)]),
    ...pressEndsAt(ui, view),
    ...settled.flatMap(({ id, state }) => state.canUndo ? [isFirstRead ? (ui.undoSeen[id] ?? now) + SETTLED_MS : state.at + SETTLED_MS] : []),
    nextFoldAt(folding, {
      lastTypedMessageAt: ui.host.lastTypedMessageAt,
      listInput: ui.listInput,
      now,
      settleWindowMs: SETTLED_MS
    }),
    timedChangeAt(view.lastActions, now),
    isHolding && ui.listInput !== null ? ui.listInput.last + FOLD_QUIET_MS : null,
    cursor?.guard ? cursor.guard.at + PRESS_GUARD_MS : null,
    ...Object.values(ui.notes).map((n) => n.at + SETTLED_MS),
    ...Object.values(ui.errors).map((e) => e.at + SETTLED_MS),
    ui.notice === null ? null : ui.notice.at + SETTLED_MS,
    ui.restoring === null ? null : ui.restoring.at + SETTLED_MS,
    ...Object.values(ui.collapses).map((c) => c.at + COLLAPSE_WAIT_MS),
    ...ui.demoReplies.map((d) => d.dueAt)
  ];
  return earliestOf(times.filter((t) => t !== null && t > now));
}
function nextWakeAt(ui, view, now) {
  const times = [
    readWakeAt(ui, view, now),
    frameWakeAt(ui, view, now),
    ui.shownSince === null ? null : tintWakeAt(ui, view, now)
  ];
  return earliestOf(times.filter((t) => t !== null && t > now));
}
var alive = (byId, ms, now) => Object.fromEntries(Object.entries(byId).filter(([, x]) => now < x.at + ms));
function expired(ui, view, now) {
  const collapses = Object.fromEntries(Object.entries(ui.collapses).filter(([id, c]) => now < c.at + COLLAPSE_WAIT_MS && view.collapsed.includes(id) !== c.isCollapsed));
  return {
    ...ui,
    notes: alive(ui.notes, SETTLED_MS, now),
    errors: alive(ui.errors, SETTLED_MS, now),
    notice: ui.notice !== null && now < ui.notice.at + SETTLED_MS ? ui.notice : null,
    restoring: ui.restoring !== null && now < ui.restoring.at + SETTLED_MS ? ui.restoring : null,
    collapses
  };
}
function dueDemoReplies(ui, now) {
  const due = ui.demoReplies.filter((d) => d.dueAt <= now);
  const commands = due.map((d) => ({ kind: "demo-reply", pressId: d.pressId }));
  return withCommands({ ...ui, demoReplies: ui.demoReplies.filter((d) => d.dueAt > now) }, ...commands);
}

// ../core/view/ui-controller.ts
var PERSON_EVENTS = new Set([
  "show-tab",
  "show-help",
  "show-row",
  "select",
  "step",
  "title-press",
  "collapse",
  "status-fold",
  "show-options",
  "fold-all",
  "open-field",
  "edit-draft",
  "close-field",
  "press",
  "undo-key",
  "list-input"
]);
var addOnce = (list, x) => list.includes(x) ? [...list] : [...list, x];
function resetUi(ui, now) {
  const fresh = freshUi(ui.config, ui.tab);
  return {
    ...fresh,
    host: ui.host,
    isVisible: ui.isVisible,
    shownSince: ui.shownSince === null ? null : now,
    isOpening: ui.shownSince !== null,
    nextPressId: ui.nextPressId,
    drafts: ui.drafts,
    discarded: ui.discarded,
    statusUnfolded: ui.statusUnfolded,
    optionsShown: ui.optionsShown
  };
}
function read(ui, view, host, now) {
  const recorded = recordTabs(ui, view, host, now);
  const settled = expired(releasedDrafts(expirePresses(recorded.ui, view, now), view, now), view, now);
  const start = { ...settled, undoSeen: seenSettled(settled, view, now) };
  return chain(withCommands(start), (next) => readCursors(next, view, recorded.added, now), (next) => readTabs(next, view, recorded.added, now), (next) => selectRestored(next, view, now));
}
function due(step, view, now) {
  return chain({ ...step, ui: withSeenClosed(expired(expirePresses(step.ui, view, now), view, now), view, now) }, (next) => moveOnFromReply(next, view, now), (next) => settleHeldClose(next, view, now), (next) => hasHeldArrivals(next) ? follow(next, view, {}, now) : withCommands(next), (next) => dueDemoReplies(next, now));
}
var heldKeys = (ui, now) => {
  const holds = holdsOf(ui, now);
  return JSON.stringify([
    Object.keys(holds.replies).sort(),
    holds.drafted?.toSorted(),
    Object.keys(holds.discarded).sort()
  ]);
};
function withHoldsRead(before, step, now) {
  const isChanged = heldKeys(before, now) !== heldKeys(step.ui, now);
  const hasRead = step.commands.some((c) => c.kind === "read");
  return isChanged && !hasRead ? { ...step, commands: [...step.commands, { kind: "read" }] } : step;
}
function showRow(ui, view, tab, id, by, now) {
  const shown = shownTab(ui, tab, now);
  const isCollapsed = collapsedOf(shown, view).includes(id);
  const opened = isCollapsed ? collapseRow(shown, view, id, false, now) : withCommands(shown);
  const index = tabWaits(opened.ui, view, tab).findIndex((r) => r.id === id);
  const selected = withCursor(opened.ui, tab, { id, index, guard: { by, at: now } });
  const commands = [
    ...opened.commands,
    { kind: "tab-shown", tab, startsOver: false },
    { kind: "reveal", tab, id, closedId: null }
  ];
  return withCommands(selected, ...commands);
}
function step(ui, view, by, ids, now) {
  const next = stepSelection(ui, view, by, ids, now);
  const id = selectedOf(next, view, next.tab);
  const tab = next.tab;
  return isRowTab(tab) && id !== null ? withCommands(next, { kind: "reveal", tab, id, closedId: null }) : withCommands(next);
}
function handle(ui, view, e, now) {
  switch (e.type) {
    case "opened":
      return withCommands(opened(ui, now, e.isFirst === true));
    case "closed":
      return withCommands(closed(ui));
    case "reset":
      return withCommands(resetUi(ui, now));
    case "read":
      return read(ui, view, e.host, now);
    case "visible":
      return withCommands(visible(ui, e.isVisible, now));
    case "show-tab":
      return withCommands(shownTab(ui, e.tab, now), { kind: "tab-shown", tab: e.tab, startsOver: false });
    case "show-help":
      return withCommands(helpShown(ui, e.isShown, now));
    case "show-row":
      return showRow(ui, view, e.tab, e.id, e.by, now);
    case "select":
      return withCommands(selectRow(ui, view, e.tab, e.id, e.by, now));
    case "step":
      return step(ui, view, e.by, e.ids, now);
    case "title-press":
      return titlePress(ui, view, e.id, e.by, now);
    case "collapse":
      return collapseRow(ui, view, e.id, e.isCollapsed, now);
    case "status-fold":
      return withCommands(setStatusFold(ui, e.id, e.isOpen));
    case "show-options":
      return withCommands({ ...ui, optionsShown: addOnce(ui.optionsShown, e.id) });
    case "fold-all":
      return foldAll2(ui, view, e.isOpening, now);
    case "open-field":
      return openField(ui, view, e.id, e.seed, now);
    case "edit-draft":
      return withCommands(editDraft(ui, e.id, e.text, now));
    case "close-field":
      return closeField(ui, view, e.id, e.isDiscard, now);
    case "press":
      return press(ui, view, e.press, e.by, now);
    case "undo-key":
      return undoKey(ui, view, now);
    case "press-settled":
      return pressSettled(ui, view, e.pressId, e.outcome, now);
    case "list-input":
      return withCommands(ui);
    case "tick":
      return withCommands(ui);
  }
}
function reduceUi(ui, view, event, now) {
  const noted = PERSON_EVENTS.has(event.type) ? { ...ui, listInput: withListInput(ui.listInput, now) } : ui;
  const result = withHoldsRead(ui, due(handle(noted, view, event, now), view, now), now);
  return { ...result, nextWakeAt: nextWakeAt(result.ui, view, now) };
}
var notesOf = (ui) => ui.notes;
function noticeOf(ui, now) {
  return ui.notice !== null && now < ui.notice.at + SETTLED_MS ? ui.notice : null;
}
var isUiWorthKeeping = (ui) => Object.values(ui.drafts).some((d) => d.text.trim() !== "") || Object.keys(ui.sentReplies).length > 0;
function keptUiStates(states, shownId) {
  const others = Object.entries(states).filter(([id, s]) => id !== shownId && isUiWorthKeeping(s.ui)).sort(([, a], [, b]) => b.shownAt - a.shownAt).slice(0, MAX_KEPT_UI);
  const shown = shownId !== null && states[shownId] ? [[shownId, states[shownId]]] : [];
  return Object.fromEntries([...shown, ...others]);
}

// ../core/view/inline.ts
var INLINE = /`([^`\n]+)`|\*\*(?=\S)(.+?)(?<=\S)\*\*(?!\*)|~~(?=\S)(.+?)(?<=\S)~~|(?<![\w*])\*(?=\S)([^*\n]+?)(?<=\S)\*(?![\w*])|(?<!\w)_(?=\S)([^_\n]+?)(?<=\S)_(?!\w)|\[([^\]\n]+)\]\((https:\/\/[^\s)]+)\)/g;
function parseInline(text, outer = {}) {
  const spans = [];
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > at)
      spans.push({ ...outer, text: text.slice(at, m.index) });
    const [, code, bold, strike, star, under, label, url] = m;
    if (code !== undefined)
      spans.push({ ...outer, text: code, code: true });
    else if (bold !== undefined)
      spans.push(...parseInline(bold, { ...outer, bold: true }));
    else if (strike !== undefined)
      spans.push(...parseInline(strike, { ...outer, strike: true }));
    else if (star !== undefined || under !== undefined)
      spans.push({ ...outer, text: star ?? under ?? "", italic: true });
    else
      spans.push({ ...outer, text: label ?? "", link: url });
    at = m.index + m[0].length;
  }
  if (at < text.length)
    spans.push({ ...outer, text: text.slice(at) });
  return spans;
}
var drawnSpans = (text) => parseInline(text).flatMap((span) => span.link ? [span, { text: ` ${span.link}`, isLinkAddress: true }] : [span]);

// src/styled-words.ts
var NO_BREAK_SPACE = " ";
var SURE_TO_FIT = 12;
function cutAtSpaces(spans) {
  const words = [];
  let pieces = [];
  const endWord = () => {
    const last = words.at(-1);
    if (pieces.length > 0)
      words.push({ pieces, isSpaced: true });
    else if (last)
      last.isSpaced = true;
    pieces = [];
  };
  for (const span of spans)
    (span.code ? [span.text] : span.text.split(/\s+/)).forEach((part, n) => {
      if (n > 0)
        endWord();
      if (part)
        pieces.push({ ...span, text: part });
    });
  if (pieces.length > 0)
    words.push({ pieces, isSpaced: false });
  return words;
}
var isDecoratedSpan = (s) => Boolean(s.link || s.code || s.strike);
var isStyledSpan = (s) => isDecoratedSpan(s) || Boolean(s.bold || s.italic || s.isLinkAddress);
function styledWord({ pieces, isSpaced }) {
  const parts = pieces.map((s) => isStyledSpan(s) || s.text.length > SURE_TO_FIT ? s : s.text);
  const last = parts.pop();
  if (last === undefined)
    return "";
  const space = isSpaced ? NO_BREAK_SPACE : "";
  if (typeof last === "string")
    parts.push(`${last}${space}`);
  else if (space && (parts.length > 0 || isDecoratedSpan(last)))
    parts.push(last, space);
  else
    parts.push({ ...last, text: `${last.text}${space}` });
  const [only, ...more] = parts;
  return typeof only === "string" && more.length === 0 ? only : parts;
}
var styledWordsOf = (spans) => cutAtSpaces(spans).map(styledWord);

// src/blocks.ts
var button = (id, label, emphasis, does = { is: "nothing" }, hotkey = null) => ({ id, label, emphasis, isOut: false, hotkey, does });
var GO_THERE = "Go there";
var BACK_TO_ALL = "All";
var sessionButtons = (id, key) => key ? [button(`${id} session`, GO_THERE, key.emphasis, { is: "focusTerminal" })] : [];
function spansOf(text) {
  const spans = drawnSpans(text);
  const isStyled = spans.some((s) => s.bold || s.italic || s.strike || s.code || s.link);
  return isStyled ? { words: styledWordsOf(spans) } : {};
}
var isOpenRow = (r) => r.isSelected && !r.isCollapsed;
var isSelectableRow = (b) => b.kind === "row" && b.isSelectable;
var isKeyStop = (b) => b.kind === "card" || isSelectableRow(b);
var selectedIn = (blocks) => blocks.find((b) => ("isSelected" in b) && b.isSelected)?.id ?? null;
var isSettledRow = (b) => b?.kind === "row" && b.settled !== null;
function emptyBlock(tab, empty, parts = null) {
  return {
    kind: "empty",
    id: `empty ${tab}`,
    empty: { title: empty.title, hint: empty.hint },
    titleMark: empty.titleMark,
    under: parts
  };
}

// src/out.ts
var REREAD_AFTER_MS = 5000;
var GIVE_UP_MS = 15000;
var START_BY_MS = 5000;
var outAction2 = (p) => ("id" in p) ? actionId(p) : p.action;
var needsSamePress = (p) => p.action === "type" || p.action === "pr-merge";
var againKeyOf = (p) => needsSamePress(p) ? `${pressRowId(p)} ${p.action}` : pressRowId(p);
function rowSignature(view, rowId) {
  const rows = [...view.needsYou.questions, ...view.needsYou.tasks, ...view.findings.rows];
  const state = rows.find((r) => r.id === rowId)?.state.is ?? null;
  const goal = rowId === GOAL_KEYS_ID ? view.statusPage.goal?.text ?? null : null;
  return JSON.stringify([view.lastActions[rowId] ?? null, state, goal]);
}
var resultLine = (result, there) => ({
  text: feedbackText({ is: "local", result }, "herdr", there),
  tone: feedbackTone({ is: "local", result }),
  source: { is: "local", result }
});
function unconfirmedLine(out, now) {
  if (out.result)
    return resultLine(out.result, out.machine);
  const label = deliveryLabel("unconfirmed", out.label, out.reply);
  return { text: label, tone: "muted", source: { is: "unconfirmed", label, at: now } };
}
function notSentLine(reason) {
  const source = { is: "notSent", reason, retry: null };
  return { text: feedbackText(source, "herdr"), tone: "error", source };
}
var notAppliedLine = (out, agent) => out.result ? resultLine(out.result, out.machine) : notSentLine(`${agent} didn't pick this up within ${GIVE_UP_MS / 1000} seconds.`);
var NEVER_STARTED = "Herdr was too busy to send this.";
function neverStartedLine(p) {
  const line = notSentLine(NEVER_STARTED);
  if (!needsSamePress(p))
    return line;
  const text = `${p.action === "type" ? "Reply" : "Merge"} not sent: ${NEVER_STARTED}`;
  return { ...line, text, unsent: text };
}
function besideUnsent(line, unsent) {
  const isTold = line !== null && line.unsent === undefined && !isDoneResult(line.source);
  return isTold ? { ...unsent, text: `${line.text} · ${unsent.unsent}` } : unsent;
}
var refusedLine = (why) => ({
  text: why,
  tone: "error",
  source: { is: "notSent", reason: why, retry: null }
});
var notAppliedText = (why) => ({
  text: `Not applied: ${why}`,
  tone: "error",
  source: { is: "notSent", reason: why, retry: null }
});
var UNCONFIRMED = { error: null, note: null, isUnconfirmed: true };
var STALE = { error: null, note: "stale", isUnconfirmed: false };
var APPLIED = { error: null, note: null, isUnconfirmed: false };
function appliedOutcome(view, rowId) {
  const delivery = view.lastActions[rowId]?.delivery;
  return {
    error: delivery?.state === "failed" ? delivery.reason : null,
    note: null,
    isUnconfirmed: delivery?.state === "unconfirmed"
  };
}
function isSavedOnRow(out, view) {
  if (out.lastAtPress === undefined)
    return true;
  const last = view.lastActions[out.rowId];
  return last !== undefined && last.action === out.action && last.at !== out.lastAtPress;
}
function settleOuts(outs, view, lastPress, now) {
  const settled = { outs: [], lines: {}, ended: [], toClaim: [] };
  const end = (out, outcome) => settled.ended.push({ sender: out.sender, uiPressId: out.uiPressId, outcome });
  for (const out of outs) {
    if (lastPress?.id === out.pressId && lastPress.outcome === "refused") {
      settled.lines[out.rowId] = refusedLine(lastPress.why);
      end(out, { error: lastPress.why, note: null, isUnconfirmed: false });
      continue;
    }
    if (lastPress?.id === out.pressId) {
      end(out, lastPress.outcome === "stale" ? STALE : appliedOutcome(view, out.rowId));
      continue;
    }
    const isAppliedAfter = out.isStarted && lastPress?.outcome === "applied" && outs.some((o) => o.pressId === lastPress.id && o.behind === out.pressId);
    if (isAppliedAfter) {
      end(out, APPLIED);
      continue;
    }
    const isPassed = lastPress !== null && lastPress.id > out.pressId;
    const isGivenUp = out.waitingSince !== null && now - out.waitingSince >= GIVE_UP_MS;
    if (!out.isWritten && out.isUnsure && isGivenUp) {
      settled.lines[out.rowId] = unconfirmedLine(out, now);
      end(out, UNCONFIRMED);
      continue;
    }
    const isHandled = out.isWritten && out.isTaken && (isPassed || isGivenUp);
    const isOpenOverdue = !out.isWritten && out.result === null && isGivenUp;
    if (isOpenOverdue && out.behind === null && rowSignature(view, out.rowId) !== out.before) {
      end(out, STALE);
      continue;
    }
    if (!isHandled) {
      if (!out.isWritten || !isGivenUp)
        settled.outs.push(out);
      else
        settled.toClaim.push(out);
      continue;
    }
    const isRowChanged = out.behind === null && rowSignature(view, out.rowId) !== out.before;
    if (isRowChanged && isSavedOnRow(out, view)) {
      end(out, appliedOutcome(view, out.rowId));
      continue;
    }
    settled.lines[out.rowId] = unconfirmedLine(out, now);
    end(out, UNCONFIRMED);
  }
  return settled;
}
function nextOutCheckAt(outs, now) {
  const times = outs.flatMap((out) => out.waitingSince === null ? [] : [out.waitingSince + REREAD_AFTER_MS, out.waitingSince + GIVE_UP_MS]);
  const later = times.filter((at) => at > now);
  return later.length ? Math.min(...later) : null;
}
function isButtonOut(outs, press) {
  const rowId = pressRowId(press);
  const action = outAction2(press);
  return outs.some((o) => !o.shown && o.rowId === rowId && (rowId === GOAL_KEYS_ID || o.action === action));
}
var withOutButtons = (buttons, outs) => buttons.map((b) => b.does.is === "press" && isButtonOut(outs, b.does.press) ? { ...b, isOut: true } : b);
function drawOuts(blocks, outs, lines) {
  if (outs.length === 0 && Object.keys(lines).length === 0)
    return blocks;
  const byRow = new Map(outs.flatMap((o) => o.shown ? [] : [[o.rowId, o]]));
  const lineOf = (id) => {
    const out = byRow.get(id);
    const refused = lines[id];
    const source = out?.pending;
    if (!source || refused)
      return refused ?? null;
    if (out.result)
      return { ...resultLine(out.result, out.machine), source, ran: out.result };
    return { text: feedbackText(source, "herdr"), tone: "muted", source };
  };
  return blocks.map((b) => {
    if (b.kind === "row" || b.kind === "pr" || b.kind === "line" || b.kind === "banner") {
      const line = lineOf(b.id);
      return { ...b, buttons: withOutButtons(b.buttons, outs), ...line ? { feedback: line } : {} };
    }
    if (b.kind === "empty" && b.under) {
      const line = lineOf(b.under.id);
      const under = {
        ...b.under,
        buttons: withOutButtons(b.under.buttons, outs),
        ...line ? { feedback: line } : {}
      };
      return { ...b, under };
    }
    if (b.kind === "status" || b.kind === "heading")
      return { ...b, buttons: withOutButtons(b.buttons, outs) };
    return b;
  });
}

// ../core/domain/session-tree.ts
function sessionKeyOf2(provider, host, sessionId) {
  return `${provider}:${host}:${sessionId}`;
}
var LEADING_STATUS_GLYPHS = /^[\s\u2800-\u28ff\uFE0E\uFE0F✳✦✧✱✲✴✵✶✷✸✹●○◌◎◐◑◒◓◔◕⏳🔄•·◦]+/u;
var TRAILING_AGENT_SUFFIX = /\s+(?:[-–—·]\s+|\()(?:Claude(?:\s+Code)?|Codex)\)?$/i;
var TRAILING_COORD_SESSION = /\s+coordinator\s+session$/i;
function hasLiveSession(node) {
  if (node.summary.state !== "ended")
    return true;
  return node.children.some(hasLiveSession);
}
function liveAncestorsOf(tree, sessionKey) {
  if (!sessionKey)
    return [];
  const start = tree.byKey.get(sessionKey);
  if (!start)
    return [];
  const out = [];
  const seen = new Set([sessionKey]);
  let cur = start.parentKey;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const parent = tree.byKey.get(cur);
    if (!parent)
      break;
    if (parent.summary.state !== "ended")
      out.push(parent);
    cur = parent.parentKey;
  }
  out.reverse();
  return out;
}
function cleanDisplayCandidate(raw) {
  if (!raw)
    return "";
  let text = raw.replace(LEADING_STATUS_GLYPHS, "").replace(/\s+/g, " ").trim();
  const withoutAgent = text.replace(TRAILING_AGENT_SUFFIX, "").trim();
  if (withoutAgent)
    text = withoutAgent;
  const withoutCoordSession = text.replace(TRAILING_COORD_SESSION, "").trim();
  if (withoutCoordSession)
    text = withoutCoordSession;
  return text;
}
var GENERIC_TAB_NAMES = new Set([
  "zsh",
  "bash",
  "sh",
  "fish",
  "nu",
  "claude",
  "claude code",
  "claude-code",
  "codex",
  "omp",
  "agy",
  "antigravity"
]);
function explicitTabCandidate(tabName, where, programName) {
  const direct = tabName === undefined ? undefined : tabName?.trim() ?? "";
  const candidate = direct !== undefined ? direct : where?.includes(" / ") ? where.split(" / ").slice(1).join(" / ").trim() : "";
  if (!candidate || /^\d+$/.test(candidate))
    return "";
  const lower = candidate.toLowerCase();
  if (GENERIC_TAB_NAMES.has(lower))
    return "";
  if (programName && lower === programName.trim().toLowerCase())
    return "";
  return cleanDisplayCandidate(candidate);
}
function sessionDisplayName(raw, fallback) {
  const cleaned = cleanDisplayCandidate(raw);
  if (cleaned)
    return cleaned;
  const cleanedFallback = cleanDisplayCandidate(fallback);
  return cleanedFallback || "Session";
}
var HOME_FOLDER = /^(([a-z]:)?[/\\](users|home)[/\\][^/\\]+|\/root)[/\\]*$/i;
function untitledSessionName(folder, agent) {
  if (!folder || HOME_FOLDER.test(folder))
    return agent;
  return folder.split(/[/\\]/).findLast((part) => part !== "") ?? agent;
}
function nameUnderSession(name, above) {
  const [, session, own] = name.match(/^(.+?)\s*\[(.+)\]$/) ?? [];
  const isNamedAfterOne = above.some((a) => a.toLowerCase() === session?.toLowerCase());
  return own?.trim() && isNamedAfterOne ? own.trim() : name;
}
function herdrSessionTitle(opts) {
  const explicit = cleanDisplayCandidate(opts.explicitTitle);
  if (explicit)
    return explicit;
  if (!opts.sharedTab) {
    const tab = explicitTabCandidate(opts.tabName, opts.where, opts.programName);
    if (tab)
      return tab;
  }
  return sessionDisplayName(opts.title || opts.name, opts.fallback);
}
function normalizeSessionRole(raw) {
  const role = raw?.trim();
  if (role === "meta-coordinator")
    return "coordinator";
  if (role === "standalone" || role === "coordinator" || role === "delegate")
    return role;
  return null;
}
function inferTerminalRole(opts) {
  const explicit = normalizeSessionRole(opts.explicitRole ?? undefined);
  if (explicit === "coordinator")
    return explicit;
  if (opts.namesParent)
    return "delegate";
  return explicit ?? (opts.hasTask ? "delegate" : null);
}
function askUrgencyTier(ask) {
  if (ask.kind === "stop" || ask.kind === "permission" || ask.kind === "dialog")
    return 1;
  if (ask.isDesignChoice || ask.desktopOnly)
    return 3;
  return 2;
}
function compareSummaryAsks(a, b, mode) {
  if (mode === "mobile") {
    const tierDiff = askUrgencyTier(a.ask) - askUrgencyTier(b.ask);
    if (tierDiff !== 0)
      return tierDiff;
  }
  if (a.ask.at !== b.ask.at)
    return a.ask.at - b.ask.at;
  return a.sessionKey.localeCompare(b.sessionKey) || a.ask.id.localeCompare(b.ask.id);
}
function rawParentOf(summary) {
  const parent = summary.explicitParentKey ?? summary.nativeParentKey;
  return parent && parent !== summary.sessionKey ? parent : null;
}
function siblingOrder(a, b) {
  const rank = (s) => {
    if (s.state === "ended")
      return 4;
    if (s.state === "unreachable")
      return 3;
    if (s.asks.length > 0 || s.state === "waiting" || s.state === "stopped")
      return 0;
    if (s.state === "running" || s.isTurnRunning)
      return 1;
    return 2;
  };
  const rankDiff = rank(a.summary) - rank(b.summary);
  if (rankDiff !== 0)
    return rankDiff;
  const roleDiff = (a.summary.role === "coordinator" ? 0 : 1) - (b.summary.role === "coordinator" ? 0 : 1);
  if (roleDiff !== 0)
    return roleDiff;
  if (b.summary.writtenAt !== a.summary.writtenAt)
    return b.summary.writtenAt - a.summary.writtenAt;
  return a.summary.name.localeCompare(b.summary.name) || a.summary.sessionKey.localeCompare(b.summary.sessionKey);
}
function sortSubtree(node) {
  node.children.sort(siblingOrder);
  for (const child of node.children)
    sortSubtree(child);
}
function isLiveState(state) {
  return state === "running" || state === "waiting" || state === "idle" || state === "stopped";
}
function buildSessionTree(summaries) {
  const byKey = new Map;
  const bySessionId = new Map;
  for (const summary of summaries) {
    byKey.set(summary.sessionKey, {
      summary,
      parentKey: rawParentOf(summary),
      orphanedUnder: null,
      children: []
    });
    const keys = bySessionId.get(summary.sessionId);
    if (keys)
      keys.push(summary.sessionKey);
    else
      bySessionId.set(summary.sessionId, [summary.sessionKey]);
  }
  const resolveParentKey = (raw, selfKey) => {
    if (!raw || raw === selfKey)
      return null;
    if (byKey.has(raw))
      return raw;
    const parts = raw.split(":");
    const candidate = parts.length >= 3 ? parts.slice(2).join(":") : raw;
    const matches = (bySessionId.get(candidate) ?? []).filter((k) => k !== selfKey);
    return matches.length === 1 ? matches[0] : raw;
  };
  for (const node of byKey.values()) {
    node.parentKey = resolveParentKey(node.parentKey, node.summary.sessionKey);
  }
  const visited = new Set;
  for (const start of [...byKey.keys()].sort()) {
    if (visited.has(start))
      continue;
    const path = [];
    const inPath = new Set;
    let cursor = start;
    while (cursor !== null && byKey.has(cursor) && !visited.has(cursor)) {
      if (inPath.has(cursor)) {
        const breakerKey = path[path.length - 1];
        const breaker = breakerKey ? byKey.get(breakerKey) : undefined;
        const cycleTarget = byKey.get(cursor);
        if (breaker) {
          breaker.orphanedUnder = {
            key: cursor,
            name: cycleTarget?.summary.name ?? cursor,
            reason: "cycle"
          };
          breaker.parentKey = null;
        }
        break;
      }
      path.push(cursor);
      inPath.add(cursor);
      cursor = byKey.get(cursor).parentKey;
    }
    for (const key of path)
      visited.add(key);
  }
  const originalParentByKey = new Map;
  for (const [k, node] of byKey)
    originalParentByKey.set(k, node.parentKey);
  const roots = [];
  for (const node of byKey.values()) {
    const pKey = node.parentKey;
    if (pKey === null) {
      roots.push(node);
      continue;
    }
    const parent = byKey.get(pKey);
    if (!parent) {
      node.orphanedUnder = { key: pKey, name: pKey.split(/[:/]/).pop() ?? pKey, reason: "missing" };
      node.parentKey = null;
      roots.push(node);
      continue;
    }
    const childLive = isLiveState(node.summary.state);
    if (childLive && (parent.summary.state === "unreachable" || parent.summary.state === "ended")) {
      node.orphanedUnder = {
        key: pKey,
        name: parent.summary.name,
        reason: parent.summary.state === "unreachable" ? "unreachable" : "ended"
      };
      let ancestorKey = originalParentByKey.get(pKey) ?? null;
      const seen = new Set([node.summary.sessionKey, pKey]);
      let liveAncestor;
      while (ancestorKey && !seen.has(ancestorKey)) {
        seen.add(ancestorKey);
        const candidate = byKey.get(ancestorKey);
        if (!candidate)
          break;
        if (isLiveState(candidate.summary.state)) {
          liveAncestor = candidate;
          break;
        }
        ancestorKey = originalParentByKey.get(ancestorKey) ?? null;
      }
      if (liveAncestor) {
        node.parentKey = liveAncestor.summary.sessionKey;
        liveAncestor.children.push(node);
      } else {
        node.parentKey = null;
        roots.push(node);
      }
      continue;
    }
    parent.children.push(node);
  }
  roots.sort(siblingOrder);
  for (const root of roots)
    sortSubtree(root);
  const fleets = roots.filter((r) => r.children.some(hasLiveSession));
  return { roots, byKey, fleets };
}
function collectPreorder(node, out) {
  out.push(node.summary);
  for (const child of node.children)
    collectPreorder(child, out);
}
function resolveScope(tree, scope) {
  const out = [];
  if (scope.kind === "all") {
    for (const root of tree.roots)
      collectPreorder(root, out);
    return out;
  }
  if (scope.kind === "fleet") {
    const root = tree.byKey.get(scope.rootKey);
    if (root)
      collectPreorder(root, out);
    return out;
  }
  const single = tree.byKey.get(scope.sessionKey);
  if (single)
    out.push(single.summary);
  return out;
}

// ../core/domain/client-features.ts
var CLIENT_IDS = ["claude-code", "codex", "omp", "antigravity"];
var isClientId = (id) => CLIENT_IDS.some((known) => known === id);
var AGENT_NAMES = {
  "claude-code": "Claude",
  codex: "Codex",
  omp: "omp",
  antigravity: "Antigravity"
};
var agentNameOfApp = (app) => typeof app === "string" && isClientId(app) ? AGENT_NAMES[app] : null;

// ../core/view/degraded.ts
var OWN_INBOX_AGENTS = [AGENT_NAMES["claude-code"], AGENT_NAMES.omp];
var opensOwnInbox = (agent) => agent !== null && OWN_INBOX_AGENTS.includes(agent);
var OPEN_HERE_COMMAND = "/inbox here";
var HERDR_SIZE_TEXT = "Herdr can only read files up to 1 MB";
var TRIMMED_NOTE = "This session is too large to show in full, so its older closed items are left out.";
var WINDOWS_TEXT = "Reading an inbox on a Windows machine from another machine is not supported yet.";
var UPDATE_PANEL_TEXT = "Update the inbox on this computer, then start an agent in Herdr to update this panel.";
var NAMES_SHOWN = 3;
var NAME_MAX = 40;
function namesText(names) {
  const quoted = names.map((name) => `"${clipLabel(name, NAME_MAX)}"`);
  const shown = quoted.length > NAMES_SHOWN ? quoted.slice(0, NAMES_SHOWN - 1) : quoted;
  const hidden = quoted.length - shown.length;
  const parts = hidden > 0 ? [...shown, `${hidden} more`] : shown;
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts.join("");
}
function openThereText(isOne, canOpen) {
  if (canOpen)
    return isOne ? `In its terminal, type "${OPEN_HERE_COMMAND}" to open it there.` : `In each terminal, type "${OPEN_HERE_COMMAND}" to open it there.`;
  return isOne ? "To see what its agent needs, read its terminal." : "To see what each agent needs, read its terminal.";
}
var MAY_MISS_ROWS = "This page may be missing its latest rows.";
var EXACT_SIZE_TEXT = "Inbox only reads session files up to 1 MB";
var UPDATE_HELPER_TEXT = "Update and restart the Inbox helper on your Mac.";
var UNREADABLE_NOTICES = {
  newer: ({ names, isOne, surface }) => surface === "exact" ? {
    lead: `The Inbox helper on your Mac is too old to read the ${isOne ? "inbox" : "inboxes"} for ${names}.`,
    body: `${MAY_MISS_ROWS} ${UPDATE_HELPER_TEXT}`
  } : {
    lead: `This panel is too old to read the ${isOne ? "inbox" : "inboxes"} for ${names}.`,
    body: `${MAY_MISS_ROWS} ${UPDATE_PANEL_TEXT}`
  },
  "too-large": ({ names, isOne, canOpen, surface }) => ({
    lead: isOne ? `The inbox for ${names} is too large to show here.` : `The inboxes for ${names} are too large to show here.`,
    body: `${surface === "exact" ? EXACT_SIZE_TEXT : HERDR_SIZE_TEXT}, so this page may be missing its latest rows. ${openThereText(isOne, canOpen)}`
  }),
  damaged: ({ names, isOne }) => ({
    lead: isOne ? `The inbox file for ${names} is damaged.` : `The inbox files for ${names} are damaged.`,
    body: `${MAY_MISS_ROWS} ${isOne ? "Send its agent a message, and it writes a new file after it replies." : "Send each agent a message, and it writes a new file after it replies."}`
  }),
  "read-failed": ({ names, isOne, canOpen, surface }) => ({
    lead: surface === "exact" ? `Couldn't read the ${isOne ? "inbox" : "inboxes"} for ${names}.` : `Herdr couldn't read the ${isOne ? "inbox" : "inboxes"} for ${names}.`,
    body: `${MAY_MISS_ROWS} It keeps trying. ${openThereText(isOne, canOpen)}`
  }),
  unsupported: ({ names, isOne, canOpen, surface }) => ({
    lead: surface === "exact" ? `Can't read the ${isOne ? "inbox" : "inboxes"} for ${names} from this Mac.` : `Herdr can't read the ${isOne ? "inbox" : "inboxes"} for ${names} from this computer.`,
    body: `${WINDOWS_TEXT} ${openThereText(isOne, canOpen)}`
  })
};
var SCOPED_UNAVAILABLE_NOTICES = {
  missing: ({ names, isOne, canOpen }) => ({
    lead: isOne ? `No inbox file was found for ${names}.` : `No inbox files were found for ${names}.`,
    body: `${MAY_MISS_ROWS} ${openThereText(isOne, canOpen)}`
  }),
  "no-identity": ({ names, isOne, canOpen }) => ({
    lead: isOne ? `${names} hasn't published a valid Inbox identity.` : `${names} haven't published valid Inbox identities.`,
    body: `${MAY_MISS_ROWS} ${openThereText(isOne, canOpen)}`
  }),
  "unverified-agent": ({ names, isOne, canOpen }) => ({
    lead: isOne ? `Couldn't verify that the agent in ${names} is running.` : `Couldn't verify that the agents in ${names} are running.`,
    body: `${MAY_MISS_ROWS} ${openThereText(isOne, canOpen)}`
  }),
  "unsupported-agent": ({ names, isOne }) => ({
    lead: isOne ? `${names} runs an agent that Inbox doesn't support yet.` : `${names} run agents that Inbox doesn't support yet.`,
    body: `${MAY_MISS_ROWS} ${openThereText(isOne, false)}`
  }),
  "unsupported-host": ({ names, isOne, canOpen }) => ({
    lead: isOne ? `Can't read the inbox for ${names} on this remote host.` : `Can't read the inboxes for ${names} on this remote host.`,
    body: `This remote host needs its own Inbox connection. ${MAY_MISS_ROWS} ${openThereText(isOne, canOpen)}`
  })
};
var ALL_NOTICES = {
  ...UNREADABLE_NOTICES,
  ...SCOPED_UNAVAILABLE_NOTICES
};
var CAUSES = Object.keys(ALL_NOTICES);
function degradedNotices(sources, surface = "herdr") {
  const hosts = [...new Set(sources.flatMap((d) => d.cause === "unreachable" ? [d.host] : []))];
  const unreachable = hosts.length === 0 ? [] : [
    {
      id: "unreachable",
      lead: `Can't reach ${hosts.join(", ")}.`,
      body: "This page shows what the sessions there last published. It keeps trying."
    }
  ];
  const unreadable = CAUSES.flatMap((cause) => {
    const sessions = sources.flatMap((d) => d.cause === cause ? d.sessions : []);
    const hasOneStep = cause === "newer" || cause === "damaged" || cause === "unsupported-agent";
    const byStep = hasOneStep ? [sessions] : [sessions.filter((s) => opensOwnInbox(s.agent)), sessions.filter((s) => !opensOwnInbox(s.agent))];
    return byStep.flatMap(([first, ...rest]) => {
      if (first === undefined)
        return [];
      const names = namesText([first, ...rest].map((s) => s.name));
      const canOpen = opensOwnInbox(first.agent);
      const id = hasOneStep ? cause : `${cause}-${canOpen ? "own-inbox" : "terminal"}`;
      return [{ id, ...ALL_NOTICES[cause]({ names, isOne: rest.length === 0, canOpen, surface }) }];
    });
  });
  return [...unreachable, ...unreadable];
}
function consolidateDegraded(explicit, scopedSummaries) {
  const bySource = new Map;
  const add = (d, keys) => {
    const { provider, host, cause, why, since } = d;
    const id = `${provider}\x00${host}\x00${cause}`;
    const prev = bySource.get(id);
    if (!prev) {
      bySource.set(id, { provider, host, cause, why, since, keys: new Set(keys) });
      return;
    }
    if (why && !prev.why)
      prev.why = why;
    if (since > 0 && (prev.since === 0 || since < prev.since))
      prev.since = since;
    for (const k of keys)
      prev.keys.add(k);
  };
  for (const d of explicit)
    add(d, d.affectedSessionKeys);
  for (const s of scopedSummaries) {
    if (s.state !== "unreachable")
      continue;
    const why = s.unreachableWhy ?? "Host is unreachable.";
    add({ provider: s.provider, host: s.host, cause: "unreachable", why, since: s.unreachableSince ?? s.writtenAt }, [
      s.sessionKey
    ]);
  }
  return [...bySource.values()].map((d) => ({
    provider: d.provider,
    host: d.host,
    cause: d.cause,
    why: d.why,
    since: d.since,
    affectedSessionKeys: [...d.keys].sort(),
    sessions: scopedSummaries.filter((s) => d.keys.has(s.sessionKey)).map((s) => ({ name: sessionDisplayName(s.name), agent: s.agent }))
  })).sort((a, b) => a.host.localeCompare(b.host) || a.provider.localeCompare(b.provider) || a.cause.localeCompare(b.cause));
}

// ../core/view/scoped-settled.ts
var settledRowsOf = (view) => allRows(view).flatMap((row) => {
  const { state } = row;
  if (state.is !== "settled" || !state.offersUndo)
    return [];
  return [{ row, state, undoWhen: drawnPreconditions(view, { action: "undo", id: row.id }) }];
});
var settledAsk = ({ id, type, title, at }) => ({
  id,
  kind: type === "task" ? "task" : "question",
  title,
  context: null,
  options: [],
  rec: null,
  recReason: null,
  isDesignChoice: false,
  desktopOnly: false,
  at: at ?? 0,
  holdsUp: [],
  actions: []
});
var settledFinding = ({ id, title, at, detail, finding }) => ({
  id,
  kind: finding?.kind ?? "issue",
  title,
  detail,
  path: finding?.path ?? null,
  at: at ?? 0
});

// ../core/view/scoped-view.ts
function scopedRowKey(sessionKey, rowId) {
  return `${sessionKey}/${rowId}`;
}
function isSameScope(a, b) {
  if (a.kind !== b.kind)
    return false;
  if (a.kind === "fleet" && b.kind === "fleet")
    return a.rootKey === b.rootKey;
  if (a.kind === "session" && b.kind === "session")
    return a.sessionKey === b.sessionKey;
  return true;
}
function countSubtreeAsks(node) {
  let asks = node.summary.state === "ended" ? 0 : node.summary.asks.length;
  let sessions = node.summary.state === "ended" ? 0 : 1;
  for (const child of node.children) {
    const sub = countSubtreeAsks(child);
    asks += sub.asks;
    sessions += sub.sessions;
  }
  return { asks, sessions };
}
function isWorking({ state, isTurnRunning, asks }) {
  const isHeldByPrompt = asks.some((ask) => ask.kind === "permission" || ask.kind === "dialog");
  return state === "running" || state === "waiting" && isTurnRunning && !isHeldByPrompt;
}
function buildScopedView(input, fullTree = buildSessionTree(input.summaries)) {
  const mode = input.mode ?? "desktop";
  const unreadKeys = new Set(input.unreadSessionKeys);
  const inScope = resolveScope(fullTree, input.scope);
  const isMultiSession = input.scope.kind !== "session";
  const drawnAgents = inScope.filter((s) => s.state !== "ended").map((s) => agentName(s.agent)?.toLowerCase());
  const agentsInScope = new Set(drawnAgents.filter(Boolean));
  const shownAgent = (agent) => agentsInScope.size > 1 ? agentName(agent) : null;
  const lineages = new Map;
  for (const node of fullTree.byKey.values()) {
    const names = [];
    const keys = [];
    const seen = new Set([node.summary.sessionKey]);
    let cur = node.parentKey;
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      const pNode = fullTree.byKey.get(cur);
      if (!pNode)
        break;
      names.push(pNode.summary.name);
      keys.push(pNode.summary.sessionKey);
      cur = pNode.parentKey;
    }
    lineages.set(node.summary.sessionKey, { names: names.reverse(), keys: keys.reverse() });
  }
  const rawAsks = [];
  const findings = [];
  const settled = { asks: [], findings: [] };
  let running = 0;
  let waiting = 0;
  let activeSessions = 0;
  const prMap = new Map;
  const toScopedAsk = (s, ask) => {
    const lin = lineages.get(s.sessionKey);
    const lineage = lin?.names ?? [];
    return {
      key: scopedRowKey(s.sessionKey, ask.id),
      sessionKey: s.sessionKey,
      sessionName: s.name,
      shortName: sessionShortName(s.name, s.head),
      parentName: lineage.at(-1) ?? null,
      lineage,
      lineageKeys: lin?.keys ?? [],
      host: s.host,
      shownAgent: shownAgent(s.agent),
      goal: s.goal,
      tier: askUrgencyTier(ask),
      ask,
      canFocus: s.capabilities.canFocus,
      autoExpand: false,
      remoteActions: s.capabilities.remoteActions
    };
  };
  const toScopedFinding = (s, finding) => {
    const lin = lineages.get(s.sessionKey);
    return {
      key: scopedRowKey(s.sessionKey, finding.id),
      sessionKey: s.sessionKey,
      sessionName: s.name,
      shortName: sessionShortName(s.name, s.head),
      lineage: lin?.names ?? [],
      lineageKeys: lin?.keys ?? [],
      host: s.host,
      shownAgent: shownAgent(s.agent),
      finding,
      remoteActions: s.capabilities.remoteActions
    };
  };
  for (const s of inScope) {
    if (s.state !== "ended") {
      activeSessions++;
      if (s.state !== "unreachable") {
        if (s.state === "running" || s.isTurnRunning)
          running++;
        if (s.state === "waiting" || s.asks.length > 0)
          waiting++;
      }
      for (const ask of s.asks)
        rawAsks.push(toScopedAsk(s, ask));
      for (const finding of s.findings)
        findings.push(toScopedFinding(s, finding));
      const openIds = new Set([...s.asks, ...s.findings].map((r) => r.id));
      for (const r of input.settled?.get(s.sessionKey) ?? []) {
        if (openIds.has(r.row.id))
          continue;
        if (r.row.type === "finding")
          settled.findings.push({ ...toScopedFinding(s, settledFinding(r.row)), settled: r });
        else
          settled.asks.push({ ...toScopedAsk(s, settledAsk(r.row)), settled: r });
      }
      for (const pr of s.prs) {
        const refKey = pr.ref.toLowerCase();
        const existing = prMap.get(refKey);
        if (!existing) {
          prMap.set(refKey, {
            pr,
            owner: s,
            mentioned: new Map
          });
          continue;
        }
        const takesOwnership = pr.isBranchOwner && !existing.pr.isBranchOwner || pr.isBranchOwner === existing.pr.isBranchOwner && pr.updatedAt > existing.pr.updatedAt;
        if (takesOwnership) {
          existing.mentioned.set(existing.owner.sessionKey, existing.owner.name);
          existing.pr = pr;
          existing.owner = s;
        } else {
          existing.mentioned.set(s.sessionKey, s.name);
        }
      }
    }
  }
  rawAsks.sort((a, b) => compareSummaryAsks({ sessionKey: a.sessionKey, ask: a.ask }, { sessionKey: b.sessionKey, ask: b.ask }, mode));
  const asks = rawAsks.map((row, idx) => mode === "mobile" && idx === 0 ? { ...row, autoExpand: true } : row);
  const buildStatusNode = (node, depth) => ({
    sessionKey: node.summary.sessionKey,
    sessionName: node.summary.name,
    shownAgent: shownAgent(node.summary.agent),
    host: node.summary.host,
    project: node.summary.project,
    depth,
    role: node.summary.role,
    state: node.summary.state,
    isWorking: isWorking(node.summary),
    goal: node.summary.goal,
    head: node.summary.head,
    orphanedUnder: node.orphanedUnder,
    isUnread: unreadKeys.has(node.summary.sessionKey),
    delegates: node.summary.delegates,
    hasCoordinatorLabel: node.summary.hasCoordinatorLabel,
    asks: node.summary.state === "ended" ? [] : node.summary.asks.map((ask) => toScopedAsk(node.summary, ask)),
    children: node.children.filter((c) => hasLiveSession(c) || c.summary.counts.needsYou > 0).map((child) => buildStatusNode(child, depth + 1))
  });
  const statusRoots = input.scope.kind === "all" ? fullTree.roots.filter(hasLiveSession) : input.scope.kind === "fleet" ? (() => {
    const r = fullTree.byKey.get(input.scope.rootKey);
    return r ? [r] : [];
  })() : (() => {
    const n = fullTree.byKey.get(input.scope.sessionKey);
    return n ? [{ ...n, children: [] }] : [];
  })();
  const statusNodes = statusRoots.map((root) => buildStatusNode(root, 0));
  const prs = [...prMap.values()].map(({ pr, owner, mentioned }) => {
    mentioned.delete(owner.sessionKey);
    const sortedMentions = [...mentioned.entries()].sort(([a], [b]) => a.localeCompare(b));
    return {
      key: scopedRowKey(owner.sessionKey, `pr:${pr.ref}`),
      owningSessionKey: owner.sessionKey,
      owningSessionName: owner.name,
      owningHost: owner.host,
      alsoMentionedIn: sortedMentions.map(([k]) => k),
      alsoMentionedNames: sortedMentions.map(([, name]) => name),
      pr
    };
  }).sort((a, b) => b.pr.updatedAt - a.pr.updatedAt || a.pr.ref.localeCompare(b.pr.ref));
  const scopeSessionKey = input.scope.kind === "session" ? input.scope.sessionKey : null;
  const relevantExplicitDegraded = (input.degradedSources ?? []).filter((d) => {
    if (input.scope.kind === "all")
      return true;
    if (d.affectedSessionKeys.length === 0) {
      return input.scope.kind === "fleet" || inScope.length === 0 || scopeSessionKey !== null && scopeSessionKey.startsWith(`${d.provider}:`);
    }
    const inScopeKeys = new Set(inScope.map((s) => s.sessionKey));
    return d.affectedSessionKeys.some((k) => inScopeKeys.has(k));
  });
  const degradedSources = consolidateDegraded(relevantExplicitDegraded, inScope);
  const unreadSessions = inScope.filter((s) => s.state !== "ended" && unreadKeys.has(s.sessionKey)).length;
  const inScopeKeys = new Set(inScope.map((s) => s.sessionKey));
  let elsewhereAsks = 0;
  let totalAsks = 0;
  let totalActiveSessions = 0;
  for (const { summary: s } of fullTree.byKey.values()) {
    if (s.state === "ended")
      continue;
    totalActiveSessions++;
    totalAsks += s.asks.length;
    if (!inScopeKeys.has(s.sessionKey))
      elsewhereAsks += s.asks.length;
  }
  const chips = [
    {
      id: "all",
      scope: { kind: "all" },
      label: "All",
      active: input.scope.kind === "all",
      asks: totalAsks,
      sessions: totalActiveSessions
    }
  ];
  for (const fleetRoot of fullTree.fleets) {
    const fleetScope = { kind: "fleet", rootKey: fleetRoot.summary.sessionKey };
    const sub = countSubtreeAsks(fleetRoot);
    chips.push({
      id: `fleet:${fleetRoot.summary.sessionKey}`,
      scope: fleetScope,
      label: `Fleet: ${fleetRoot.summary.name}`,
      active: isSameScope(input.scope, fleetScope),
      asks: sub.asks,
      sessions: sub.sessions
    });
  }
  const focusedKey = input.scope.kind === "session" ? input.scope.sessionKey : input.focusedSessionKey ?? null;
  if (focusedKey) {
    const node = fullTree.byKey.get(focusedKey);
    const sessionScope = { kind: "session", sessionKey: focusedKey };
    chips.push({
      id: `session:${focusedKey}`,
      scope: sessionScope,
      label: node ? `Follow: ${node.summary.name}` : "Follow",
      active: isSameScope(input.scope, sessionScope),
      asks: node && node.summary.state !== "ended" ? node.summary.asks.length : 0,
      sessions: node && node.summary.state !== "ended" ? 1 : 0
    });
  }
  return {
    scope: input.scope,
    isMultiSession,
    marksChildStatusSeen: !isMultiSession,
    canSayNothingNeeded: degradedSources.length === 0 && unreadSessions === 0 && asks.length === 0,
    degradedSources,
    unreadSessions,
    terminals: input.terminals ?? [],
    counts: {
      asks: asks.length,
      findings: findings.length,
      prs: prs.length,
      sessions: activeSessions,
      running,
      waiting
    },
    elsewhereAsks,
    status: { nodes: statusNodes },
    asks,
    findings,
    prs,
    settled,
    chips
  };
}
function isDefaultHost(host, localHost) {
  const h = host.trim().toLowerCase();
  if (!h || h === "local" || h === "localhost")
    return true;
  const lh = localHost?.trim().toLowerCase();
  return Boolean(lh && h === lh);
}
function agentName(agent) {
  const name = agent.trim();
  const lower = name.toLowerCase();
  return name && lower !== "agent" && lower !== "unknown agent" ? name : null;
}
var sessionShortName = (name, head) => head?.title.trim() || sessionDisplayName(name);
function scopedRowOrigin(host, shownAgent, localHost) {
  const parts = [];
  if (shownAgent)
    parts.push(shownAgent);
  if (host && !isDefaultHost(host, localHost))
    parts.push(host.trim());
  return parts.length > 0 ? parts.join(" · ") : null;
}
function scopedNodeTitle(node, scope, localHost) {
  const name = sessionDisplayName(node.sessionName);
  if (scope?.kind === "session")
    return name;
  const origin = scopedRowOrigin(node.host, node.shownAgent, localHost);
  return origin ? `${name} (${origin})` : name;
}
function isQuietStatusNode(node) {
  if (node.isUnread || node.state === "running" || node.state === "waiting" || node.state === "unreachable") {
    return false;
  }
  if (node.asks.length > 0 || Boolean(node.head?.title) || node.orphanedUnder !== null) {
    return false;
  }
  if (node.delegates.some((d) => d.status !== "finished"))
    return false;
  return node.children.every(isQuietStatusNode);
}
function partitionStatusNodes(nodes) {
  const active = [];
  const quiet = [];
  for (const node of nodes) {
    if (isQuietStatusNode(node))
      quiet.push(node);
    else
      active.push(node);
  }
  return { active, quiet };
}

// ../core/view/scoped-status.ts
function sessionMark(node) {
  if (node.state === "stopped" || node.state === "unreachable")
    return { text: "!", tone: "warning", isRunning: false };
  if (node.asks.length > 0 || node.state === "waiting")
    return { text: "?", tone: "needsYou", isRunning: false };
  if (node.state === "running")
    return { text: "●", tone: "working", isRunning: true };
  return { text: "○", tone: "muted", isRunning: false };
}
function delegateMark({ status }) {
  if (status === "working")
    return { text: "●", tone: "working", isRunning: true };
  if (status === "blocked")
    return { text: "!", tone: "needsYou", isRunning: false };
  return { text: "✓", tone: "done", isRunning: false };
}
var SCOPED_QUIET_FOLD_ID = "scoped-quiet";
function scopedTreeRows(nodes, inlineAsks) {
  const rows = [];
  function visit(node, branch, ancestorHasMore) {
    const { depth, delegates, children } = node;
    const asks = inlineAsks ? node.asks : [];
    const childCount = asks.length + delegates.length + children.length;
    rows.push({
      kind: "session",
      id: `scoped-node ${node.sessionKey}`,
      node,
      mark: sessionMark(node),
      bold: node.role === "coordinator" || depth === 0,
      depth,
      branch,
      ancestorHasMore,
      childCount
    });
    const ancestors = branch === null ? ancestorHasMore : [...ancestorHasMore, branch === "mid"];
    let remaining = childCount;
    const nextBranch = () => {
      remaining -= 1;
      return remaining === 0 ? "last" : "mid";
    };
    for (const askRow of asks) {
      rows.push({ kind: "ask", askRow, depth: depth + 1, branch: nextBranch(), ancestorHasMore: ancestors });
    }
    for (const [i, delegate] of delegates.entries()) {
      const id = `scoped-del ${node.sessionKey} ${delegate.name} ${i}`;
      rows.push({
        kind: "delegate",
        id,
        delegate,
        mark: delegateMark(delegate),
        depth: depth + 1,
        branch: nextBranch(),
        ancestorHasMore: ancestors
      });
    }
    for (const child of children)
      visit(child, nextBranch(), ancestors);
  }
  for (const node of nodes)
    visit(node, null, []);
  return rows;
}
function scopedStatusRows(view, quietOpen) {
  const { nodes } = view.status;
  if (view.scope.kind === "session")
    return scopedTreeRows(nodes, true);
  const { active, quiet } = partitionStatusNodes(nodes);
  const rows = scopedTreeRows(active, true);
  const foldQuiet = quiet.length > 0 && (active.length > 0 || quiet.length > 1);
  if (foldQuiet)
    rows.push({ kind: "quiet", count: quiet.length, open: quietOpen });
  if (!foldQuiet || quietOpen)
    rows.push(...scopedTreeRows(quiet, true));
  return rows;
}

// src/fold-all.ts
var SCOPED_FOLD_IDS = ["all-prs", "all-finds", SCOPED_QUIET_FOLD_ID];
function isScopedFold(id) {
  return SCOPED_FOLD_IDS.includes(id);
}
function scopedFoldsIn(blocks) {
  return blocks.flatMap((b) => isScopedFold(b.id) ? [b.id] : []);
}
function scopedFoldAll(open, drawn, isOpening) {
  const opening = isFoldAllOpening(drawn.some((id) => open.has(id)), isOpening);
  for (const id of drawn) {
    if (opening)
      open.add(id);
    else
      open.delete(id);
  }
}
function foldClickOpens(does, ui) {
  if (does.is === "collapse")
    return !does.isCollapsed;
  if (does.is !== "view")
    return null;
  if ("toggleFold" in does.change)
    return !ui.statusUnfolded.includes(does.change.toggleFold);
  return null;
}

// src/controller.ts
var HERDR_LOOK = {
  runningMarks: "pulse",
  titleTint: "steps",
  undoClock: "session",
  countsClicks: true
};
function applyEvents(ui, view, events, now) {
  let applied = { ui, commands: [], nextWakeAt: null };
  for (const event of events) {
    const step = reduceUi(applied.ui, view, event, now);
    applied = { ui: step.ui, commands: [...applied.commands, ...step.commands], nextWakeAt: step.nextWakeAt };
  }
  return applied;
}
var hostFactsOf = (read) => ({
  isFetchingPrs: read.isFetchingPrs,
  hasAsksBlocker: asksStop(read.session.stop) !== null,
  lastTypedMessageAt: read.session.presence.lastTypedMessageAt
});
var lookUiOf = (ui, view) => ({
  tab: ui.tab,
  selected: view !== null && isRowTab(ui.tab) ? selectedOf(ui, view, ui.tab) : null,
  optionsShown: ui.optionsShown,
  statusUnfolded: ui.statusUnfolded,
  typing: ui.typing
});
function changeEvents(c, ui, by) {
  if ("showOptions" in c)
    return [{ type: "show-options", id: c.showOptions }];
  if ("toggleFold" in c)
    return [{ type: "status-fold", id: c.toggleFold, isOpen: !ui.statusUnfolded.includes(c.toggleFold) }];
  return [{ type: "show-row", ...c.showRow, by }];
}
function buttonEvents(d, ui, by, isAll = false) {
  const opening = isAll ? foldClickOpens(d, ui) : null;
  if (opening !== null)
    return [{ type: "fold-all", isOpening: opening }];
  if (d.is === "view")
    return changeEvents(d.change, ui, by);
  if (d.is === "collapse")
    return [{ type: "collapse", id: d.id, isCollapsed: d.isCollapsed }];
  if (d.is === "press")
    return [{ type: "press", press: d.press, by }];
  if (d.is === "type") {
    const isSeeded = ui.drafts[d.rowId] === undefined && d.text !== "";
    return [{ type: "open-field", id: d.rowId, ...isSeeded ? { seed: d.text } : {} }];
  }
  if (d.is === "send") {
    const text = ui.drafts[d.rowId]?.text ?? "";
    return [{ type: "press", press: { action: "type", id: d.rowId, text }, by }];
  }
  if (d.is === "leave")
    return [{ type: "close-field", id: d.rowId, isDiscard: d.isDiscard }];
  return [];
}
function titleClickEvents(ui, id, isCollapsed, isAll) {
  if (isAll)
    return [{ type: "fold-all", isOpening: !isCollapsed }];
  if (isRowTab(ui.tab))
    return [{ type: "title-press", id, by: "click" }];
  return [{ type: "collapse", id, isCollapsed }];
}
function reopenEvents(blocks, ui, view, id) {
  const isOpenOnScreen = blocks.some((b) => b.kind === "row" && b.id === id && isOpenRow(b));
  const isOpen = view !== null && openRowOf(ui, view, ui.tab) === id;
  return isOpenOnScreen && !isOpen ? [{ type: "title-press", id, by: "key" }] : [];
}
var isSamePress = (a, b) => JSON.stringify(a) === JSON.stringify(b);
var buttonsIn = (blocks) => blocks.flatMap((b) => ("buttons" in b) ? b.buttons ?? [] : b.kind === "empty" ? b.under?.buttons ?? [] : []);
function buttonOf(blocks, press) {
  return buttonsIn(blocks).find((b) => b.does.is === "press" && isSamePress(b.does.press, press)) ?? null;
}
function pressSending(c, b, view) {
  const p = c.press;
  const d = b?.does.is === "press" ? b.does : null;
  const isGoal = p.action === "type" && p.id === GOAL_KEYS_ID;
  const label = p.action !== "type" ? b?.label ?? "" : isGoal && view ? goalSubmitLabel(view.statusPage) : ROW_COPY.send;
  const reply = p.action === "type" && !isGoal ? p.text.trim() : undefined;
  const sending = {
    effects: d?.effects ?? [],
    label,
    kind: d?.kind ?? null,
    sender: "session",
    uiPressId: c.pressId
  };
  return reply === undefined ? sending : { ...sending, reply };
}
var isLookMove = (e) => PERSON_EVENTS.has(e.type) && e.type !== "list-input" && e.type !== "edit-draft";
var isPressOnly = (e) => e.type === "press" || e.type === "undo-key";
var PICKS = new Set(["show-tab", "show-row", "select", "title-press", "open-field"]);
var isPick = (e) => PICKS.has(e.type);
var fieldHints = (blocks) => Object.fromEntries(buttonsIn(blocks).flatMap((b) => b.does.is === "type" ? [[b.does.rowId, b.does.hint]] : []));
var hasField = (blocks, rowId) => blocks.some((b) => {
  const field = b.kind === "row" || b.kind === "field" ? b.field : b.kind === "empty" ? b.under?.field : null;
  return field?.rowId === rowId;
});
var NO_DRAW = { tab: "needsYou", rows: null, outs: [], lastPressId: null };
var drawOf = (tab, rows, outs, read) => ({
  tab,
  rows,
  outs: outs.map((o) => ({ pressId: o.pressId, rowId: o.rowId, before: o.before, hasRun: o.result !== null })),
  lastPressId: read?.is === "read" && read.lastPress?.id || null
});
var waitsIn = (rows, id) => rows.some((r) => r.id === id && r.isWaiting);
function isAnswerDraw(last, now, view) {
  const hasRun = (o) => !o.hasRun && now.outs.some((n) => n.pressId === o.pressId && n.hasRun);
  const isNamed = (o) => now.lastPressId === o.pressId && last.lastPressId !== o.pressId;
  const isChanged = (o) => view !== null && rowSignature(view, o.rowId) !== o.before;
  if (last.outs.some((o) => hasRun(o) || isNamed(o) || isChanged(o)))
    return true;
  const lastRows = last.tab === now.tab ? last.rows : null;
  const rows = now.rows;
  if (rows === null || lastRows === null)
    return false;
  return last.outs.some((o) => waitsIn(lastRows, o.rowId) && !waitsIn(rows, o.rowId));
}

// ../core/view/springs.ts
var HEIGHT_SPRING = { response: 300, damping: 1, epsilon: 0.5 };
var LONGEST_MOVE_PX = 2000;
var FRAME_MS = 16;
var STEP_MS = 1;
var isAtRest = (s, target, spring) => Math.abs(s.x - target) < spring.epsilon && Math.abs(s.v) * FRAME_MS < spring.epsilon;
function springStep(s, target, ms, spring = HEIGHT_SPRING) {
  const w = 2 * Math.PI / spring.response;
  let { x, v } = s;
  for (let t = 0;t < ms; t += STEP_MS) {
    if (t % FRAME_MS === 0 && isAtRest({ x, v }, target, spring))
      return { x: target, v: 0 };
    const dt = Math.min(STEP_MS, ms - t);
    v += (-w * w * (x - target) - 2 * spring.damping * w * v) * dt;
    x += v * dt;
  }
  return { x, v };
}
function springFrames(from, target, spring = HEIGHT_SPRING) {
  const frames = [from.x];
  let s = from;
  while (!isAtRest(s, target, spring) && (frames.length - 1) * FRAME_MS < 1e4) {
    s = springStep(s, target, FRAME_MS, spring);
    frames.push(s.x);
  }
  frames[frames.length - 1] = target;
  return frames;
}
var msToRest = (from, target, spring) => (springFrames(from, target, spring).length - 1) * FRAME_MS;
function settleMs(spring) {
  const fromRest = msToRest({ x: 0, v: 0 }, LONGEST_MOVE_PX, spring);
  let longest = fromRest;
  let s = { x: 0, v: 0 };
  for (let ms = FRAME_MS;ms < fromRest; ms += FRAME_MS) {
    s = springStep(s, LONGEST_MOVE_PX, FRAME_MS, spring);
    longest = Math.max(longest, msToRest(s, 0, spring));
  }
  return longest;
}
var HEIGHT_SETTLE_MS = settleMs(HEIGHT_SPRING);

// src/box-aims.ts
var aimNow = (aim, now) => springStep(aim.from, aim.to, now - aim.at);
function reAimSpring(last, to, now) {
  if (last === null)
    return { from: { x: to, v: 0 }, at: now, to };
  return isSameAim(to, last.to) ? last : { from: aimNow(last, now), at: now, to };
}
var isSameAim = (a, b) => a === undefined || b === undefined ? a === b : Math.abs(a - b) < HEIGHT_SPRING.epsilon;

class BoxAims {
  aims = new Map;
  draw = 0;
  aimedAt(id, to, now, start, isAtOnce = false) {
    const was = this.aims.get(id);
    const sprung = was?.from === undefined || was.to === undefined ? undefined : aimNow({ from: was.from, at: was.at, to: was.to }, now);
    const aim = was !== undefined && isSameAim(was.to, to) ? { ...was, drawnIn: this.draw } : { to, at: now, drawnIn: this.draw, from: isAtOnce && to !== undefined ? { x: to, v: 0 } : sprung ?? start };
    this.aims.set(id, aim);
    return aim.at;
  }
  at(id) {
    const a = this.aims.get(id);
    return a !== undefined && a.drawnIn === this.draw ? a.at : undefined;
  }
  fromOf(id) {
    const a = this.aims.get(id);
    return a !== undefined && a.drawnIn === this.draw ? a.from : undefined;
  }
  begin() {
    this.draw += 1;
  }
  drew() {
    for (const [id, a] of this.aims)
      if (a.drawnIn !== this.draw)
        this.aims.delete(id);
  }
}

// ../core/view/band.ts
function isMaybeStale(ledger) {
  return ledger.is === "stale" || ledger.is === "unavailable";
}
function nothingText(ledger, current = NOTHING_NEEDED_TEXT) {
  return { text: isMaybeStale(ledger) ? MAYBE_STALE_TEXT : current, isChecking: ledger.is === "checking" };
}
function dialogWaitText(agent, kind) {
  return kind === "question" ? `${agent} is waiting for your answer` : `${agent} is waiting for your permission`;
}

// ../core/view/dialog-row.ts
function dialogRowId(dialog) {
  return `dialog:${dialog.kind}:${dialog.text ?? ""}`;
}
function dialogTitle(dialog) {
  return drawableText(dialog.kind === "permission" ? `Allow ${dialog.text}?` : dialog.text);
}
function answerPlace(agent, kind) {
  return kind === "question" ? `Answer the question in ${agent}'s dialog.` : `Allow or deny it in ${agent}'s dialog.`;
}
function dialogRow(dialog, agent) {
  return {
    id: dialogRowId(dialog),
    type: "dialog",
    number: null,
    title: dialog.text ? dialogTitle({ kind: dialog.kind, text: dialog.text }) : dialogWaitText(agent, dialog.kind),
    at: null,
    detail: null,
    fileName: null,
    replyKind: "answer",
    item: null,
    finding: null,
    steps: [],
    otherMachine: null,
    state: { is: "open" },
    openAgeAt: null,
    feedback: null,
    actions: [],
    optionDescriptions: [],
    holdsUpLine: null,
    contextLine: answerPlace(agent, dialog.kind),
    earlierLine: null
  };
}
function withDialogRow(view, dialog, agent) {
  return dialog ? withFirstQuestions(view, [dialogRow(dialog, agent)]) : view;
}
function withFirstQuestions(view, rows) {
  if (rows.length === 0)
    return view;
  return { ...view, needsYou: { ...view.needsYou, questions: [...rows, ...view.needsYou.questions] } };
}

// ../core/view/unshown-press.ts
var SENDING = "Sending…";
var sendingFeedback = (at) => ({ is: "sending", label: SENDING, at, sentAt: at });
function unshownReplyFeedback(pressesOut, view, id) {
  const out = Object.values(pressesOut).filter((p) => p.rowId === id && (p.isReply || p.action === "undo")).pop();
  return out?.isReply && lastActionKey(view, id) === out.lastBefore ? sendingFeedback(out.at) : null;
}
function withUnshownReplies(view, pressesOut) {
  const sending = (r) => {
    const feedback = unshownReplyFeedback(pressesOut, view, r.id);
    if (feedback?.is !== "sending")
      return r;
    return { ...r, feedback: { ...feedback, at: rowAgeAt(r.feedback, r.at) ?? feedback.at } };
  };
  return {
    ...view,
    needsYou: {
      ...view.needsYou,
      questions: view.needsYou.questions.map(sending),
      tasks: view.needsYou.tasks.map(sending)
    },
    findings: { ...view.findings, rows: view.findings.rows.map(sending) }
  };
}
function unshownPressFeedback(kind, effects, at) {
  if (holdsStatusWhileOut(kind))
    return null;
  if (effects.some((e) => e.kind !== "send"))
    return { is: "local", result: pendingResult([...effects], at) };
  return sendingFeedback(at);
}

// ../core/view/hooks-trust.ts
var HOOKS_TRUST_TEXT = {
  untrusted: "Codex is not running the inbox’s hooks, so the inbox is not reading Codex’s replies. Open Settings, then Hooks, then Inbox, then Trust all. A hook icon beside the approval setting may also offer Allow all.",
  modified: "Codex stopped the inbox’s hooks when the inbox updated, so the inbox is not reading Codex’s replies. To trust them again, open Settings, then Hooks, then Inbox, then Trust all. A hook icon beside the approval setting may also offer Allow all."
};
var isHooksTrust = (x) => x === "untrusted" || x === "modified";

// src/draw-stop.ts
var STOP_ID = "session";
function stopScreenOf(read) {
  const { session } = read;
  const stop = asksStop(session.stop);
  if (!stop)
    return null;
  const resume = resumeOf(session.stop, session.lastActions, session.presence.turnsStarted, session.sent);
  return {
    stop,
    client: read.signInHost,
    canResume: isResumable(stop) && read.envelope.remoteActions?.includes("resume") === true,
    isResumeSent: resume.isSent,
    failure: resume.failure,
    isUnconfirmed: resume.isUnconfirmed
  };
}
function stopBlocks(stop, now) {
  if (!stop)
    return [];
  const resume = {
    ...button(STOP_ID, resumeLabel(stop.isResumeSent), "primary", {
      is: "press",
      press: { action: "resume", id: STOP_ID },
      effects: [],
      kind: "handoff"
    }),
    labels: [resumeLabel(false), resumeLabel(true)]
  };
  return [
    {
      kind: "banner",
      id: STOP_ID,
      banner: stopBanner(stop.stop, stop.client, stop.canResume),
      after: `${DOT}${ago(now - stop.stop.at)}`,
      buttons: stop.canResume ? [{ ...resume, isOut: stop.isResumeSent }] : [],
      feedback: stop.failure ? { text: `Not sent: ${stop.failure}`, tone: "error" } : stop.isUnconfirmed ? { text: deliveryLabel("unconfirmed", resumeLabel(false)), tone: "muted" } : null
    }
  ];
}

// ../core/view/press-reading.ts
var notTakingPressesReason = (agent) => `${drawableText(agent)} isn't picking up what you press here.`;
function resumeCommand(host, sessionId) {
  switch (host) {
    case "claude-code":
      return `claude --resume ${sessionId}`;
    case "codex":
      return `codex resume ${sessionId}`;
    case "antigravity":
      return `agy --resume ${sessionId}`;
    default:
      return null;
  }
}
function fixStep(agent, host, sessionId) {
  const command = resumeCommand(host, sessionId);
  if (command)
    return `Quit ${drawableText(agent)} in the session, then run ${command} to fix it.`;
  return host === "omp" ? "Type /restart in the session to fix it." : "Restart the session to fix it.";
}
function notTakingPressesBanner(agent, host, sessionId) {
  return bannerOf("not-taking-presses", `${notTakingPressesReason(agent)} ${fixStep(agent, host, sessionId)}`);
}
function scopedNotTakingPressesBanners(nodes, isNotTakingPresses) {
  const everyNode = (n) => [n, ...n.children.flatMap(everyNode)];
  const names = nodes.flatMap(everyNode).flatMap((node) => {
    const isAnswering = node.state !== "ended" && node.state !== "unreachable";
    return isAnswering && isNotTakingPresses(node.sessionKey) ? [sessionDisplayName(node.sessionName)] : [];
  });
  if (names.length === 0)
    return [];
  const isOne = names.length === 1;
  const listed = isOne ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  const lead = `${drawableText(listed)} ${isOne ? "isn't" : "aren't"} picking up what you press here.`;
  return [
    { ...bannerOf("not-taking-presses", lead), lead, body: `Go to ${isOne ? "it" : "each one"} to see how to fix it.` }
  ];
}

// src/draw-press-reading.ts
var BANNER_ID = "presses";

class CommandCopies {
  results = new Map;
  of(sessionId) {
    return this.results.get(sessionId) ?? null;
  }
  isHolding() {
    return this.results.size > 0;
  }
  took(read) {
    if (read?.is === "read" && !read.isNotTakingPresses)
      this.results.delete(read.envelope.sessionId);
  }
  copy(does, cx) {
    const part = { kind: "copy", name: does.name, isCommand: false };
    try {
      cx.write_to_clipboard(does.text);
      this.results.set(does.id, { state: "done", parts: [{ ...part, error: null }], at: Date.now() });
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      this.results.set(does.id, { state: "failed", parts: [{ ...part, error }], at: Date.now() });
    }
    cx.notify();
  }
}
function pressReadingOf(read, copies) {
  if (!read.isNotTakingPresses)
    return null;
  const { agent, host, sessionId } = read.envelope;
  return { agent, host, sessionId, copied: copies.of(sessionId) };
}
function pressReadingBlocks(s) {
  if (!s)
    return [];
  const command = resumeCommand(s.host, s.sessionId);
  const copy = command ? [
    button(`${BANNER_ID} copy`, "Copy command", "normal", {
      is: "copy",
      id: s.sessionId,
      text: command,
      name: "the command"
    })
  ] : [];
  const goToSession = button(`${BANNER_ID} session`, GO_THERE, "quiet", { is: "focusTerminal" });
  const copied = s.copied ? resultLine(s.copied, null) : null;
  return [
    {
      kind: "banner",
      id: BANNER_ID,
      banner: notTakingPressesBanner(s.agent, s.host, s.sessionId),
      areButtonsUnder: true,
      buttons: [...copy, goToSession],
      feedback: copied && { text: copied.text, tone: copied.tone }
    }
  ];
}
function notTakingPressesBanners(nodes, lookup) {
  return scopedNotTakingPressesBanners(nodes, (key) => {
    const entry = lookup(key);
    return entry !== undefined && isHeldNotTakingPresses(entry);
  });
}
function isHeldNotTakingPresses(entry) {
  const read = entry.held.read;
  return read?.is === "read" && read.isNotTakingPresses;
}

// ../core/view/empty-tab.ts
var EMPTY_TITLES = {
  needsYou: NOTHING_NEEDED_TEXT,
  findings: "No findings yet",
  prs: "No PRs",
  prsFetching: "Checking for PRs…"
};
function readingSessionsText(unread) {
  return `Reading ${unread} ${unread === 1 ? "session" : "sessions"}…`;
}
var EMPTY_STATUS_TEXT = {
  title: screenTabOf("overview").label,
  hint: "What this session's work is for, where each part stands, and what changed. It fills in once the work starts."
};
function prsEmptyHint(place) {
  return `Your PRs show here when this ${place} opens or links one, or when your branch has one.`;
}
function emptyTab(view, look) {
  if (look.tab === "overview") {
    const page = view.statusPage;
    if (!page.isEmpty)
      return null;
    return {
      ...EMPTY_STATUS_TEXT,
      under: {
        is: "set-goal",
        keys: goalKeyPlan(page),
        isFieldOpen: look.isGoalFieldOpen
      },
      titleMark: null
    };
  }
  if (look.tab === "prs") {
    if (look.drawn > 0)
      return null;
    const { refresh } = view.prs;
    const unread = look.unreadSessions ?? 0;
    return {
      title: unread > 0 ? readingSessionsText(unread) : look.isFetchingPrs ? EMPTY_TITLES.prsFetching : EMPTY_TITLES.prs,
      hint: ghNoticeOf(view.prs.gh)?.text ?? prsEmptyHint(look.place),
      under: refresh ? { is: "pr-refresh", refresh } : null,
      titleMark: null
    };
  }
  if (look.drawn > 0 || look.hasBlocker)
    return null;
  if (look.tab === "needsYou" && look.hostText)
    return { ...look.hostText, under: null, titleMark: null };
  const hint = look.tab === "needsYou" ? `${look.agent === null ? "Agents'" : `${look.agent}'s`} questions and the tasks only you can do show up here.` : look.agent === null ? "Agents flag issues and opportunities they spot beyond your task." : `${look.agent} flags issues and opportunities it spots beyond your task.`;
  const unread = look.unreadSessions ?? 0;
  if (unread > 0)
    return { title: readingSessionsText(unread), hint, under: null, titleMark: { isRunning: true } };
  const { text, isChecking } = nothingText(view.sync.ledger, EMPTY_TITLES[look.tab]);
  return { title: text, hint, under: null, titleMark: { isRunning: isChecking } };
}

// ../core/view/shown-groups.ts
var shownGroups = (groups, drawnIn) => groups.filter((g) => drawnIn(g) > 0);

// src/answer-lines.ts
var answerBranches = (answers) => answers.map(({ buttonId, note }) => [
  { part: "answer", optionId: buttonId, text: "", tone: "muted" },
  ...note ? [{ part: "note", text: note, tone: "muted", isOptionNote: true }] : []
]);
var onTree = (branches) => branches.map((lines, branch) => {
  const isLast = branch === branches.length - 1;
  return lines.map((l, line) => {
    const isArm = line === 0;
    if (isArm)
      return { ...l, tree: isLast ? "last" : "tee" };
    return isLast ? l : { ...l, tree: "trunk" };
  });
});
var sideBySideOf = (answers, answerRow) => answerRow ? { sideBySide: { optionIds: answers.map((a) => a.buttonId), recLine: answerRow.recLine } } : {};

// ../core/view/scoped-resume.ts
var API_ERROR_STOPS = { id: "api-error-stops", title: "Stopped by an API error" };
var isApiErrorStop = (row) => row.ask.kind === "stop" && row.ask.stopKind === "api-error";
var stopRowOf = (rows, key) => rows.find((r) => r.sessionKey === key && r.ask.kind === "stop");
function resumeAllPress(rows, keys) {
  const sessions = keys.flatMap((sessionKey) => {
    const row = stopRowOf(rows, sessionKey);
    if (!row)
      return [];
    return [
      {
        sessionKey,
        stopAt: row.ask.at,
        lastResumeAt: row.ask.lastResume?.at ?? null,
        rowVersion: row.ask.rowVersion ?? null
      }
    ];
  });
  return { sessions, resultShownAt: null };
}
function outcomeOf(rows, s, look) {
  const key = s.sessionKey;
  const row = stopRowOf(rows, key);
  if (!row)
    return look.isLive(key) ? "resumed" : "unconfirmed";
  if (row.ask.at !== s.stopAt)
    return "resumed";
  const last = row.ask.lastResume;
  const isRecordedSincePress = last != null && last.at !== s.lastResumeAt;
  if (isRecordedSincePress && last.failure !== null)
    return { failed: last.failure };
  if (isRecordedSincePress && last.isUnconfirmed)
    return "unconfirmed";
  if (!isRecordedSincePress && look.isUnconfirmed(key))
    return "unconfirmed";
  const lookFailure = isRecordedSincePress ? null : look.failure(key);
  if (lookFailure !== null)
    return { failed: lookFailure };
  if (!isRecordedSincePress && !look.isOut(key))
    return { failed: null };
  return look.isLive(key) ? "out" : "unconfirmed";
}
var showsResumeResult = (press, now) => press !== null && press.sessions.length > 0 && (press.resultShownAt === null || now - press.resultShownAt < SETTLED_MS);
var labelsOf = (count) => [`Resume ${count}`, `Resuming ${count}…`];
function resultOf(outcomes) {
  const resumed = outcomes.filter((o) => o === "resumed").length;
  const unconfirmed = outcomes.filter((o) => o === "unconfirmed").length;
  const failed = outcomes.length - resumed - unconfirmed;
  return [
    ...resumed > 0 ? [{ text: `✓ Resumed ${resumed}`, tone: "done" }] : [],
    ...failed > 0 ? [{ text: `${failed} failed`, tone: "error" }] : [],
    ...unconfirmed > 0 ? [{ text: `${unconfirmed} not confirmed`, tone: "muted" }] : []
  ];
}
function resumeAllHeading(rows, press, look, now) {
  if (press && press.sessions.length > 0) {
    const outcomes = press.sessions.map((s) => outcomeOf(rows, s, look));
    if (outcomes.includes("out"))
      return {
        button: {
          label: `Resuming ${press.sessions.length}…`,
          labels: labelsOf(press.sessions.length),
          isOut: true,
          sessionKeys: []
        },
        result: null,
        isResultShown: false
      };
    if (press.resultShownAt === null || now - press.resultShownAt < SETTLED_MS)
      return { button: null, result: resultOf(outcomes), isResultShown: true };
  }
  const sessionKeys = rows.filter((r) => r.ask.actions.includes("Resume") && !look.isOut(r.sessionKey)).map((r) => r.sessionKey);
  return {
    button: sessionKeys.length > 0 ? { label: `Resume ${sessionKeys.length}`, labels: labelsOf(sessionKeys.length), isOut: false, sessionKeys } : null,
    result: null,
    isResultShown: false
  };
}
function stopResumeLine(row) {
  const last = row.ask.lastResume;
  if (!last)
    return null;
  if (last.failure !== null)
    return { text: `Not sent: ${last.failure}`, tone: "error" };
  return last.isUnconfirmed ? { text: deliveryLabel("unconfirmed", resumeLabel(false)), tone: "muted" } : { text: resumeLabel(true), tone: "muted" };
}

// ../core/view/scoped-groups.ts
var NEEDS_YOU_NOW = { id: "urgent", title: "Needs you now" };
function scopedSubLineage(row, group) {
  if (group?.direct || group?.sessionKey === row.sessionKey)
    return [];
  const parent = group?.sessionKey;
  const index = parent ? row.lineageKeys?.indexOf(parent) ?? -1 : -1;
  return [...row.lineage.slice(index + 1), row.sessionName].map((name) => sessionDisplayName(name));
}
function scopedRowSource(row, group) {
  const parts = [...scopedSubLineage(row, group), scopedRowOrigin(row.host, row.shownAgent)].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : null;
}
function scopedGroupKey(row, scope, directLabel) {
  const fullNames = [...row.lineage, row.sessionName];
  const fullKeys = row.lineageKeys && row.lineageKeys.length === row.lineage.length ? [...row.lineageKeys, row.sessionKey] : null;
  if (scope?.kind === "fleet") {
    const rootIdx = fullKeys ? fullKeys.indexOf(scope.rootKey) : row.sessionKey === scope.rootKey ? row.lineage.length : -1;
    const relStart = rootIdx >= 0 ? rootIdx + 1 : 0;
    const relNames = fullNames.slice(relStart);
    if (relNames.length === 0)
      return { id: "direct", label: directLabel, direct: true };
    const label = sessionDisplayName(relNames[0] ?? row.sessionName);
    const childKey = fullKeys?.[relStart];
    const sessionKey = childKey ?? (relNames.length === 1 ? row.sessionKey : undefined);
    return { id: childKey ? `child:${childKey}` : `child:${label.toLowerCase()}`, label, direct: false, sessionKey };
  }
  const label = sessionDisplayName(fullNames[0] ?? row.sessionName);
  const rootKey = fullKeys?.[0];
  const sessionKey = rootKey ?? (fullNames.length === 1 ? row.sessionKey : undefined);
  return { id: rootKey ? `root:${rootKey}` : `root:${label.toLowerCase()}`, label, direct: false, sessionKey };
}
var askKindRank = (kind) => kind === "task" ? 1 : 0;
function compareAskRecency(a, b) {
  const aUnknown = a.ask.at <= 0;
  const bUnknown = b.ask.at <= 0;
  if (aUnknown !== bUnknown)
    return aUnknown ? -1 : 1;
  if (a.ask.at !== b.ask.at)
    return b.ask.at - a.ask.at;
  return a.sessionKey.localeCompare(b.sessionKey) || a.ask.id.localeCompare(b.ask.id);
}
function compareGroupedAsks(a, b) {
  const kindDiff = askKindRank(a.ask.kind) - askKindRank(b.ask.kind);
  if (kindDiff !== 0)
    return kindDiff;
  if (a.tier !== b.tier)
    return a.tier - b.tier;
  return compareAskRecency(a, b);
}
function compareAsksOwnFirst(own) {
  const otherRank = (row) => row.sessionKey === own ? 0 : 1;
  return (a, b) => {
    const placeDiff = askKindRank(a.ask.kind) - askKindRank(b.ask.kind) || otherRank(a) - otherRank(b);
    const areBothOwn = otherRank(a) === 0 && otherRank(b) === 0;
    return placeDiff !== 0 || areBothOwn ? placeDiff : compareGroupedAsks(a, b);
  };
}
function compareUrgentAsks(a, b) {
  return compareAskRecency(a, b);
}
function compareGroupedFindings(a, b) {
  const kindDiff = (a.finding.kind === "issue" ? 0 : 1) - (b.finding.kind === "issue" ? 0 : 1);
  if (kindDiff !== 0)
    return kindDiff;
  if (a.finding.at !== b.finding.at)
    return b.finding.at - a.finding.at;
  return a.sessionKey.localeCompare(b.sessionKey) || a.finding.id.localeCompare(b.finding.id);
}
function groupScopedAsks(asks, scope, showsResumeResult = false) {
  const isMultiSession = scope !== undefined && scope.kind !== "session";
  const apiErrorStops = [];
  const urgent = [];
  const byDomain = new Map;
  for (const row of asks) {
    if (isMultiSession && isApiErrorStop(row)) {
      apiErrorStops.push(row);
      continue;
    }
    if (row.tier === 1) {
      urgent.push(row);
      continue;
    }
    const { id, label, direct, sessionKey } = scopedGroupKey(row, scope, "Asks");
    let entry = byDomain.get(id);
    if (!entry) {
      entry = {
        label,
        direct,
        sessionKey,
        hasQuestion: false,
        hasTier2: false,
        latestQuestionAt: 0,
        latestAt: 0,
        rows: []
      };
      byDomain.set(id, entry);
    }
    if (row.ask.kind === "question") {
      entry.hasQuestion = true;
      if (row.ask.at > entry.latestQuestionAt)
        entry.latestQuestionAt = row.ask.at;
    }
    if (row.tier === 2)
      entry.hasTier2 = true;
    if (row.ask.at > entry.latestAt)
      entry.latestAt = row.ask.at;
    entry.rows.push(row);
  }
  const groups = [];
  if (apiErrorStops.length > 0 || isMultiSession && showsResumeResult)
    groups.push({ ...API_ERROR_STOPS, urgent: true, rows: apiErrorStops });
  if (urgent.length > 0) {
    groups.push({ ...NEEDS_YOU_NOW, urgent: true, rows: [...urgent].sort(compareUrgentAsks) });
  }
  const domainGroups = [...byDomain.entries()].sort(([, a], [, b]) => {
    if (a.direct !== b.direct)
      return a.direct ? -1 : 1;
    if (a.hasQuestion !== b.hasQuestion)
      return a.hasQuestion ? -1 : 1;
    if (a.hasTier2 !== b.hasTier2)
      return a.hasTier2 ? -1 : 1;
    const recencyDiff = (b.hasQuestion ? b.latestQuestionAt : b.latestAt) - (a.hasQuestion ? a.latestQuestionAt : a.latestAt);
    if (recencyDiff !== 0)
      return recencyDiff;
    return a.label.localeCompare(b.label);
  });
  const singleSession = scope?.kind === "session" && domainGroups.length === 1;
  for (const [id, entry] of domainGroups) {
    const direct = singleSession || entry.direct;
    groups.push({
      id,
      title: singleSession ? "Asks" : entry.label,
      urgent: false,
      direct,
      ...!direct && entry.sessionKey ? { sessionKey: entry.sessionKey } : {},
      rows: [...entry.rows].sort(compareGroupedAsks)
    });
  }
  return groups;
}
function groupScopedFindings(findings, scope) {
  const byDomain = new Map;
  for (const row of findings) {
    const { id, label, direct, sessionKey } = scopedGroupKey(row, scope, "Findings");
    let entry = byDomain.get(id);
    if (!entry) {
      entry = { label, direct, sessionKey, hasIssue: false, latestIssueAt: 0, latestAt: 0, rows: [] };
      byDomain.set(id, entry);
    }
    if (row.finding.kind === "issue") {
      entry.hasIssue = true;
      if (row.finding.at > entry.latestIssueAt)
        entry.latestIssueAt = row.finding.at;
    }
    if (row.finding.at > entry.latestAt)
      entry.latestAt = row.finding.at;
    entry.rows.push(row);
  }
  const sorted = [...byDomain.entries()].sort(([, a], [, b]) => {
    if (a.direct !== b.direct)
      return a.direct ? -1 : 1;
    if (a.hasIssue !== b.hasIssue)
      return a.hasIssue ? -1 : 1;
    const recencyDiff = (b.hasIssue ? b.latestIssueAt : b.latestAt) - (a.hasIssue ? a.latestIssueAt : a.latestAt);
    if (recencyDiff !== 0)
      return recencyDiff;
    return a.label.localeCompare(b.label);
  });
  const singleSession = scope?.kind === "session" && sorted.length === 1;
  return sorted.map(([id, entry]) => {
    const direct = singleSession || entry.direct;
    return {
      id,
      title: singleSession ? "Findings" : entry.label,
      direct,
      ...!direct && entry.sessionKey ? { sessionKey: entry.sessionKey } : {},
      rows: [...entry.rows].sort(compareGroupedFindings)
    };
  });
}

// ../core/view/scoped-plan.ts
var scopedAskId = (row) => `scoped:${row.key}`;
var TERMINAL_WAIT_MARK = {
  text: WAITS_ON_YOU_MARK.mark,
  tone: WAITS_ON_YOU_MARK.tone,
  isRunning: false
};
function scopedAskMark({ ask }) {
  if (ask.kind === "stop")
    return { text: "!", tone: "error", isRunning: false };
  if (ask.kind === "permission" || ask.kind === "dialog")
    return TERMINAL_WAIT_MARK;
  if (ask.kind === "task")
    return { text: TASK_MARK.mark, tone: TASK_MARK.tone, isRunning: false };
  return { text: QUESTION_MARK.mark, tone: QUESTION_MARK.tone, isRunning: false };
}
function explainButtons(id, actions, feedback) {
  if (!actions?.includes("explain"))
    return [];
  return [
    {
      is: "press",
      press: { action: "explain", id },
      label: feedback?.explained ? "Explain again" : "Explain",
      emphasis: "quiet",
      hotkey: ACTION_KEYS.explain ?? null,
      pending: feedback?.isExplaining ?? false
    }
  ];
}
function scopedAskButtons(row, canGoToSession, isAllShown = true) {
  const { ask } = row;
  const goToSession = canGoToSession ? [GO_TO_SESSION] : [];
  if (ask.kind === "stop") {
    const resume = ask.actions.includes("Resume") ? [{ is: "press", press: { action: "resume", id: "session" }, label: "Resume", emphasis: "primary", hotkey: "r" }] : [];
    return [...resume, ...goToSession];
  }
  const options = scopedAskOptions(row);
  const shown = shownOptions(options, isAllShown);
  const answers = shown.map((option, i) => {
    const isRecommended = option === ask.rec;
    return {
      is: "press",
      press: { action: "answer", id: ask.id, option },
      label: actionLabel({ label: option, isPrimary: isRecommended }),
      emphasis: isRecommended ? "primary" : "normal",
      hotkey: CHOICE_KEYS[i] ?? null,
      ...isRecommended ? { unmarkedLabel: option } : {}
    };
  });
  if (ask.kind === "dialog" || ask.kind === "permission")
    return canGoToSession ? goToSession : answers;
  const isTaskWithoutOptions = options.length === 0 && ask.kind === "task";
  if (isTaskWithoutOptions)
    answers.push({
      is: "press",
      press: { action: "done", id: ask.id },
      label: "Done",
      emphasis: "primary",
      hotkey: ACTION_KEYS.done ?? null
    });
  const hasDirectAnswer = answers.length > 0;
  const allOptions = shown.length < options.length ? [{ is: "all-options", label: ROW_COPY.allOptions(options.length), emphasis: "quiet", hotkey: null }] : [];
  return [
    ...answers,
    ...allOptions,
    { is: "reply", label: "Reply", emphasis: hasDirectAnswer ? "quiet" : "primary", hotkey: ACTION_KEYS.type ?? null },
    ...explainButtons(ask.id, row.remoteActions, ask.feedback),
    ...goToSession,
    {
      is: "press",
      press: { action: "dismiss", id: ask.id },
      label: "Dismiss",
      emphasis: "quiet",
      hotkey: ACTION_KEYS.dismiss ?? null
    }
  ];
}
function scopedAnswerTree(row, isAllShown) {
  const options = shownOptions(scopedAskOptions(row), isAllShown);
  if (row.ask.kind !== "question" || options.length === 0)
    return null;
  const described = options.map((option) => answerDescriptionOf(row.ask, option));
  return { notes: described.map(optionNote), answerRow: answerRowOf(described) };
}
var shownOptions = (options, isAllShown) => options.filter((_, n) => isAllShown || !isOptionFolded(n, options.length));
function scopedAskOptions(row) {
  const { options, rec } = row.ask;
  return rec && options.includes(rec) ? [rec, ...options.filter((o) => o !== rec)] : [...options];
}
var GO_TO_SESSION = {
  is: "go-to-session",
  label: "Go to session",
  emphasis: "normal",
  hotkey: null
};
function scopedFindingButtons(row) {
  const { id } = row.finding;
  return [
    {
      is: "press",
      press: { action: "address", id },
      label: fixLabel(row.finding),
      emphasis: "primary",
      hotkey: ACTION_KEYS.address ?? null
    },
    { is: "reply", label: "Reply", emphasis: "quiet", hotkey: ACTION_KEYS.type ?? null },
    ...explainButtons(id, row.remoteActions, row.finding.feedback),
    {
      is: "press",
      press: { action: "dismiss", id },
      label: "Dismiss",
      emphasis: "quiet",
      hotkey: ACTION_KEYS.dismiss ?? null
    }
  ];
}
function scopedPrButtons(row, hasPage) {
  const { ref } = row.pr;
  return [
    ...hasPage ? [
      {
        is: "press",
        press: { action: "pr-open", ref },
        label: openPrLabel(ref),
        emphasis: "normal",
        hotkey: null
      }
    ] : [],
    ...row.pr.isBranchOwner ? [] : [
      {
        is: "press",
        press: { action: "pr-dismiss", ref },
        label: "Dismiss",
        emphasis: "quiet",
        hotkey: null
      }
    ]
  ];
}

// ../core/view/scoped-cards.ts
var CARD_ROWS_MAX = 3;
var SESSION_CARD_COPY = {
  open: "Open",
  moreForYou: (count) => `${count} more for you`,
  working: "Working",
  idle: "Idle",
  waitsInTerminal: (name) => `${name} waits in its terminal`,
  isBlocked: (name) => `${name} is blocked`
};
var isOpenRow2 = (r) => r.is === "agent" || r.row.settled === undefined;
var needsPerson = (card) => card.rows.length > 0 || card.moreCount > 0 || card.cards.some(needsPerson);
var TOP_PLACE = { depth: 0, branch: null, ancestorHasMore: [] };
var placeUnder = ({ depth, branch, ancestorHasMore }, hasMore) => ({
  depth: depth + 1,
  branch: hasMore ? "mid" : "last",
  ancestorHasMore: branch === null ? [] : [...ancestorHasMore, branch === "mid"]
});
var everyUnder = (node) => [node, ...node.children.flatMap(everyUnder)];
var runsOthers = (node) => node.children.some((child) => child.state !== "ended" || runsOthers(child));
var isCoordinator = (node) => runsOthers(node) || node.hasCoordinatorLabel === true && node.state !== "ended";
var heldBy = (node) => [
  node,
  ...node.children.filter((child) => !isCoordinator(child)).flatMap(heldBy)
];
var coordinatorsUnder = (node) => node.children.flatMap((child) => isCoordinator(child) ? [child] : coordinatorsUnder(child));
var holdsUp = ({ ask }) => ask.kind !== "question" && ask.kind !== "task";
function sessionSentence({ head, goal }) {
  return head?.description || head?.title || goal || null;
}
function blockedAgentsOf(nodes, terminals, pageKey = null) {
  const live = [...nodes.values()].filter((n) => n.state !== "ended");
  const helperOf = (n, t) => n.delegates.find((d) => d.status !== "finished" && n.host === t.host && d.ref === t.ref);
  const startedBy = (n) => n.sessionKey === pageKey ? null : {
    sessionKey: n.sessionKey,
    name: [sessionDisplayName(n.sessionName), scopedRowOrigin(n.host, null)].filter(Boolean).join(" · "),
    from: { name: sessionShortName(n.sessionName, n.head), origin: scopedRowOrigin(n.host, null) }
  };
  const mark = TERMINAL_WAIT_MARK;
  const listed = terminals.flatMap((t) => {
    const own = t.sessionKey === null ? undefined : nodes.get(t.sessionKey);
    if (!t.isBlocked || own?.asks.some(holdsUp))
      return [];
    const starter = live.find((n) => n.children.some((c) => c === own)) ?? live.find((n) => helperOf(n, t));
    if (!starter && !(own && isCoordinator(own)))
      return [];
    const helper = starter && helperOf(starter, t);
    const name = own ? sessionDisplayName(own.sessionName) : helper?.name;
    const opens = own ?? starter;
    if (name === undefined || !opens)
      return [];
    return [
      {
        id: `scoped-blocked ${t.address}`,
        title: SESSION_CARD_COPY.waitsInTerminal(name),
        mark,
        startedBy: starter ? startedBy(starter) : null,
        summary: helper?.summary ?? null,
        opens: opens.sessionKey,
        terminal: t.address
      }
    ];
  });
  const unlisted = live.flatMap((n) => n.delegates.filter((d) => d.status === "blocked" && !terminals.some((t) => t.host === n.host && t.ref === d.ref)).map((d) => ({
    id: `scoped-blocked ${n.sessionKey} ${d.ref ?? d.name}`,
    title: SESSION_CARD_COPY.isBlocked(d.name),
    mark,
    startedBy: startedBy(n),
    summary: d.summary,
    opens: n.sessionKey,
    terminal: null
  })));
  return [...listed, ...unlisted];
}
function originOf({ host, orphanedUnder }) {
  const lostParent = orphanedUnder && `Parent ${sessionDisplayName(orphanedUnder.name)} (${orphanedUnder.reason})`;
  return [scopedRowOrigin(host, null), lostParent].filter(Boolean).join(" · ") || null;
}
var byName = (a, b) => sessionDisplayName(a.sessionName).localeCompare(sessionDisplayName(b.sessionName)) || a.sessionKey.localeCompare(b.sessionKey);
function unreadNoteOf(nodes, unreadable) {
  if (nodes.some((n) => n.state === "unreachable"))
    return "unreachable";
  if (nodes.some((n) => unreadable.has(n.sessionKey)))
    return "can't be read";
  return nodes.some((n) => n.isUnread) ? "reading" : null;
}
var compareRows = (own) => {
  const compareAsks = compareAsksOwnFirst(own);
  const rankOf = (r) => r.is === "agent" ? 0 : holdsUp(r.row) ? 1 : 2;
  return (a, b) => rankOf(a) - rankOf(b) || (a.is === "ask" && b.is === "ask" ? compareAsks(a.row, b.row) : 0);
};
function withPlacesHeld(kept, shown) {
  const isShown = new Set(shown);
  const held = [...shown];
  kept.forEach(({ id }, n) => {
    const before = kept[n - 1];
    if (!isShown.has(id))
      held.splice(before === undefined ? 0 : held.indexOf(before.id) + 1, 0, id);
  });
  return held;
}
var sessionOfAsk = (id) => /^(.*\bscoped:.*\/i)\d+$/.exec(id)?.[1] ?? null;
function keepsShownOrder(order, { unreadSessions }, isOpening = false) {
  const kept = isOpening ? [] : order;
  const placeOf = new Map(kept.map(({ id }, place) => [id, place]));
  const takenNow = new Set;
  const lastLeftFirst = kept.flatMap(({ id, left }) => left === "taken" ? [] : [{ id, session: sessionOfAsk(id), at: left ?? Number.MAX_SAFE_INTEGER }]).sort((a, b) => b.at - a.at);
  const inShownOrder = (items, idOf) => {
    const isListed = new Set(items.map(idOf));
    const places = new Map;
    for (const id of isListed) {
      const session = sessionOfAsk(id);
      const isFree = (p) => !isListed.has(p.id) && !takenNow.has(p.id);
      const isNewAsk = session !== null && !placeOf.has(id);
      const freed = isNewAsk ? lastLeftFirst.find((p) => p.session === session && isFree(p)) : undefined;
      if (freed)
        takenNow.add(freed.id);
      places.set(id, placeOf.get(freed?.id ?? id) ?? kept.length);
    }
    const at = (item) => places.get(idOf(item)) ?? kept.length;
    return [...items].sort((a, b) => at(a) - at(b));
  };
  const isKept = unreadSessions === 0 || order.length > 0;
  const orderWith = (shown) => {
    if (!isKept)
      return order;
    const isShown = new Set(shown);
    const leavesNow = 1 + kept.reduce((last, { left }) => typeof left === "number" ? Math.max(last, left) : last, 0);
    return withPlacesHeld(kept, shown).map((id) => {
      const was = kept[placeOf.get(id) ?? kept.length];
      const left = isShown.has(id) ? null : takenNow.has(id) ? "taken" : was?.left ?? leavesNow;
      return was?.left === left ? was : { id, left };
    });
  };
  return { orderWith, inShownOrder };
}
function sessionsPage(view, order, alwaysShown = new Set, isOpening = false) {
  const { orderWith, inShownOrder } = keepsShownOrder(order, view, isOpening);
  const unreadable = new Set(view.degradedSources.flatMap((d) => d.affectedSessionKeys));
  const nodes = new Map(view.status.nodes.flatMap(everyUnder).map((n) => [n.sessionKey, n]));
  const blockedAgents = blockedAgentsOf(nodes, view.terminals);
  const holders = new Set(blockedAgents.map((a) => a.opens));
  const isWaiting = (node) => everyUnder(node).some((n) => n.asks.length > 0 || holders.has(n.sessionKey));
  const settledOf = (n) => view.settled.asks.filter((r) => r.sessionKey === n.sessionKey);
  const hasSettled = (node) => everyUnder(node).some((n) => settledOf(n).length > 0);
  const groups = new Map([...nodes.values()].map((n) => [n, (isWaiting(n) ? 0 : 2) + (isCoordinator(n) ? 0 : 1)]));
  const groupOf = (n) => groups.get(n) ?? groups.size;
  const byNeed = (a, b) => groupOf(a) - groupOf(b) || byName(a, b);
  const listedRows = new Map;
  const listedIn = (cards) => cards.flatMap((c) => [c.sessionKey, ...(listedRows.get(c.sessionKey) ?? []).map((r) => r.id), ...listedIn(c.cards)]);
  const cardsOf = (nodes) => inShownOrder([...nodes].sort(byNeed), (n) => n.sessionKey).map(cardOf);
  const cardOf = (node) => {
    const held = isCoordinator(node) ? heldBy(node) : everyUnder(node);
    const heldKeys = new Set(held.map((n) => n.sessionKey));
    const listed = [
      ...blockedAgents.filter((a) => heldKeys.has(a.opens)).map((agent) => ({ is: "agent", id: agent.id, agent })),
      ...held.flatMap((n) => [...n.asks, ...settledOf(n)]).map((row) => ({ is: "ask", id: scopedAskId(row), row }))
    ];
    const sorted = inShownOrder(listed.sort(compareRows(node.sessionKey)), (r) => r.id);
    listedRows.set(node.sessionKey, sorted);
    const rows = sorted.filter((r, i) => i < CARD_ROWS_MAX || !isOpenRow2(r) || alwaysShown.has(r.id));
    return {
      kind: isCoordinator(node) ? "coordinator" : "session",
      sessionKey: node.sessionKey,
      name: sessionDisplayName(node.sessionName),
      origin: originOf(node),
      sentence: sessionSentence(node),
      isWorking: node.isWorking,
      unread: unreadNoteOf(held, unreadable),
      rows,
      moreCount: sorted.length - rows.length,
      cards: cardsOf(coordinatorsUnder(node))
    };
  };
  const hasCard = (n) => isCoordinator(n) || isWaiting(n) || hasSettled(n);
  const { active, quiet } = partitionStatusNodes(view.status.nodes.filter((n) => !hasCard(n)));
  const shown = view.status.nodes.filter(hasCard);
  const cards = cardsOf([...shown, ...active]);
  return { cards, quiet, order: orderWith(listedIn(cards)) };
}

// ../core/view/coordinator-page.ts
function hasCoordinatorPage(tree, key) {
  const node = tree.byKey.get(key);
  if (node === undefined)
    return false;
  const isLabelled = node.summary.hasCoordinatorLabel === true && node.summary.state !== "ended";
  return isLabelled || node.children.some(hasLiveSession);
}
var RUN_SESSIONS_TITLE = "Sessions";
function waitMarkOf(asks, isHelperBlocked) {
  const leading = asks.find((row) => row.ask.kind === "stop") ?? asks.find(holdsUp);
  if (leading)
    return scopedAskMark(leading);
  if (isHelperBlocked)
    return TERMINAL_WAIT_MARK;
  const listed = asks.find((row) => row.ask.kind === "question") ?? asks[0];
  return listed ? scopedAskMark(listed) : null;
}
var everyRunSession = (s) => [s, ...s.under.flatMap(everyRunSession)];
var scopedFindingId = (row) => `scoped:${row.key}`;
var askPlace = (row) => `${row.ask.kind} ${scopedAskId(row)}`;
var runBy = (node) => node.children.flatMap((child) => [child, ...child.state === "ended" ? runBy(child) : []]);
var fromSession = (row) => ({
  ...row,
  shownAgent: null,
  lineage: [],
  lineageKeys: []
});
function coordinatorPage(view, rootKey, order, isOpening = false) {
  const { orderWith, inShownOrder } = keepsShownOrder(order, view, isOpening);
  const roots = view.status.nodes;
  const nodes = new Map(roots.flatMap(everyUnder).map((n) => [n.sessionKey, n]));
  const unreadable = new Set(view.degradedSources.flatMap((d) => d.affectedSessionKeys));
  const isUnder = (row) => row.sessionKey !== rootKey;
  const asks = view.asks.filter(isUnder).map(fromSession);
  const findings = view.findings.filter(isUnder).map(fromSession);
  const blocked = blockedAgentsOf(nodes, view.terminals, rootKey);
  const holders = new Set(blocked.map((a) => a.opens));
  const waitingAsks = asks.filter((row) => !holdsUp(row));
  const settledAsks = view.settled.asks.filter(isUnder).map(fromSession);
  const settledFindings = view.settled.findings.filter(isUnder).map(fromSession);
  const listedAsks = inShownOrder([...waitingAsks, ...settledAsks].sort(compareGroupedAsks), askPlace);
  const listedFindings = inShownOrder([...findings, ...settledFindings].sort(compareGroupedFindings), scopedFindingId);
  const blockedAgents = inShownOrder(blocked, (a) => a.id).map((a) => ({
    ...a,
    opens: a.opens === rootKey ? null : a.opens
  }));
  const byNeed = (a, b) => Number(a.isEnded) - Number(b.isEnded) || Number(b.isWaiting) - Number(a.isWaiting) || a.name.localeCompare(b.name) || a.sessionKey.localeCompare(b.sessionKey);
  const ordered = (lines) => inShownOrder(lines.sort(byNeed), (s) => s.sessionKey);
  const lineOf = (node, above) => {
    const name = sessionDisplayName(node.sessionName);
    const held = everyUnder(node);
    const isHelperBlocked = held.some((n) => holders.has(n.sessionKey));
    const waitMark = waitMarkOf(held.flatMap((n) => n.asks), isHelperBlocked);
    const isReached = node.state !== "unreachable";
    const isEnded = node.state === "ended";
    return {
      sessionKey: node.sessionKey,
      name: nameUnderSession(name, above),
      mark: isReached && waitMark ? waitMark : sessionMark(node),
      isWaiting: waitMark !== null,
      isEnded,
      unread: unreadNoteOf([node], unreadable),
      under: isEnded ? [] : ordered(runBy(node).map((under) => lineOf(under, [...above, name])))
    };
  };
  const sessions = ordered(roots.flatMap((root) => runBy(root).map((node) => lineOf(node, [sessionDisplayName(root.sessionName)]))));
  const isRootUnread = roots.some((n) => n.sessionKey === rootKey && n.isUnread && n.state !== "ended");
  return {
    stops: asks.filter(holdsUp),
    apiErrorStops: view.asks.filter(isApiErrorStop),
    blockedAgents,
    questions: listedAsks.filter((row) => row.ask.kind === "question"),
    tasks: listedAsks.filter((row) => row.ask.kind === "task"),
    issues: listedFindings.filter((row) => row.finding.kind === "issue"),
    opportunities: listedFindings.filter((row) => row.finding.kind !== "issue"),
    prs: view.prs,
    sessions,
    counts: { needsYou: waitingAsks.length, findings: findings.length },
    unreadSessions: view.unreadSessions - Number(isRootUnread),
    order: orderWith([
      ...blockedAgents.map((a) => a.id),
      ...listedAsks.map(askPlace),
      ...listedFindings.map(scopedFindingId),
      ...sessions.flatMap(everyRunSession).map((s) => s.sessionKey)
    ])
  };
}
function prSessionNames(row, rootKey) {
  const owner = row.owningSessionKey === rootKey ? [] : [row.owningSessionName];
  const others = row.alsoMentionedNames.filter((_, i) => row.alsoMentionedIn[i] !== rootKey);
  return [...owner, ...others].map((name) => sessionDisplayName(name));
}
function helperSessions(children, host, terminals) {
  return new Map(children.flatMap((child) => {
    const isHelper = child.kind === "delegate" && child.endedAt === null;
    const key = isHelper && terminals.find((t) => t.host === host && t.ref === child.ref)?.sessionKey;
    return key ? [[child.id, key]] : [];
  }));
}
function helperNames(helpers, sessions) {
  const nameOf = new Map(sessions.flatMap(everyRunSession).map((s) => [s.sessionKey, s.name]));
  return new Map([...helpers].flatMap(([id, key]) => [nameOf.get(key)].flatMap((name) => name ? [[id, name]] : [])));
}
function withoutLooseHelpers(page, children, helperIds) {
  const isFinishedForWork = (id) => page.goal !== null && children.some((c) => c.id === id && c.subjectId !== null && c.delegateState === "finished");
  const isLooseHelper = (row) => row.kind === "child" && row.branch === null && helperIds.has(row.id) && !isFinishedForWork(row.id);
  const isAnyLoose = page.rows.some((row) => isLooseHelper(row) || row.kind === "work-fold" && row.rows.some(isLooseHelper));
  if (!isAnyLoose)
    return page;
  const kept = page.rows.flatMap((row) => {
    if (row.kind !== "work-fold")
      return isLooseHelper(row) ? [] : [row];
    return workFold(row.id, row.rows.filter((r) => !isLooseHelper(r)));
  });
  return {
    ...page,
    rows: kept.filter((row, n) => {
      const next = kept[n + 1];
      const hasRows = next !== undefined && next.kind !== "part";
      const saysWhatItIsFor = page.goal === null && row.kind === "part" && row.description !== null;
      return row.kind !== "part" || hasRows || saysWhatItIsFor;
    })
  };
}

// ../core/view/field-buttons.ts
var FIELD_ORDER = ["leave", "submit"];
var FIELD_EMPHASIS = { leave: "normal", submit: "primary" };
var inFieldOrder = (buttons) => FIELD_ORDER.map((role) => buttons[role]);

// ../core/view/scoped-from.ts
var FROM = "From";
function rowFrom(row, { group, localHost } = {}) {
  const isNamedAbove = group !== undefined && (group.direct === true || group.sessionKey === row.sessionKey);
  return {
    name: isNamedAbove ? null : row.shortName,
    origin: scopedRowOrigin(row.host, row.shownAgent, localHost)
  };
}
function rowFromText({ name, origin }) {
  const parts = [name, origin].filter((part) => part !== null);
  return parts.length > 0 ? `${FROM} ${parts.join(DOT)}` : null;
}

// src/draw-scoped-buttons.ts
function isPressOut2(rowId, press, entry) {
  return entry?.queue.outs.some((o) => o.rowId === rowId && !o.shown && o.action === outAction2(press)) ?? false;
}
var HANDOFF_PRESSES = new Set(["resume", "address"]);
function pressKindOf(press) {
  if (press.action === "explain")
    return "talk";
  if (press.action === "pr-open")
    return "local";
  return HANDOFF_PRESSES.has(press.action) ? "handoff" : "mark";
}
var replyHintTo = (name) => `Reply to ${sessionDisplayName(name)}…`;
var answerButtonId = (rowKey, n) => `${rowKey} opt-${n}`;
function plannedButtons(planned, o) {
  const { rowKey, entry, actions } = o;
  let answers = 0;
  const idOf = (press) => press.action === "answer" ? answerButtonId(rowKey, answers++) : `${rowKey} ${press.action}`;
  return planned.map((step) => {
    const hotkey = step.hotkey ?? undefined;
    if (step.is === "reply")
      return {
        ...button(`${rowKey} reply`, step.label, step.emphasis, { is: "type", rowId: o.blockId, text: "", hint: replyHintTo(o.sessionName) }, hotkey)
      };
    if (step.is === "all-options")
      return button(`${rowKey} all-options`, step.label, step.emphasis, {
        is: "view",
        change: { showOptions: o.blockId }
      });
    if (step.is === "go-to-session") {
      const id = `${rowKey} session`;
      actions.set(id, {
        id,
        sessionKey: o.sessionKey,
        label: GO_THERE,
        preconditions: [],
        focusTerminal: entry?.terminal
      });
      return button(id, GO_THERE, step.emphasis, { is: "focusTerminal" }, hotkey);
    }
    const { press, label, emphasis } = step;
    const id = idOf(press);
    const opens = press.action === "pr-open" && o.openUrl ? [{ kind: "open", name: prName(press.ref, o.prNumber), target: o.openUrl }] : [];
    actions.set(id, {
      id,
      sessionKey: o.sessionKey,
      press,
      label,
      preconditions: o.preconditions,
      ...opens.length > 0 ? { opens } : {}
    });
    return {
      ...button(id, label, emphasis, { is: "press", press, effects: opens, kind: pressKindOf(press) }, hotkey),
      isOut: step.pending || isPressOut2(press.action === "resume" ? "session" : o.rowId, press, entry),
      ...press.action === "answer" && o.isTreeDrawn ? { isOption: true } : {},
      ...step.unmarkedLabel !== undefined ? { unmarkedLabel: step.unmarkedLabel } : {}
    };
  });
}
function fromLines(from) {
  const text = rowFromText(from);
  return text === null ? [] : [{ part: "from", text, tone: "muted", from }];
}
function rowPreconditions(rowId, rowVersion, entry) {
  const version = rowVersion ?? entry?.view?.drawnVersions.rows[rowId];
  return version ? [{ kind: "row-version", row: rowId, version }] : [];
}

// src/draw-scoped-ask.ts
function scopedFieldOf(rowId, isDiscard) {
  const leave = isDiscard ? ROW_COPY.discard : ROW_COPY.cancel;
  return {
    rowId,
    buttons: inFieldOrder({
      submit: button(`${rowId} send`, ROW_COPY.send, FIELD_EMPHASIS.submit, { is: "send", rowId }),
      leave: button(`${rowId} leave`, leave, FIELD_EMPHASIS.leave, { is: "leave", rowId, isDiscard })
    })
  };
}
function rowFeedbackOf(blockId, rowId, entry, pressErrors, local, feedback) {
  const reason = pressErrors.get(blockId);
  const failed = reason ? { text: reason, tone: "error", source: { is: "notSent", reason, retry: null } } : null;
  if (local && failed === null)
    return resultLine(local, entry?.machine ?? null);
  const line = entry?.queue.lines[rowId];
  if (failed && line?.unsent)
    return besideUnsent(failed, { ...line, text: line.unsent });
  if (failed)
    return failed;
  if (line)
    return line;
  const activeOut = entry?.queue.outs.find((o) => o.rowId === rowId && !o.shown);
  if (activeOut?.pending) {
    return { text: feedbackText(activeOut.pending, "herdr"), tone: "muted", source: activeOut.pending };
  }
  if (feedback?.text) {
    const tone = feedback.tone === "error" || feedback.tone === "done" ? feedback.tone : "muted";
    return { text: feedback.text, tone, source: null };
  }
  return null;
}
function stopLineOf(row) {
  const line = stopResumeLine(row);
  return line ? { ...line, source: null } : null;
}
function askRowBlock(row, o) {
  const { ui, isSelected, entry, card } = o;
  const blockId = scopedAskId(row);
  const isCollapsed = ui.collapsedRows.has(blockId);
  const isOpen = isSelected && !isCollapsed;
  const isTyping = isOpen && ui.typing === blockId;
  const hasGoThere = entry?.terminal != null && holdsUp(row);
  const isAllShown = ui.optionsShown.has(blockId);
  const answerTree = scopedAnswerTree(row, isAllShown);
  const answers = (answerTree?.notes ?? []).map((note, n) => ({ buttonId: answerButtonId(row.key, n), note }));
  const onTrunk = answerTree ? { tree: "trunk" } : {};
  const source = card?.isOwn === false && isOpen ? null : card?.source ?? null;
  const contextLine = (text) => text ? [{ part: "context", text, tone: "muted", ...onTrunk }] : [];
  const hasDraft = (ui.drafts?.get(blockId)?.trim().length ?? 0) > 0;
  const body = isOpen ? [
    ...contextLine(o.context),
    ...contextLine(row.ask.context),
    ...onTree(answerBranches(answers)).flat(),
    ...row.ask.recReason && !answerTree ? [{ part: "note", text: `Recommended: ${row.ask.recReason}`, tone: "muted" }] : [],
    ...card?.isOwn ? [] : fromLines(rowFrom(row, { group: o.group }))
  ] : [];
  return {
    kind: "row",
    id: blockId,
    depth: o.depth ?? 0,
    ...o.tree ? { tree: o.tree } : {},
    mark: scopedAskMark(row),
    title: row.ask.title,
    age: o.age,
    ...source ? { source } : {},
    ...o.opens ? { opens: o.opens } : {},
    feedback: rowFeedbackOf(blockId, row.ask.id, entry, ui.pressErrors, undefined, row.ask.feedback) ?? stopLineOf(row),
    settled: null,
    isDim: false,
    isSelectable: true,
    isSelected,
    ...isCollapsed ? { isCollapsed: true } : {},
    body,
    ...isOpen && answerTree ? sideBySideOf(answers, answerTree.answerRow) : {},
    buttons: isOpen ? plannedButtons(scopedAskButtons(row, hasGoThere, isAllShown), {
      rowKey: row.key,
      blockId,
      rowId: row.ask.id,
      sessionKey: row.sessionKey,
      sessionName: row.sessionName,
      entry,
      preconditions: rowPreconditions(row.ask.id, row.ask.rowVersion, entry),
      actions: o.actions,
      isTreeDrawn: answerTree !== null
    }).filter((b) => !isTyping || b.isOption) : [],
    field: isTyping ? scopedFieldOf(blockId, hasDraft) : null
  };
}

// src/draw-settled.ts
var markOf = (m) => m ? { text: m.text, tone: m.tone ?? "muted", isRunning: m.isRunning } : null;
function undoButtons(row, state, undoId) {
  const runsOutAt = state.at + SETTLED_MS;
  const undo = row.actions.find((a) => a.press.action === "undo");
  if (undo) {
    const { press, kind, emphasis, isOut } = undo;
    return [
      { ...button(undoId, actionLabel(undo), emphasis, { is: "press", press, effects: [], kind }), isOut, runsOutAt }
    ];
  }
  if (!state.offersUndo)
    return [];
  return [{ ...button(undoId, state.undoLabel, "normal"), isSpent: true, runsOutAt }];
}
function settledRowBlock(row, state, place) {
  const { feedback } = row;
  const text = rowFeedbackText(row, "herdr");
  const markTone = closedMarkTone(state);
  return {
    kind: "row",
    id: place.id,
    depth: 0,
    mark: markOf(rowMark(row)),
    title: rowTitle(row, "herdr"),
    age: place.age,
    isAgeHidden: true,
    feedback: text && feedback ? { text, tone: feedbackTone(feedback), source: feedback } : null,
    settled: {
      label: settledLabel(state.label, state.delivery, state.reply),
      markTint: markTone === "muted" ? null : markTone,
      at: state.at
    },
    isDim: false,
    isSelectable: false,
    isSelected: false,
    body: [],
    buttons: undoButtons(row, state, place.undoId),
    field: null
  };
}

// src/draw-scoped-settled.ts
function undoTarget({ row, state, undoWhen }, o) {
  const { id, sessionKey, sessionName } = o;
  const held = state.reply === undefined ? {} : { heldReply: { text: state.reply, hint: replyHintTo(sessionName) } };
  return {
    id,
    sessionKey,
    press: { action: "undo", id: row.id },
    label: state.undoLabel,
    preconditions: [...undoWhen],
    closedAt: state.at,
    ...held
  };
}
function scopedSettledBlock({ key, sessionKey, sessionName }, settled, { ui, actions, lookup, clock }, place = {}) {
  const id = `scoped:${key}`;
  const undoId = `${key} undo`;
  const age = clock.ageOf(settled.row.at ?? 0);
  const block = settledRowBlock(settled.row, settled.state, { id, undoId, age });
  const error = rowFeedbackOf(id, settled.row.id, lookup(sessionKey), ui.pressErrors);
  if (block.buttons.some((b) => !b.isSpent && !b.isOut))
    actions.set(undoId, undoTarget(settled, { id: undoId, sessionKey, sessionName }));
  return { ...block, ...place, opens: sessionKey, feedback: error ?? block.feedback };
}

// src/press-start.ts
class PressStart {
  isTaken = false;
  isEnded = false;
  constructor(sent, cx, checked) {
    const { queue, ...of } = sent;
    const newestBefore = queue?.newestLike(of.press);
    const check = (later) => {
      this.isEnded = !this.isTaken;
      const { isTaken } = this;
      const endHere = isTaken ? "went-out" : "not-sent";
      checked(later, queue ? queue.endUnstarted({ ...of, isTaken, newestBefore }) : endHere);
    };
    try {
      cx.timer.after(START_BY_MS, check);
    } catch {}
  }
  taken = () => {
    this.isTaken = true;
  };
  get isOver() {
    return this.isEnded;
  }
}

// src/resume-all.ts
var RESUME_ALL_ID = "scoped-resume-all";
var RESUME = { action: "resume", id: "session" };
var errorKeyOf = (key) => `scoped:${key}/session`;
var isResumeResultDue = (resumeAll, clock) => resumeAll?.press != null && showsResumeResult(resumeAll.press, clock.now());
var resumeHeadingOf = (rows, { press, look }, clock) => resumeAllHeading(rows, press, look, press === null ? 0 : clock.now());
var NO_RESUME = { offered: null, press: null };
function resumeAfter(press, offered, isResultShown, clock) {
  if (press !== null && isResultShown) {
    const resultShownAt = press.resultShownAt ?? clock.now();
    return { resume: { offered, press: { ...press, resultShownAt } }, wakeAt: resultShownAt + SETTLED_MS };
  }
  return { resume: { offered, press: press?.resultShownAt === null ? press : null }, wakeAt: null };
}

class ResumeAll {
  drawn = NO_RESUME;
  workedOutWith = null;
  sending = new Set;
  unconfirmed = new Set;
  lineAtSend = new Map;
  drawInput(lookup, errors) {
    const look = {
      isOut: (key) => this.sending.has(key) || isButtonOut(lookup(key)?.queue.outs ?? [], RESUME),
      failure: (key) => {
        if (this.sending.has(key))
          return null;
        const line = lookup(key)?.queue.lines.session;
        return errors.get(errorKeyOf(key)) ?? (line?.tone === "error" ? line.text : null);
      },
      isUnconfirmed: (key) => {
        const line = lookup(key)?.queue.lines.session;
        const isGivenUpSinceSent = line?.source.is === "unconfirmed" && line !== this.lineAtSend.get(key);
        return !this.sending.has(key) && (this.unconfirmed.has(key) || isGivenUpSinceSent);
      },
      isLive: (key) => {
        const entry = lookup(key);
        return entry?.held.read?.is === "read" && entry.held.unreachable === null && !entry.ended;
      }
    };
    const { press } = this.drawn;
    this.workedOutWith = press;
    return { press, look, isIdle: press === null && this.sending.size === 0 };
  }
  drew(drawn) {
    if (this.drawn.press === this.workedOutWith)
      this.drawn = drawn;
  }
  send(press, homes, provider, errors, nextPressId, afterSend, cx) {
    if (!press || press.sessions.length === 0 || this.drawn.offered === null)
      return;
    const keys = press.sessions.map((s) => s.sessionKey);
    const versions = new Map(press.sessions.map((s) => [s.sessionKey, s.rowVersion]));
    const starts = keys.map((key) => {
      const uiPressId = nextPressId();
      const queue = provider.entryOf(key)?.queue;
      const checked = (later, end) => {
        this.sending.delete(key);
        if (end !== "went-out")
          queue?.forget("scoped", uiPressId);
        if (end === "not-sent")
          errors.set(errorKeyOf(key), notSentLine(NEVER_STARTED).text);
        later.notify();
      };
      const sent = { queue, sender: "scoped", uiPressId, press: RESUME };
      return { key, uiPressId, start: new PressStart(sent, cx, checked) };
    });
    for (const key of keys) {
      errors.delete(errorKeyOf(key));
      this.unconfirmed.delete(key);
      this.sending.add(key);
    }
    this.drawn = { press, offered: null };
    this.lineAtSend.clear();
    for (const key of keys)
      this.lineAtSend.set(key, provider.entryOf(key)?.queue.lines.session);
    const sendOne = async ({ key, uiPressId, start }) => {
      if (start.isOver)
        return;
      const outcome = await provider.apply(key, RESUME, {
        homeKey: homes.get(key),
        preconditions: rowPreconditions(RESUME.id, versions.get(key), provider.entryOf(key)),
        label: "Resume",
        uiPressId,
        now: Date.now(),
        onTaken: start.taken
      }).catch((e) => ({ is: "not-taken", reason: notAppliedText(String(e)).text }));
      if (outcome.is === "not-taken" || outcome.is === "unknown")
        errors.set(errorKeyOf(key), outcome.reason);
      if (outcome.is === "unknown")
        this.unconfirmed.add(key);
      this.sending.delete(key);
    };
    const sendAll = async (runCx) => {
      await Promise.all(starts.map(sendOne));
      await afterSend(runCx);
    };
    cx.startTask(sendAll, (reason, later) => {
      for (const { key, start } of starts) {
        start.taken();
        errors.set(errorKeyOf(key), notAppliedText(reason).text);
        this.sending.delete(key);
      }
      later?.notify();
    });
    cx.notify();
  }
}

// src/draw-ask-groups.ts
function addReplyTarget(targets, row, entry) {
  if (row.ask.kind !== "question" && row.ask.kind !== "task")
    return;
  const blockId = scopedAskId(row);
  const version = row.ask.rowVersion ?? entry?.view?.drawnVersions.rows[row.ask.id];
  const preconditions = version ? [{ kind: "row-version", row: row.ask.id, version }] : [];
  targets.set(blockId, {
    blockId,
    sessionKey: row.sessionKey,
    rowId: row.ask.id,
    preconditions,
    label: ROW_COPY.send
  });
}
function askGroupHeading(group, draw, clock, stops = group.rows) {
  const openCount = group.rows.filter((r) => !r.settled).length;
  const heading = group.id === API_ERROR_STOPS.id && draw ? resumeHeadingOf(stops, draw, clock) : null;
  const resume = heading?.button;
  const offered = resume && !resume.isOut ? resumeAllPress(stops, resume.sessionKeys) : null;
  return {
    block: {
      kind: "heading",
      id: `scoped-group-${group.id}`,
      text: group.title,
      count: openCount || null,
      mark: null,
      buttons: resume ? [{ ...button(RESUME_ALL_ID, resume.label, "normal"), isOut: resume.isOut, labels: resume.labels }] : [],
      ...heading?.result ? { result: heading.result } : {},
      isLabel: !group.urgent,
      isNameCut: true
    },
    resumeAll: heading ? { offered, isResultShown: heading.isResultShown } : undefined
  };
}
function askGroupBlocks(groups, o, {
  resumeAll,
  apiErrorStops,
  now = []
}) {
  const rowBlock = (row, group) => {
    if (row.settled)
      return scopedSettledBlock(row, row.settled, o);
    const entry = o.lookup(row.sessionKey);
    addReplyTarget(o.replyTargets, row, entry);
    return askRowBlock(row, {
      ui: o.ui,
      isSelected: scopedAskId(row) === o.ui.selectedKey,
      actions: o.actions,
      entry,
      opens: row.sessionKey,
      age: o.clock.ageOf(row.ask.at),
      context: row.goal,
      group
    });
  };
  const drawn = groups.map((group) => {
    const { block, resumeAll: resume } = askGroupHeading(group, resumeAll, o.clock, apiErrorStops);
    const after = group.id === NEEDS_YOU_NOW.id ? now : [];
    const count = (block.count ?? 0) + after.length;
    const opens = group.sessionKey ? { opens: group.sessionKey } : {};
    return {
      blocks: [{ ...block, ...opens, count: count || null }, ...group.rows.map((row) => rowBlock(row, group)), ...after],
      resume
    };
  });
  return { blocks: drawn.flatMap((d) => d.blocks), resumeAll: drawn.find((d) => d.resume !== undefined)?.resume };
}

// src/draw-cards.ts
var headerIdOf = ({ kind, sessionKey }) => `${kind === "coordinator" ? "card" : "scoped-node"} ${sessionKey}`;
var underwayIdOf = (card) => `underway ${headerIdOf(card)}`;
var cardStopIds = (cards) => cards.flatMap((c) => [headerIdOf(c), ...c.rows.filter(isOpenRow2).map((r) => r.id), ...cardStopIds(c.cards)]);
var firstCardRowId = (cards) => cards.flatMap((c) => [c.rows.find(isOpenRow2)?.id ?? firstCardRowId(c.cards)]).find((id) => id !== null) ?? null;
function blockedAgentBlock(agent, holderKey, place, o) {
  const { id, startedBy } = agent;
  const sessionKey = agent.opens ?? holderKey;
  const isSelected = id === o.ui.selectedKey;
  const isCollapsed = o.ui.collapsedRows.has(id);
  const isOpen = isSelected && !isCollapsed;
  const terminal = agent.terminal ?? (sessionKey === null ? null : o.lookup(sessionKey)?.terminal);
  const buttonId = `${id} session`;
  if (isOpen && terminal && sessionKey !== null)
    o.actions.set(buttonId, {
      id: buttonId,
      sessionKey,
      label: GO_THERE,
      preconditions: [],
      focusTerminal: terminal
    });
  const starter = startedBy === null || startedBy.sessionKey === holderKey ? null : startedBy;
  const from = starter && isOpen && place === null ? fromLines(starter.from) : [];
  return {
    kind: "row",
    id,
    depth: place?.depth ?? 0,
    tree: place?.tree ?? [],
    mark: agent.mark,
    title: agent.title,
    age: null,
    ...starter && place ? { source: starter.name } : {},
    ...agent.opens === null ? {} : { opens: agent.opens },
    feedback: null,
    settled: null,
    isDim: false,
    isSelectable: true,
    isSelected,
    ...isCollapsed ? { isCollapsed: true } : {},
    body: [
      ...isOpen && agent.summary ? [{ part: "context", text: agent.summary, tone: "muted" }] : [],
      ...from
    ],
    buttons: isOpen && terminal ? [button(buttonId, GO_THERE, "normal", { is: "focusTerminal" })] : [],
    field: null
  };
}
function rowBlock(r, card, place, o) {
  if (r.is === "agent")
    return blockedAgentBlock(r.agent, card.sessionKey, place, o);
  const { row } = r;
  const entry = o.lookup(row.sessionKey);
  const isOwn = row.sessionKey === card.sessionKey;
  const source = scopedRowSource({ ...row, shownAgent: null }, { id: card.sessionKey, title: card.name, sessionKey: card.sessionKey });
  const { depth, tree } = place;
  if (row.settled)
    return scopedSettledBlock(row, row.settled, o, { depth, tree, ...source ? { source } : {} });
  addReplyTarget(o.replyTargets, row, entry);
  return askRowBlock(row, {
    ui: o.ui,
    isSelected: r.id === o.ui.selectedKey,
    actions: o.actions,
    entry,
    opens: row.sessionKey,
    age: o.clock.ageOf(row.ask.at),
    card: { source, isOwn },
    context: isOwn ? null : row.goal,
    depth,
    tree
  });
}
var goThereButton = (card, o) => {
  const { sessionKey } = card;
  const terminal = o.lookup(sessionKey)?.terminal;
  if (!terminal || sessionKey === o.ui.followedKey)
    return null;
  const id = `${headerIdOf(card)} go`;
  o.actions.set(id, { id, sessionKey, label: GO_THERE, preconditions: [], focusTerminal: terminal });
  return button(id, GO_THERE, "quiet", { is: "focusTerminal" });
};
var underwayBlock = (card, { depth, tree }, o) => ({
  kind: "underway",
  id: underwayIdOf(card),
  depth,
  tree,
  isWorking: card.isWorking,
  text: card.sentence ?? (card.isWorking ? SESSION_CARD_COPY.working : SESSION_CARD_COPY.idle),
  goThere: goThereButton(card, o)
});
var moreBlock = (card, { depth, tree }) => ({
  kind: "cardMore",
  id: `more ${headerIdOf(card)}`,
  opens: card.sessionKey,
  header: headerIdOf(card),
  depth,
  tree,
  text: SESSION_CARD_COPY.moreForYou(card.moreCount)
});
var itemsOf = (card, isOneLine, o) => [
  ...isOneLine ? [] : [(place) => [underwayBlock(card, place, o)]],
  ...card.rows.map((r) => (place) => [rowBlock(r, card, place, o)]),
  ...card.moreCount > 0 ? [(place) => [moreBlock(card, place)]] : [],
  ...card.cards.map((c) => (place) => insideBlocks(c, place, o))
];
var nameBlock = (card, { depth, tree }, form, o) => ({
  kind: "card",
  id: headerIdOf(card),
  opens: card.sessionKey,
  depth,
  tree,
  name: card.name,
  origin: card.origin,
  sentence: form.isOneLine ? card.sentence : null,
  note: card.unread,
  isSelected: headerIdOf(card) === o.ui.selectedKey,
  ...form
});
function insideBlocks(card, place, o) {
  const { depth, past } = place;
  const isOneLine = !needsPerson(card);
  const items = itemsOf(card, isOneLine, o);
  return [
    nameBlock(card, place, { isInside: true, isOneLine }, o),
    ...items.flatMap((blocksAt, i) => {
      const isLast = i === items.length - 1;
      return blocksAt({
        depth: depth + 1,
        tree: [...past, { depth, is: isLast ? "last" : "mid" }],
        past: isLast ? past : [...past, { depth, is: "past" }]
      });
    })
  ];
}
var TOP = { depth: 0, tree: [], past: [] };
function sessionsPageBlocks(cards, o) {
  return cards.flatMap((card) => {
    const held = itemsOf(card, false, o).flatMap((blocksAt) => blocksAt(TOP));
    const end = { kind: "cardEnd", id: `end ${headerIdOf(card)}` };
    const cardId = underwayIdOf(card);
    return [
      nameBlock(card, TOP, { isInside: false, isOneLine: false }, o),
      ...[...held, end].map((b) => ({ ...b, cardId }))
    ];
  });
}

// src/draw-scoped-rows.ts
function findingRowBlock(row, { ui, actions, replyTargets, lookup, clock }, isSelected, group) {
  if (row.settled)
    return scopedSettledBlock(row, row.settled, { ui, actions, replyTargets, lookup, clock });
  const { drafts, typing } = ui;
  const blockId = `scoped:${row.key}`;
  const isCollapsed = ui.collapsedRows.has(blockId);
  const entry = lookup(row.sessionKey);
  const preconditions = rowPreconditions(row.finding.id, row.finding.rowVersion, entry);
  replyTargets.set(blockId, {
    blockId,
    sessionKey: row.sessionKey,
    rowId: row.finding.id,
    preconditions,
    label: ROW_COPY.send
  });
  const isOpen = isSelected && !isCollapsed;
  const isTyping = isOpen && typing === blockId;
  const hasDraft = (drafts?.get(blockId)?.trim().length ?? 0) > 0;
  const buttons = isOpen && !isTyping ? plannedButtons(scopedFindingButtons(row), {
    rowKey: row.key,
    blockId,
    rowId: row.finding.id,
    sessionKey: row.sessionKey,
    sessionName: row.sessionName,
    entry,
    preconditions,
    actions
  }) : [];
  const { mark, tone } = FINDING_GROUPS[row.finding.kind];
  const { detail } = row.finding;
  const body = isOpen ? [
    ...detail ? [{ part: "detail", text: detail, ...spansOf(detail), tone: null }] : [],
    ...fromLines(rowFrom(row, { group }))
  ] : [];
  return {
    kind: "row",
    id: blockId,
    depth: 0,
    mark: { text: mark, tone, isRunning: false },
    title: row.finding.title,
    age: clock.ageOf(row.finding.at),
    opens: row.sessionKey,
    feedback: rowFeedbackOf(blockId, row.finding.id, entry, ui.pressErrors, undefined, row.finding.feedback),
    settled: null,
    isDim: false,
    isSelectable: true,
    isSelected,
    ...isCollapsed ? { isCollapsed: true } : {},
    body,
    buttons,
    field: isTyping ? scopedFieldOf(blockId, hasDraft) : null
  };
}
function prRowBlock(row, { ui, actions, lookup }, localResults, unlisted) {
  const blockId = `scoped:${row.key}`;
  const rowId = `pr:${row.pr.ref}`;
  const entry = lookup(row.owningSessionKey);
  const url = prPageOf(row.pr.url, row.pr.ref);
  return {
    kind: "pr",
    id: blockId,
    number: prNumberText(row.pr.ref, row.pr.number),
    title: row.pr.title,
    status: { text: row.pr.status, tone: row.pr.tone },
    unlisted,
    error: null,
    warning: null,
    buttons: plannedButtons(scopedPrButtons(row, Boolean(url)), {
      rowKey: row.key,
      blockId,
      rowId,
      sessionKey: row.owningSessionKey,
      sessionName: row.owningSessionName,
      entry,
      preconditions: [],
      actions,
      ...url ? { openUrl: url } : {},
      prNumber: row.pr.number
    }),
    feedback: rowFeedbackOf(blockId, rowId, entry, ui.pressErrors, localResults?.get(blockId))
  };
}

// ../core/domain/status-upgrade-goal.ts
var REFUSAL_LINES = ["goal", "retire"];
var REFUSAL_WHYS = [
  "typed",
  "met",
  "work-open",
  "moved",
  "no-work",
  "idle-work",
  "restates",
  "few-milestones"
];
function goalRefusedOf(saved) {
  const r = saved;
  const line = REFUSAL_LINES.find((x) => x === r?.line);
  const why = REFUSAL_WHYS.find((x) => x === r?.why);
  const unplaced = Array.isArray(r?.unplaced) ? r.unplaced.filter((id) => typeof id === "string") : [];
  return line && why ? { line, why, ...unplaced.length > 0 ? { unplaced } : {} } : null;
}
function time(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
function nonEmpty(value) {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}
function goalOf(saved) {
  const g = saved;
  const text = nonEmpty(g?.text);
  const setAt = time(g?.setAt);
  if (typeof saved !== "object" || text === null || setAt === null)
    return null;
  const isAwaitingMilestones = g?.isAwaitingMilestones === true;
  const isTyped = g?.source === "typed" || g?.source !== "inferred" && isAwaitingMilestones;
  return {
    text,
    setAt,
    metAt: time(g?.metAt),
    was: nonEmpty(g?.was),
    isAwaitingMilestones,
    source: isTyped ? "typed" : "inferred"
  };
}
function milestoneOf(saved) {
  const m = saved;
  const status = STATUSES.find((x) => x === m?.status);
  const changedAt = time(m?.changedAt);
  if (!m || typeof m.id !== "string" || typeof m.name !== "string" || !status || changedAt === null)
    return null;
  const madeNextAt = time(m.madeNextAt);
  const keptOpenAt = time(m.keptOpenAt);
  return {
    id: m.id,
    name: m.name,
    status,
    text: typeof m.text === "string" ? m.text : "",
    was: nonEmpty(m.was),
    changedAt,
    closedAt: time(m.closedAt) ?? (status === "done" || status === "dropped" ? changedAt : null),
    ...madeNextAt === null ? {} : { madeNextAt },
    ...keptOpenAt === null ? {} : { keptOpenAt }
  };
}
function milestonesOf(saved) {
  return (Array.isArray(saved) ? saved : []).map(milestoneOf).filter((m) => m !== null);
}
var isStringRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
function goalRemovedOf(saved) {
  const r = saved;
  const goal = goalOf(r?.goal);
  if (goal === null || !isStringRecord(r?.serves) || !isStringRecord(r?.askSubjects))
    return null;
  const serves = Object.entries(r.serves).filter((e) => typeof e[1] === "string");
  const asks = Object.entries(r.askSubjects).filter((e) => Array.isArray(e[1]) && e[1].every((x) => typeof x === "string"));
  return {
    goal,
    removedAt: typeof r.removedAt === "number" ? r.removedAt : goal.setAt,
    milestones: milestonesOf(r.milestones),
    serves: Object.fromEntries(serves),
    askSubjects: Object.fromEntries(asks),
    prSubjects: savedWorkLinks(r.prSubjects)
  };
}
function droppedMilestoneIds(milestones) {
  return new Set(milestones.filter((m) => m.status === "dropped").map((m) => m.id));
}
function goalFields(o, subjects) {
  const milestones = milestonesOf(o.milestones);
  const dropped = droppedMilestoneIds(milestones);
  const live = new Map(milestones.filter((m) => !dropped.has(m.id)).map((m) => [m.id, m]));
  const names = new Map(subjects.map((s) => [s.id, s.name]));
  const savedServes = typeof o.serves === "object" && o.serves !== null ? Object.entries(o.serves) : [];
  const serves = Object.fromEntries(savedServes.filter((e) => names.has(e[0]) && typeof e[1] === "string" && (e[1] === "none" || live.has(e[1]))).map(([id, to]) => {
    const milestone = live.get(to);
    return [id, milestone && namesOtherVersion(names.get(id), milestone.name) ? "none" : to];
  }));
  const saved = [
    ...Array.isArray(o.declinedGoals) ? o.declinedGoals : [],
    ...Array.isArray(o.removedGoals) ? o.removedGoals : []
  ];
  const keys = saved.flatMap((d) => typeof d === "string" ? [nameKey(d)] : []);
  const removed = [...new Set(keys)].filter((key) => key !== "");
  return {
    goal: goalOf(o.goal),
    removedGoals: removed.slice(-REMOVED_KEPT),
    goalRemoved: goalRemovedOf(o.goalRemoved),
    milestones,
    nextMilestoneId: Math.max(time(o.nextMilestoneId) ?? 1, milestones.length + 1),
    serves,
    goalRefused: goalRefusedOf(o.goalRefused),
    ...typeof o.noGoalFor === "string" ? { noGoalFor: o.noGoalFor } : {}
  };
}

// ../core/domain/status-upgrade.ts
var CHILD_KINDS = ["subagent", "workflow", "delegate"];
var DELEGATE_STATES = ["working", "blocked", "finished"];
function text(value) {
  return typeof value === "string" ? value : "";
}
function time2(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
var DROPPED_STATUSES = { "waits-on-you": "queued", problem: "queued" };
var OLD_MERGE = /^(.+?) folded in(?:; was: (.*))?$/s;
function wasAndMerged(was, merged) {
  const old = typeof was === "string" && typeof merged !== "string" ? OLD_MERGE.exec(was) : null;
  if (old)
    return { was: old[2] ?? null, merged: old[1] };
  return { was: typeof was === "string" ? was : null, merged: typeof merged === "string" ? merged : null };
}
function createdBeforeClosing(closedAt) {
  return closedAt - 1;
}
function subjectOf(saved) {
  const s = saved;
  const status = STATUSES.find((x) => x === s?.status) ?? DROPPED_STATUSES[String(s?.status)];
  const changedAt = time2(s?.changedAt);
  const keptAt = time2(s?.keptAt);
  const openedAt = time2(s?.openedAt);
  if (!s || typeof s.id !== "string" || typeof s.name !== "string" || !status || changedAt === null)
    return null;
  const closedAt = time2(s.closedAt) ?? (status === "done" || status === "dropped" ? changedAt : null);
  return {
    id: s.id,
    name: s.name,
    status,
    text: text(s.text),
    ...wasAndMerged(s.was, s.merged),
    createdAt: time2(s.createdAt) ?? (closedAt === null ? changedAt : createdBeforeClosing(closedAt)),
    changedAt,
    closedAt,
    ...openedAt === null ? {} : { openedAt },
    ...keptAt === null ? {} : { keptAt },
    into: typeof s.into === "string" ? s.into : null
  };
}
function childOf(saved) {
  const c = saved;
  const kind = CHILD_KINDS.find((k) => k === c?.kind);
  const startedAt = time2(c?.startedAt);
  if (!c || typeof c.id !== "string" || typeof c.ref !== "string" || !kind || startedAt === null)
    return null;
  return {
    id: c.id,
    ref: c.ref,
    kind,
    name: text(c.name),
    subjectId: typeof c.subjectId === "string" ? c.subjectId : null,
    startedAt,
    endedAt: time2(c.endedAt),
    lastActivityAt: time2(c.lastActivityAt),
    delegateState: DELEGATE_STATES.find((state) => state === c.delegateState) ?? null,
    ...typeof c.summary === "string" && c.summary.trim() ? { summary: c.summary } : {}
  };
}
var OLD_STATUS = {
  working: "working",
  queued: "queued",
  "waits-on-you": "queued",
  "waits-on-other": "waits-on-other",
  problem: "queued",
  unknown: "queued",
  done: null,
  "ruled-out": null
};
function headOfGoal(goal) {
  const title = clipWords(text(goal), DESCRIPTION_KEPT);
  return title === "" ? null : { title, description: "" };
}
function headOf(saved) {
  const h = saved;
  const title = text(h?.title);
  const description = text(h?.description);
  const describedAt = time2(h?.describedAt);
  if (title === "")
    return null;
  return description !== "" && describedAt !== null ? { title, description, describedAt } : { title, description };
}
function fromLists(o) {
  const lastLookAt = time2(o.lastLookAt);
  const items = lastLookAt === null ? [] : ["workstreams", "queue", "open"].flatMap((k) => Array.isArray(o[k]) ? o[k] : []);
  const subjects = items.flatMap((raw) => {
    const item = raw;
    const status = OLD_STATUS[String(item?.status)] ?? null;
    if (!status || typeof item?.text !== "string")
      return [];
    return [
      { status, name: clipWords(item.text, NAME_KEPT), text: typeof item.detail === "string" ? item.detail : "" }
    ];
  }).filter((s, n, all) => all.findIndex((t) => nameKey(t.name) === nameKey(s.name)) === n).slice(0, OPEN_SUBJECTS).map((s, n) => ({
    id: `s${n + 1}`,
    ...s,
    text: clipWords(s.text, TEXT_KEPT),
    was: null,
    merged: null,
    createdAt: lastLookAt,
    changedAt: lastLookAt,
    closedAt: null,
    into: null
  }));
  return {
    ...EMPTY_SESSION_STATUS,
    head: headOfGoal(o.headline),
    subjects,
    nextId: subjects.length + 1,
    lastLookAt
  };
}
function missedOf(saved, ids) {
  const entries = typeof saved === "object" && saved !== null ? Object.entries(saved) : [];
  return Object.fromEntries(entries.filter(([id, at]) => ids.has(id) && (at === null || time2(at) !== null)));
}
function newestEnd(children) {
  const ends = children.flatMap((c) => c.endedAt === null ? [] : [c.endedAt]);
  return ends.length === 0 ? null : Math.max(...ends);
}
function upgradeStatus(saved) {
  const o = saved;
  if (typeof o !== "object" || o === null)
    return null;
  if (typeof o.headline === "string")
    return fromLists(o);
  if (!Array.isArray(o.subjects))
    return null;
  const subjects = o.subjects.map(subjectOf).filter((s) => s !== null);
  const children = Array.isArray(o.children) ? o.children.map(childOf).filter((c) => c !== null) : [];
  const goal = goalFields(o, subjects);
  const dropped = droppedMilestoneIds(goal.milestones);
  const look = o.look;
  const lookAt = time2(look?.startedAt);
  return {
    head: "head" in o ? headOf(o.head) : headOfGoal(o.goal),
    subjects,
    children,
    askSubjects: savedWorkLinks(o.askSubjects, dropped),
    prSubjects: savedWorkLinks(o.prSubjects, dropped),
    nextId: Math.max(time2(o.nextId) ?? 1, subjects.length + 1),
    nextChildId: Math.max(time2(o.nextChildId) ?? 1, children.length + 1),
    lastLookAt: time2(o.lastLookAt),
    missedInLastLook: missedOf(o.missedInLastLook, new Set([...subjects, ...children, ...goal.milestones].map((w) => w.id))),
    look: lookAt === null ? null : { startedAt: lookAt },
    lastCallReadAt: "lastCallReadAt" in o ? time2(o.lastCallReadAt) : newestEnd(children),
    changedAt: time2(o.changedAt),
    quietCalls: time2(o.quietCalls) ?? 0,
    ...goal
  };
}

// ../core/domain/ledger.ts
var EMPTY = {
  overview: null,
  items: [],
  closed: [],
  findings: [],
  closedFindings: [],
  prs: [],
  prOrder: null,
  nextId: 1,
  turn: 0,
  personTurns: [],
  batchTurn: 0,
  updates: 0
};
function upgradeLedger(ledger) {
  return withUnsentDoneOpen(upgradeShape(ledger));
}
function withUnsentDoneOpen(ledger) {
  const isUnsent = ({ doneNotification }) => doneNotification !== undefined && ("error" in doneNotification) && doneNotification.error !== undefined && !doneNotification.id.endsWith(":blocked");
  return ledger.closed.filter(isUnsent).reduce((l, c) => reopenItem(l, c.id), ledger);
}
function upgradeShape(ledger) {
  const {
    notes,
    decided,
    milestones: _milestones,
    card,
    ...rest
  } = ledger;
  const closed = rest.closed ?? decided ?? [];
  const withOrigin = (finding) => {
    if (finding.reopenedAt === undefined || finding.reopenedBy !== undefined)
      return finding;
    const matches = closed.filter((item) => item.at === finding.reopenedAt);
    const [only] = matches;
    return { ...finding, reopenedBy: only && matches.length === 1 ? only.id : null };
  };
  const updates = typeof rest.updates === "number" ? rest.updates : card ? 1 : 0;
  return {
    ...rest,
    prOrder: rest.prOrder ? upgradePrOrder(rest.prOrder, rest.prs) : null,
    updates,
    personTurns: rest.personTurns ?? [],
    overview: upgradeStatus(rest.overview),
    findings: [...rest.findings ?? [], ...notes ?? []].map(withOrigin),
    closedFindings: (rest.closedFindings ?? []).map((f) => withOrigin(upgradeClosedFinding(f))),
    items: rest.items.map(upgradeItem),
    closed: closed.map((d) => ({
      ...d,
      kind: readKind(d.kind),
      how: d.how ?? howFromOutcome(d.outcome),
      ...d.item ? { item: upgradeItem(d.item) } : {}
    }))
  };
}
function upgradePrOrder(order, prs) {
  return {
    ...order,
    why: order.why ?? null,
    statuses: order.statuses ?? null,
    dismissed: order.dismissed ?? order.refs.filter((ref) => !prs.includes(ref))
  };
}
var ASKED_AS = /^asked as (i\d+)$/;
function upgradeClosedFinding(f) {
  const asker = f.how === "update" ? ASKED_AS.exec(f.outcome)?.[1] : undefined;
  return asker && f.askedAs === undefined ? { ...f, askedAs: asker } : f;
}
function upgradeItem(item) {
  return {
    ...item,
    kind: readKind(item.kind),
    at: item.at ?? null,
    rec: recommendedOption(item.options, item.rec),
    from: item.from ?? "update",
    helps: item.helps.map(commandStepForm)
  };
}
function howFromOutcome(outcome) {
  if (outcome === "dismissed")
    return "dismissed";
  if (outcome === EXPIRED)
    return "expired";
  if (outcome === "done" || outcome === "you ran it")
    return "done";
  if (outcome.startsWith(CLOSED_BY_CLAUDE))
    return "claude";
  return "update";
}
var CLOSED_BY_CLAUDE = "closed by Claude";

// ../core/domain/host-tasks.ts
var STATUSES2 = {
  pending: "pending",
  in_progress: "in-progress",
  "in-progress": "in-progress",
  completed: "done",
  done: "done",
  abandoned: "dropped",
  blocked: "blocked"
};
var recordOf = (raw) => typeof raw === "object" && raw !== null && !Array.isArray(raw) ? raw : {};
function upgradeHostTasks(saved) {
  if (!Array.isArray(saved))
    return [];
  return saved.flatMap((raw) => {
    const t = recordOf(raw);
    const status = STATUSES2[String(t.status)];
    return typeof t.id === "string" && typeof t.text === "string" && t.text !== "" && status ? [{ id: t.id, text: t.text, status }] : [];
  });
}

// ../core/view/saved-check-keys.ts
function savedCheckKey(checks, name) {
  if (checks.some((c) => checkKey(c) === name))
    return name;
  const named = checks.filter((c) => c.name === name);
  return named.length === 1 ? checkKey(named[0]) : name;
}
var CHECK_ROW_ID = /^(\S+) check (.+)$/;
function savedRowId(id, views) {
  const m = CHECK_ROW_ID.exec(id);
  return m ? checkRowId(m[1], savedCheckKey(views[m[1]]?.checks ?? [], m[2])) : id;
}
function withCheckKeys(s, views) {
  const order = s.ledger.prOrder;
  const statuses = order?.statuses;
  const upgradedStatuses = statuses && Object.fromEntries(Object.entries(statuses).map(([ref, status]) => [
    ref,
    { ...status, failing: status.failing.map((name) => savedCheckKey(views[ref]?.checks ?? [], name)) }
  ]));
  return {
    ...s,
    ledger: order ? { ...s.ledger, prOrder: { ...order, statuses: upgradedStatuses } } : s.ledger,
    sent: s.sent.map((x) => x.row === null ? x : { ...x, row: savedRowId(x.row, views) }),
    lastActions: Object.fromEntries(Object.entries(s.lastActions).map(([id, last]) => {
      const upgraded = savedRowId(id, views);
      return [upgraded in s.lastActions ? id : upgraded, last];
    }))
  };
}

// ../core/domain/stops.ts
function apiErrorOf(detail) {
  if (detail === "rate_limit")
    return { cause: "rate-limit", text: null };
  if (detail === "overloaded")
    return { cause: "overloaded", text: null };
  return { cause: "other", text: detail || null };
}
function withApiError(stop) {
  const apiError = stop.apiError === undefined ? stop.kind === "api-error" ? apiErrorOf(stop.detail) : null : stop.apiError;
  return { ...stop, apiError };
}

// ../core/view/session-files.ts
var NO_PRS2 = { views: {}, branchRef: null, isFetching: false };
var NO_FAILURE = { lastFailure: null, recoveredAt: null };
var NO_CALL_FAILURES = { ledger: NO_FAILURE, status: NO_FAILURE };
var NO_ANSWERS = { ledger: null, status: null };
var NO_TURN = { person: null, trigger: null, activity: [], press: null };
function emptySession() {
  return {
    ledger: EMPTY,
    turn: NO_TURN,
    told: TOLD_NOTHING,
    presence: {
      turnsStarted: 0,
      turnsApplied: 0,
      ledgerState: "current",
      hasDroppedReply: false,
      failedAttempts: 0,
      isConversationUnreadable: false,
      isUpdating: false,
      isTurnRunning: false,
      turnStartedAt: null,
      lastReplyAt: null,
      lastTypedMessageAt: null
    },
    place: null,
    pending: [],
    sent: [],
    lastActions: {},
    remoteCommandFloor: 0,
    commandWrite: null,
    heldRows: [],
    collapsed: {},
    shownSince: null,
    prViews: NO_PRS2,
    stop: null,
    overviewFailure: null,
    callFailures: NO_CALL_FAILURES,
    lastAnswers: NO_ANSWERS,
    lastOverviewCallAt: null,
    overviewTurn: 0,
    hostTasks: [],
    dialogQuestions: [],
    toolFields: null
  };
}
var SESSION_ID = /^[\w-]{1,100}$/;
var SESSION_FILE = /^[\w-]{1,100}\.json$/;
function sessionFile(sessionId) {
  if (!SESSION_ID.test(sessionId))
    throw new Error(`Not a session id: ${sessionId}`);
  return `${sessionId}.json`;
}
var isSessionFile = (name) => SESSION_FILE.test(name);
function savedToolFields(saved) {
  const isNames = (v) => Array.isArray(v) && v.every((f) => typeof f === "string");
  const fields = saved;
  return fields && isNames(fields.record) && isNames(fields.close) && isNames(fields.order_prs) ? fields : null;
}
function withoutStatedStep(presence) {
  const { statedStep: _statedStep, ...rest } = presence ?? {};
  return rest;
}
function upgradeSession(saved) {
  const views = saved.prViews?.views ?? {};
  return withCheckKeys(sessionFields(saved, views), views);
}
function asSaved(saved, upgraded) {
  const base = emptySession();
  return {
    ...upgraded,
    ledger: { ...base.ledger, ...saved.ledger, items: saved.ledger?.items ?? [] },
    stop: saved.stop ?? null,
    presence: { ...base.presence, ...saved.presence },
    lastActions: saved.lastActions ?? {},
    prViews: { ...NO_PRS2, ...saved.prViews }
  };
}
function sessionFields(saved, views) {
  const base = emptySession();
  return {
    ledger: saved.ledger ? { ...base.ledger, ...upgradeLedger({ ...saved.ledger, items: saved.ledger.items ?? [] }) } : base.ledger,
    turn: { ...base.turn, ...saved.turn },
    told: { ...base.told, ...saved.told },
    presence: { ...base.presence, ...withoutStatedStep(saved.presence) },
    place: saved.place ?? null,
    pending: (saved.pending ?? []).map((p) => ({ ...p, ex: { ...p.ex, tasks: p.ex.tasks ?? [] } })),
    sent: (saved.sent ?? []).map((x) => ({
      ...x,
      row: x.row ?? null,
      queuedId: x.queuedId ?? null,
      pressedAt: x.pressedAt ?? null,
      deliveryId: x.deliveryId ?? null,
      phase: x.phase ?? "accepted"
    })),
    lastActions: upgradeLastActions(saved.lastActions ?? {}),
    ...saved.remoteCommands && { remoteCommands: saved.remoteCommands },
    remoteCommandFloor: saved.remoteCommandFloor ?? 0,
    commandWrite: saved.commandWrite ?? null,
    ...saved.lastHerdrPress && { lastHerdrPress: saved.lastHerdrPress },
    heldRows: saved.heldRows ?? [],
    collapsed: saved.collapsed ?? {},
    shownSince: saved.shownSince ?? null,
    prViews: {
      ...NO_PRS2,
      ...saved.prViews,
      views: Object.fromEntries(Object.entries(views).map(([ref, pr]) => [
        ref,
        {
          ...pr,
          isYours: pr.isYours ?? null,
          wasSeenOpen: pr.wasSeenOpen ?? pr.state === "OPEN",
          threads: pr.threads.map((t) => ({
            ...t,
            isLinesChanged: t.isLinesChanged ?? false,
            at: t.at ?? null,
            reply: t.reply && { ...t.reply, at: t.reply.at ?? null }
          }))
        }
      ])),
      isFetching: false
    },
    stop: saved.stop ? withApiError(saved.stop) : null,
    overviewFailure: saved.overviewFailure ?? null,
    callFailures: { ...NO_CALL_FAILURES, ...saved.callFailures },
    lastAnswers: {
      ledger: savedAnswer(saved.lastAnswers?.ledger),
      status: savedAnswer(saved.lastAnswers?.status)
    },
    lastOverviewCallAt: saved.lastOverviewCallAt ?? null,
    overviewTurn: saved.overviewTurn ?? 0,
    hostTasks: upgradeHostTasks(saved.hostTasks),
    dialogQuestions: (saved.dialogQuestions ?? []).map((q) => ({ ...q, descriptions: q.descriptions ?? {} })),
    toolFields: savedToolFields(saved.toolFields)
  };
}
function savedAnswer(saved) {
  return saved ? { ...saved, startedAt: saved.startedAt ?? null } : null;
}

// src/draw-scoped-tree.ts
var pastStrokes = (ancestors) => ancestors.flatMap((hasMore, depth) => hasMore ? [{ depth, is: "past" }] : []);
var treeStrokes = ({ depth, branch, ancestorHasMore }, hasUnder) => [
  ...pastStrokes(ancestorHasMore),
  ...branch === null ? [] : [{ depth: depth - 1, is: branch }],
  ...hasUnder ? [{ depth, is: "down" }] : []
];
var bannerBlocks = (banners) => banners.map((banner) => ({
  kind: "banner",
  id: `page-banner-${banner.id}`,
  banner,
  ...banner.cause !== undefined && { cause: banner.cause },
  buttons: [],
  feedback: null
}));
function degradedBanners(view) {
  return degradedNotices(view.degradedSources).map((notice) => ({ kind: "update-failed", tone: "warning", ...notice }));
}
var onlyOfItsKind = (banner) => ({ ...banner, id: banner.kind });
function emptyScopedSessionView(view, now) {
  const base = sessionView(emptySession(), now, 5000, NO_HOLDS);
  return {
    ...base,
    sync: {
      ...base.sync,
      ledger: view.degradedSources.length > 0 ? { is: "unavailable", why: "read-failed" } : base.sync.ledger
    },
    statusPage: {
      ...base.statusPage,
      isEmpty: view.status.nodes.length === 0
    }
  };
}
function emptyTabBlock(view, tab, now) {
  const look = tab === "overview" ? { tab: "overview", isGoalFieldOpen: false } : tab === "prs" ? {
    tab: "prs",
    place: "scope",
    drawn: view.prs.length,
    isFetchingPrs: false,
    unreadSessions: view.unreadSessions
  } : {
    tab,
    agent: null,
    drawn: tab === "needsYou" ? view.asks.length : view.findings.length,
    hasBlocker: false,
    unreadSessions: view.unreadSessions
  };
  const empty = emptyTab(emptyScopedSessionView(view, now), look);
  if (!empty)
    return null;
  return emptyBlock(tab, empty);
}
function drawScopedStatus(view, showQuietStatus, asks) {
  const rows = asks.section ? scopedTreeRows(asks.section, false) : scopedStatusRows(view, showQuietStatus);
  return rows.map((row) => {
    if (row.kind === "quiet") {
      return {
        kind: "heading",
        id: SCOPED_QUIET_FOLD_ID,
        text: "Quiet",
        count: row.count,
        mark: null,
        buttons: [
          button("scoped-quiet-toggle", row.open ? "Hide" : "Show", "quiet", {
            is: "view",
            change: { toggleFold: SCOPED_QUIET_FOLD_ID }
          })
        ],
        isLabel: true
      };
    }
    const { depth, branch, ancestorHasMore } = row;
    const tree = pastStrokes(ancestorHasMore);
    if (branch !== null)
      tree.push({ depth: depth - 1, is: branch });
    if (row.kind === "ask") {
      const { askRow } = row;
      return askRowBlock(askRow, {
        ui: asks.ui,
        isSelected: asks.ui.selectedKey === scopedAskId(askRow),
        actions: asks.actions,
        entry: asks.lookup(askRow.sessionKey),
        age: asks.clock.ageOf(askRow.ask.at),
        context: null,
        depth,
        tree
      });
    }
    if (row.kind === "delegate") {
      const { delegate } = row;
      return {
        kind: "status",
        id: row.id,
        depth,
        mark: row.mark,
        name: delegate.name,
        isBold: false,
        nameLevel: "muted",
        stall: null,
        under: delegate.summary ? [{ text: delegate.summary, level: "muted" }] : [],
        buttons: [],
        tree
      };
    }
    const { node } = row;
    if (row.childCount > 0)
      tree.push({ depth, is: "down" });
    const under = [];
    if (node.orphanedUnder) {
      under.push({ text: `Parent ${node.orphanedUnder.name} (${node.orphanedUnder.reason})`, level: "muted" });
    }
    if (node.goal)
      under.push({ text: node.goal, level: "muted" });
    else if (node.head?.title)
      under.push({ text: node.head.title, level: "muted" });
    return {
      kind: "status",
      id: row.id,
      depth: node.depth,
      mark: row.mark,
      name: scopedNodeTitle(node, view.scope),
      isBold: row.bold,
      nameLevel: node.state === "ended" ? "faint" : "plain",
      stall: node.state === "unreachable" ? { text: "unreachable", tone: "muted" } : node.isUnread ? { text: "reading", tone: "muted" } : null,
      under,
      buttons: [],
      ...asks.section ? { opens: node.sessionKey } : {},
      ...tree.length > 0 ? { tree } : {}
    };
  });
}

// src/draw-scoped.ts
function drawScopedScreen(o) {
  const { view, tab, selectedKey, clock, lookup } = o;
  const collapsedRows = o.collapsedRows ?? new Set;
  const optionsShown = o.optionsShown ?? new Set;
  const showQuietStatus = o.showQuietStatus ?? false;
  const pressErrors = o.pressErrors ?? new Map;
  const typing = o.typing ?? null;
  const drafts = o.drafts;
  const rowUi = { selectedKey, collapsedRows, optionsShown, typing, drafts, pressErrors };
  const actions = o.section?.actions ?? new Map;
  const replyTargets = o.section?.replyTargets ?? new Map;
  const rows = { ui: rowUi, actions, replyTargets, lookup, clock };
  const registerAskReply = (row) => addReplyTarget(replyTargets, row, lookup(row.sessionKey));
  const counts = { needsYou: view.counts.asks, findings: view.counts.findings, prs: view.counts.prs };
  const tabs = shownTabs().map((t) => ({
    id: t.id,
    label: t.label,
    symbol: t.symbol,
    badge: tabBadge(t.id, counts),
    isSelected: t.id === tab
  }));
  const banners = [...degradedBanners(view), ...notTakingPressesBanners(view.status.nodes, lookup).map(onlyOfItsKind)];
  if (tab === "overview") {
    for (const row of view.asks)
      registerAskReply(row);
    if (view.status.nodes.length === 0) {
      const block = emptyTabBlock(view, tab, clock.now());
      return { tabs, banners, actions, replyTargets, selectedKey: null, blocks: block ? [block] : [] };
    }
    const blocks = drawScopedStatus(view, showQuietStatus, { ui: rowUi, actions, lookup, clock });
    const isSelectedDrawn = blocks.some((b) => b.kind === "row" && b.isSelected);
    return { tabs, banners, blocks, actions, replyTargets, selectedKey: isSelectedDrawn ? selectedKey : null };
  }
  if (tab === "needsYou") {
    const isResultDue = isResumeResultDue(o.resumeAll, clock);
    if (view.asks.length === 0 && !isResultDue) {
      const block = emptyTabBlock(view, tab, clock.now());
      return { tabs, banners, actions, replyTargets, selectedKey: null, blocks: block ? [block] : [] };
    }
    const groups = groupScopedAsks(view.asks, view.scope, isResultDue);
    const rowIds = groups.flatMap((g) => g.rows.map(scopedAskId));
    const effectiveSelected = o.section || selectedKey && rowIds.includes(selectedKey) ? selectedKey : rowIds[0] ?? null;
    const { apiErrorStops } = o;
    const asks = { ...rows, ui: { ...rowUi, selectedKey: effectiveSelected } };
    const drawn = askGroupBlocks(groups, asks, { resumeAll: o.resumeAll, apiErrorStops });
    return { tabs, banners, ...drawn, actions, replyTargets, selectedKey: effectiveSelected };
  }
  if (tab === "findings") {
    if (view.findings.length === 0) {
      const block = emptyTabBlock(view, tab, clock.now());
      return { tabs, banners, actions, replyTargets, selectedKey: null, blocks: block ? [block] : [] };
    }
    const groups = groupScopedFindings(view.findings, view.scope);
    const rowIds = groups.flatMap((g) => g.rows.filter((r) => !r.settled).map((r) => `scoped:${r.key}`));
    const effectiveSelected = o.section || selectedKey && rowIds.includes(selectedKey) ? selectedKey : rowIds[0] ?? null;
    const blocks = [];
    for (const group of groups) {
      blocks.push({
        kind: "heading",
        id: `scoped-finding-group-${group.id}`,
        text: group.title,
        count: group.rows.filter((r) => !r.settled).length || null,
        mark: null,
        buttons: [],
        ...group.sessionKey ? { opens: group.sessionKey } : {},
        isLabel: true,
        isNameCut: true
      });
      for (const row of group.rows) {
        blocks.push(findingRowBlock(row, rows, `scoped:${row.key}` === effectiveSelected, group));
      }
    }
    return { tabs, banners, blocks, actions, replyTargets, selectedKey: effectiveSelected };
  }
  if (view.prs.length === 0) {
    const block = emptyTabBlock(view, tab, clock.now());
    return { tabs, banners, actions, replyTargets, selectedKey: null, blocks: block ? [block] : [] };
  }
  const blocks = view.prs.map((row) => prRowBlock(row, rows, o.localResults, [
    sessionDisplayName(row.owningSessionName),
    ...row.alsoMentionedNames.length > 0 ? [`Also mentioned in ${row.alsoMentionedNames.map((n) => sessionDisplayName(n)).join(", ")}`] : []
  ]));
  return { tabs, banners, blocks, actions, replyTargets, selectedKey: null };
}

// ../core/view/coordinator-status.ts
var onTreeLine = (rows) => rows.map((r, n) => {
  const hasBranch = (r.kind === "child" || r.kind === "ask" || r.kind === "link") && r.branch !== null;
  return hasBranch ? { ...r, branch: n === rows.length - 1 ? "last" : "mid" } : r;
});
var withLiveChildren = (rows, { names }) => rows.flatMap((r) => {
  if (r.kind !== "more")
    return [r];
  const finished = { ...r, text: `+ ${r.finishedCount} more`, live: [] };
  const live = r.live.map((c) => r.branch === null ? { ...c, branch: null } : c);
  return [...live, ...r.finishedCount > 0 ? [finished] : []];
}).map((r) => r.kind === "child" ? { ...r, name: names.get(r.id) ?? r.name } : r);
function namedSubject(x, shownName, under, helpers, branch) {
  const rows = withLiveChildren(under, helpers);
  const childOf = (id) => helpers.children.find((c) => c.id === id);
  const carriedChild = childOf(x.standsFor);
  const carriedName = x.standsFor === null ? undefined : helpers.names.get(x.standsFor);
  const isDrawnApart = helpers.isGoalOpen && carriedChild?.delegateState === "finished" && x.mark !== SUBJECT_MARKS.done.mark;
  if (carriedChild && carriedName !== undefined && !isDrawnApart && !isSameName(carriedName, shownName)) {
    const own = childRow({ ...carriedChild, name: carriedName }, branch, x.depth + 1);
    return { row: { ...x, standsFor: null, hasChildren: true, foldCount: 1 }, under: onTreeLine([...rows, own]) };
  }
  const only = x.foldCount === 1 ? rows.find((r) => r.kind === "child") : undefined;
  const onlyChild = only && helpers.names.has(only.id) ? childOf(only.id) : undefined;
  const isDone = x.mark === SUBJECT_MARKS.done.mark;
  if (only?.kind !== "child" || !onlyChild || isDone || !isSameName(only.name, shownName))
    return { row: x, under: onTreeLine(rows) };
  const rest = rows.filter((r) => r !== only);
  const carried = carriedByChild(onlyChild, x.ask !== null);
  const row = {
    ...x,
    ...carried,
    stall: carried ? null : x.stall,
    standsFor: only.id,
    hasChildren: rest.some((r) => r.kind === "link"),
    foldCount: 0
  };
  return { row, under: onTreeLine(rest) };
}
function namedRows(rows, helpers) {
  const named = [];
  for (let n = 0;n < rows.length; ) {
    const row = rows[n];
    if (row === undefined)
      break;
    const next = rows.findIndex((r, k) => k > n && r.depth <= row.depth);
    const end = row.kind !== "subject" ? n + 1 : next === -1 ? rows.length : next;
    if (row.kind === "subject") {
      const subject = namedSubject(row, row.name, rows.slice(n + 1, end), helpers, "last");
      named.push(subject.row, ...subject.under);
    } else if (row.kind === "work-fold")
      named.push({ ...row, rows: namedRows(row.rows, helpers) });
    else
      named.push(...withLiveChildren([row], helpers));
    n = end;
  }
  return named;
}
function namedMilestone(m, helpers) {
  const x = m.subject;
  if (!x)
    return { ...m, rows: namedRows(m.rows, helpers) };
  const ownIds = new Set(helpers.children.filter((c) => c.subjectId === x.id).map((c) => c.id));
  const isOwn = (r) => r.kind === "ask" || r.kind === "link" || r.kind === "more" || ownIds.has(r.id);
  const restStart = m.rows.findIndex((r) => !isOwn(r));
  const ownEnd = restStart === -1 ? m.rows.length : restStart;
  const { row, under } = namedSubject(x, m.name, m.rows.slice(0, ownEnd), helpers, null);
  const rows = [...under, ...namedRows(m.rows.slice(ownEnd), helpers)];
  return { ...m, subject: row, rows, foldCount: rows.length === 0 ? 0 : m.foldCount - x.foldCount + row.foldCount };
}
function withHelperNames(page, children, names) {
  const helpers = { children, names, isGoalOpen: page.goal !== null && !page.goal.isMet };
  const goal = page.goal && { ...page.goal, milestones: page.goal.milestones.map((m) => namedMilestone(m, helpers)) };
  return { ...page, goal, rows: namedRows(page.rows, helpers) };
}

// ../core/view/layout.ts
var SPACE_UNIT = 4;
var LINE_PT = 5 * SPACE_UNIT;
var INSIDE_GAP_PT = 0;
var LIST_GAP_PT = SPACE_UNIT;
var ITEM_GAP_PT = 3 * SPACE_UNIT;
var CHILD_GAP_PT = 2 * SPACE_UNIT;
var HEAD_GAP_PT = 2 * SPACE_UNIT;
var LIST_MARGIN_PT = SPACE_UNIT;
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
var EMPTY_STATE_MAX_WIDTH_PT = 90 * SPACE_UNIT;
var MARK_PT = 6 * SPACE_UNIT;
var CENTERED_MARK_LEFT_PT = SPACE_UNIT / 2;
var MIN_TEXT_COLUMN_PT = 20 * SPACE_UNIT;
var MIN_STEP_PT = 3 * SPACE_UNIT;
var STATUS_DEEPEST_DEPTH = 2;
var STATUS_INDENT_PT = {
  edge: EDGE_PT,
  mark: MARK_PT,
  minStep: MIN_STEP_PT,
  minText: MIN_TEXT_COLUMN_PT,
  deepest: STATUS_DEEPEST_DEPTH
};
function indentStep(width, s, inset = 0) {
  const room = (width - 2 * s.edge - s.mark - inset - s.minText) / s.deepest;
  return Math.min(s.mark, Math.max(s.minStep, room));
}
var statusRowsInsetPt = (isGoalMet) => isGoalMet ? MARK_PT : 0;
function pointNesting(width, s, isGoalMet) {
  const metInset = statusRowsInsetPt(isGoalMet);
  const step = indentStep(width, s, metInset);
  if (step > s.minStep)
    return { step, inset: metInset };
  const roomPastText = width - 2 * s.edge - s.mark - s.deepest * step - s.minText;
  return { step, inset: isGoalMet ? Math.min(metInset, Math.max(step, roomPastText)) : 0 };
}
function actionsOutdent(step, s) {
  return s.mark * (s.mark - step) / (s.mark - s.minStep);
}
var PATH_MARK_CLEAR_PT = 2 * SPACE_UNIT;
var ROW_PAD_PT = ITEM_GAP_PT / 2;
var LINE_LEADING_PT = 5;
var CARD_BORDER_PT = 1;
var CARD_RADIUS_PT = 2.5 * SPACE_UNIT;
var CARD_PAD_X_PT = 3 * SPACE_UNIT;
var CARD_PAD_TOP_PT = CARD_PAD_X_PT - SPACE_UNIT;
var TEXT_END_BEARING_PT = 1.5;
var CARD_GAP_PT = 5 * SPACE_UNIT;
var NAME_PAD_X_PT = 2 * SPACE_UNIT;
var CARD_COORDINATOR_GAP_PT = 2 * SPACE_UNIT;
var NAME_TO_SENTENCE_PT = 2.5 * SPACE_UNIT;
var BANNER_PAD_Y_PT = CONTROL_GAP_PT;
var BANNER_GAP_PT = CONTROL_GAP_PT;
var REPLY_FIELD_LINES = 6;
var TEXT_FIELD_MAX_WIDTH_PT = 140 * SPACE_UNIT;

// src/draw-run-sessions.ts
var noteOf = ({ isEnded, unread }) => unread ?? (isEnded ? "ended" : null);
function sessionLines(s, place) {
  const note = noteOf(s);
  const tree = treeStrokes(place, s.under.length > 0);
  const line = {
    kind: "status",
    id: `run ${s.sessionKey}`,
    depth: place.depth,
    mark: s.mark,
    name: s.name,
    isBold: false,
    nameLevel: s.isEnded ? "muted" : "supporting",
    stall: note === null ? null : { text: note, tone: "muted" },
    under: [],
    buttons: [],
    opens: s.sessionKey,
    ...tree.length > 0 ? { tree } : {}
  };
  return [line, ...linesUnder(s.under, place)];
}
var linesUnder = (sessions, parent) => sessions.flatMap((s, n) => sessionLines(s, placeUnder(parent, n < sessions.length - 1)));
function coordinatorStatus(view, children, { sessions, host, terminals }) {
  const run = new Set(sessions.flatMap(everyRunSession).map((s) => s.sessionKey));
  const helpers = helperSessions(children, host, terminals);
  const listed = new Set([...helpers].flatMap(([id, key]) => run.has(key) ? [id] : []));
  const page = withHelperNames(view.statusPage, children, helperNames(helpers, sessions));
  return { ...view, statusPage: withoutLooseHelpers(page, children, listed) };
}
function sessionsInStatus(blocks, view, children, { sessions, host, terminals }) {
  const drawn = new Map(blocks.map((b) => [b.id, b]));
  const every = new Map(sessions.flatMap(everyRunSession).map((s) => [s.sessionKey, s]));
  const placeOf = new Map((view.statusPage.goal?.milestones ?? []).flatMap((m) => m.subject ? [[m.subject.id, m.id]] : []));
  const helpers = helperSessions(children, host, terminals);
  return new Map(children.flatMap((child) => {
    const key = helpers.get(child.id);
    const session = key === undefined ? undefined : every.get(key);
    if (session === undefined)
      return [];
    if (drawn.has(child.id))
      return [[child.id, session]];
    const subject = child.subjectId === null ? undefined : drawn.get(placeOf.get(child.subjectId) ?? child.subjectId);
    const isAlone = children.filter((c) => c.subjectId === child.subjectId).length === 1;
    const isSubjectItsRow = isAlone && subject?.kind === "status" && subject.fold === undefined;
    return isSubjectItsRow ? [[subject.id, session]] : [];
  }));
}
var withoutShown = (sessions, shown) => sessions.filter((s) => !shown.has(s.sessionKey)).map((s) => ({ ...s, under: withoutShown(s.under, shown) }));
function placeIn({ depth, tree = [] }) {
  if (depth === 0)
    return TOP_PLACE;
  const goesOn = (at) => tree.some((s) => s.depth === at && (s.is === "mid" || s.is === "past"));
  return {
    depth,
    branch: goesOn(depth - 1) ? "mid" : "last",
    ancestorHasMore: Array.from({ length: depth - 1 }, (_, at) => goesOn(at))
  };
}
var besidePath = (tree) => tree.flatMap((s) => s.depth > 0 ? [s] : s.is === "past" ? [] : [{ depth: 0, is: "arm" }]);
function withLinesUnder(blocks, id, sessions) {
  const at = blocks.findIndex((b) => b.id === id);
  const parent = blocks[at];
  if (parent?.kind !== "status" || sessions.length === 0)
    return blocks;
  const { depth, path } = parent;
  const isUnder = (b) => (b.kind === "status" || b.kind === "note") && b.depth > depth;
  const next = blocks.findIndex((b, n) => n > at && !isUnder(b));
  const end = next === -1 ? blocks.length : next;
  const pathLine = path === undefined ? null : path.is === "work" ? path.line : path.below;
  const isOnPath = depth === 0 && pathLine !== null;
  const lines = linesUnder(sessions, placeIn(parent)).map((line) => ({
    ...line,
    gapAbove: LIST_GAP_PT,
    ...pathLine === null ? {} : { path: { is: "work", line: pathLine } },
    ...parent.isAtText ? { isAtText: true } : {},
    ...isOnPath ? { tree: besidePath(line.tree ?? []) } : {}
  }));
  const isDownDrawn = isOnPath || parent.tree?.some((s) => s.depth === depth && s.is === "down") === true;
  const above = isDownDrawn ? parent : { ...parent, tree: [...parent.tree ?? [], { depth, is: "down" }] };
  const between = blocks.slice(at + 1, end).map((b) => {
    if (b.kind !== "status" && b.kind !== "note" || b.tree === undefined)
      return b;
    return { ...b, tree: b.tree.map((s) => s.depth === depth && s.is === "last" ? { depth, is: "mid" } : s) };
  });
  return [...blocks.slice(0, at), above, ...between, ...lines, ...blocks.slice(end)];
}
function withRunSessions(blocks, view, children, under) {
  const listed = view === null ? new Map : sessionsInStatus(blocks, view, children, under);
  const shown = new Set([...listed.values()].map((s) => s.sessionKey));
  const linked = blocks.map((b) => {
    const session = listed.get(b.id);
    if (session === undefined || b.kind !== "status")
      return b;
    const note = noteOf(session);
    const isMarkedWaiting = b.mark?.tone === "needsYou";
    return {
      ...b,
      opens: session.sessionKey,
      mark: session.isWaiting && !isMarkedWaiting ? session.mark : b.mark,
      stall: b.stall ?? (note === null ? null : { text: note, tone: "muted" })
    };
  });
  const drawn = [...listed].reduce((bs, [id, s]) => withLinesUnder(bs, id, withoutShown(s.under, shown)), linked);
  const others = withoutShown(under.sessions, shown);
  if (others.length === 0)
    return drawn;
  return [
    ...drawn,
    { kind: "gap", id: "gap run sessions" },
    { kind: "rule", id: "run sessions", text: RUN_SESSIONS_TITLE },
    ...others.flatMap((s) => sessionLines(s, TOP_PLACE))
  ];
}

// src/row-groups.ts
var ASK_GROUPS = NEEDS_YOU_GROUPS;
var FIND_GROUPS = Object.keys(FINDING_GROUPS).map((kind) => ({
  kind,
  title: FINDING_GROUPS[kind].title
}));
var openCount = (rows) => rows.filter((b) => !isSettledRow(b)).length;
var groupHeading = ({ kind, title }, count) => ({
  kind: "heading",
  id: `group ${kind}`,
  text: title,
  count: count > 0 ? count : null,
  mark: null,
  buttons: [],
  isLabel: false
});

// src/draw-coordinator.ts
var idsIn = (block) => [
  block.id,
  ...("buttons" in block ? block.buttons ?? [] : []).map((b) => b.id),
  ...(block.kind === "row" ? block.field?.buttons ?? [] : []).map((b) => b.id)
];
function withBlockedAgents(blocks, agents) {
  if (agents.length === 0)
    return blocks;
  const title = `scoped-group-${NEEDS_YOU_NOW.id}`;
  if (blocks.some((b) => b.id === title)) {
    const counted = blocks.map((b) => b.kind === "heading" && b.id === title ? { ...b, count: (b.count ?? 0) + agents.length } : b);
    return [...counted, ...agents];
  }
  const heading = {
    kind: "heading",
    id: title,
    text: NEEDS_YOU_NOW.title,
    count: agents.length,
    mark: null,
    buttons: [],
    isLabel: false
  };
  return [...blocks, heading, ...agents];
}
var openRows = (rows) => rows.filter((r) => !r.settled);
function drawCoordinatorRows(o, rootKey, tab) {
  const { view, selectedKey, clock, lookup, localResults, resumeAll } = o;
  const page = coordinatorPage(view, rootKey, o.shownOrder ?? [], o.isOpening);
  const actions = new Map;
  const replyTargets = new Map;
  const rowIdsByTab = [
    [
      ...page.stops.map(scopedAskId),
      ...page.blockedAgents.map((a) => a.id),
      ...openRows([...page.questions, ...page.tasks]).map(scopedAskId)
    ],
    openRows([...page.issues, ...page.opportunities]).map(scopedFindingId)
  ];
  const isShown = selectedKey !== null && rowIdsByTab.flat().includes(selectedKey);
  const firstId = (tab === "needsYou" ? rowIdsByTab[0] : tab === "findings" ? rowIdsByTab[1] : undefined)?.[0] ?? null;
  const selected = isShown ? selectedKey : o.hasOwnRow ? null : firstId;
  const ui = {
    selectedKey: selected,
    collapsedRows: o.collapsedRows ?? new Set,
    optionsShown: o.optionsShown ?? new Set,
    typing: o.typing ?? null,
    drafts: o.drafts,
    pressErrors: o.pressErrors ?? new Map
  };
  const rows = { ui, actions, replyTargets, lookup, clock };
  const askBlock = (row) => {
    if (row.settled)
      return scopedSettledBlock(row, row.settled, rows);
    const entry = lookup(row.sessionKey);
    addReplyTarget(replyTargets, row, entry);
    return askRowBlock(row, {
      ui,
      isSelected: scopedAskId(row) === selected,
      actions,
      entry,
      opens: row.sessionKey,
      age: clock.ageOf(row.ask.at),
      context: row.goal
    });
  };
  const findingBlock = (row) => findingRowBlock(row, rows, scopedFindingId(row) === selected);
  const areStopsShown = page.stops.length > 0 || isResumeResultDue(resumeAll, clock);
  const stops = areStopsShown ? drawScopedScreen({
    ...ui,
    view: { ...view, asks: page.stops },
    apiErrorStops: page.apiErrorStops,
    tab: "needsYou",
    clock,
    lookup,
    section: { actions, replyTargets },
    resumeAll,
    localResults
  }) : null;
  const sources = view.degradedSources.filter((d) => d.affectedSessionKeys.some((key) => key !== rootKey));
  const runNodes = view.status.nodes.flatMap((n) => n.children);
  const banners = [
    ...degradedBanners({ ...view, degradedSources: sources }),
    ...notTakingPressesBanners(runNodes, lookup).map(onlyOfItsKind)
  ];
  const top = withBlockedAgents(stops?.blocks ?? [], page.blockedAgents.map((a) => blockedAgentBlock(a, rootKey, null, rows)));
  const groups = {
    ...tab === "needsYou" && { question: page.questions.map(askBlock), task: page.tasks.map(askBlock) },
    ...tab === "findings" && {
      issue: page.issues.map(findingBlock),
      opportunity: page.opportunities.map(findingBlock)
    }
  };
  const prs = page.prs.flatMap((row) => {
    const names = prSessionNames(row, rootKey);
    if (names.length === 0)
      return [];
    const block = tab === "prs" ? prRowBlock(row, rows, localResults, names) : null;
    return [{ ref: row.pr.ref.toLowerCase(), names, needsYou: row.pr.needsYou === true, block }];
  });
  const blocks = [...top, ...Object.values(groups).flat(), ...prs.flatMap((pr) => pr.block ?? [])];
  const under = {
    selectedKey: selected,
    times: [
      ...tab === "needsYou" ? openRows([...page.stops, ...page.questions, ...page.tasks]).map((r) => r.ask.at) : [],
      ...tab === "findings" ? openRows([...page.issues, ...page.opportunities]).map((r) => r.finding.at) : []
    ],
    rowIdsByTab,
    ids: new Set(blocks.flatMap(idsIn)),
    notices: bannerBlocks(banners),
    top,
    groups,
    prs,
    sessions: page.sessions,
    counts: page.counts,
    unreadSessions: page.unreadSessions,
    isMissingSome: sources.length > 0,
    host: view.status.nodes[0]?.host ?? "",
    terminals: view.terminals,
    order: page.order
  };
  return {
    tabs: [],
    banners,
    blocks,
    actions,
    replyTargets,
    selectedKey: selected,
    resumeAll: stops?.resumeAll,
    under
  };
}
function runPrs(under, ownRefs) {
  const own = new Set(ownRefs.map((ref) => ref.toLowerCase()));
  return under?.prs.filter((pr) => !own.has(pr.ref)) ?? [];
}
function withPrSessions(blocks, under, ownRefs) {
  const named = new Map(ownRefs.map((ref) => [prMarkId(ref), under?.prs.find((pr) => pr.ref === ref.toLowerCase())?.names ?? []]));
  return blocks.map((b) => {
    const names = b.kind === "pr" ? named.get(b.id) ?? [] : [];
    return b.kind === "pr" && names.length > 0 ? { ...b, unlisted: [...b.unlisted, `Also in ${names.join(", ")}`] } : b;
  });
}
var lineOf = (id, text, isStrong) => ({
  kind: "note",
  id,
  text,
  tone: isStrong ? null : "muted",
  isHead: false,
  isAtEdge: true,
  isStrong,
  depth: 0
});
function messagePageBlocks(message, under, tab) {
  const said = [
    lineOf("message title", message.title, true),
    ...message.hint === null ? [] : [lineOf("message hint", message.hint, false)],
    ...under.notices
  ];
  if (tab === "overview")
    return withRunSessions(said, null, [], under);
  if (tab === "prs")
    return [
      ...said,
      ...under.prs.flatMap(({ ref, block }, n) => [
        ...n > 0 ? [{ kind: "rule", id: `rule ${ref}`, text: null }] : [],
        ...block ? [block] : []
      ])
    ];
  const groups = (tab === "needsYou" ? ASK_GROUPS : FIND_GROUPS).flatMap((g) => {
    const rows = under.groups[g.kind] ?? [];
    return rows.length === 0 ? [] : [groupHeading(g, openCount(rows)), ...rows];
  });
  return [...said, ...tab === "needsYou" ? under.top : [], ...groups];
}

// src/press-line.ts
var shownResultOf = (f) => f?.ran ? { is: "local", result: f.ran } : f?.source ?? null;
var agedText = (a, now) => `${a.lead}${DOT}${shortAgo(now - a.at)}`;

// src/draw-prs.ts
var LOOK = "herdr";
var PLACE = "session";
var PR_TONE = {
  needsYou: "needsYou",
  success: "success",
  findings: "findings",
  error: "error"
};
var outsideOf = (screen) => ({ isSendHeld: screen.isSendHeld });
function prButton(pr, a, id) {
  const effect = prPressEffect(pr, a.press);
  const does = { is: "press", press: a.press, effects: effect ? [effect] : [], kind: a.kind };
  const b = button(id, a.label, a.emphasis, does, a.hotkey);
  return { ...b, isOut: a.isOut };
}
function prFeedback(screen, id) {
  const { view, now } = screen;
  const f = feedbackOf(id, view.lastActions[id], undefined, view.turns, now);
  if (!f)
    return null;
  const tone = feedbackTone(f);
  if (!hasAge(f))
    return { text: feedbackText(f, LOOK), tone, source: f };
  const aged = { lead: markedFeedbackText(f, false, LOOK), at: f.at };
  return { text: agedText(aged, now), tone, source: f, aged };
}
var markOf2 = (m) => ({
  text: m.text,
  tone: m.tone,
  isRunning: m.isRunning
});
function threadRow(screen, pr, t, presses) {
  const id = prThreadId(pr, t);
  const text = threadRowText(pr, t, screen.view.lastActions, screen.now);
  const { rest } = commentParts(t.body);
  const plan = threadActions(pr, t, presses, outsideOf(screen));
  const { keys, more } = splitFollowUps(plan.actions);
  const reply = t.reply ? `@${t.reply.author}: ${clipLabel(readableComment(t.reply.body), PR_QUOTE_CHARS)}` : null;
  const quote = rest ? clipLabel(rest, PR_QUOTE_CHARS) : "";
  const feedback = prFeedback(screen, id);
  return {
    kind: "row",
    id,
    depth: 0,
    mark: markOf2(text.mark),
    title: text.title,
    age: t.at === null ? null : shortAgo(screen.now - t.at),
    feedback: feedback ?? (text.fold?.note ? { text: text.fold.note, tone: "muted", source: null } : null),
    settled: null,
    isDim: text.mark.isDone,
    isSelectable: text.fold === null,
    body: [
      ...quote ? [{ part: "prText", text: quote, ...spansOf(quote), tone: null }] : [],
      { part: "prText", text: `${threadWhere(t)}${DOT}@${t.author}`, tone: "muted" },
      ...reply ? [{ part: "prText", text: reply, ...spansOf(reply), tone: null }] : []
    ],
    buttons: [
      ...sessionButtons(id, plan.sessionKey),
      ...[...keys, ...more].map((a, n) => prButton(pr, a, `${id} ${n}`))
    ],
    field: null,
    warning: stoppedWarningOf(screen.isSendHeld, plan.actions, feedback?.text ?? null)
  };
}
function checkRow(screen, pr, c, presses) {
  const id = prCheckId(pr, c);
  const plan = checkActions(pr, c, presses, outsideOf(screen));
  const text = checkRowText(pr, c, plan.actions);
  const feedback = prFeedback(screen, id);
  return {
    kind: "row",
    id,
    depth: 0,
    mark: markOf2(text.mark),
    title: text.lead ? `${text.lead} / ${text.title}` : text.title,
    age: c.finishedAt === undefined ? null : shortAgo(screen.now - c.finishedAt),
    feedback: feedback ?? (text.fold?.note ? { text: text.fold.note, tone: "muted", source: null } : null),
    settled: null,
    isDim: false,
    isSelectable: text.fold === null,
    body: [{ part: "prText", text: text.meta, tone: "muted" }],
    buttons: [
      ...sessionButtons(id, plan.sessionKey),
      ...plan.actions.map((a, n) => prButton(pr, a, `${pr.ref} ${checkKey(c)} ${n}`))
    ],
    field: null,
    warning: stoppedWarningOf(screen.isSendHeld, plan.actions, feedback?.text ?? null)
  };
}
function settledPr(d) {
  const { pr, state } = d;
  const id = prMarkId(pr.ref);
  const undo = {
    ...button(`${id} undo`, ROW_COPY.undo, "quiet", {
      is: "press",
      press: { action: "pr-undo", ref: pr.ref },
      effects: [],
      kind: null
    }),
    ...state.canUndo ? {} : { isSpent: true, does: { is: "nothing" } },
    runsOutAt: state.at + SETTLED_MS
  };
  const mark = settledMark(state).text;
  const label = settledLabel(state.label, state.delivery, state.reply);
  return {
    kind: "row",
    id,
    depth: 0,
    mark: null,
    isAtEdge: true,
    title: pr.title,
    age: prNumberText(pr.ref, pr.number),
    feedback: null,
    settled: { label: mark ? `${mark} ${label}` : label, markTint: null, at: state.at },
    isDim: false,
    isSelectable: false,
    isSelected: false,
    body: [],
    buttons: [undo],
    field: null
  };
}
function prBlocks(screen, d, presses, selected) {
  if (d.state.is === "settled")
    return [settledPr({ ...d, state: d.state })];
  const { pr } = d;
  const { lastActions } = screen.view;
  const isSent = threadSentIn(lastActions);
  const sync = prSyncOf(screen.view.sync, pr.ref);
  const shown = shownReadiness(pr, sync, isSent, screen.agent);
  const tone = shown ? PR_TONES[shown.status] : null;
  const isLastShown = !isDismissed(lastActions, pr.ref) && isBlockPressShown(pr, lastActions);
  const plan = prBlockActions(pr, isSent, screen.view.prs.branchRef, presses, sync, outsideOf(screen));
  const feedback = isLastShown ? prFeedback(screen, prMarkId(pr.ref)) : null;
  const warning = prStoppedWarningOf(screen.isSendHeld, plan.actions, feedback?.text ?? null);
  const groups = prBlockRows(pr, false, {
    thread: (t) => threadRow(screen, pr, t, presses),
    check: (c) => checkRow(screen, pr, c, presses)
  });
  const rowsOf = (title, rows, key) => rows.length === 0 ? [] : [
    {
      kind: "heading",
      id: `${pr.ref} ${key}`,
      text: title,
      count: rows.length,
      mark: null,
      buttons: [],
      isLabel: false
    },
    ...rows.map((r) => {
      const isSelected = r.isSelectable && r.id === selected;
      const isCollapsed = screen.view.collapsed.includes(r.id);
      const isOpen = isSelected && !isCollapsed;
      const { warning, ...row } = r;
      return {
        ...row,
        isSelected,
        ...isCollapsed && { isCollapsed },
        body: isOpen ? r.body : [],
        buttons: isOpen ? r.buttons : [],
        ...isOpen && warning && { warning }
      };
    })
  ];
  return [
    {
      kind: "pr",
      id: prMarkId(pr.ref),
      number: prNumberText(pr.ref, pr.number),
      title: pr.title,
      status: shown && { text: shown.head, tone: tone ? PR_TONE[tone] : "muted" },
      unlisted: shown?.unlisted ?? [],
      error: pr.error ? prRefreshFailedText(pr.error) : null,
      warning,
      buttons: [
        ...sessionButtons(pr.ref, plan.sessionKey),
        ...plan.actions.map((a, n) => prButton(pr, a, `${pr.ref} ${n}`))
      ],
      feedback
    },
    ...rowsOf(PR_GROUP_TITLES.threads, groups.threads, "threads"),
    ...rowsOf(PR_GROUP_TITLES.checks, groups.checks, "checks"),
    ...rowsOf(PR_GROUP_TITLES.cancelled, groups.cancelled, "cancelled")
  ];
}
var prInputs = ({ view, agent, isSendHeld }, selected) => [
  view.lastActions,
  view.turns,
  view.sync,
  view.prs.branchRef,
  agent,
  isSendHeld,
  selected,
  ...view.collapsed
];
var built = new WeakMap;
function drawnPrBlocks(screen, drawn, presses, selected) {
  const inputs = prInputs(screen, selected);
  const last = built.get(drawn);
  const isSame = last?.inputs.length === inputs.length && last.inputs.every((input, i) => input === inputs[i]);
  if (last && isSame)
    return last.blocks;
  const othersStart = otherPrsStart(drawn);
  const caption = { kind: "caption", id: "other prs", text: OTHER_PRS_TEXT };
  const blocks = drawn.flatMap((d, n) => [
    ...n > 0 ? [ruleBetween(d.pr.ref)] : [],
    ...d === othersStart ? [caption] : [],
    ...prBlocks(screen, d, presses, selected)
  ]);
  built.set(drawn, { inputs, blocks });
  return blocks;
}
var note = (id, text, tone) => ({
  kind: "note",
  id,
  text,
  tone,
  isHead: true,
  isAtEdge: true,
  isStrong: false,
  depth: 0
});
function refreshParts(screen, refresh = screen.view.prs.refresh) {
  if (!refresh)
    return null;
  const buttons = refresh.actions.map((a, n) => prButton(null, a, `refresh ${n}`));
  const feedback = refresh.showsPress ? prFeedback(screen, PR_REFRESH_ID) : null;
  return { text: refresh.text, buttons, feedback };
}
var refreshLine = (screen) => {
  const refresh = refreshParts(screen);
  return refresh ? [{ kind: "line", id: PR_REFRESH_ID, under: null, ...refresh }] : [];
};
function noticeBlocks(screen, notice) {
  if (!notice)
    return refreshLine(screen);
  const banner = bannerOf(notice.kind, notice.text);
  const refresh = refreshParts(screen);
  if (!refresh || refresh.text !== null)
    return [{ kind: "banner", id: "gh notice", banner, buttons: [], feedback: null }, ...refreshLine(screen)];
  return [{ kind: "banner", id: PR_REFRESH_ID, banner, buttons: refresh.buttons, feedback: refresh.feedback }];
}
function orderLines(screen, presses) {
  const order = screen.view.prs.order;
  if (!order)
    return [];
  const changed = order.changed;
  const lines = [
    { kind: "line", id: "pr order", text: order.title, under: order.why, buttons: [], feedback: null }
  ];
  if (!changed)
    return lines;
  const plan = rankAgainPlan(changed.actions, presses, outsideOf(screen));
  const buttons = [
    ...sessionButtons(RANK_AGAIN_ID, plan.sessionKey),
    ...plan.actions.map((a, n) => prButton(null, a, `order ${n}`))
  ];
  const feedback = changed.showsPress ? prFeedback(screen, RANK_AGAIN_ID) : null;
  const warning = prStoppedWarningOf(screen.isSendHeld, plan.actions, feedback?.text ?? null);
  const line = { kind: "line", id: RANK_AGAIN_ID, text: changed.text, under: null, buttons, feedback };
  return [...lines, warning ? { ...line, warning } : line];
}
function clearLine(screen) {
  const buttons = screen.view.prs.clear.map((a, n) => prButton(null, a, `clear ${n}`));
  return buttons.length === 0 ? [] : [{ kind: "line", id: CLEAR_FINISHED_ID, text: null, under: null, buttons, feedback: null }];
}
var ruleBetween = (ref) => ({ kind: "rule", id: `rule ${ref}`, text: null });
function prTabBlocks(screen, ui) {
  const { view } = screen;
  const { selected } = ui;
  const prs = view.prs;
  const { under } = screen;
  const ownRefs = prs.drawn.map((d) => d.pr.ref);
  const runs = runPrs(under, ownRefs);
  const shownCount = prs.drawn.length + runs.length;
  const empty = emptyTab(view, {
    tab: "prs",
    place: PLACE,
    drawn: shownCount,
    isFetchingPrs: screen.isFetchingPrs,
    unreadSessions: under?.unreadSessions ?? 0
  });
  if (empty) {
    const refresh = empty.under?.is === "pr-refresh" ? refreshParts(screen, empty.under.refresh) : null;
    return [emptyBlock("prs", empty, refresh && { id: PR_REFRESH_ID, ...refresh, field: null })];
  }
  const presses = { lastActions: view.lastActions, turns: view.turns, now: screen.now };
  const notice = ghNoticeOf(prs.gh);
  return [
    ...noticeBlocks(screen, notice),
    ...clearLine(screen),
    ...orderLines(screen, presses),
    ...withPrSessions(drawnPrBlocks(screen, prs.drawn, presses, selected), under, ownRefs),
    ...runs.flatMap(({ ref, block }, n) => [
      ...prs.drawn.length + n > 0 ? [ruleBetween(ref)] : [],
      ...block ? [block] : []
    ]),
    ...prs.olderText ? [...shownCount > 0 ? [ruleBetween("older prs")] : [], note("older prs", prs.olderText, "muted")] : []
  ];
}

// ../core/view/status-gaps.ts
function isOneLineStatusRow(r) {
  if (r.kind === "ask" || r.kind === "link")
    return false;
  if (r.kind !== "subject")
    return true;
  return !r.text && !r.merged && !r.was && statusKeyPlan(r).length === 0;
}
function statusGaps(rows) {
  return rows.map((r, n) => {
    const prev = rows[n - 1];
    if (prev === undefined || prev.kind === "part" || r.kind === "part")
      return null;
    const isPairOneLine = isOneLineStatusRow(prev) && isOneLineStatusRow(r);
    if (r.depth > 0)
      return isPairOneLine ? LIST_GAP_PT : CHILD_GAP_PT;
    if (prev.kind === "work-fold")
      return LIST_GAP_PT;
    if (r.kind === "work-fold")
      return ITEM_GAP_PT;
    const itemStart = rows.findLastIndex((p, k) => k < n && p.depth === 0);
    return isPairOneLine && itemStart === n - 1 ? LIST_GAP_PT : ITEM_GAP_PT;
  });
}
var LATER_PAD_PT = LIST_GAP_PT / 2;

// src/draw-status.ts
var MERGED_CELLS = 150;
var toneOf = (t) => t ?? "muted";
var markOf3 = (mark, tone, isRunning) => ({
  text: mark,
  tone: toneOf(tone),
  isRunning
});
function doesOf(k) {
  const p = k.press;
  if (p.action === "show-row")
    return { is: "view", change: { showRow: { tab: p.tab, id: p.id } } };
  if (p.action === "toggle-fold")
    return { is: "view", change: { toggleFold: p.foldId } };
  if (p.action === "toggle-collapse")
    return { is: "nothing" };
  if (p.action === "type-goal")
    return { is: "type", rowId: GOAL_KEYS_ID, text: p.text, hint: GOAL_FIELD.placeholder };
  return { is: "press", press: { action: p.action, id: GOAL_KEYS_ID }, effects: [], kind: k.kind };
}
function keyButtons(id, keys) {
  return keys.map((k, n) => button(`${id} ${n}`, k.label, k.emphasis, doesOf(k)));
}
function foldOf(p, isCollapsed) {
  if (p.foldCount === 0)
    return {};
  const isFolded = isParentCollapsed(p, isCollapsed);
  const toggle = button(`${p.id} fold`, isFolded ? "Unfold" : "Fold", "quiet", {
    is: "collapse",
    id: p.id,
    isCollapsed: !isFolded
  });
  return { fold: { isFolded, count: p.foldCount, level: foldLevelOf(p), toggle } };
}
function underLines(text, merged) {
  const muted = (t) => t === null ? [] : [{ text: t, level: "muted" }];
  return [...text ? [text] : [], ...muted(merged ? mergedLine(merged, (t) => cellWidth(t) <= MERGED_CELLS) : null)];
}
var wasLine = (was) => was ? `${WAS_PREFIX}${was}` : null;
function rowBlocks(row, isUnfolded, isCollapsed) {
  if (row.kind === "subject") {
    const under = underLines(row.text ? { text: row.text, level: textLevelOf(row) } : null, row.merged);
    return [
      {
        kind: "status",
        id: row.id,
        depth: row.depth,
        mark: markOf3(row.mark, row.tone, row.isRunning),
        name: row.name,
        isBold: false,
        nameLevel: nameLevelOf(row, "plain"),
        stall: row.stall,
        under,
        was: wasLine(row.was),
        buttons: keyButtons(row.id, statusKeyPlan(row)),
        ...foldOf(row, isCollapsed),
        ...hasTreeDown(row, isCollapsed) ? { tree: [{ depth: row.depth, is: "down" }] } : {}
      }
    ];
  }
  if (row.kind === "ask" || row.kind === "link")
    return [
      {
        kind: "status",
        id: row.id,
        depth: row.depth,
        mark: row.mark ? { text: row.mark, tone: row.tone, isRunning: false } : null,
        name: row.text,
        isBold: false,
        ...row.kind === "ask" ? { nameLevel: "plain", nameTone: row.tone } : { nameLevel: "muted" },
        stall: row.kind === "link" ? row.state : null,
        under: [],
        buttons: keyButtons(row.id, statusKeyPlan(row)),
        ...row.branch ? { tree: [{ depth: row.depth - 1, is: row.branch }] } : {}
      }
    ];
  if (row.kind === "child")
    return [
      {
        kind: "status",
        id: row.id,
        depth: row.depth,
        mark: markOf3(row.mark, row.tone, row.isRunning),
        name: row.name,
        isBold: false,
        nameLevel: nameLevelOf(row, "muted"),
        stall: null,
        under: underLines(row.text ? { text: row.text, level: textLevelOf(row) } : null, null),
        buttons: [],
        ...row.branch ? { tree: [{ depth: row.depth - 1, is: row.branch }] } : {}
      }
    ];
  if (row.kind === "more")
    return [
      {
        ...note2(row.id, row.text, "muted"),
        depth: row.depth,
        ...row.branch ? { tree: [{ depth: row.depth - 1, is: row.branch }] } : {}
      }
    ];
  if (row.kind === "part")
    return [
      { kind: "gap", id: `gap ${row.id}` },
      { kind: "rule", id: row.id, text: row.text, ...row.text ? { isTitle: true } : {} },
      ...row.description ? [{ ...note2(`${row.id} description`, row.description, "muted"), isAtEdge: true }] : []
    ];
  if (row.kind === "work-fold")
    return [
      {
        kind: "fold",
        id: row.id,
        depth: row.depth,
        text: row.text,
        isOpen: isUnfolded(row.id),
        change: { toggleFold: row.id }
      }
    ];
  return [
    {
      kind: "status",
      id: row.id,
      depth: row.depth,
      mark: markOf3(row.mark, row.tone, false),
      name: row.text,
      isBold: false,
      nameLevel: nameLevelOf(row, "muted"),
      stall: null,
      under: [],
      buttons: []
    }
  ];
}
var withGap = (b, gap) => gap != null && (b.kind === "status" || b.kind === "note" || b.kind === "fold") ? { ...b, gapAbove: gap } : b;
function listBlocks(rows, isUnfolded, isCollapsed) {
  const gaps = statusGaps(rows);
  return rows.map((r, n) => rowBlocks(r, isUnfolded, isCollapsed).map((b, k) => k === 0 ? withGap(b, gaps[n]) : b));
}
function milestoneBlock(m, lineAbove, hasWork, isCollapsed) {
  const x = m.subject;
  const mark = markOf3(m.mark, m.tone, x?.isRunning ?? false);
  const path = { is: "milestone", above: lineAbove, below: m.line };
  const tree = hasWork && m.line === null ? { tree: [{ depth: 0, is: "down" }] } : {};
  return {
    kind: "status",
    id: m.id,
    depth: 0,
    mark,
    name: m.name,
    isBold: m.isBold,
    nameLevel: nameLevelOf(m, m.isMuted ? "muted" : "plain"),
    stall: x?.stall ?? null,
    under: underLines(m.text ? { text: m.text, level: textLevelOf(m) } : null, x?.merged ?? null),
    was: wasLine(m.was),
    buttons: [],
    ...foldOf(m, isCollapsed),
    path,
    ...tree
  };
}
function jointStroke({ arm, beside }) {
  if (arm === "elbow")
    return { depth: 0, is: "last" };
  if (beside === "connector")
    return { depth: 0, is: arm === "tee" ? "mid" : "past" };
  return arm === null ? null : { depth: 0, is: "arm" };
}
function besidePath2(b, line, joint) {
  if (b.kind !== "status" && b.kind !== "note")
    return b;
  const stroke = joint ? jointStroke(joint) : null;
  return {
    ...b,
    ...line === null ? {} : { path: { is: "work", line } },
    ...stroke ? { tree: [stroke, ...b.tree ?? []] } : {}
  };
}
var note2 = (id, text, tone) => ({
  kind: "note",
  id,
  text,
  tone,
  isHead: false,
  isAtEdge: false,
  isStrong: false,
  depth: 0
});
var headNote = (id, text, tone) => ({
  ...note2(id, text, tone),
  isHead: true,
  isAtEdge: true
});
var headTitle = (id, text) => ({
  ...note2(id, text, null),
  isHead: true,
  isAtEdge: true,
  isStrong: true
});
function goalBlocks(page, ui) {
  const { isUnfolded, isCollapsed, goalField } = ui;
  const g = page.goal;
  const heading = {
    kind: "heading",
    id: "goal heading",
    text: g?.label ?? GOAL_HEADING,
    count: null,
    mark: g?.mark ? { text: g.mark.mark, tone: "success", isRunning: false } : null,
    buttons: keyButtons(GOAL_KEYS_ID, goalKeyPlan(page)),
    isLabel: true
  };
  const field = goalField ? [{ kind: "field", id: "goal field", field: goalField, isAtEdge: g?.mark == null }] : [];
  if (g === null)
    return [heading, ...goalField ? field : [headNote("goal text", NO_GOAL_TEXT, "muted")]];
  const atText = (b) => g.mark && b.kind === "note" ? { ...b, isAtEdge: false } : b;
  const lines = goalField ? field : [
    headTitle("goal text", g.text),
    ...g.bar ? [{ ...headNote("goal progress", g.bar.label, "muted"), bar: g.bar }] : [],
    ...goalNotes(g).map((n) => n.kind === "was" ? { ...headNote("goal was", `${WAS_PREFIX}${n.text}`, "muted"), level: WAS_LEVEL } : headNote("goal now", n.text, "muted"))
  ].map(atText);
  const milestonesLine = g.milestonesLine === null ? [] : [note2("goal milestones", g.milestonesLine, "muted")];
  const shown = shownMilestones(g);
  const path = shown.flatMap((m, n) => {
    const rows = milestoneRows(m, isCollapsed);
    const joints = workJoints(rows, m.line);
    return [
      ...isSpacedAbove(shown, n, isCollapsed) ? [{ kind: "gap", id: `gap ${m.id}`, ...n > 0 ? { isMilestoneStep: true } : {} }] : [],
      ...m.startsLater ? [{ kind: "rule", id: "goal later", text: LATER_TEXT }] : [],
      milestoneBlock(m, shown[n - 1]?.line ?? null, rows.length > 0, isCollapsed),
      ...listBlocks(rows, isUnfolded, isCollapsed).map((bs, k) => bs.map((b) => besidePath2(b, m.line, joints[k]))).flat()
    ];
  });
  const milestones = g.mark ? path.map((b) => ({ ...b, isAtText: true })) : path;
  return [heading, ...lines, ...milestonesLine, ...milestones];
}
function statusBlocks(view, ui) {
  const page = view.statusPage;
  const { isUnfolded, isCollapsed } = ui;
  const empty = emptyTab(view, { tab: "overview", isGoalFieldOpen: ui.goalField !== null });
  if (empty && !ui.hasMoreUnder) {
    const setGoal = empty.under?.is === "set-goal" ? empty.under : null;
    const parts = setGoal && {
      id: GOAL_KEYS_ID,
      text: null,
      buttons: setGoal.isFieldOpen ? [] : keyButtons(GOAL_KEYS_ID, setGoal.keys),
      feedback: null,
      field: setGoal.isFieldOpen ? ui.goalField : null
    };
    return [emptyBlock("overview", empty, parts)];
  }
  const top = goalBlocks(page, ui);
  const rows = listBlocks(unfoldedRows(page.rows, isUnfolded, isCollapsed), isUnfolded, isCollapsed).flat();
  const isGapNeeded = rows.length > 0 && page.rows[0]?.kind !== "part";
  return isGapNeeded ? [...top, { kind: "gap", id: "gap rows" }, ...rows] : [...top, ...rows];
}

// src/draw.ts
var LOOK2 = "herdr";
function rowDoes(row, press, kind, agent) {
  if (press.action === "type")
    return { is: "type", rowId: row.id, text: "", hint: replyHint(row, agent) };
  if (press.action === "discard")
    return { is: "leave", rowId: row.id, isDiscard: true };
  const effects = kind === "local" ? localEffects(row, press) : [];
  return { is: "press", press, effects, kind };
}
function rowButtons(row, { options, keys, more, sessionKey }, agent) {
  const answers = options.map((o, n) => ({
    ...button(`${row.id} ${n}`, actionLabel(o.action), o.action.emphasis, rowDoes(row, o.action.press, o.action.kind, agent), o.hotkey ?? null),
    isOut: o.action.isOut,
    isOption: true,
    ...o.action.isPrimary ? { unmarkedLabel: o.action.label } : {}
  }));
  return [
    ...answers,
    ...sessionButtons(row.id, sessionKey),
    ...[...keys, ...more].map((k, n) => {
      const id = `${row.id} ${options.length + n}`;
      if (k.slot === "allOptions")
        return button(id, k.label, k.emphasis, { is: "view", change: { showOptions: row.id } });
      if (k.slot === "retry")
        return button(id, k.label, k.emphasis, rowDoes(row, k.press, k.kind, agent));
      const { action } = k;
      const does = rowDoes(row, action.press, action.kind, agent);
      return {
        ...button(id, actionLabel(action), action.emphasis, does, k.hotkey ?? null),
        isOut: action.isOut,
        ...action.isFollowUp ? { isFollowUp: true } : {}
      };
    })
  ];
}
function fieldOf(rowId, isDiscard, send = ROW_COPY.send) {
  const leave = isDiscard ? ROW_COPY.discard : ROW_COPY.cancel;
  return {
    rowId,
    buttons: inFieldOrder({
      submit: button(`${rowId} send`, send, FIELD_EMPHASIS.submit, { is: "send", rowId }),
      leave: button(`${rowId} leave`, leave, FIELD_EMPHASIS.leave, { is: "leave", rowId, isDiscard })
    })
  };
}
function rowBody(row, answers) {
  const holdsUp = row.holdsUpLine ? [[{ part: "holdsUp", text: row.holdsUpLine, tone: "muted" }]] : [];
  const branches = onTree([...holdsUp, ...answers]);
  const contextTree = answers.length > 0 ? { tree: "trunk" } : {};
  const lines = [
    ...branches.slice(0, holdsUp.length).flat(),
    { part: "context", text: row.contextLine ?? "", tone: "muted", ...contextTree },
    { part: "earlier", text: row.earlierLine ? earlierLineText(row.earlierLine) : "", tone: "muted", ...contextTree },
    { part: "detail", text: row.detail ?? "", ...spansOf(row.detail ?? ""), tone: null },
    { part: "file", text: row.fileName ? `${ROW_COPY.relevantFile}${row.fileName}` : "", tone: "muted" },
    ...branches.slice(holdsUp.length).flat()
  ];
  return lines.filter((l) => l.text || l.lead || l.optionId);
}
function rowAge(row, now) {
  const at = rowAgeAt(row.feedback, row.at);
  return at === null ? null : shortAgo(now - at);
}
function rowBlock2(row, ui, selected, screen) {
  const { state, feedback: f } = row;
  const isAllShown = ui.optionsShown.includes(row.id);
  const isCollapsed = screen.view.collapsed.includes(row.id);
  if (state.is === "settled") {
    const age = row.openAgeAt === null ? null : shortAgo(screen.now - row.openAgeAt);
    const settled = settledRowBlock(row, state, { id: row.id, undoId: `${row.id} undo`, age });
    const plan = rowKeyPlan(row, isAllShown, outsideOf(screen));
    const buttons = [...rowButtons(row, plan, screen.agent), ...settled.buttons];
    return { ...settled, ...isCollapsed && { isCollapsed }, buttons };
  }
  const text = rowFeedbackText(row, LOOK2);
  const isSelected = row.id === selected;
  const isOpen = isSelected && !isCollapsed;
  const isTyping = ui.typing === row.id;
  const plan = isOpen ? rowKeyPlan(row, isAllShown, outsideOf(screen)) : null;
  const buttons = plan ? rowButtons(row, plan, screen.agent) : [];
  const answers = plan?.options.map((o, n) => ({ buttonId: `${row.id} ${n}`, note: o.note })) ?? [];
  const warning = plan ? rowPlanWarning(plan, screen.isSendHeld, text) : null;
  return {
    kind: "row",
    id: row.id,
    depth: 0,
    mark: markOf(rowMark(row)),
    title: rowTitle(row, LOOK2),
    age: rowAge(row, screen.now),
    feedback: text && f ? { text, tone: feedbackTone(f), source: f } : null,
    settled: null,
    isDim: false,
    isSelectable: true,
    isSelected,
    ...isCollapsed && { isCollapsed },
    body: plan ? rowBody(row, answerBranches(answers)) : [],
    ...plan ? sideBySideOf(answers, plan.answerRow) : {},
    buttons: isTyping ? buttons.filter((b) => b.isOption) : buttons,
    field: isOpen && isTyping ? fieldOf(row.id, fieldExit(row) === "discard") : null,
    ...warning && { warning }
  };
}
function groupBlocks(g, ui, selected, screen) {
  const runRows = screen.under?.groups[g.kind] ?? [];
  return [
    groupHeading(g, waitingCount(g.rows) + openCount(runRows)),
    ...g.rows.map((r) => rowBlock2(r, ui, selected, screen)),
    ...runRows
  ];
}
var readingNote = (unread) => ({
  kind: "note",
  id: "reading sessions",
  text: readingSessionsText(unread),
  tone: "muted",
  isHead: false,
  isAtEdge: false,
  isStrong: false,
  depth: 0
});
function groupsOf(view, tab, shownSince) {
  if (tab === "needsYou")
    return ASK_GROUPS.map((g) => ({ ...g, rows: view.needsYou[g.list].filter((r) => isDrawnInPlace(r, shownSince)) }));
  return FIND_GROUPS.map((g) => ({
    ...g,
    rows: view.findings.rows.filter((r) => r.finding?.kind === g.kind && isDrawnInPlace(r, shownSince))
  }));
}
var waitsOf = (groups, collapsed) => groups.flatMap((g) => g.rows).map((r) => ({ id: r.id, isWaiting: isWaitingRow(r), isCollapsed: collapsed.includes(r.id) }));
function rowWaits(screen, tab) {
  const { view, shownSince } = screen;
  if (tab === "prs")
    return prRowWaits(openPrViews(view.prs.drawn), view.lastActions, view.collapsed);
  return tab === "overview" ? [] : waitsOf(groupsOf(view, tab, shownSince), view.collapsed);
}
function rowTabBlocks(screen, ui, tab) {
  const groups = groupsOf(screen.view, tab, screen.shownSince);
  const { under } = screen;
  const top = tab === "needsYou" ? [...stopBlocks(screen.stop, screen.now), ...under?.top ?? []] : [];
  const shown = shownGroups(groups, (g) => g.rows.length + (under?.groups[g.kind] ?? []).length);
  const unreadSessions = under?.unreadSessions ?? 0;
  const empty = emptyTab(screen.view, {
    tab,
    agent: screen.agent,
    drawn: shown.length,
    hasBlocker: top.length > 0 || under?.isMissingSome === true,
    unreadSessions
  });
  if (empty)
    return [emptyBlock(tab, empty)];
  const mayGetGroup = unreadSessions > 0 && shown.length < groups.length;
  return [
    ...top,
    ...shown.flatMap((g, n) => [
      ...n > 0 ? [{ kind: "rule", id: `rule ${g.kind}`, text: null }] : [],
      ...groupBlocks(g, ui, ui.selected, screen)
    ]),
    ...mayGetGroup ? [readingNote(unreadSessions)] : []
  ];
}
function tabCells(view, under, tab) {
  const ownRefs = view?.prs.drawn.map((d) => d.pr.ref) ?? [];
  const counts = {
    needsYou: (view?.needsYou.count ?? 0) + (under?.counts.needsYou ?? 0),
    findings: (view?.findings.count ?? 0) + (under?.counts.findings ?? 0),
    prs: (view?.prs.count ?? 0) + runPrs(under, ownRefs).filter((pr) => pr.needsYou).length
  };
  return shownTabs().map((t) => ({
    id: t.id,
    label: t.label,
    symbol: t.symbol,
    badge: tabBadge(t.id, counts),
    isSelected: t.id === tab
  }));
}
function chrome(screen, tab) {
  const error = footerError(tab, screen.view.status, screen.view.statusPage);
  const host = screen.hooksTrust ? [bannerOf("hooks-trust", HOOKS_TRUST_TEXT[screen.hooksTrust])] : [];
  return { banners: tabBarBanners(screen.signIn, host, error, screen.pressNote) };
}
function tabBlocks(screen, ui) {
  return [...pressReadingBlocks(screen.pressReading), ...screen.under?.notices ?? [], ...tabListBlocks(screen, ui)];
}
function tabListBlocks(screen, ui) {
  if (ui.tab === "overview") {
    const goalField = ui.typing === GOAL_KEYS_ID ? fieldOf(GOAL_KEYS_ID, false, goalSubmitLabel(screen.view.statusPage)) : null;
    const { under } = screen;
    const view = under === null ? screen.view : coordinatorStatus(screen.view, screen.helpers, under);
    const own = statusBlocks(view, {
      isUnfolded: (id) => ui.statusUnfolded.includes(id),
      isCollapsed: (id) => screen.view.collapsed.includes(id),
      goalField,
      hasMoreUnder: (under?.sessions.length ?? 0) > 0
    });
    return under === null ? own : withRunSessions(own, view, screen.helpers, under);
  }
  if (ui.tab === "prs")
    return prTabBlocks(screen, ui);
  return rowTabBlocks(screen, ui, ui.tab);
}

// ../core/remote/unreadable.ts
function unreadableOf(read) {
  switch (read?.is) {
    case "too-large":
      return { cause: "too-large", why: "over the size Herdr reads" };
    case "newer":
      return { cause: "newer", why: `format ${read.format}` };
    case "refused":
      return { cause: "damaged", why: read.reason };
    case "torn":
      return { cause: "damaged", why: "not valid JSON" };
    case "read-failed":
      return { cause: "read-failed", why: read.reason };
    case "unsupported":
      return { cause: "unsupported", why: "a Windows machine" };
    default:
      return null;
  }
}

// src/screen.ts
var showsMetGoal = (screen, ui) => screen?.is === "inbox" && ui.tab === "overview" && !ui.isHelpShown && screen.view.statusPage.goal?.isMet === true;
var CODEX_ON_SHARED_DAEMON = "This Codex runs on a background server that all your Codex sessions share, so the inbox can't tell which terminal it's in. For now, start Codex with codex --no-daemon to see its inbox here.";
var UNREACHABLE_HINT = "Herdr gets no answer from the machine this agent runs on. The panel keeps trying.";
var unreachableBanner = (u) => ({
  kind: "update-failed",
  tone: "warning",
  lead: `Can't reach ${u.machine}.`,
  body: "This is what its agent last published. The panel keeps trying."
});
var message = (title, hint, isError = false) => ({
  is: "message",
  message: { title, hint, isError }
});
function noInboxHint(followed) {
  if (followed.isCodexOnSharedDaemon)
    return CODEX_ON_SHARED_DAEMON;
  if (followed.program)
    return `${followed.program} runs here without the inbox.`;
  return "Start an agent with the inbox here to see its questions and findings.";
}
function unreadableMessage(cause, agent) {
  const openThere = opensOwnInbox(agent) ? `In the agent's terminal, type "${OPEN_HERE_COMMAND}" to open it there.` : "To see what the agent needs, read its terminal.";
  switch (cause) {
    case "too-large":
      return message("This inbox is too large to show here", `${HERDR_SIZE_TEXT}. ${openThere}`, true);
    case "newer":
      return message("This panel is out of date", `The agent runs a newer inbox. ${UPDATE_PANEL_TEXT}`, true);
    case "damaged":
      return message("This inbox's file is damaged", "Send the agent a message, and it writes a new file after it replies.", true);
    case "read-failed":
      return message("Herdr couldn't read this inbox", `The panel keeps trying. ${openThere}`, true);
    case "unsupported":
      return message("Can't read this inbox from here", `${WINDOWS_TEXT} ${openThere}`);
  }
}
function messageOf(followed, read, unreachable) {
  if (followed.is === "no-terminal")
    return message("No terminal in this tab", "Open an agent with the inbox in this tab to see it here.");
  if (followed.is === "no-inbox" && followed.isCodexOnSharedDaemon === null)
    return message(READING_TEXT, null);
  if (followed.is === "no-inbox")
    return message("No inbox in this terminal", noInboxHint(followed));
  if (followed.is === "gone")
    return message("This session closed", "Herdr no longer lists it.");
  if (followed.is === "ended")
    return message("The session ended", "This terminal is back at its shell.");
  if (unreachable !== null && read?.is !== "read")
    return message(`Can't reach ${unreachable.machine}`, UNREACHABLE_HINT, true);
  if (read === null)
    return message(READING_TEXT, null);
  if (read.is === "missing")
    return message("Waiting for the inbox", "The agent publishes its inbox here after its next reply.");
  const cause = unreadableOf(read)?.cause ?? null;
  if (cause !== null)
    return unreadableMessage(cause, followed.agent);
  return null;
}
var readView = (...[read, ...rest]) => drawableReadView(read, undrawableReadView(read, ...rest));
var undrawableReadView = (read, now, holds, notes, machine) => undrawableView(read.session, now, SETTLED_MS, holds, notes, false, {
  ...NO_SYNC_INPUTS,
  isReadFailed: read.isReadFailed,
  isFetchingPrs: read.isFetchingPrs,
  turnReadFailedAt: read.turnReadFailedAt
}, machine === null ? null : { name: machine, projectFolder: read.projectFolder, recordsLookCopies: read.recordsLookCopies }, read.published);
var drawableReadView = (read, undrawable) => withDialogRow(drawableView(undrawable), read.openDialog, read.envelope.agent);
var helpVersionOf = (read) => read?.envelope.version ? helpVersionText(read.envelope.version, read.envelope.isNextBuild === true) : null;
function screenOf(followed, read, ui, o) {
  const unreachable = o.unreachable ?? null;
  const shown = messageOf(followed, read, unreachable);
  const raw = o.view;
  if (shown !== null || read?.is !== "read" || raw === null)
    return shown ?? message(READING_TEXT, null);
  const view = o.collapsed ? { ...raw, collapsed: o.collapsed(raw) } : raw;
  const under = o.under ?? null;
  const screen = {
    view,
    agent: read.envelope.agent,
    now: o.now,
    shownSince: o.shownSince ?? o.now,
    isGhMissing: read.session.prViews.isGhMissing === true,
    isFetchingPrs: read.isFetchingPrs,
    isSendHeld: read.isSendHeld,
    stop: stopScreenOf(read),
    signIn: signInBanner(read.session.stop, read.signInHost),
    hooksTrust: isHooksTrust(read.envelope.hooksTrust) ? read.envelope.hooksTrust : null,
    pressNote: o.pressNote ?? null,
    pressReading: pressReadingOf(read, o.queue.copies),
    helpers: read.session.ledger.overview?.children ?? [],
    under
  };
  const parts = chrome(screen, ui.tab);
  return {
    is: "inbox",
    view,
    tabs: tabCells(view, under, ui.tab),
    ...parts,
    banners: unreachable === null ? parts.banners : [unreachableBanner(unreachable), ...parts.banners],
    trimmedNote: read.isTrimmed ? TRIMMED_NOTE : null,
    blocks: drawOuts(tabBlocks(screen, ui), o.queue.outs, o.queue.lines),
    waits: rowWaits(screen, ui.tab)
  };
}

// ../core/view/tones.ts
var DARK_ORANGE = "#ffae42";
var DARK_TONES = {
  needsYou: DARK_ORANGE,
  issue: "#ff6b80",
  findings: "#cab0ff",
  tasks: "#b48cff",
  prs: "#8cc8c0",
  done: "#82c1ff",
  success: "#7ecd8f",
  opportunity: "#7ecd8f",
  working: "#ffffff",
  error: "#ffa3b0",
  errorMark: "#ff6b80",
  key: "#b1b9f9"
};
var LIGHT_ORANGE = "#844100";
var LIGHT_TONES = {
  needsYou: LIGHT_ORANGE,
  issue: "#a5293d",
  findings: "#7b00e8",
  tasks: "#6a14d9",
  prs: "#006363",
  done: "#0a54a0",
  success: "#25652f",
  opportunity: "#25652f",
  working: "#1a1a1a",
  error: "#a5293d",
  errorMark: "#a5293d",
  key: "#243bf5"
};
var THEME_BACKGROUND = { dark: "#1e1e1e", light: "#ffffff" };
var THEME_TEXT = { dark: "#ececec", light: "#1b1b1b" };
var MUTED_TEXT = { dark: "#bdbdbd", light: "#595959" };
function contrastRatio(a, b) {
  const luminance = (hex) => {
    const [r = 0, g = 0, bl = 0] = [0, 1, 2].map((i) => {
      const c = Number.parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [lighter = 0, darker = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (lighter + 0.05) / (darker + 0.05);
}
var FAINT_TEXT_CONTRAST = 3;
function faintAtContrast(muted, under, minContrast) {
  if (contrastRatio(muted, under) <= minContrast)
    return muted;
  let [weaker, stronger] = [0, 1];
  for (let step = 0;step < 16; step++) {
    const share = (weaker + stronger) / 2;
    if (contrastRatio(fadedOver(muted, under, share), under) >= minContrast)
      stronger = share;
    else
      weaker = share;
  }
  return fadedOver(muted, under, stronger);
}
function faintOver(muted, under) {
  return faintAtContrast(muted, under, FAINT_TEXT_CONTRAST);
}
function fadedOver(hex, under, share) {
  const channel = (c, i) => Number.parseInt(c.slice(1 + 2 * i, 3 + 2 * i), 16);
  const mixed = [0, 1, 2].map((i) => Math.round(channel(hex, i) * share + channel(under, i) * (1 - share)));
  return `#${mixed.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}
var SUPPORTING_TEXT_SHARE = 0.45;
var supportingOver = (muted, text) => fadedOver(text, muted, SUPPORTING_TEXT_SHARE);
var PRESSED_STEPS = 2;
var FILLED_HOVER_STEP = 0.18;
function pressedOf(hover) {
  const deeper = (alpha) => Math.min(1, alpha * PRESSED_STEPS);
  const rgba = /^rgba\((.+),\s*([\d.]+)\)$/.exec(hover);
  if (rgba)
    return `rgba(${rgba[1]}, ${Number(deeper(Number(rgba[2])).toFixed(3))})`;
  if (!/^#[0-9a-f]{8}$/i.test(hover))
    return hover;
  const alpha = deeper(Number.parseInt(hover.slice(7), 16) / 255);
  return `${hover.slice(0, 7)}${Math.round(alpha * 255).toString(16).padStart(2, "0")}`;
}
var SUPPORTING_TEXT = {
  dark: supportingOver(MUTED_TEXT.dark, THEME_TEXT.dark),
  light: supportingOver(MUTED_TEXT.light, THEME_TEXT.light)
};
var FAINT_TEXT = {
  dark: faintOver(MUTED_TEXT.dark, THEME_BACKGROUND.dark),
  light: faintOver(MUTED_TEXT.light, THEME_BACKGROUND.light)
};

// ../core/view/row-parts.ts
var SUPPORTING_PARTS = ["holdsUp", "context", "detail", "note", "reason"];
var isSupportingPart = (part) => SUPPORTING_PARTS.includes(part);
var GROUP_STEPS = { inside: INSIDE_GAP_PT, list: LIST_GAP_PT };
var BETWEEN_STEPS = { child: CHILD_GAP_PT, control: CONTROL_GAP_PT, item: ITEM_GAP_PT };
var STEP_PT = { ...GROUP_STEPS, ...BETWEEN_STEPS };
var TITLE_PARTS = ["title", "titleStatus"];
var gap = (step, rows = 0) => ({ step, rows });
var UNDER_TITLE = gap("inside");
var UNDER_TEXT = gap("control", 1);
var GAP_ABOVE = {
  titleStatus: () => UNDER_TITLE,
  holdsUp: () => UNDER_TITLE,
  context: (above) => TITLE_PARTS.includes(above) ? UNDER_TITLE : gap("child"),
  earlier: (above) => TITLE_PARTS.includes(above) ? UNDER_TITLE : gap("child"),
  detail: () => gap("list"),
  prText: () => UNDER_TITLE,
  from: (above) => TITLE_PARTS.includes(above) ? UNDER_TITLE : gap("child"),
  file: (above) => above === "detail" ? gap("list") : UNDER_TITLE,
  answer: (above) => TITLE_PARTS.includes(above) ? gap("control") : above === "answer" || above === "note" ? gap("item") : gap("child"),
  note: () => gap("list"),
  answers: (above) => TITLE_PARTS.includes(above) ? gap("control") : gap("child"),
  reason: () => gap("list"),
  status: () => UNDER_TEXT,
  buttons: (above) => above === "status" ? gap("list") : UNDER_TEXT,
  field: (above) => above === "status" ? gap("list") : UNDER_TEXT,
  result: () => gap("list"),
  copy: () => gap("control")
};
function partGap(above, below) {
  return GAP_ABOVE[below](above);
}
function partPt(above, below) {
  return STEP_PT[partGap(above, below).step];
}
var COLLAPSED_TITLE_LINES = 2;

// src/paint-theme.ts
var TONE_COLORS = {
  issue: "ansi1",
  notice: "ansi4",
  warning: "ansi3",
  findings: "ansi5",
  prs: "ansi6",
  done: "done",
  success: "ansi2",
  opportunity: "ansi2",
  working: "foreground",
  error: "ansi1",
  muted: "muted"
};
var isLightTheme = (t) => {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(t.background.slice(at, at + 2), 16));
  return (r * 299 + g * 587 + b * 114) / 1000 > 128;
};
var colorOf = (t, tone) => tone === "tasks" || tone === "needsYou" ? (isLightTheme(t) ? LIGHT_TONES : DARK_TONES)[tone] : t[tone === null ? "foreground" : TONE_COLORS[tone]];
function faintOf(t, under = t.background) {
  const page = flatten(under, t.background);
  const muted = flatten(t.muted, page);
  const key = `${muted} ${page}`;
  const known = faintKnown.get(key);
  if (known !== undefined)
    return known;
  if (faintKnown.size >= FAINT_KNOWN_MAX)
    faintKnown.clear();
  const faint = faintOver(muted, page);
  faintKnown.set(key, faint);
  return faint;
}
var faintKnown = new Map;
var FAINT_KNOWN_MAX = 32;
function supportingOf(t, under = t.background) {
  const page = flatten(under, t.background);
  return supportingOver(flatten(t.muted, page), flatten(t.foreground, page));
}
var bodyTextColor = (t, l, under) => l.part && isSupportingPart(l.part) ? supportingOf(t, under) : colorOf(t, l.tone);
var tint = (c, share) => `${c.slice(0, 7)}${Math.round(share * 255).toString(16).padStart(2, "0")}`;
var TIME_LEFT_DARK_SHARE = 0.12;
var TIME_LEFT_LIGHT_SHARE = 0.2;
var timeLeftFillOf = (t) => tint(t.foreground, isLightTheme(t) ? TIME_LEFT_LIGHT_SHARE : TIME_LEFT_DARK_SHARE);
var pressedFillOf = (t) => pressedOf(t.hover);
var pressedOverOf = (t, fill) => flatten(pressedFillOf(t), flatten(fill, t.background));
var filledHoverOf = (t) => mixInto(t.solid, t.background, 1 - FILLED_HOVER_STEP);
var filledPressedOf = (t) => mixInto(t.solid, t.background, 1 - FILLED_HOVER_STEP * PRESSED_STEPS);
function flatten(c, under) {
  const alpha = c.length > 7 ? parseInt(c.slice(7, 9), 16) / 255 : 1;
  return alpha === 1 ? c.slice(0, 7) : mixInto(c.slice(0, 7), under, alpha);
}
function mixInto(c, under, share) {
  const name = `${c} ${under} ${share}`;
  const mixed = MIXED.get(name) ?? mix(c, under, share);
  MIXED.set(name, mixed);
  return mixed;
}
var MIXED = new Map;
function mix(c, under, share) {
  const channel = (at) => Math.round(parseInt(c.slice(at, at + 2), 16) * share + parseInt(under.slice(at, at + 2), 16) * (1 - share));
  return `#${[1, 3, 5].map((at) => channel(at).toString(16).padStart(2, "0")).join("")}`;
}
var TEXT = 13;
var LINE_HEIGHT = LINE_PT;
var LINE = `${LINE_HEIGHT}px`;
var HEAD_TEXT = 15;
var HEAD_LINE = "24px";
var INSIDE_GAP = INSIDE_GAP_PT;
var LIST_GAP = LIST_GAP_PT;
var CHILD_GAP = CHILD_GAP_PT;
var ITEM_GAP = ITEM_GAP_PT;
var HEAD_GAP = HEAD_GAP_PT;
var LIST_MARGIN = LIST_MARGIN_PT;
var CONTROL_GAP = CONTROL_GAP_PT;
var BANNER_GAP = BANNER_GAP_PT;
var SECTION_GAP = SECTION_GAP_PT;
var EDGE = EDGE_PT;
var SMALL_GAP = SPACE_UNIT;
var LINK_PAD = SMALL_GAP;
var INSET = 3 * SPACE_UNIT;
var BUTTON_PAD_X = BUTTON_PAD_X_PT;
var BUTTON_LABEL_X = BUTTON_BORDER_PT + BUTTON_PAD_X;
var TEXT_PILL_PAD_X = TEXT_PILL_PAD_X_PT;
var FILL_INSET = FILL_INSET_PT;
var CARD_EDGE = FILL_INSET_PT + CARD_PAD_X_PT;
var FILL_RADIUS = FILL_RADIUS_PT;
var END_SPACE = 2 * EDGE;
var MARK_W = MARK_PT;
var TEXT_X = EDGE + MARK_W;
var statusNesting = (paneWidth, isGoalMet = false) => pointNesting(paneWidth, STATUS_INDENT_PT, isGoalMet);
var nestedButtonsX = (step) => MARK_W - actionsOutdent(step, STATUS_INDENT_PT);
var NARROW_PANE = 280;
var BUTTON_H = 7 * SPACE_UNIT;
var BUTTON_PAD_Y = (BUTTON_H - LINE_HEIGHT) / 2 - BUTTON_BORDER_PT;
var BOX_RADIUS = 10;
var HELP_INDENT = MARK_W;
var HELP_KEY_W = 32;
var HELP_COLUMN = HELP_KEY_W + CONTROL_GAP;
var helpWordKey = (id) => `help word ${id}`;
var HELP_ICON = 14;
var HELP_ICON_TEXT = 10;
var SEP = " · ";
var scopedId = (id, p) => p.idScope === "" ? id : `${p.idScope} ${id}`;
var paneFit = (reported, zoom, isGoalMet, edge = EDGE) => {
  const width = reported.paneWidth / zoom;
  const nesting = statusNesting(width, isGoalMet);
  return {
    isNarrow: width < NARROW_PANE,
    listRoom: reported.listHeight === null ? null : Math.max(0, reported.listHeight / zoom - EDGE - END_SPACE),
    rowTextRoom: Math.max(0, width - MARK_W - 2 * edge),
    edge,
    step: nesting.step,
    statusInset: nesting.inset,
    tabRowRoom: Math.max(0, width - 2 * FILL_INSET)
  };
};
var onSize = (view, key, read) => (size, cx) => {
  const value = read(size);
  if (value === view[key])
    return;
  view[key] = value;
  cx.notify();
};

// ../core/view/shown-press.ts
var NO_COMPARE = { comparePage: "", compareInBackground: false };
var isShownAtPress = (press, kind) => {
  if (isPrPress(press) || press.id === GOAL_KEYS_ID || press.action === "resume")
    return false;
  return kind === "mark" || kind === "handoff" || press.action === "type" || press.action === "undo";
};
function withPressesShown(s, shown, host) {
  return shown.reduce((acc, { press, at }) => {
    const ctx = { ...NO_COMPARE, ...host, now: at, turnsStarted: acc.presence.turnsStarted };
    const r = applyPress(acc.ledger, acc.lastActions[press.id], press, { ...ctx, sessionPrs: sessionPrs(acc) });
    if ("stale" in r)
      return acc;
    const lasts = r.last ? { [press.id]: r.last } : {};
    return { ...acc, ledger: r.ledger, lastActions: withLasts(acc.lastActions, lasts, r.dropLast ? [press.id] : []) };
  }, s);
}

// src/shown-press.ts
var withReadShown = (read, shown) => shown.length === 0 ? read : {
  ...read,
  session: withPressesShown(read.session, shown, { holdMs: SETTLED_MS }),
  published: withPressesShown(read.published, shown, { holdMs: SETTLED_MS })
};

// src/fetched.ts
var LONGEST_WAIT_MS = 1000;
function screenAt(look, read, ui, sessionView, now) {
  const view = sessionView && withUnshownReplies(sessionView, ui.pressesOut);
  const collapsed = (v) => collapsedOf(ui, v);
  const presses = {
    now,
    view,
    shownSince: ui.shownSince,
    collapsed,
    queue: look.page.queue,
    pressNote: noticeOf(ui, now),
    unreachable: look.page.unreachable,
    under: look.under
  };
  const lookUi = lookUiOf(ui, view && { ...view, collapsed: collapsed(view) });
  const isCursorElsewhere = look.under != null && look.under.selectedKey !== null;
  const shownUi = isCursorElsewhere ? { ...lookUi, selected: null } : lookUi;
  return screenOf(look.followed, read, shownUi, presses);
}
function fittedScreen(look, ui, view, now, zoom) {
  const fit = paneFit(look, zoom, showsMetGoal(view && { is: "inbox", view }, ui));
  return { fit, screen: screenAt(look, look.page.read, ui, view, now) };
}
var NONE_FETCHED = new Set;
function notedRead({ followed, page }, read, ui, now, since = now) {
  const { unreachable, machine, queue } = page;
  const { outs, lines, copies, shown } = queue;
  const look = { followed, page: { queue: { outs, lines, copies, shown }, unreachable, machine } };
  return { look, read, ui, now, since, compared: { views: new Map, texts: new Map } };
}
function comparedView(read, { look, ui, now }) {
  const { queue, machine } = look.page;
  const { undrawable } = undrawableReadView(withReadShown(read, queue.shown), now, holdsOf(ui, now), notesOf(ui), machine);
  return withDialogRow(undrawable, read.openDialog, read.envelope.agent);
}
function blockTexts(read, view, { look, ui, now }) {
  const screen = screenAt(look, read, ui, view, now);
  const blocks = screen.is === "inbox" ? screen.blocks : [];
  return new Map(blocks.map((b) => [b.id, JSON.stringify(b)]));
}
var isLate = ({ since }, now) => now - since > LONGEST_WAIT_MS;
function comparePart(from, noted) {
  if (from === null || noted.read === null || from === noted.read)
    return false;
  const { views, texts } = noted.compared;
  const read = [from, noted.read].find((r) => !texts.has(r));
  if (read === undefined)
    return false;
  const view = views.get(read);
  if (view === undefined)
    views.set(read, comparedView(read, noted));
  else
    texts.set(read, blockTexts(read, view, noted));
  return true;
}
function* fetchedIds(from, noted, now = noted.now) {
  while (!isLate(noted, now) && comparePart(from, noted))
    yield;
  const { texts } = noted.compared;
  const before = from && texts.get(from);
  const after = noted.read && texts.get(noted.read);
  if (!before || !after)
    return NONE_FETCHED;
  return new Set([...after].flatMap(([id, text]) => before.get(id) === text ? [] : [id]));
}

class FetchedReads {
  drawn = { read: null, at: 0, before: null };
  noted = null;
  note(look, read, ui, now) {
    this.noted = notedRead(look, read, ui, now, this.noted?.since);
  }
  preparePart(now) {
    const { drawn, noted } = this;
    return noted !== null && !isLate(noted, now) && comparePart(drawn.read, noted);
  }
  *drew(read, isAnswer, now) {
    const { drawn, noted } = this;
    const before = drawn.at === now ? drawn.before : drawn.read;
    this.drawn = { read, at: now, before };
    this.noted = null;
    return isAnswer || noted === null ? NONE_FETCHED : yield* fetchedIds(before, noted, now);
  }
}

// ../core/view/easing.ts
function bezier(ax, ay, bx, by, x) {
  if (x <= 0)
    return 0;
  if (x >= 1)
    return 1;
  const at = (t, a, b) => 3 * (1 - t) * (1 - t) * t * a + 3 * (1 - t) * t * t * b + t ** 3;
  let lo = 0;
  let hi = 1;
  for (let i = 0;i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (at(mid, ax, bx) < x)
      lo = mid;
    else
      hi = mid;
  }
  return at((lo + hi) / 2, ay, by);
}
var easeOut = (x) => bezier(0, 0, 0.58, 1, x);
var eased = (x, isEasedIn = false) => isEasedIn ? bezier(0.42, 0, 1, 1, x) : easeOut(x);

// ../core/view/turn-back-cut.ts
var TURN_BACK_FADE = "turn-back";

// ../core/view/row-fade.ts
var FADE_MS = 200;
var LEAVE_FADE_MS = 120;
var ENTER_FADE_MS = 150;
var SLIDE_PX = 8;
var enterDelays = new Map;
var ENTER_DELAYS_KEPT = 2000;
function enterDelayMs(height, from = { x: 0, v: 0 }, slackPx = SLIDE_PX / 2) {
  const key = `${height} ${from.x} ${from.v} ${slackPx}`;
  const known = enterDelays.get(key);
  if (known !== undefined)
    return known;
  const at = springFrames(from, height).findLastIndex((x) => height - x > slackPx) + 1;
  const delay = Math.min(at * FRAME_MS, HEIGHT_SETTLE_MS - ENTER_FADE_MS);
  if (enterDelays.size >= ENTER_DELAYS_KEPT)
    enterDelays.clear();
  enterDelays.set(key, delay);
  return delay;
}
var CUT_OPACITY = 0.2;
var FAINT_OPACITY = CUT_OPACITY / 2;
var FAINT_FADE_MS = ENTER_FADE_MS * FAINT_OPACITY;
function leaveFaintMs(shown) {
  if (shown <= FAINT_OPACITY)
    return 0;
  const done = 1 - FAINT_OPACITY / shown;
  let lo = 0;
  let hi = 1;
  for (let i = 0;i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (easeOut(mid) < done)
      lo = mid;
    else
      hi = mid;
  }
  return Math.ceil(hi * LEAVE_FADE_MS);
}
var LEAVE_FAINT_MS = leaveFaintMs(1);
var spaceRestMs = (height, from) => (springFrames(from, height).length - 1) * FRAME_MS;
function turnBackFades(height, from, opacity) {
  if (enterDelayMs(height, from) === 0)
    return [{ to: 1, ms: ENTER_FADE_MS }];
  const ms = Math.max(ENTER_FADE_MS, spaceRestMs(height, from));
  return [opacity < CUT_OPACITY ? { to: 1, ms, isEasedIn: true, name: TURN_BACK_FADE } : { to: 1, ms }];
}
function faintWhileGrowingFades(height, from, slackPx = SLIDE_PX / 2) {
  const dimMs = enterDelayMs(height, from, slackPx);
  const full = { to: 1, ms: ENTER_FADE_MS };
  const faintMs = Math.min(dimMs, FAINT_FADE_MS);
  const holdMs = dimMs - faintMs;
  const hold = holdMs > 0 ? [{ to: FAINT_OPACITY, ms: holdMs }] : [];
  return dimMs > 0 ? [{ to: FAINT_OPACITY, ms: faintMs }, ...hold, full] : [full];
}
function faintCloseFades(opacity) {
  const out = { to: 0, ms: LEAVE_FADE_MS };
  return opacity > FAINT_OPACITY ? [{ to: FAINT_OPACITY, ms: 0 }, out] : [out];
}
var titleSwapMs = spaceRestMs;
function titleFades(isOpening) {
  const ms = isOpening ? ENTER_FADE_MS : LEAVE_FADE_MS;
  return { taken: { delayMs: 0, ms }, left: { delayMs: ms / 2, ms: ms / 2 } };
}
var slideOffset = (opacity, slidePx = SLIDE_PX) => -slidePx * (1 - Math.min(1, Math.max(0, opacity)));

// ../core/view/row-motion.ts
var drawsPanel = (track) => track.hasOpenForm && track.state !== "settling";
var swapsForm = (track) => track.state === "settling" || track.leavesSettled === true;
var ROW_FADE_MS = {
  entering: ENTER_FADE_MS,
  opening: ENTER_FADE_MS,
  closing: LEAVE_FADE_MS,
  settling: FADE_MS,
  leaving: LEAVE_FADE_MS,
  closed: 0,
  open: 0,
  settled: 0,
  undoing: 0
};
var ROW_STATE_MS = Object.fromEntries(Object.entries(ROW_FADE_MS).map(([state, fadeMs]) => {
  const springStarts = state === "leaving" || state === "closing" ? LEAVE_FADE_MS : 0;
  return [state, fadeMs > 0 ? Math.max(fadeMs, springStarts + HEIGHT_SETTLE_MS) : 0];
}));
function isMoving(state) {
  return ROW_STATE_MS[state] > 0;
}
var moveMs = (track) => ROW_STATE_MS[track.state] + (isMoving(track.state) && swapsForm(track) ? LEAVE_FADE_MS : 0);
function stepRow(track, target, now, isNew = false, isReduced = false) {
  const form = target === "undoing" ? "settled" : target;
  if (!track) {
    if (isNew && !isReduced && form !== "gone")
      return entering(form, now);
    return rest(undefined, form, target, now);
  }
  const next = formOf(track) === form ? track : moveToward(track, form, now);
  if (isMoving(next.state) && !isReduced && now - next.since < moveMs(next))
    return next;
  return rest(next, form, target, now);
}
function entering(form, now) {
  const track = { state: "entering", since: now, hasOpenForm: form === "open" };
  return form === "settled" ? { ...track, entersSettled: true } : track;
}
function formOf({ state, hasOpenForm, entersSettled }) {
  switch (state) {
    case "entering":
      return entersSettled ? "settled" : hasOpenForm ? "open" : "closed";
    case "opening":
    case "open":
      return "open";
    case "closing":
    case "closed":
      return "closed";
    case "settling":
    case "settled":
    case "undoing":
      return "settled";
    case "leaving":
      return "gone";
  }
}
var isSettledFormFading = (track, now) => track.leavesSettled === true && now - track.since < LEAVE_FAINT_MS;
function moveToward(track, form, now) {
  const leaves = formOf(track) === "settled" ? { leavesSettled: true } : {};
  switch (form) {
    case "open":
      if (isSettledFormFading(track, now))
        return { ...track, state: "opening", hasOpenForm: true };
      return { state: "opening", since: now, hasOpenForm: true, ...leaves };
    case "closed":
      if (isSettledFormFading(track, now))
        return { ...track, state: "closing" };
      return track.state === "leaving" ? entering("closed", now) : { state: "closing", since: now, hasOpenForm: track.hasOpenForm, ...leaves };
    case "settled":
      return { state: "settling", since: now, hasOpenForm: track.hasOpenForm };
    case "gone":
      return { state: "leaving", since: now, hasOpenForm: track.hasOpenForm };
  }
}
function withLeaving(listed, last, idOf, isLeaving) {
  const listedIds = new Set(listed.map(idOf));
  const leavingAtTop = [];
  const leavingUnder = new Map;
  let leavingHere = leavingAtTop;
  for (const row of last) {
    const id = idOf(row);
    if (listedIds.has(id)) {
      leavingHere = [];
      leavingUnder.set(id, leavingHere);
    } else if (isLeaving(row))
      leavingHere.push(row);
  }
  return [...leavingAtTop, ...listed.flatMap((row) => [row, ...leavingUnder.get(idOf(row)) ?? []])];
}
function rest(track, form, target, now) {
  if (form === "gone")
    return null;
  const state = target === "undoing" ? "undoing" : form;
  return track?.state === state ? track : { state, since: now, hasOpenForm: state === "open" };
}

// ../core/view/leave-hold.ts
function leaveWaitMs(tracks, now, frameDelayMs = 0) {
  let wait = 0;
  for (const t of tracks) {
    if (t.state === "leaving")
      wait = Math.max(wait, t.since + frameDelayMs + LEAVE_FADE_MS - now);
  }
  return wait;
}

// src/block-glide.ts
var NEXT_FRAME_MS = 16;
var HOLD_MS = NEXT_FRAME_MS + LEAVE_FADE_MS;
var restAt = (now, fadeMs) => now + Math.max(fadeMs, HEIGHT_SETTLE_MS) + NEXT_FRAME_MS;
function glideOf(track, isStart, last, now, holdsUntil, isPressed, isReplaced, height) {
  const { state } = track;
  const isLive = last !== null && now < last.endsAt;
  if (state === "leaving") {
    if (!isStart && last !== null) {
      const box = last.shutAt !== null && now >= last.shutAt ? "shut" : last.box;
      return { ...last, box, isShown: false };
    }
    const isTurned = isShownAtOnce(last, now, height);
    const fadeMs = isReplaced || isTurned ? 0 : LEAVE_FADE_MS;
    const shutAt = now + (isLive ? 0 : NEXT_FRAME_MS) + fadeMs;
    const from = isTurned ? { box: "shut", isShown: false } : isLive || isReplaced ? { box: shutAt <= now ? "shut" : last?.box ?? "open", isShown: false } : { box: "open", isShown: true };
    const glide = {
      ...from,
      fadeMs,
      waitsForSpace: false,
      shutForMs: null,
      opensAt: null,
      shutAt,
      fadeStopsUntil: null
    };
    return { ...glide, endsAt: restAt(shutAt, 0) };
  }
  if (state === "entering") {
    if (!isStart && last !== null)
      return openedAt(last, now);
    if (isLive) {
      const isShutting = last.shutAt !== null && now > last.shutAt;
      const waitsForSpace = isShutting || last.box !== "open";
      const opensAt = waitsForSpace && !isPressed && holdsUntil > now ? holdsUntil : null;
      const startsAt = opensAt ?? now;
      const shutForMs = isShutting && last.shutAt !== null ? startsAt - last.shutAt : null;
      const isOpen = opensAt === null;
      const box = isOpen ? "open" : "shut";
      const glide = { box, isShown: isOpen, fadeMs: ENTER_FADE_MS, waitsForSpace, shutForMs };
      return { ...glide, opensAt, shutAt: null, endsAt: restAt(startsAt, ENTER_FADE_MS), fadeStopsUntil: null };
    }
    const opensAt = !isPressed && holdsUntil > now ? holdsUntil : now + NEXT_FRAME_MS;
    const glide = { box: "shut", isShown: isPressed, fadeMs: isPressed ? 0 : ENTER_FADE_MS };
    return {
      ...glide,
      waitsForSpace: !isPressed,
      shutForMs: null,
      opensAt,
      shutAt: null,
      endsAt: restAt(opensAt, glide.fadeMs),
      fadeStopsUntil: null
    };
  }
  if (!isLive || last.box !== "open" && last.opensAt === null)
    return null;
  const glide = openedAt(last, now);
  return isStart ? { ...glide, endsAt: Math.max(glide.endsAt, restAt(now, glide.fadeMs)) } : glide;
}
var isShownAtOnce = (g, now, height) => g !== null && g.box === "open" && g.shutAt === null && g.fadeMs === 0 && g.opensAt !== null && (height === undefined || now < g.opensAt + enterDelayMs(height));
function openedAt(g, now) {
  const isOpen = g.opensAt === null || now >= g.opensAt;
  return { ...g, box: isOpen ? "open" : "shut", isShown: isOpen || g.fadeMs === 0 };
}
function stopFade(g, until, now) {
  if (g === null)
    return null;
  if (until === null)
    return g.fadeStopsUntil === null ? g : { ...g, fadeStopsUntil: null };
  if (g.fadeStopsUntil === until || until <= now)
    return g;
  return { ...g, fadeStopsUntil: until, endsAt: Math.max(g.endsAt, restAt(until, g.fadeMs)) };
}
var shutTo = (height, ms) => ms === null ? { x: 0, v: 0 } : springStep({ x: height, v: 0 }, 0, ms, HEIGHT_SPRING);
function leaveHoldUntil(wasRows, isDrawn, startsLeave, isFieldPressed, now) {
  const holdingTracks = [];
  for (const [id, old] of wasRows) {
    if (old.track.state === "leaving" && !isDrawn.has(id) && old.glide !== null && old.glide.fadeMs > 0 && old.glide.box === "open") {
      holdingTracks.push(old.track);
    }
  }
  if (startsLeave && !isFieldPressed)
    holdingTracks.push({ state: "leaving", since: now, hasOpenForm: false });
  const wait = leaveWaitMs(holdingTracks, now, NEXT_FRAME_MS);
  return wait > 0 ? now + wait : 0;
}

// src/held-fades.ts
var shownAt = (h, now) => easedFrom(h.from, h.handed, h.since, now);

class HeldFades {
  held = new Map;
  joined = new Map;
  draw = 0;
  midwayAt = null;
  fade(name, opacity, ms, startsAt, now, isStopped = false, isEasedIn = false) {
    const was = this.held.get(name);
    if (isStopped) {
      const isWaiting = was?.waiting != null && now < was.waiting.at;
      const at = was === undefined ? opacity : shownAt(was, now);
      const held = was !== undefined && (was.isStopped || isWaiting) ? was : { handed: { opacity: at, ms: 0 }, waiting: null, since: now, from: at };
      this.held.set(name, { ...held, drawnIn: this.draw, isStopped: true });
      return held.handed;
    }
    const asked = nextHeld(was, isEasedIn ? { opacity, ms, isEasedIn } : { opacity, ms }, startsAt, now);
    const isInterrupting = was !== undefined && asked.handed !== was.handed && now < was.since + was.handed.ms;
    const next = isEasedIn && isInterrupting ? {
      handed: { opacity: shownAt(was, now), ms: 0 },
      waiting: { opacity, ms, isEasedIn, at: now + NEXT_FRAME_MS }
    } : asked;
    const isStarted = was === undefined || next.handed !== was.handed;
    const from = was === undefined ? next.handed.opacity : isStarted ? shownAt(was, now) : was.from;
    const since = isStarted ? now : was?.since ?? now;
    this.held.set(name, { ...next, drawnIn: this.draw, since, from, isStopped: false });
    return next.handed;
  }
  isAtRest(now, except) {
    const isOver = ({ since, handed }, shown) => now >= since + handed.ms || shown === handed.opacity;
    const isHeldOver = (h) => h.waiting === null && !h.isStopped && isOver(h, shownAt(h, now));
    return [...this.held].every(([name, h]) => except.includes(name) || isHeldOver(h)) && [...this.joined.values()].every((j) => isOver(j, j.shownAt(now)));
  }
  shownOf(name, now) {
    const h = this.held.get(name);
    return h === undefined ? null : shownAt(h, now);
  }
  elementShownOf(id, now) {
    return this.joined.get(id)?.shownAt(now) ?? null;
  }
  elementHandedOf(id) {
    const j = this.joined.get(id);
    return j?.drawnIn === this.draw ? j.handed : null;
  }
  handedOf(name) {
    const h = this.held.get(name);
    return h?.drawnIn === this.draw ? h.handed.opacity : null;
  }
  join(id, name, now) {
    const fade = this.held.get(name);
    if (!fade)
      throw new Error(`no fade named ${name} in this draw`);
    const was = this.joined.get(id);
    if (was?.drawnIn === this.draw)
      return was.handed;
    const isHidden = was !== undefined && was.handed.opacity === 0 && now >= was.since + was.handed.ms;
    const isNew = !was || was.name !== name && isHidden;
    const isMidway = isNew || was.isJoinedMidway && was.name === name;
    const handed = isNew ? { opacity: shownAt(fade, now), ms: 0 } : !isMidway ? fade.handed : was.handed.opacity === fade.handed.opacity ? was.handed : { ...fade.handed, ms: midwayMs(fade, was.since, now) };
    const since = was && handed === was.handed ? was.since : now;
    const from = was?.shownAt(now) ?? handed.opacity;
    const isKept = was !== undefined && handed === was.handed;
    const isOnFade = handed === fade.handed && was?.name === name;
    const shown = isKept ? was.shownAt : isOnFade ? (t) => shownAt(fade, t) : (t) => easedFrom(from, handed, since, t);
    this.joined.set(id, {
      handed,
      drawnIn: this.draw,
      name,
      since,
      isJoinedMidway: isMidway,
      isFollowing: false,
      shownAt: shown
    });
    if (isNew && handed.opacity !== fade.handed.opacity)
      this.midwayAt = Math.min(this.midwayAt ?? Infinity, now + NEXT_FRAME_MS);
    return handed;
  }
  still(id, opacity, now) {
    const was = this.joined.get(id);
    if (was?.drawnIn === this.draw)
      return was.handed;
    const isEasing = was !== undefined && was.handed.opacity === opacity && now < was.since + was.handed.ms;
    const shown = was?.shownAt(now) ?? opacity;
    const wasFading = was !== undefined && (was.name !== null || isEasing);
    const handed = isEasing ? was.handed : wasFading && shown !== opacity ? { opacity, ms: Math.max(was.handed.ms, NEXT_FRAME_MS) } : { opacity, ms: 0 };
    const since = isEasing ? was.since : now;
    const from = handed.ms > 0 && !isEasing ? shown : was?.shownAt(since) ?? opacity;
    const eased = (t) => easedFrom(from, handed, since, t);
    this.joined.set(id, {
      handed,
      drawnIn: this.draw,
      name: null,
      since,
      isJoinedMidway: false,
      isFollowing: false,
      shownAt: eased
    });
    return handed;
  }
  goes(id, now, takes) {
    const was = this.joined.get(id);
    if (was === undefined)
      return null;
    if (was.drawnIn === this.draw)
      return was.handed;
    const isAtRest = was.name === null && now >= was.since + was.handed.ms;
    const isGoing = was.name === null && was.handed.opacity === 0;
    const mayFollow = was.isFollowing || isAtRest && !isGoing;
    if (mayFollow && takes !== undefined) {
      const shownNow = was.shownAt(now);
      const taken = takes();
      const followed = this.joined.get(id);
      if (taken.opacity <= shownNow && followed !== undefined) {
        this.joined.set(id, { ...followed, isFollowing: true });
        return taken;
      }
      this.joined.set(id, was);
      if (was.isFollowing)
        return this.still(id, shownNow, now);
    }
    if (isAtRest || isGoing)
      return this.still(id, was.handed.opacity, now);
    const from = was.shownAt(now);
    const handed = { opacity: 0, ms: from === 0 ? 0 : Math.max(was.handed.ms, NEXT_FRAME_MS) };
    const shown = (t) => easedFrom(from, handed, now, t);
    this.joined.set(id, {
      handed,
      drawnIn: this.draw,
      name: null,
      since: now,
      isJoinedMidway: false,
      isFollowing: false,
      shownAt: shown
    });
    return handed;
  }
  begin() {
    this.draw += 1;
  }
  drew() {
    for (const [name, h] of this.held)
      if (h.drawnIn !== this.draw)
        this.held.delete(name);
    for (const [id, j] of this.joined)
      if (j.drawnIn !== this.draw)
        this.joined.delete(id);
    const starts = [...this.held.values()].flatMap((h) => h.waiting && !h.isStopped ? [h.waiting.at] : []);
    if (this.midwayAt !== null)
      starts.push(this.midwayAt);
    this.midwayAt = null;
    return starts.length === 0 ? null : Math.min(...starts);
  }
}
var midwayMs = (fade, joinedAt, now) => Math.min(fade.handed.ms, Math.max(0, fade.since + fade.handed.ms - Math.min(now, joinedAt + NEXT_FRAME_MS)));
var easedFrom = (from, to, since, now) => from + (to.opacity - from) * eased(to.ms > 0 ? Math.min(1, (now - since) / to.ms) : 1, to.isEasedIn);
function nextHeld(was, to, startsAt, now) {
  if (!was)
    return { handed: to, waiting: null };
  if (to.opacity === was.handed.opacity)
    return { handed: was.handed, waiting: null };
  const waiting = was.waiting;
  const at = waiting && to.opacity === waiting.opacity ? Math.max(waiting.at, startsAt) : startsAt;
  if (now >= at)
    return { handed: to, waiting: null };
  return { handed: was.handed, waiting: { ...to, at } };
}

// src/heights.ts
var MOVED_FROM = "~from ";
var MOVED_TO = "~to ";
var copyIdOf = (id, at) => `${id}${MOVED_FROM}${at}`;
var COPY_END = new RegExp(`${MOVED_FROM}\\d+$`);
var originalKey = (key) => key.includes(MOVED_FROM) ? key.replace(COPY_END, "") : key;
var isCopyId = (id) => originalKey(id) !== id;
function zoomOf(settings) {
  const zoom = settings.zoom;
  return typeof zoom === "number" && zoom > 0 ? zoom : 1;
}
var NO_SIZES = { get: () => {
  return;
}, widthOf: () => {
  return;
}, once: (_, work) => work() };

class Heights {
  sizes = new Map;
  resized = new Set;
  isChanged = false;
  formingSince = null;
  wasForming = false;
  zoom = null;
  drawnKeys = new Set;
  leftOut = new Set;
  changed = new Set;
  unsettled = new Set;
  sizedBefore = new Set;
  isPageDue = false;
  worked = new Map;
  drawn(key) {
    if (this.drawnKeys.has(key))
      return;
    this.drawnKeys.add(key);
    this.drawnKeys.add(originalKey(key));
  }
  leaveOut(ids) {
    this.leftOut = new Set(ids);
  }
  startDraw() {
    this.settle();
    this.isPageDue = false;
    for (const [key, { blockId }] of this.sizes) {
      const isLeftOut = blockId !== undefined && this.leftOut.has(blockId);
      if (!isLeftOut && !this.drawnKeys.has(key))
        this.sizes.delete(key);
    }
    this.sizedBefore = new Set([...this.sizes.values()].flatMap(({ blockId }) => blockId ?? []));
    this.drawnKeys = new Set;
    this.leftOut = new Set;
    this.worked = new Map;
  }
  get newlySized() {
    return this.changed;
  }
  settle() {
    this.unsettled = this.changed;
    this.changed = new Set;
  }
  isSettled(id) {
    return !this.unsettled.has(id);
  }
  get(key) {
    this.drawn(key);
    return (this.sizes.get(key) ?? this.sizes.get(originalKey(key)))?.height;
  }
  once(name, work) {
    if (!this.worked.has(name))
      this.worked.set(name, work());
    return this.worked.get(name);
  }
  widthOf(key) {
    this.drawn(key);
    return (this.sizes.get(key) ?? this.sizes.get(originalKey(key)))?.width;
  }
  measure(key, reported, zoom, isWidthDrawn = false, blockId) {
    const size = { width: reported.width / zoom, height: reported.height / zoom };
    const isZoomChanged = this.zoom !== null && this.zoom !== zoom;
    this.zoom = zoom;
    const was = this.sizes.get(key);
    this.sizes.set(key, { ...size, blockId });
    this.worked = new Map;
    const isRewrapped = was !== undefined && was.width !== size.width && was.height !== size.height;
    if (isRewrapped)
      this.resized.add(key);
    if (was?.height !== size.height)
      this.isChanged = true;
    const isDrawDue = was?.height !== size.height || isZoomChanged || isWidthDrawn && was?.width !== size.width;
    if (isDrawDue && blockId !== undefined)
      this.changed.add(blockId);
    const isOfNewBlock = blockId !== undefined && !this.sizedBefore.has(blockId);
    if (isDrawDue && (!isOfNewBlock || isRewrapped || isZoomChanged))
      this.isPageDue = true;
    return isDrawDue;
  }
  takeResized() {
    const resized = this.resized;
    this.resized = new Set;
    return resized;
  }
  isForming(isFirst, now, isInput = false) {
    const isChanged = this.isChanged;
    this.isChanged = false;
    const since = this.formingSince;
    this.wasForming = since !== null;
    const isStillForming = since !== null && isChanged && !isInput && now - since < PAGE_FORMS_MS;
    this.formingSince = isFirst ? now : isStillForming ? since : null;
    return this.formingSince !== null;
  }
}
var PAGE_FORMS_MS = 100;
var titleId = (id) => `title ${id}`;
var restId = (id) => `rest ${id}`;
var prHeadId = (id) => `head ${id}`;
var addedStatusId = (id, n) => `status above ${id} ${n}`;
var statusLineId = (id, n) => `status above ${id} line ${n}`;
var aboveId = (id) => `above ${id}`;
var aboveLineId = (id) => `above line ${id}`;
var addedId = (id) => `added ${id}`;
var addedLinesId = (id) => `added lines ${id}`;
var droppedId = (id) => `dropped ${id}`;
var droppedLinesId = (id) => `dropped lines ${id}`;
var addedAboveId = (id, n) => `added above ${id} ${n}`;
var addedAboveLineId = (id, n) => `added above line ${id} ${n}`;
var panelId = (id) => `panel ${id}`;
var widestAgeKey = (id) => `widest age ${id}`;
var widestWordKey = (id) => `widest word ${id}`;

// ../core/view/held-line.ts
var isPressUnderWay = (f) => pressUnderWaySince(f) !== null;
function stepHeldLine(kept, place, now, leaveMs) {
  if (place.own !== null) {
    const line = place.own;
    return { kept: { line, isFailure: place.isOwnFailure, isHidden: false, leftAt: null }, drawn: null };
  }
  if (!kept)
    return { kept: undefined, drawn: null };
  const drawn = (k) => ({ kept: k, drawn: { line: k.line, isHidden: k.isHidden, leftAt: k.leftAt } });
  if (kept.leftAt !== null)
    return now < kept.leftAt + leaveMs ? drawn(kept) : { kept: undefined, drawn: null };
  if (place.isPressUnderWay)
    return drawn({ ...kept, isHidden: kept.isFailure });
  if (place.isUnder && !kept.isFailure)
    return drawn(kept);
  return drawn({ ...kept, leftAt: now });
}
var heldLineEndsAt = (kept, leaveMs) => kept?.leftAt == null ? null : kept.leftAt + leaveMs;

// src/body-lines.ts
var LINE_COMES_MS = NEXT_FRAME_MS + HEIGHT_SETTLE_MS;
var DROPPED_MS = HOLD_MS + HEIGHT_SETTLE_MS;
var hasActions = (r) => r.buttons.length > 0 || r.field !== null;
var bodyKey = (l) => `${l.part} ${l.optionId ?? l.text}`;
function addedAt(keys, added) {
  const isThere = added.keys.length > 0 && added.keys.every((k, i) => keys[added.at + i] === k);
  return isThere ? added.at : -1;
}
function stepAdded(was, last, keys, now, isAtOnce) {
  if (isAtOnce)
    return null;
  if (was && now < was.cameAt + LINE_COMES_MS && addedAt(keys, was) >= 0)
    return was;
  if (last === undefined || keys.length <= last.length)
    return null;
  let head = 0;
  while (head < last.length && keys[head] === last[head])
    head++;
  let tail = 0;
  while (tail < last.length - head && keys[keys.length - 1 - tail] === last[last.length - 1 - tail])
    tail++;
  return head + tail < last.length ? null : { keys: keys.slice(head, keys.length - tail), at: head, cameAt: now };
}
function stepDropped(was, last, keys, now, isAtOnce) {
  if (isAtOnce)
    return null;
  if (was && now < was.leftAt + DROPPED_MS && was.keys.join(`
`) === keys.join(`
`))
    return was;
  if (last === undefined || keys.length >= last.length)
    return null;
  const lastKeys = last.map(bodyKey);
  let head = 0;
  while (head < keys.length && keys[head] === lastKeys[head])
    head++;
  let tail = 0;
  while (tail < keys.length - head && keys[keys.length - 1 - tail] === lastKeys[lastKeys.length - 1 - tail])
    tail++;
  const lines = last.slice(head, last.length - tail);
  const isPlain = lines.every((l) => l.optionId === undefined && !l.isOptionNote);
  return head + tail < keys.length || !isPlain ? null : { lines, at: head, keys, leftAt: now };
}
function stepBodies(blocks, last, now, isAtOnce) {
  const bodies = new Map;
  const added = new Map;
  const dropped = new Map;
  const shown = blocks.map((b) => {
    if (b.kind !== "row" || !isOpenRow(b) || !hasActions(b))
      return b;
    const keys = b.body.map(bodyKey);
    const lastLines = last.bodies.get(b.id);
    bodies.set(b.id, b.body);
    const d = stepDropped(last.dropped.get(b.id), lastLines, keys, now, isAtOnce);
    if (d)
      return dropped.set(b.id, d), { ...b, droppedLines: d };
    const a = stepAdded(last.added.get(b.id), lastLines?.map(bodyKey), keys, now, isAtOnce);
    if (a)
      added.set(b.id, a);
    return a ? { ...b, addedLines: a } : b;
  });
  const ends = [
    ...[...added.values()].flatMap((a) => [a.cameAt + NEXT_FRAME_MS, a.cameAt + LINE_COMES_MS]),
    ...[...dropped.values()].flatMap((d) => [d.leftAt + NEXT_FRAME_MS, d.leftAt + HOLD_MS, d.leftAt + DROPPED_MS])
  ];
  return { blocks: shown, bodies, added, dropped, ends: ends.filter((at) => at > now) };
}
var addedRise = (r, now, heights) => r.addedLines === undefined || now === r.addedLines.cameAt ? 0 : Math.max(0, (heights.get(addedLinesId(r.id)) ?? 0) - (heights.get(addedId(r.id)) ?? 0));
var droppedDrop = (r, now, heights) => r.droppedLines !== undefined && now >= r.droppedLines.leftAt + HOLD_MS ? heights.get(droppedId(r.id)) ?? 0 : 0;
function withDropped(r, lines) {
  const d = r.droppedLines;
  const isThere = d !== undefined && lines.map(bodyKey).join(`
`) === d.keys.join(`
`);
  if (!isThere)
    return lines;
  const isTreeEnd = d.lines.some((l) => l.tree === "last");
  const leaving = isTreeEnd ? d.lines.map(({ tree: _, ...l }) => l) : d.lines;
  return [...lines.slice(0, d.at), ...leaving, ...lines.slice(d.at)];
}

// src/held-line.ts
var statusKindOf = (l) => l.source?.is === "local" ? `local ${l.source.result.state}` : l.source?.is === "sending" ? `sending ${l.source.label}` : l.source?.is;
var NO_LINES_ABOVE = {
  held: new Map,
  lineless: new Set,
  bare: new Set,
  comes: new Map,
  afterTitle: new Map,
  goes: new Map,
  bodies: new Map,
  added: new Map,
  dropped: new Map
};
var HELD_LEAVE_MS = HOLD_MS + HEIGHT_SETTLE_MS;
var heldKey = (r) => r.settled ? `settled ${r.id}` : r.id;
var isStatusUnder = (r) => r.feedback !== null && (r.isStatusHeldUnder === true || isStatusUnderActions(r.feedback.source, hasActions(r)));
var lineOf2 = (f, cameAt, isAgain, isSwapped = false) => ({
  text: f.text,
  tone: f.tone,
  source: f.source,
  kind: statusKindOf(f),
  ...f.ran ? { ran: f.ran } : {},
  ...f.aged ? { aged: f.aged } : {},
  ...cameAt === undefined ? {} : { cameAt },
  ...isAgain ? { isAgain: true } : {},
  ...isSwapped ? { isSwapped: true } : {}
});
var comingRow = (b, l) => ({
  ...b,
  lineCameAt: l.cameAt,
  ...l.isAgain ? { isLineAgain: true } : {},
  ...l.isSwapped ? { isLineSwapped: true } : {}
});
var isOtherLine = (l, f) => l.kind !== statusKindOf(f) && l.text !== f.text;
var lettingGo = (line, now) => ({
  line,
  isFailure: false,
  isHidden: false,
  leftAt: now
});
var isFadingOut = (k, now) => k?.leftAt != null && !k.isHidden && now < k.leftAt + HOLD_MS;
var isLetGo = (k, now) => k?.leftAt != null && now < k.leftAt + HELD_LEAVE_MS;
var isLineComeInClose = (state, wasCome, b) => state === "closing" && (wasCome || b.kind === "row" && b.lineCameAt !== undefined);
var heldLineOf = (d, now) => ({
  text: d.line.aged ? agedText(d.line.aged, now) : d.line.text,
  tone: d.line.tone,
  source: d.line.source,
  ...d.line.ran ? { ran: d.line.ran } : {},
  isHidden: d.isHidden,
  ...d.leftAt === null ? {} : { leftAt: d.leftAt }
});
var isComing = (l, now) => l?.cameAt !== undefined && now < l.cameAt + LINE_COMES_MS;
function holdLinesAbove(blocks, last, now, isAtOnce = false, isInput = false, fades) {
  const next = new Map;
  const lineless = new Set;
  const bare = new Set;
  const comes = new Map;
  const afterTitle = new Map;
  const goes = new Map;
  const isEased = !isAtOnce && !isInput;
  const waiting = (b, k) => ({
    ...b,
    heldLine: heldLineOf(k, now),
    isLineWaiting: true
  });
  const bareRow = (b, key) => {
    const own = b.feedback !== null && !isStatusUnder(b) ? b.feedback : null;
    const was = last.afterTitle.get(key);
    const n = b.settled ? 1 : 0;
    const previousOpacity = fades?.shownOf(statusLineId(b.id, n), now) ?? fades?.shownOf(addedStatusId(b.id, n), now) ?? 1;
    const isGone = isEased && was !== undefined && (own === null || isOtherLine(was, own) && previousOpacity > 0);
    const going = isGone ? lettingGo(was, now) : last.goes.get(key);
    const letGo = isLetGo(going, now) ? going : undefined;
    if (letGo && (own === null || isFadingOut(letGo, now))) {
      goes.set(key, letGo);
      return own === null ? { ...b, heldLine: heldLineOf(letGo, now) } : waiting(b, letGo);
    }
    if (own === null)
      return bare.add(key), b;
    const prior = last.comes.get(key);
    const isNewKind = !isAtOnce && was !== undefined && isOtherLine(was, own);
    const come = letGo ? { at: now, isAgain: true, isSwapped: true } : isNewKind ? { at: now, isAgain: true, isSwapped: false } : prior !== undefined && now < prior.at + LINE_COMES_MS ? prior : !isAtOnce && last.bare.has(key) ? { at: now, isAgain: false, isSwapped: false } : undefined;
    afterTitle.set(key, lineOf2(own, come?.at, come?.isAgain === true));
    if (come === undefined)
      return b;
    comes.set(key, come);
    return comingRow(b, { cameAt: come.at, isAgain: come.isAgain, isSwapped: come.isSwapped });
  };
  const shown = blocks.map((b) => {
    if (b.kind !== "row")
      return b;
    const key = heldKey(b);
    const f = b.feedback;
    const source = f?.source ?? null;
    const isUnderWay = isPressUnderWay(source);
    if (!hasActions(b)) {
      const held = last.held.get(key);
      if (held !== undefined && isUnderWay)
        next.set(key, held);
      return bareRow(b, key);
    }
    const isUnder = isStatusUnder(b);
    const ownStatus = f !== null && !isUnder ? f : null;
    const wasAfter = last.afterTitle.get(key);
    const goingAfter = last.goes.get(key);
    const held = last.held.get(key);
    const kept = held !== undefined ? held : !isAtOnce && wasAfter !== undefined && ownStatus === null ? lettingGo(wasAfter, now) : isLetGo(goingAfter, now) ? goingAfter : undefined;
    const isStarting = kept === undefined && f !== null && isUnder && (isUnderWay || source?.is === "queued");
    if (kept === null || isStarting) {
      next.set(key, null);
      lineless.add(key);
      const isAfterTitleGone = kept === null && !isAtOnce && wasAfter !== undefined;
      const going = isAfterTitleGone ? lettingGo(wasAfter, now) : goingAfter;
      const row = kept === null && f !== null && !isUnder ? { ...b, isStatusHeldUnder: true } : b;
      if (kept !== null || !isLetGo(going, now))
        return row;
      goes.set(key, going);
      return { ...row, heldLine: heldLineOf(going, now) };
    }
    const isOtherKind = ownStatus !== null && kept?.leftAt === null && isOtherLine(kept.line, ownStatus);
    const letGo = isEased && isOtherKind && !kept.isHidden ? lettingGo(kept.line, now) : kept;
    if (ownStatus !== null && isEased && isFadingOut(letGo, now)) {
      next.set(key, letGo);
      return waiting(b, letGo);
    }
    const isAfterLeave = ownStatus !== null && isEased && isLetGo(kept, now);
    const isNewLine = kept === undefined && !isAtOnce && (last.lineless.has(key) || last.bare.has(key));
    const isDrawn = kept?.leftAt === null;
    const isNewKind = !isAtOnce && isDrawn && isOtherKind;
    const isComeAgain = isNewKind || isAfterLeave;
    const isKeptComing = isDrawn && !isNewLine && !isComeAgain;
    const cameAt = isNewLine || isComeAgain ? now : isDrawn ? kept.line.cameAt : undefined;
    const isAgain = isComeAgain || isKeptComing && kept.line.isAgain === true;
    const isSwapped = isAfterLeave || isKeptComing && kept.line.isSwapped === true;
    const own = ownStatus !== null ? lineOf2(ownStatus, cameAt, isAgain, isSwapped) : null;
    const isOwnFailure = f !== null && isFailure(f.source);
    const step = stepHeldLine(kept, { own, isOwnFailure, isUnder: f !== null && isUnder, isPressUnderWay: isUnderWay }, now, HELD_LEAVE_MS);
    if (step.kept)
      next.set(key, step.kept);
    const d = step.drawn;
    if (!d && !own)
      lineless.add(key);
    if (!d)
      return own && isComing(own, now) ? comingRow(b, own) : b;
    const withHeld = { ...b, heldLine: heldLineOf(d, now) };
    const line = d.line;
    const isHeldOnly = d.leftAt !== null || d.isHidden;
    return !isHeldOnly && isComing(line, now) ? comingRow(withHeld, line) : withHeld;
  });
  const withAdded = stepBodies(shown, last, now, isAtOnce);
  const ends = [...next.values()].flatMap((k) => isComing(k?.line, now) ? [k.line.cameAt + NEXT_FRAME_MS, k.line.cameAt + LINE_COMES_MS].filter((at) => at > now) : leaveEnds(k, now));
  for (const { at } of comes.values())
    ends.push(...[at + NEXT_FRAME_MS, at + LINE_COMES_MS].filter((t) => t > now));
  for (const k of goes.values())
    ends.push(...leaveEnds(k, now));
  ends.push(...withAdded.ends);
  const { bodies, added, dropped } = withAdded;
  const held = { held: next, lineless, bare, comes, afterTitle, goes, bodies, added, dropped };
  return { blocks: withAdded.blocks, held, nextAt: ends.length === 0 ? null : Math.min(...ends) };
}
function leaveEnds(k, now) {
  const end = heldLineEndsAt(k, HELD_LEAVE_MS);
  return end === null || k?.leftAt == null ? [] : [k.leftAt + NEXT_FRAME_MS, k.leftAt + HOLD_MS, end].filter((at) => at > now);
}
var isHeldLineShutting = (r, now) => r.heldLine?.leftAt !== undefined && now >= r.heldLine.leftAt + HOLD_MS;
var heldLineDrop = (r, now, heights) => isHeldLineShutting(r, now) ? heights.get(aboveId(r.id)) ?? 0 : 0;
function lineRise(r, now, heights) {
  if (r.lineCameAt === undefined || now === r.lineCameAt)
    return 0;
  const rise = (heights.get(aboveLineId(r.id)) ?? 0) - (heights.get(aboveId(r.id)) ?? 0);
  return r.isLineAgain ? rise : Math.max(0, rise);
}

// src/inset-wraps.ts
class InsetWraps {
  lines = new Map;
  draw = 0;
  nextAt = null;
  wrapOf(id, inset, now) {
    const was = this.lines.get(id);
    const isMoved = was !== undefined && was.inset !== inset;
    const line = was === undefined ? { inset, kept: inset, until: now, drawnIn: this.draw } : isMoved ? { inset, kept: Math.max(inset, keptAt(was, now)), until: now + HEIGHT_SETTLE_MS, drawnIn: this.draw } : { ...was, drawnIn: this.draw };
    this.lines.set(id, line);
    return keptAt(line, now);
  }
  peeking() {
    const view = {
      wrapOf: (id, inset, now) => {
        const was = this.lines.get(id);
        if (was === undefined)
          return inset;
        return was.inset === inset ? keptAt(was, now) : Math.max(inset, keptAt(was, now));
      },
      peeking: () => view
    };
    return view;
  }
  begin() {
    this.draw += 1;
  }
  drew(now) {
    const ends = [];
    for (const [id, line] of this.lines)
      if (line.drawnIn !== this.draw)
        this.lines.delete(id);
      else if (keptAt(line, now) !== line.inset)
        ends.push(line.until);
    this.nextAt = ends.length === 0 ? null : Math.min(...ends);
  }
}
var keptAt = (line, now) => now < line.until ? line.kept : line.inset;

// src/paint-message.ts
import { div as div12 } from "gpui-kit";
import { v_flex as v_flex5 } from "gpui-base";

// src/block-swap.ts
var isParted = (b) => b.kind === "status" || b.kind === "card" || b.kind === "underway" || b.kind === "heading" && b.isLabel;
var STATUS_PARTS = ["mark", "name", "note", "under", "was", "buttons"];
var markKeyOf = (mark) => mark ? `${mark.text} ${mark.tone}` : "";
var labelsOf2 = (buttons) => buttons.map((b) => b.label).join(`
`);
function partTextsOf(s) {
  if (s.kind === "heading")
    return { mark: markKeyOf(s.mark), name: s.text, buttons: labelsOf2(s.buttons) };
  if (s.kind === "underway")
    return {
      mark: `${s.isWorking}`,
      name: `${s.isWorking} ${s.text}`,
      buttons: labelsOf2(s.goThere ? [s.goThere] : [])
    };
  if (s.kind === "card")
    return {
      name: `${s.name} ${s.isOneLine ? "line" : s.isInside ? "inside" : ""}`,
      note: s.note ?? "",
      under: `${s.origin ?? ""}
${s.sentence ?? ""}
${s.isOneLine ? `one line after ${s.note ?? ""}` : ""}`
    };
  return {
    mark: markKeyOf(s.mark),
    name: `${s.name} ${s.nameTone ?? ""}`,
    under: s.under.map((l) => l.text).join(`
`),
    was: s.was ?? "",
    buttons: labelsOf2(s.buttons)
  };
}
var partKeyOf = (s, part) => partTextsOf(s)[part] ?? "";
var changedParts = (was, b) => STATUS_PARTS.filter((part) => partKeyOf(was, part) !== partKeyOf(b, part));
var endsAt = (s) => (s.inAt ?? Infinity) + NEXT_FRAME_MS + HEIGHT_SETTLE_MS + ENTER_FADE_MS;
var wordsOf = (b) => b.kind === "note" && b.bar === undefined || b.kind === "rule" ? b.text : b.kind === "line" ? `${b.text ?? ""}
${b.under ?? ""}` : b.kind === "banner" ? b.cause ?? `${b.banner.lead}
${b.banner.body ?? ""}` : null;
function partsOf(was, b) {
  if (was.kind !== b.kind)
    return null;
  if (isParted(was) && isParted(b))
    return changedParts(was, b);
  return wordsOf(was) !== wordsOf(b) ? null : [];
}
var isFormOf = (s, b) => partsOf(s.from, b)?.length === 0;
var isOtherForm = (was, b) => partsOf(was, b)?.length !== 0;
function startSwap(was, b, parts, now, isInput, height) {
  const isAdded = isParted(was) && parts !== null && parts.every((part) => partKeyOf(was, part) === "");
  return {
    from: was,
    to: b,
    parts,
    since: now,
    outUntil: now + NEXT_FRAME_MS + LEAVE_FADE_MS,
    inAt: isAdded || isInput ? now : null,
    isBack: false,
    isInput,
    fromHeight: height
  };
}
var isSwapStartable = (last, now, isInput) => last !== undefined && (last.glide === null || now >= last.glide.endsAt || isInput && last.glide.isShown && last.track.state !== "leaving");
function stepBlockSwap(last, was, b, now, isStartable, isInput, height) {
  const live = last !== null && now < endsAt(last) ? last : null;
  if (live?.inAt === null) {
    if (isFormOf(live, b))
      return { ...live, to: b, inAt: now, isBack: true };
    if (isInput && isOtherForm(live.to, b)) {
      return partsOf(live.from, b) === null ? startSwap(live.from, b, null, now, true, live.fromHeight) : null;
    }
    const more = live.from.kind === b.kind && isParted(live.from) && isParted(b) ? changedParts(live.from, b) : null;
    const added = live.parts && more ? more.filter((part) => !live.parts?.includes(part)) : [];
    const parts = live.parts && more && [...live.parts, ...added];
    const outUntil = added.length > 0 ? Math.max(live.outUntil, now + LEAVE_FADE_MS) : live.outUntil;
    return { ...live, to: b, parts, outUntil, inAt: now >= outUntil ? now : null };
  }
  const parts = was === undefined ? [] : partsOf(was, b);
  if (was === undefined || !isStartable || parts?.length === 0)
    return live;
  if (isInput && parts !== null)
    return live;
  return startSwap(was, b, parts, now, isInput, height);
}
var waitsForBoxRest = (live, was, b, isShown, isInput) => live === null && was !== undefined && isShown && !isInput && partsOf(was, b)?.length !== 0;
function withPartsOf(b, from, parts) {
  const held = (part) => parts.includes(part);
  if (b.kind === "card" || from.kind === "card") {
    if (b.kind !== "card" || from.kind !== "card")
      return from;
    return {
      ...b,
      name: held("name") ? from.name : b.name,
      isInside: held("name") ? from.isInside : b.isInside,
      note: held("note") ? from.note : b.note,
      origin: held("under") ? from.origin : b.origin,
      sentence: held("under") ? from.sentence : b.sentence,
      isOneLine: held("under") ? from.isOneLine : b.isOneLine
    };
  }
  if (b.kind === "underway" || from.kind === "underway") {
    if (b.kind !== "underway" || from.kind !== "underway")
      return from;
    return {
      ...b,
      isWorking: held("mark") ? from.isWorking : b.isWorking,
      text: held("name") ? from.text : b.text,
      goThere: held("buttons") ? from.goThere : b.goThere
    };
  }
  if (b.kind === "heading" || from.kind === "heading") {
    if (b.kind !== "heading" || from.kind !== "heading")
      return from;
    return {
      ...b,
      mark: held("mark") ? from.mark : b.mark,
      text: held("name") ? from.text : b.text,
      buttons: held("buttons") ? from.buttons : b.buttons
    };
  }
  return {
    ...b,
    mark: held("mark") ? from.mark : b.mark,
    name: held("name") ? from.name : b.name,
    nameTone: held("name") ? from.nameTone : b.nameTone,
    under: held("under") ? from.under : b.under,
    was: held("was") ? from.was : b.was,
    buttons: held("buttons") ? from.buttons : b.buttons
  };
}
function swapDrawn(s, b) {
  if (s === null || s.inAt !== null)
    return b;
  return s.parts !== null && isParted(s.from) && isParted(b) ? withPartsOf(b, s.from, s.parts) : s.from;
}
var formKeyOf = (s) => s.inAt !== null && s.from.kind === s.to.kind ? `swapped ${s.to.id} ${s.since}` : null;
function blockSwapMotion(s, now, heightOf) {
  if (!s)
    return null;
  const formKey = formKeyOf(s);
  const height = heightOf(formKey ?? s.to.id);
  const isWaiting = s.inAt === null || !s.isBack && now === s.inAt;
  return {
    from: s.from,
    formKey,
    parts: s.parts,
    isOut: s.inAt === null,
    isFirst: s.since === now,
    isInput: s.isInput,
    fromHeight: s.fromHeight,
    inWaitMs: isWaiting ? null : s.isBack ? 0 : height === undefined ? null : enterDelayMs(height, { x: s.fromHeight ?? height, v: 0 })
  };
}
var blockSwapTimes = (s) => s === null ? [] : s.inAt === null ? [s.since + NEXT_FRAME_MS, s.outUntil] : [s.inAt + NEXT_FRAME_MS, endsAt(s)];
var swapPartFade = (m, inAt) => m.isOut ? { opacity: m.isFirst ? 1 : 0, duration: LEAVE_FADE_MS } : inAt === null ? { opacity: m.isInput ? FAINT_OPACITY : 0, duration: 0 } : { opacity: 1, duration: ENTER_FADE_MS, startsAt: inAt };

// src/message-swap.ts
var enterDelayOf = (height, from) => enterDelayMs(height, { x: height - Math.abs(height - from), v: 0 });
var isSame = (a, b) => a.title === b.title && a.hint === b.hint && a.isError === b.isError;
var liveSwap = (state, now) => state.swap && now < endsAt(state.swap) ? state.swap : null;
function stepMessage(last, m, now, sizes, newKey) {
  if (last === null)
    return { shown: { message: m, key: newKey() }, swap: null };
  const s = liveSwap(last, now);
  if (s?.inAt === null) {
    if (isSame(m, s.from.message))
      return { shown: s.from, swap: { ...s, inAt: now, isBack: true } };
    return { shown: { ...last.shown, message: m }, swap: { ...s, inAt: now >= s.outUntil ? now : null } };
  }
  if (isSame(m, last.shown.message))
    return { shown: last.shown, swap: s };
  const shownHeight = sizes.get(last.shown.key);
  const fromHeight = shownHeight ?? s?.fromHeight;
  const outUntil = now + NEXT_FRAME_MS + LEAVE_FADE_MS;
  return {
    shown: { message: m, key: newKey() },
    swap: {
      from: last.shown,
      since: now,
      outUntil,
      inAt: null,
      isBack: false,
      isFromHidden: s !== null && !s.isBack && shownHeight === undefined,
      ...fromHeight === undefined ? {} : { fromHeight }
    }
  };
}
function messageDrawn(state, now, sizes, isAtOnce, aimedAt) {
  const s = liveSwap(state, now);
  const form = s?.inAt === null ? s.from : state.shown;
  const measured = sizes.get(form.key);
  const held = s?.inAt === null ? s.fromHeight ?? measured : measured ?? s?.fromHeight;
  const height = isAtOnce(form.key) ? undefined : held;
  const drawn = { message: form.message, key: form.key, height };
  const boxAt = aimedAt(height);
  if (s === null)
    return { ...drawn, fade: { opacity: 1, duration: 0 } };
  if (s.inAt === null)
    return {
      ...drawn,
      fade: swapPartFade({ isOut: true, isFirst: s.since === now && !s.isFromHidden, isInput: false }, null)
    };
  const inAt = s.isBack ? now : measured === undefined ? null : boxAt + enterDelayOf(measured, s.fromHeight ?? measured);
  return { ...drawn, fade: swapPartFade({ isOut: false, isFirst: false, isInput: false }, inAt) };
}
function messageNextAt(state, now) {
  const next = blockSwapTimes(liveSwap(state, now)).filter((at) => at > now);
  return next.length === 0 ? null : Math.min(...next);
}

// src/paint-chrome.ts
import { Background, PathBuilder, div as div7 } from "gpui-kit";
import { h_flex as h_flex4, v_flex as v_flex3 } from "gpui-base";

// src/paint-frame.ts
import { div } from "gpui-kit";
var FILL_SHARE = 0.03;
var surfaceOf = (t) => mixInto(t.foreground, t.background, FILL_SHARE);
var isCardStart = (b) => b.cardId === b.id;
var isOnCards = (p) => p.edge === CARD_EDGE;
var CARD_HOVER_SHARE = 0.5;
var hoverOf = ({ t, edge }) => isOnCards({ edge }) ? tint(flatten(t.selected, t.background), CARD_HOVER_SHARE) : t.hover;
function fillOf(b, p) {
  if (!isOnCards(p))
    return { left: FILL_INSET, right: FILL_INSET, top: 0, radius: FILL_RADIUS };
  const inset = FILL_INSET + CARD_BORDER_PT;
  return {
    left: inset,
    right: inset,
    top: isCardStart(b) ? CARD_BORDER_PT : 0,
    radius: b.cardId !== undefined ? 0 : CARD_RADIUS_PT - CARD_BORDER_PT
  };
}
var fillPadOf = (b, p) => p.edge - fillOf(b, p).left;
function frameEls(b, part, key, p) {
  if (b.cardId === undefined || part === "space" && isCardStart(b))
    return [];
  return [
    div().id(`frame ${part} ${key}`).absolute().left(FILL_INSET).right(FILL_INSET).top(0).bottom(0).bg(surfaceOf(p.t)).border_l_1().border_r_1().border_color(flatten(p.t.border, surfaceOf(p.t)))
  ];
}
var CLIPPED = 2 * CARD_RADIUS_PT;
function frameEndEls(b, key, p) {
  const isTop = isCardStart(b);
  if (b.cardId === undefined || !(isTop || b.kind === "cardEnd"))
    return [];
  const { t } = p;
  const end = (reach) => div().absolute().left(FILL_INSET - reach).right(FILL_INSET - reach).top(isTop ? -reach : -CLIPPED).bottom(isTop ? -CLIPPED : -reach).rounded(CARD_RADIUS_PT + reach);
  const box = div().id(`frame end ${key}`).absolute().left(0).right(0).h(CARD_RADIUS_PT).overflow_hidden();
  return [
    (isTop ? box.top(0) : box.bottom(0)).child(end(FILL_INSET).border(FILL_INSET).border_color(t.background)).child(end(0).border(CARD_BORDER_PT).border_color(flatten(t.border, surfaceOf(t))))
  ];
}

// src/paint-parts.ts
import { div as div5 } from "gpui-kit";
import { h_flex as h_flex2, v_flex as v_flex2 } from "gpui-base";

// src/paint-checkbox.ts
import { div as div2 } from "gpui-kit";
var CHECKBOX_PX = 11;
var checkboxEl = (color) => div2().flex_none().w(CHECKBOX_PX).h(CHECKBOX_PX).border_1().border_color(color).rounded(3);

// src/button-widths.ts
var buttonWidthKey = (b) => `width ${b.id} ${b.label}`;
function besidePillCount(buttons, lastPill, p, room) {
  const widths = buttons.flatMap((b) => p.heights.widthOf(buttonWidthKey(b)) ?? []);
  if (widths.length < buttons.length)
    return null;
  let lineWidth = 0;
  for (const [n, width] of widths.entries()) {
    const isOnLine = lineWidth === 0 || lineWidth + CONTROL_GAP + width <= room;
    if (!isOnLine && n > lastPill)
      return n - lastPill - 1;
    lineWidth = isOnLine && lineWidth > 0 ? lineWidth + CONTROL_GAP + width : width;
  }
  return buttons.length - 1 - lastPill;
}

// src/paint-guard.ts
import { div as div3 } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
var ownPressEl = (el, p) => el.on_mouse_down("left", (_e, cx) => {
  cx.stop_propagation();
  p.takeKeys(cx);
});
var guardEl = (el, p, isInert) => isInert ? el : ownPressEl(el, p);
var guardBox = (box, el, reach, p, isInert) => guardEl(box, p, isInert).pl(reach.left).ml(-reach.left).pr(reach.right).mr(-reach.right).py(reach.y).my(-reach.y).child(el);
var sideReach = (first) => ({
  left: CONTROL_REACH_PT + (first.emphasis === "quiet" ? TEXT_PILL_PAD_X_PT : 0),
  right: CONTROL_REACH_PT
});
var buttonGuardEl = (el, b, p, isInert, isWrapping, reachY = CONTROL_REACH_PT, moreLeft = 0) => {
  const box = isWrapping ? h_flex().flex_shrink_1().min_w(0) : h_flex().flex_none();
  const { left, right } = sideReach(b);
  return guardBox(box, el, { left: left + moreLeft, right, y: reachY }, p, isInert);
};
var answerGuardEl = (el, b, p, isInert, isWrapping) => buttonGuardEl(el, b, p, isInert, isWrapping, ANSWER_REACH_PT);
var edgeGuardEls = (buttons, p, isInert) => {
  const [first] = buttons;
  if (first === undefined)
    return [];
  const { left, right } = sideReach(first);
  const strip = () => guardEl(div3().absolute().left(-left).right(-right).h(CONTROL_REACH_PT), p, isInert);
  return [strip().top(-CONTROL_REACH_PT), strip().bottom(-CONTROL_REACH_PT)];
};
var fieldGuardEl = (el, p, isInert) => {
  const reach = CONTROL_REACH_PT;
  return guardBox(v_flex(), el, { left: reach, right: reach, y: reach }, p, isInert);
};

// src/paint-timer.ts
import { div as div4 } from "gpui-kit";

// src/time-left.ts
function timeLeftShare(runsOutAt, now) {
  return Math.min(1, Math.max(0, (runsOutAt - now) / SETTLED_MS));
}
var TIME_LEFT_STEP_MS = 250;
function timeLeftOf(b, drawn, now) {
  if (b.runsOutAt === undefined || b.isSpent)
    return null;
  const was = drawn.get(b.id);
  if (b.isOut)
    return { is: "paused", share: was?.is === "paused" ? was.share : timeLeftShare(b.runsOutAt, now) };
  return b.runsOutAt > now ? { is: "emptying" } : null;
}
var timedButtons = (blocks) => blocks.flatMap((b) => b.kind === "row" ? b.buttons : []).filter((b) => b.runsOutAt !== undefined);
var timeEndsAt = (block) => timedButtons(block ? [block] : []).find((b) => !b.isOut && !b.isSpent)?.runsOutAt;
function timeLeftDraws(blocks, drawn, now) {
  return new Map(timedButtons(blocks).flatMap((b) => {
    const left = timeLeftOf(b, drawn, now);
    return left ? [[b.id, left]] : [];
  }));
}
function timeLeftNextAt(blocks, now) {
  const timed = timedButtons(blocks);
  const running = timed.filter((b) => !b.isOut && !b.isSpent && (b.runsOutAt ?? 0) > now);
  const ends = running.map((b) => Math.min(b.runsOutAt ?? 0, now + TIME_LEFT_STEP_MS));
  return ends.length > 0 ? Math.min(...ends) : null;
}

// src/paint-timer.ts
var TIMED_W = 64;
var TIMED_H = LINE_HEIGHT;
var BORDER_PT = 1;
var FILL_W = TIMED_W - 2 * BORDER_PT;
var FILL_H = TIMED_H - 2 * BORDER_PT;
function withShare(fill, widthOf, left, runsOutAt, now) {
  if (left.is === "paused")
    return fill.w(widthOf(left.share));
  const step = Math.min(TIME_LEFT_STEP_MS, Math.max(0, runsOutAt - now));
  return fill.w(widthOf(timeLeftShare(runsOutAt, now + step))).transition("width", { duration: step, easing: "linear" });
}
function timeLeftEl(id, left, runsOutAt, now, t) {
  const cut = div4().id(`time left ${id}`).absolute().top(0).left(0).h(FILL_H).overflow_hidden().child(div4().w(FILL_W).h(FILL_H).rounded(FILL_H / 2).bg(timeLeftFillOf(t)));
  return withShare(cut, (share) => share * FILL_W, left, runsOutAt, now);
}
var quietTimedKey = (buttonId) => `quiet timed ${buttonId}`;
function quietTimeLeftEl(id, left, runsOutAt, now, t, buttonW) {
  const fill = div4().id(`time left ${id}`).absolute().top(0).left(0).h(TIMED_H).rounded(FILL_RADIUS).bg(timeLeftFillOf(t));
  return withShare(fill, (share) => buttonW === undefined ? `${share * 100}%` : share * buttonW, left, runsOutAt, now);
}

// src/paint-parts.ts
function buttonEl(planned, p, isInert = false, canWrap = false, under, room) {
  const { t } = p;
  const drawnAt = p.drawnAt();
  const isTimeOver = planned.runsOutAt !== undefined && !planned.isOut && planned.runsOutAt <= drawnAt;
  const b = isTimeOver ? { ...planned, isSpent: true } : planned;
  const label = shownLabel(b, p, room);
  const isPill = b.emphasis !== "quiet";
  const runsOutAt = b.runsOutAt;
  const left = b.isSpent ? undefined : p.timeLeft.get(b.id);
  const isWrapping = canWrap && runsOutAt === undefined;
  const isQuietTimed = runsOutAt !== undefined && !isPill && !b.isSpent;
  const base = h_flex2().id(`button ${b.id}`).when(!isWrapping, (e) => e.flex_none().h(runsOutAt === undefined ? BUTTON_H : TIMED_H)).when(isWrapping, (e) => e.flex_shrink_1().min_w(0).min_h(BUTTON_H).py(BUTTON_PAD_Y)).items_center().when(isPill, (e) => e.justify_center()).when(!b.isSpent, (e) => e.accessibility_label(b.label)).when(runsOutAt !== undefined, (e) => e.relative()).when(runsOutAt !== undefined && isPill, (e) => e.w(TIMED_W)).when(isQuietTimed, (e) => e.on_size_change(p.sizeReport(quietTimedKey(b.id), true))).when(left !== undefined, (e) => {
    if (!left)
      return e;
    const at = runsOutAt ?? 0;
    return e.child(isPill ? timeLeftEl(b.id, left, at, p.now, t) : quietTimeLeftEl(b.id, left, at, p.now, t, p.heights.widthOf(quietTimedKey(b.id))));
  }).child(isWrapping ? div5().min_w(0).whitespace_normal().child(label) : labelEl({ ...b, label }));
  const shaped = !isPill ? base.px(TEXT_PILL_PAD_X).ml(-TEXT_PILL_PAD_X).mr(TEXT_PILL_PAD_X).rounded(FILL_RADIUS) : runsOutAt === undefined ? base.px(BUTTON_PAD_X).rounded(BUTTON_H / 2).border_1() : base.rounded(TIMED_H / 2).border_1();
  const fadesFrom = { fades: p.fades, now: isTimeOver ? Math.max(p.now, drawnAt) : p.now };
  const timedEl = (el, opacity, duration) => runsOutAt === undefined ? el.opacity(opacity) : fadeEl(el, `timed ${b.id}`, opacity, { duration, isStopped: isInert }, fadesFrom);
  if (b.isOut && under)
    return shaped.border_color(t.input).text_color(supportingOf(t, under)).disabled(true);
  if (b.isOut)
    return timedEl(shaped.border_color(t.input).text_color(t.muted), OUT_OPACITY, 0).disabled(true);
  const inTone = b.emphasis === "primary" ? shaped.border_color(t.solid).bg(t.solid).text_color(t.solid_foreground) : b.emphasis === "normal" ? shaped.border_color(t.input).text_color(t.foreground) : shaped.text_color(t.muted);
  if (b.isSpent)
    return timedEl(inTone, 0, LEAVE_FADE_MS);
  const shownEl = (el) => runsOutAt === undefined ? el : timedEl(el, 1, 0);
  if (isInert)
    return shownEl(inTone);
  const live = b.emphasis === "primary" ? inTone.hover((s) => s.bg(filledHoverOf(t)).border_color(filledHoverOf(t))).active((s) => s.bg(filledPressedOf(t)).border_color(filledPressedOf(t))) : b.emphasis === "normal" ? inTone.hover((s) => s.bg(t.hover)).active((s) => s.bg(pressedFillOf(t))) : inTone.hover((s) => s.text_color(t.foreground)).active((s) => s.text_color(t.foreground).bg(pressedFillOf(t)));
  return shownEl(live).on_click((e, cx) => {
    cx.stop_propagation();
    const isSecondClick = e.click_count > 1;
    if (!isSecondClick)
      p.press(b, cx, e.modifiers.alt);
  });
}
var lineEndButtonEls = (buttons, p, isInert, fillPad) => buttons.map((b, i) => {
  const el = buttonEl(b, p, isInert);
  const isLastQuiet = b.emphasis === "quiet" && i === buttons.length - 1;
  const before = buttons[i - 1];
  const isBesidePill = before !== undefined && before.emphasis !== "quiet";
  return isLastQuiet ? el.px(fillPad).ml(isBesidePill ? 0 : -fillPad).mr(-fillPad) : el;
});
var markedKey = (b) => `marked ${b.id} ${b.label}`;
var markedLabelEls = (buttons, p) => buttons.flatMap((b) => b.unmarkedLabel === undefined ? [] : [
  h_flex2().id(markedKey(b)).absolute().top(0).left(0).opacity(0).h(0).whitespace_nowrap().px(BUTTON_PAD_X).border_1().child(b.label).on_size_change(p.sizeReport(markedKey(b), true))
]);
function shownLabel(b, p, room) {
  if (b.unmarkedLabel === undefined || room === undefined)
    return b.label;
  const width = p.heights.widthOf(markedKey(b));
  return actionLabel({ label: b.unmarkedLabel, isPrimary: true, isOut: b.isOut }, () => width !== undefined && width <= room);
}
var labelEl = (b) => b.labels ? v_flex2().items_center().child(b.label).children(b.labels.filter((l) => l !== b.label).map((l) => div5().invisible().h(0).child(l))) : b.label;
var OUT_OPACITY = 0.5;
var buttonsEl = (buttons, p, indent, isInert = false, followsAnswers = false, above = CONTROL_GAP, shown = (_, el) => el, width, endGap) => {
  const inertOf = (b) => typeof isInert === "boolean" ? isInert : isInert(b);
  const outdent = followsAnswers ? BUTTON_LABEL_X : 0;
  const followUps = buttons.filter((b) => b.isFollowUp);
  const others = buttons.filter((b) => !b.isFollowUp);
  const lastPill = others.findLastIndex((b) => b.emphasis !== "quiet");
  const upToLastPill = others.slice(0, lastPill + 1);
  const recommended = others.filter((b) => b.unmarkedLabel !== undefined);
  const room = width === undefined ? undefined : Math.max(0, width - (indent - outdent));
  const quietCount = others.length - upToLastPill.length;
  const isGroupOneButton = quietCount + followUps.length === 1;
  const canSplitGroup = lastPill >= 0 && quietCount > 0 && !isGroupOneButton;
  const isAnyTimed = others.some((b) => b.runsOutAt !== undefined);
  const areWidthsRead = canSplitGroup && !isAnyTimed && room !== undefined;
  const fitCount = areWidthsRead ? besidePillCount(others, lastPill, p, room) : null;
  const besidePill = canSplitGroup ? fitCount ?? quietCount : 0;
  const isPlaceUnknown = areWidthsRead && fitCount === null && outdent > 0;
  const firstLines = others.slice(0, upToLastPill.length + besidePill);
  const quietAtEnd = others.slice(firstLines.length);
  const firstInGroup = quietAtEnd[0] ?? followUps[0];
  const outdentOf = (b) => b === firstInGroup ? outdent : 0;
  const otherEl = (b) => {
    const el = buttonEl(b, p, inertOf(b), true, undefined, room).when(areWidthsRead, (e) => e.on_size_change(p.sizeReport(buttonWidthKey(b), true)));
    return buttonGuardEl(el, b, p, inertOf(b), b.runsOutAt === undefined, undefined, outdentOf(b));
  };
  const firstLinesEl = (b) => {
    const isUnseen = isPlaceUnknown && !upToLastPill.includes(b);
    return shown(b, otherEl(b).pb(CONTROL_GAP).mb(0)).when(isUnseen, (e) => e.opacity(0));
  };
  const followUpEl = (b) => shown(b, buttonGuardEl(buttonEl(b, p, inertOf(b)), b, p, inertOf(b), false, 0, outdentOf(b)));
  const followUpsEl = h_flex2().relative().flex_wrap().items_center().gap_x(CONTROL_GAP).gap_y(INSIDE_GAP).children(followUps.map(followUpEl)).children(edgeGuardEls(followUps, p, followUps.every(inertOf)));
  return h_flex2().flex_wrap().items_start().gap_x(CONTROL_GAP).pt(above).pl(indent - outdent).mb((endGap ?? 0) - CONTROL_GAP).when(recommended.length > 0, (e) => e.relative().children(markedLabelEls(recommended, p))).children(firstLines.map(firstLinesEl)).when(quietAtEnd.length + followUps.length > 0, (e) => e.child(h_flex2().flex_wrap().items_start().min_w(0).ml(outdent).gap(CONTROL_GAP).pb(endGap === undefined ? CONTROL_GAP : 0).children(quietAtEnd.map((b) => shown(b, otherEl(b)))).when(followUps.length > 0, (x) => x.child(followUpsEl))));
};
var isCheckbox = (m) => m?.text === TASK_MARK.mark;
function markGlyphEl(m, t, tint = null) {
  const color = tint ?? (m === null || m.tone === null ? t.muted : colorOf(t, m.tone));
  if (isCheckbox(m))
    return checkboxEl(color);
  return div5().flex_none().text_color(color).when(m?.isRunning === true, (e) => e.loop("opacity", { from: 1, to: 0.3, period: RUNNING_PULSE_MS })).child(m?.text ?? "");
}
var markEl = (m, t, tint = null) => isCheckbox(m) ? h_flex2().w(MARK_W).h(LINE_HEIGHT).flex_none().items_center().child(markGlyphEl(m, t, tint)) : markGlyphEl(m, t, tint).w(MARK_W);
var lineEl = (text, color, indent = MARK_W) => div5().pl(indent).pt(INSIDE_GAP).whitespace_normal().text_color(color).child(text);
function nestedEl(el, id, depth, p, inset = 0) {
  const at = depth * p.step + inset;
  return el.id(scopedId(id, p)).relative().left(at).spring("left", HEIGHT_SPRING).pr(p.edge + p.insets.wrapOf(id, at, p.now));
}
var slidEl = (el, id, x, p) => div5().id(scopedId(id, p)).relative().left(x).spring("left", HEIGHT_SPRING).pr(p.insets.wrapOf(id, x, p.now)).child(el);
var handedFade = (handed) => ({ duration: handed.ms, easing: handed.isEasedIn ? "ease-in" : "ease-out" });
function handedEl(el, handed) {
  if (handed.ms > 0)
    return el.opacity(handed.opacity).transition("opacity", handedFade(handed));
  return handed.opacity === 1 ? el : el.opacity(handed.opacity);
}
var stillEl = (el, id, opacity, p) => handedEl(el, p.fades.still(id, opacity, p.now));
function goingEl(el, id, p, otherwise, isFollowing) {
  const taken = { el: null, handed: null };
  const takes = () => {
    taken.el = otherwise(el);
    taken.handed = p.fades.elementHandedOf(id) ?? { opacity: 1, ms: 0 };
    return taken.handed;
  };
  const handed = p.fades.goes(id, p.now, isFollowing ? takes : undefined);
  if (handed === null)
    return otherwise(el);
  return taken.el !== null && taken.handed === handed ? taken.el : handedEl(el, handed);
}
var boxOpensAt = (p, box, to, waitMs) => p.boxes.aimedAt(box, to, p.now) + waitMs;
function fadeEl(el, name, opacity, glide, p, id) {
  const startsAt = glide.startsAt ?? p.now;
  const fade = p.fades.fade(name, opacity, glide.duration, startsAt, p.now, glide.isStopped, glide.isEasedIn);
  const handed = id === undefined ? fade : p.fades.join(id, name, p.now);
  return el.opacity(handed.opacity).transition("opacity", handedFade(handed));
}
function fadedLabel(el, name, motion, p) {
  return fadeEl(el.id(name), name, motion.opacity ?? 1, { duration: motion.fadeMs, startsAt: motion.startsAt ?? p.now }, p);
}

// src/paint-tab-count.ts
import { div as div6 } from "gpui-kit";
import { h_flex as h_flex3 } from "gpui-base";
function countEl(tab, tone, p) {
  const key = `count ${tab.id}`;
  const width = p.heights.widthOf(key);
  const boxWidth = { rest: undefined, opening: width ?? 0, fading: width ?? 0, closing: 0 }[tab.count];
  const isShown = tab.count === "rest" || tab.count === "opening" && width !== undefined;
  const startsAt = tab.count === "opening" ? boxOpensAt(p, `count box ${tab.id}`, boxWidth, enterDelayMs(width ?? 0)) : p.now;
  const glide = { duration: isShown ? ENTER_FADE_MS : LEAVE_FADE_MS, startsAt };
  const text = div6().id(key).font_normal().text_color(colorOf(p.t, tone)).child(tab.badge ?? "");
  return h_flex3().id(`count box ${tab.id}`).flex_none().overflow_hidden().spring("width", HEIGHT_SPRING).when(boxWidth !== undefined, (e) => e.w(boxWidth ?? 0)).child(div6().flex_none().pl(SMALL_GAP).on_size_change(p.sizeReport(key, true)).child(fadeEl(text, key, isShown ? 1 : 0, glide, p)));
}

// src/paint-chrome.ts
function tabsEl(tabs, p) {
  const { t } = p;
  const wordsWidth = p.heights.widthOf(TAB_WORDS);
  const isWordsFit = wordsWidth === undefined || wordsWidth <= p.tabRowRoom;
  const { naming } = fitTabs([p.tabRowRoom], (name) => name === "symbols" || isWordsFit);
  return h_flex4().relative().flex_none().when(naming === "symbols", (e) => e.flex_wrap()).px(FILL_INSET).pt(EDGE).pb(CONTROL_GAP).gap_x(SMALL_GAP).gap_y(CONTROL_GAP).items_center().children(tabs.map((tab) => {
    const isTabSelected = tab.isSelected;
    const isCountGone = tab.count === "fading" || tab.count === "closing";
    return h_flex4().id(`tab ${tab.id}`).h(BUTTON_H).px(FILL_PAD_X_PT).items_center().rounded(FILL_RADIUS).accessibility_label(tab.badge && !isCountGone ? `${tab.label}, ${tab.badge}` : tab.label).when(isTabSelected, (e) => e.bg(t.raised).text_color(t.foreground).font_semibold()).when(!isTabSelected, (e) => e.text_color(t.muted).hover((s) => s.text_color(t.foreground)).active((s) => s.text_color(t.foreground).bg(pressedFillOf(t)))).when(naming === "symbols", (e) => e.tooltip(tab.label)).on_click((_e, cx) => p.pick(tab.id, cx)).child(tabName(tab, naming)).when(tab.badge !== null, (e) => e.child(countEl(tab, tabToneOf(tab.id), p)));
  })).child(tabWordsEl(tabs, p));
}
var tabToneOf = (tab) => tab === "overview" ? null : tab;
var TAB_WORDS = "tab words";
function tabWordsEl(tabs, p) {
  return h_flex4().id(TAB_WORDS).absolute().top(0).left(0).opacity(0).whitespace_nowrap().gap_x(SMALL_GAP).font_semibold().on_size_change(p.sizeReport(TAB_WORDS, true)).children(tabs.map((tab) => h_flex4().flex_none().px(FILL_PAD_X_PT).child(tab.label).when(tab.badge !== null, (e) => e.child(div7().pl(SMALL_GAP).font_normal().child(tab.badge ?? "")))));
}
var withWholeCommand = (text) => text.replaceAll(OPEN_HERE_COMMAND, OPEN_HERE_COMMAND.replace("/", "/⁠").replace(" ", " "));
var BANNER_TONES2 = { error: "error", warning: "warning", notice: "notice", ask: "notice" };
var toneOf2 = (b, t) => colorOf(t, BANNER_TONES2[b.tone]);
var bannerFillOf = (b, t) => tint(toneOf2(b, t), 0.09);
function bannerEl(b, p, buttons = [], under = null, after, areButtonsUnder = false) {
  const { t } = p;
  const tone = toneOf2(b, t);
  const lead = div7().font_semibold().text_color(tone).child(b.lead);
  const text = v_flex3().flex_1().min_w(0).whitespace_normal().child(after ? h_flex4().child(lead).child(div7().text_color(t.muted).child(after)) : lead).when(b.body !== null, (e) => e.child(div7().child(withWholeCommand(b.body ?? ""))));
  const row = (areButtonsUnder ? v_flex3().items_start() : h_flex4().items_center()).gap(INSET).child(text).when(buttons.length > 0, (e) => e.child(h_flex4().flex_none().gap(CONTROL_GAP).children(buttons)));
  return v_flex3().mx(FILL_INSET).px((isOnCards(p) ? CARD_PAD_X_PT : FILL_PAD_X_PT) - CARD_BORDER_PT).py(BANNER_PAD_Y_PT).rounded(BOX_RADIUS).border_1().border_color(tint(tone, 0.3)).bg(bannerFillOf(b, t)).child(row).children(under ? [under] : []);
}
var sessionNoteEl = (text, p) => div7().px(p.edge).pt(EDGE).whitespace_normal().text_color(p.t.muted).child(text);
var FILL = PathBuilder.fill().add_polygon([
  [0, 0],
  ["100%", 0],
  ["100%", "100%"],
  [0, "100%"]
], true).build();
var SCROLL_FADES = { top: "scroll fade top", bottom: "scroll fade bottom" };
function scrollFadeEl(p, edge, isShown) {
  const isTop = edge === "top";
  const fade = Background.linear_gradient(isTop ? 180 : 0, tint(p.t.background, 1), tint(p.t.background, 0));
  const name = SCROLL_FADES[edge];
  const glide = { duration: isShown ? ENTER_FADE_MS : LEAVE_FADE_MS };
  const path = window.paint_path(FILL, fade).id(name);
  return fadeEl(path, name, isShown ? 1 : 0, glide, p).absolute().left(0).right(0).when(isTop, (e) => e.top(0).h(EDGE)).when(!isTop, (e) => e.bottom(0).h(END_SPACE));
}

// src/paint-space.ts
import { div as div11 } from "gpui-kit";
import { v_flex as v_flex4 } from "gpui-base";

// src/card-block.ts
var isCardName = (b) => b.kind === "card" && ("isInside" in b) && !b.isInside;

// src/paint-gaps.ts
var isSettledPr = (b) => b.kind === "row" && b.settled !== null && b.id.startsWith("pr:");
var isMilestone = (b) => ("path" in b) && b.path?.is === "milestone";
function padOf(b) {
  if (isSettledPr(b) || isMilestone(b))
    return 0;
  if (b.kind === "heading" && b.opens !== undefined)
    return LINK_PAD;
  if (b.kind === "card")
    return b.isInside ? ROW_PAD_PT : LINK_PAD;
  if (b.kind === "underway")
    return isCardStart(b) ? CARD_PAD_TOP_PT : ROW_PAD_PT;
  return PADDED_KINDS.has(b.kind) ? ROW_PAD_PT : 0;
}
var PADDED_KINDS = new Set(["row", "fold", "cardMore"]);
var firstLineAt = (b) => padOf(b) + (isCardStart(b) ? CARD_BORDER_PT : 0);
var LIST_MARGIN_TO_TEXT = LIST_MARGIN + ROW_PAD_PT;
var isTitle = (b) => b.kind === "heading" && !b.isLabel || b.kind === "caption";
var isOneLineRow = (r) => !r.isSelected && r.body.length === 0 && r.settled === null && r.feedback === null && r.heldLine === undefined;
function isOneLine(b) {
  if (b.kind === "status")
    return b.under.length === 0 && !b.was && b.buttons.length === 0;
  if (b.kind === "row")
    return isOneLineRow(b);
  return b.kind === "note" || b.kind === "fold";
}
var depthOf = (b) => ("depth" in b) ? b.depth : 0;
function itemGap(prev, b) {
  if (isOneLine(prev) && isOneLine(b))
    return LIST_GAP;
  return depthOf(b) > 0 ? CHILD_GAP : ITEM_GAP;
}
function gapBetween(prev, b) {
  if ("gapAbove" in b && b.gapAbove !== undefined)
    return b.gapAbove;
  if (isMilestone(prev))
    return isMilestone(b) ? LIST_GAP : HEAD_GAP;
  if (isTitle(prev))
    return LIST_MARGIN_TO_TEXT;
  const isLabelled = prev.kind === "heading" || prev.kind === "rule" && prev.text !== null;
  if (isLabelled)
    return HEAD_GAP;
  if (prev.kind === "rule" || b.kind === "rule")
    return SECTION_GAP / 2;
  if (prev.kind === "note" && prev.isHead && b.kind === "note" && b.isHead)
    return INSIDE_GAP;
  if (prev.kind === "line" && b.kind === "line")
    return CONTROL_GAP;
  if (prev.kind === "banner" && b.kind === "banner")
    return BANNER_GAP;
  if (prev.kind === "line" || prev.kind === "banner" || b.kind === "heading")
    return SECTION_GAP;
  return itemGap(prev, b);
}
function gapInCard(prev, b) {
  if (b.kind !== "card")
    return 0;
  const isAmongOneLiners = b.isOneLine && prev.kind === "card";
  return isAmongOneLiners ? 0 : CARD_COORDINATOR_GAP_PT;
}
function aboveOf(prev, b, section) {
  if (prev === null)
    return 0;
  if (b.cardId !== undefined && prev.cardId === b.cardId)
    return gapInCard(prev, b);
  if (isCardName(prev))
    return HEAD_GAP;
  if (isCardName(b) && prev.cardId !== undefined)
    return CARD_GAP_PT;
  const gap = section ?? gapBetween(prev, b);
  return Math.max(0, gap - padOf(prev) - firstLineAt(b));
}
function spacesOf(blocks, isShut, formOf = (b) => b) {
  const out = [];
  let prev = null;
  let section = null;
  for (const b of blocks) {
    if (b.kind === "gap") {
      if (isShut(b))
        continue;
      section = prev === null ? null : b.isMilestoneStep ? ITEM_GAP : SECTION_GAP;
      continue;
    }
    if (isShut(b)) {
      out.push({ block: b, above: 0 });
      continue;
    }
    const form = formOf(b);
    out.push({ block: b, above: aboveOf(prev, form, section) });
    prev = form;
    section = null;
  }
  return out;
}

// src/paint-row-mark.ts
import { div as div8 } from "gpui-kit";
var MARK = "selected row mark";
var ROUNDING = 1;
function rowMark2({ block, above, height = 0, isSettled }, room) {
  const hasField = block.kind === "row" && block.field !== null;
  const shown = room === null ? height : Math.max(0, Math.min(height, Math.floor(room) - ROUNDING));
  const top = above - EDGE + (hasField ? height - shown : 0);
  const tall = EDGE + shown + END_SPACE;
  return {
    key: MARK,
    isMeasured: isSettled && height > 0,
    draw: () => div8().id(MARK).flex_none().mt(top).h(tall).mb(-top - tall)
  };
}
var isMark = (row) => row.key === MARK;

// src/panel-space.ts
var spaceNow = (s, now) => aimNow(s, now);
var isGrowingFrom = (rest, space) => rest !== null && space.to > rest.to + HEIGHT_SPRING.epsilon;
var aimSpace = (last, to, now) => reAimSpring(last, to, now);
var spaceFadesAt = (space) => space.at + Math.max(NEXT_FRAME_MS, enterDelayMs(space.to, space.from));

// src/under-line.ts
var LEAVE_ENDS_MS = NEXT_FRAME_MS + LEAVE_FADE_MS;
var restsAfter = (u) => u.waitMs === undefined ? ROW_STATE_MS.entering : u.waitMs + ENTER_FADE_MS;
var lineOf3 = (b) => {
  if (b.kind === "row")
    return isStatusUnder(b) ? b.feedback : null;
  const feedback = b.kind === "empty" ? b.under?.feedback ?? null : null;
  return feedback && { ...feedback, source: feedback.source ?? null };
};
var stepUnder = (last, b, now, isInput = false, height, was, isAnswer = false) => stepLine(last, lineOf3(b), b.kind === "empty" || b.kind === "row" && isOpenRow(b) && !b.settled && !(was?.kind === "row" && was.settled), now, isInput, (x, y) => statusKindOf(x) === statusKindOf(y) || x.text === y.text, height, isAnswer);
function stepRowLabel(last, was, b, now) {
  if (was?.kind !== "row" || b.kind !== "row")
    return null;
  const labelOf = b.settled ? (r) => r.settled?.label : (r) => r.field?.buttons.find((b) => b.does.is === "leave")?.label;
  const before = labelOf(was);
  const after = labelOf(b);
  if (before === undefined || after === undefined || !last && before === after)
    return null;
  const previous = last ?? { line: before, since: -Infinity, isLeaving: false, isInput: false };
  const changed = stepLine(previous, after, true, now, false, (x, y) => x === y);
  return underMotion(changed, now)?.opacity == null ? null : changed;
}
function stepLine(last, line, isSameForm, now, isInput, isSameLine = () => true, height, isAnswer = false) {
  const isPress = isInput && !isAnswer;
  const isReplaced = last !== null && line !== null && !isSameLine(last.line, line) && isSameForm && !isPress;
  if (last?.next !== undefined || isReplaced && (last.isLeaving || isShown(last, now, height)))
    return replaced(last, line, isSameForm, now, isInput, isSameLine, isPress);
  if (line && last?.isLeaving)
    return cameBack(line, now, isInput);
  if (!line)
    return leaving(last, isSameForm, now, isInput);
  if (!last)
    return { line, since: now, isLeaving: false, isInput };
  if (isSameLine(last.line, line))
    return { ...last, line };
  const waitMs = last.waitMs === undefined ? 0 : last.since + last.waitMs - now;
  const isEntering = now < last.since + restsAfter(last);
  return {
    line,
    since: now,
    isLeaving: false,
    isInput: isInput || isEntering && last.isInput,
    ...isEntering && waitMs > 0 ? { waitMs } : {}
  };
}
function isShown(u, now, height) {
  const fadesInAt = u.waitMs === undefined && height !== undefined ? u.since + NEXT_FRAME_MS + enterDelayMs(height) : u.since + (u.waitMs ?? restsAfter(u));
  return u.isBack === true || now >= u.since + restsAfter(u) || now > fadesInAt;
}
function replaced(last, line, isSameForm, now, isInput, isSameLine, isPress) {
  const { next: _, ...old } = last;
  if (!line)
    return leaving(old, isSameForm, now, isInput);
  if (isSameLine(old.line, line))
    return old.isLeaving ? cameBack(line, now, isInput) : { ...old, line };
  if (isPress || !isSameForm)
    return { line, since: now, isLeaving: false, isInput };
  if (!old.isLeaving)
    return { ...old, since: now, isLeaving: true, next: line };
  if (now < old.since + LEAVE_ENDS_MS)
    return { ...old, next: line };
  return { line, since: now, isLeaving: false, isInput: false, keepsSpace: true };
}
var cameBack = (line, now, isInput) => isInput ? { line, since: now, isLeaving: false, isInput, waitMs: NEXT_FRAME_MS } : { line, since: now, isLeaving: false, isInput, isBack: true };
function leaving(last, isSameForm, now, isInput) {
  if (!last || !isSameForm || isInput)
    return null;
  if (!last.isLeaving)
    return { ...last, since: now, isLeaving: true };
  return now < last.since + LEAVE_ENDS_MS ? last : null;
}
function underMotion(u, now) {
  if (!u)
    return null;
  const isStart = now === u.since;
  const at = (opacity, fadeMs, startsAt = now, isNew = false) => ({
    line: u.line,
    opacity,
    fadeMs,
    startsAt,
    isNew
  });
  if (u.isLeaving)
    return at(isStart ? 1 : 0, LEAVE_FADE_MS);
  if (now >= u.since + restsAfter(u))
    return at(null, 0);
  if (u.isBack)
    return at(1, ENTER_FADE_MS);
  if (isStart)
    return at(u.isInput ? FAINT_OPACITY : 0, 0, now, u.waitMs === undefined && !u.keepsSpace);
  return at(1, ENTER_FADE_MS, u.waitMs === undefined ? null : u.since + u.waitMs);
}
function underPushMs(last, b, space) {
  if (b.kind === "empty" && last?.block.kind === "empty")
    return b.under?.field != null && last.block.under?.field == null ? HEIGHT_SETTLE_MS - ENTER_FADE_MS : null;
  if (!last || b.kind !== "row" || last.block.kind !== "row")
    return null;
  if (isGrowingFrom(last.restSpace, space))
    return enterDelayMs(space.to, space.from);
  return b.field !== null && last.block.field === null ? HEIGHT_SETTLE_MS - ENTER_FADE_MS : null;
}
function pushUnder(u, waitMs, now) {
  if (!u || u.isLeaving || waitMs === null)
    return u;
  const isHidden = now < u.since + restsAfter(u) && !u.isInput && !u.isBack;
  return { line: u.line, since: now, isLeaving: false, isInput: !isHidden, waitMs };
}
function underFadesAt(u, height) {
  if (!u || u.isLeaving || u.isBack)
    return null;
  return u.waitMs === undefined ? u.since + NEXT_FRAME_MS + enterDelayMs(height ?? 0) : u.since + u.waitMs;
}
var underTimes = (u) => !u ? [] : u.isLeaving ? [u.since + NEXT_FRAME_MS, u.since + LEAVE_ENDS_MS] : [u.since + NEXT_FRAME_MS, u.since + restsAfter(u)];
var underId = (id) => `status ${id}`;

// src/pr-status.ts
var lineOf4 = (b) => b.kind === "pr" && (b.status !== null || b.unlisted.length > 0) ? { status: b.status, unlisted: b.unlisted } : null;
function stepPrLine(last, line, b, now, isFirst, isInput, isSameLine, isAnswer = false) {
  if (isFirst)
    return line && { line, since: -Infinity, isLeaving: false, isInput: false };
  return stepLine(last, line, b.kind === "pr", now, isInput, isSameLine, undefined, isAnswer);
}
var isDone = (r) => isDoneResult(shownResultOf(r));
var isSameResult = (a, b) => a.tone === b.tone && isDone(a) === isDone(b);
var partsOf2 = (l) => [...l.status ? [l.status.text] : [], ...l.unlisted];
var isSameStatus = (a, b) => partsOf2(b).length >= partsOf2(a).length;
var doesOf2 = (b) => JSON.stringify(b.does);
var isSameButtons = (a, b) => a.length <= b.length && a.every((x, i) => b[i] !== undefined && doesOf2(x) === doesOf2(b[i]));
function stepAdded2(last, buttons, now) {
  const was = last?.buttons ?? null;
  const isKept = buttons !== null && was !== null && buttons.since === was.since && !buttons.isLeaving;
  if (!isKept || buttons.next !== undefined || was.next !== undefined)
    return [];
  const has = buttons.line.map(doesOf2);
  const had = was.line.map(doesOf2);
  const still = (last?.added ?? []).filter((u) => has.includes(u.line) && now < u.since + ROW_STATE_MS.entering);
  const came = has.filter((does) => !had.includes(does));
  return [...still, ...came.map((line) => ({ line, since: now, isLeaving: false, isInput: false }))];
}
var stepPrStatus = (last, b, now, isFirst) => stepPrLine(last, lineOf4(b), b, now, isFirst, false, isSameStatus);
function stepPrTail(last, b, now, isFirst, isInput, isAnswer = false) {
  const pr = b.kind === "pr" ? b : null;
  const buttons = pr && pr.buttons.length > 0 ? pr.buttons : null;
  const line = stepPrLine(last?.buttons ?? null, buttons, b, now, isFirst, false, isSameButtons);
  return {
    error: stepPrLine(last?.error ?? null, pr?.error ?? null, b, now, isFirst, isInput, undefined, isAnswer),
    buttons: line,
    result: stepPrLine(last?.result ?? null, pr?.feedback ?? null, b, now, isFirst, isInput, isSameResult, isAnswer),
    added: isFirst ? [] : stepAdded2(last, line, now)
  };
}
var prTailId = (part, id) => `status ${part} ${id}`;
var PR_TAIL_PARTS = ["error", "buttons", "result"];
var prTailMotion = (t, now) => ({
  error: underMotion(t.error, now),
  buttons: underMotion(t.buttons, now),
  result: underMotion(t.result, now),
  added: (t.added ?? []).flatMap((u) => underMotion(u, now) ?? [])
});
var prTailTimes = (t) => t ? [
  ...underTimes(t.error),
  ...underTimes(t.buttons),
  ...underTimes(t.result),
  ...(t.added ?? []).flatMap(underTimes)
] : [];
function lineHeight(key, s, m, p, wasLeftOut = false) {
  if (!m || p.isAtOnce(key))
    return;
  return s === null || s.isNew ? 0 : p.heights.get(key) ?? (wasLeftOut ? undefined : 0);
}
var prStatusHeight = (b, m, p) => p.isNarrow ? undefined : lineHeight(underId(b.id), m?.status ?? null, m, p, p.wasLeftOut(b.id));
var prTailHeight = (b, part, m, p) => lineHeight(prTailId(part, b.id), m?.prTail?.[part] ?? null, m, p, p.wasLeftOut(b.id));

// src/title-cut.ts
var CLIPPED_HEIGHT = COLLAPSED_TITLE_LINES * LINE_PT;
var CUT_ROOM = CLIPPED_HEIGHT + 0.5;
var LINE_ROOM = LINE_PT + 0.5;
var END_PUNCTUATION = /[^\p{L}\p{N}\s]+$/u;
var wholeId = (id) => `whole title ${id}`;
var cutId = (id, cut) => `title cut "${cut}" ${id}`;
var bareOf = (title) => title.replace(END_PUNCTUATION, "");
var bareId = (id, bare) => `bare title "${bare}" ${id}`;
function isBareMeasured(r, sizes) {
  const width = sizes.widthOf(wholeId(r.id));
  return width !== undefined && sizes.widthOf(bareId(r.id, bareOf(r.title))) === width;
}
function lastWordAt(title) {
  const lastSpace = title.lastIndexOf(" ");
  if (lastSpace > 0)
    return lastSpace + 1;
  const bare = bareOf(title);
  const chars = [...bare];
  const lastChar = chars[chars.length - 1] ?? "";
  return bare.length > lastChar.length ? bare.length - lastChar.length : -1;
}
var wrappedTitleOf = (r, sizes) => sizes.once(`wrapped ${r.id} ${r.title}`, () => wrapTitle(r, sizes));
function wrapTitle(r, sizes) {
  const whole = sizes.get(wholeId(r.id));
  const bare = sizes.get(bareId(r.id, bareOf(r.title)));
  const at = lastWordAt(r.title);
  const isEndAlone = whole !== undefined && bare !== undefined && isBareMeasured(r, sizes) && whole > bare + 0.5 && at > 0;
  if (!isEndAlone)
    return r.title;
  const lineEnd = r.title[at - 1] === " " ? at - 1 : at;
  return `${r.title.slice(0, lineEnd)}
${r.title.slice(at)}`;
}
var isOneLineRow2 = (r) => r.settled !== null;
function isCutMeasured(r, sizes) {
  const width = sizes.widthOf(wholeId(r.id));
  return width !== undefined && wordCuts(r.title).every((cut) => sizes.widthOf(cutId(r.id, cut)) === width);
}
var cutTitleOf = (r, sizes) => sizes.once(`cut ${r.id} ${r.title}`, () => cutTitle(r, sizes));
function cutTitle(r, sizes) {
  const whole = sizes.get(wholeId(r.id));
  if (whole !== undefined && whole <= CUT_ROOM)
    return { text: wrappedTitleOf(r, sizes), isOneLine: false, isClipped: false, height: whole };
  if (whole === undefined || !isCutMeasured(r, sizes))
    return {
      text: wrappedTitleOf(r, sizes),
      isOneLine: false,
      isClipped: true,
      height: whole === undefined ? undefined : CLIPPED_HEIGHT
    };
  const heightOf = (cut) => sizes.get(cutId(r.id, cut)) ?? Infinity;
  const head = cutAtWord(r.title, (cut) => heightOf(cut) <= CUT_ROOM);
  if (head === null)
    return { text: r.title, isOneLine: true, isClipped: false, height: LINE_PT };
  const height = heightOf(`${head}…`);
  const lineEnd = r.title.indexOf(" ", head.length);
  if (height <= LINE_PT + 0.5 && lineEnd > 0)
    return {
      text: r.title.slice(0, lineEnd),
      secondLine: r.title.slice(lineEnd + 1),
      isOneLine: false,
      isClipped: false,
      height: CLIPPED_HEIGHT
    };
  return { text: `${head}…`, isOneLine: false, isClipped: false, height };
}
var oneLineTitleOf = (r, sizes) => sizes.once(`one line ${r.id} ${r.title}`, () => oneLineTitle(r, sizes));
function oneLineTitle(r, sizes) {
  const whole = sizes.get(wholeId(r.id));
  const isCutKnown = wordCuts(r.title).every((cut) => sizes.get(cutId(r.id, cut)) !== undefined);
  const isCut = whole !== undefined && whole > LINE_ROOM && isCutKnown;
  const head = isCut ? cutAtWord(r.title, (cut) => (sizes.get(cutId(r.id, cut)) ?? Infinity) <= LINE_ROOM) : null;
  return { text: head === null ? r.title : `${head}…`, isOneLine: true, isClipped: false, height: LINE_PT };
}
function shortTitleOf(r, fromShown, sizes) {
  const isOneLine = isOneLineRow2(r) || fromShown !== null && isOneLineRow2(fromShown);
  return isOneLine ? oneLineTitleOf(r, sizes) : cutTitleOf(r, sizes);
}
var fromShownOf = (s) => s !== null && s.inAt === null ? s.from : null;
function titleRestOf(b, swap, sizes) {
  if (b?.kind !== "row")
    return null;
  const short = shortTitleOf(b, fromShownOf(swap), sizes);
  return { isOpen: isOpenRow(b), isOneLine: short.isOneLine, height: short.height ?? LINE_PT };
}
var titleCopiesOf = (r, sizes) => sizes.once(`copies ${r.id} ${r.title}`, () => copyTitle(r, sizes));
function copyTitle(r, sizes) {
  const whole = sizes.get(wholeId(r.id));
  const mayWrap = whole === undefined || whole > LINE_ROOM;
  const bare = bareOf(r.title);
  const isBareDrawn = mayWrap && bare !== r.title && !isBareMeasured(r, sizes);
  const bareCopy = isBareDrawn ? [{ key: bareId(r.id, bare), text: bare }] : [];
  const isCutDrawn = whole !== undefined && whole > LINE_ROOM && !isCutMeasured(r, sizes);
  const cuts = isCutDrawn ? wordCuts(r.title).map((cut) => ({ key: cutId(r.id, cut), text: cut })) : [];
  return [{ key: wholeId(r.id), text: r.title }, ...bareCopy, ...cuts];
}
function workOutTitle(r, fromShown, sizes) {
  shortTitleOf(r, fromShown, sizes);
  wrappedTitleOf(r, sizes);
  titleCopiesOf(r, sizes);
}

// src/warning-line.ts
var warningOf2 = (b) => b.kind === "row" || b.kind === "pr" || b.kind === "line" ? b.warning ?? null : null;
var keepsForm = (b) => b.kind === "row" ? isOpenRow(b) && !b.settled : b.kind === "pr" || b.kind === "line";
function stepWarning(last, was, b, now, isFirst, isInput, isAnswer = false) {
  const line = warningOf2(b);
  const isNewForm = was === undefined || b.kind === "row" && !(was.kind === "row" && isOpenRow(was));
  if (line !== null && (isFirst || isNewForm))
    return { line, since: -Infinity, isLeaving: false, isInput: false };
  return stepLine(last, line, keepsForm(b), now, isInput, undefined, undefined, isAnswer);
}
var warningId = (id) => `warning ${id}`;
var warningBoxId = (id) => `warning box ${id}`;
var isWarningAtRest = (b, m) => b.kind === "row" && (m?.closing ?? m?.swap?.from ?? b) !== b;
var warningHeight = (id, m, p, isAtRest) => isAtRest || m?.warning?.opacity === null ? undefined : lineHeight(warningId(id), m?.warning ?? null, m, p);
function warningRise(b, m, p) {
  const isDrawn = b.kind === "pr" || b.kind === "line" || b.kind === "row" && isOpenRow(b) && !b.settled;
  const to = isDrawn ? warningHeight(b.id, m, p, isWarningAtRest(b, m)) : undefined;
  return to === undefined ? 0 : to - (p.heights.get(warningBoxId(b.id)) ?? 0);
}

// src/box-heights.ts
var titleHeightOf = (r, p) => {
  const m = p.motion.get(r.id);
  const rest = shortTitleOf(r, m?.swap?.from ?? null, p.heights).height;
  const measured = p.heights.get(titleId(r.id));
  if (!isOpenRow(r) && m?.isHeightHeld !== true)
    return p.heights.wasForming ? measured ?? rest : rest;
  return measured === undefined || rest === undefined ? measured : Math.max(measured, rest);
};
function fitHeight(b, m, p) {
  const id = b.id;
  const panel = m?.isPanelLeftOut ? p.heights.get(panelId(id)) ?? 0 : 0;
  const former = () => m?.former ? fitHeight(m.former, undefined, p) : undefined;
  if (b.kind === "pr") {
    const head = p.heights.get(prHeadId(id));
    const status = p.heights.get(underId(id));
    const tail = PR_TAIL_PARTS.map((part) => prTailHeight(b, part, m, p) ?? p.heights.get(prTailId(part, id)));
    const warning = p.heights.get(warningBoxId(id));
    if (head === undefined || status === undefined || warning === undefined || tail.some((h) => h === undefined))
      return former();
    const lines = tail.reduce((sum, h) => sum + (h ?? 0), warning + warningRise(b, m, p));
    return head + (prStatusHeight(b, m, p) ?? status) + lines;
  }
  if (b.kind !== "row") {
    const formKey = m?.blockSwap?.formKey ?? null;
    const measured = p.heights.get(formKey ?? id) ?? (formKey !== null ? m?.blockSwap?.fromHeight : undefined);
    return measured === undefined ? former() : measured - panel + warningRise(b, m, p);
  }
  const title = titleHeightOf(b, p);
  const rest = p.heights.get(restId(id));
  if (title === undefined || rest === undefined)
    return former();
  const rise = lineRise(b, p.now, p.heights) + addedRise(b, p.now, p.heights) + warningRise(b, m, p);
  const drop = heldLineDrop(b, p.now, p.heights) + droppedDrop(b, p.now, p.heights);
  return 2 * padOf(b) + title + rest - panel - drop + rise;
}
var contentBoxId = (id, m) => `fit ${m?.springId ?? id}`;
function contentBoxHeight(b, m, measured, p) {
  const isAtOnce = b.kind === "row" ? p.isAtOnce(titleId(b.id)) || p.isAtOnce(restId(b.id)) : p.isAtOnce(b.id);
  const atRest = isAtOnce || b.kind === "empty" ? undefined : measured;
  const isOpeningFromNone = m?.box === "open" && !isAtOnce && !p.wasLeftOut(b.id);
  const height = m?.box === "shut" ? 0 : isOpeningFromNone ? measured ?? 0 : atRest;
  const floor = m?.box === "shut" ? undefined : p.reflow.floorOf(b.id, p);
  return height === undefined || floor === undefined ? height : Math.max(height, floor);
}
var BANNER_SLACK_PX = 0.5;
function kindSizeOf(b, m, s, p) {
  const height = s.isOut ? undefined : s.formKey !== null ? p.heights.get(s.formKey) : fitHeight(b, { ...m, former: null }, p);
  const from = (s.formKey !== null ? s.fromHeight : fitHeight(s.from, undefined, p)) ?? height;
  const slackPx = b.kind === "banner" ? BANNER_SLACK_PX : undefined;
  return { height, from, boxAt: p.boxes.at(contentBoxId(b.id, m)) ?? p.now, slackPx };
}
var takesSizes = (motion, { isPageDue, newlySized }) => !isPageDue && [...motion].every(([id, m]) => !m.isPanelLeftOut && !(m.box && newlySized.has(id)));

// src/stroke-columns.ts
var pathColumn = (line) => line === null ? [] : [{ depth: 0, isDashed: line === "to-next" }];
function sideOf(b, by) {
  const path = "path" in b ? b.path : undefined;
  const tree = "tree" in b ? b.tree ?? [] : [];
  const line = path === undefined ? null : path.is === "work" ? path.line : by === 1 ? path.below : path.above;
  const isRun = (is) => is === "past" || is === "mid" || (by === 1 ? is === "down" : is === "last");
  return { line, depths: tree.filter((s) => isRun(s.is)).map((s) => s.depth) };
}
var columnsOf = (b, by) => {
  const { line, depths } = sideOf(b, by);
  return [...pathColumn(line), ...depths.map((depth) => ({ depth, isDashed: false }))];
};
var runsIn = (b) => columnsOf(b, -1);
var runsOn = (b) => columnsOf(b, 1);
var stepOf = (b, depth) => ("depth" in b) ? b.depth - depth : depth;
function losesAt(b, next, depth, by) {
  const was = sideOf(b, by);
  const now = sideOf(next, by);
  const isPathLost = depth === 0 && was.line !== null && now.line === null;
  const steps = new Set(now.depths.map((d) => stepOf(next, d)));
  return isPathLost || was.depths.some((d) => d === depth && !steps.has(stepOf(b, d)));
}
var depthOf2 = (b) => ("depth" in b) ? b.depth : 0;
function meetsAt(b, depth) {
  const tree = "tree" in b ? b.tree ?? [] : [];
  const isMilestone = "path" in b && b.path?.is === "milestone";
  return isMilestone && depth === 0 || tree.some((s) => s.depth === depth && s.is !== "past");
}
function nearestAround(is) {
  const above = [];
  const below = [];
  let last;
  for (const [j, isHere] of is.entries()) {
    above.push(last);
    if (isHere)
      last = j;
  }
  last = undefined;
  for (let j = is.length - 1;j >= 0; j--) {
    below[j] = last;
    if (is[j])
      last = j;
  }
  return { above, below };
}
function passingOf(blocks, isShut) {
  const ins = blocks.map(runsIn);
  const ons = blocks.map(runsOn);
  const depths = [...new Set([...ins, ...ons].flat().map((c) => c.depth))];
  const out = [];
  const has = (cs, depth) => cs?.some((c) => c.depth === depth) === true;
  const isNearest = (j, depth) => {
    const b = blocks[j];
    if (!b || b.kind === "gap" || isShut(b))
      return false;
    return depthOf2(b) <= depth || meetsAt(b, depth) || has(ins[j], depth) || has(ons[j], depth);
  };
  const isShutAt = blocks.map(isShut);
  const nearest = depths.map((depth) => nearestAround(blocks.map((_, j) => isNearest(j, depth))));
  for (const i of blocks.keys()) {
    out.push(depths.flatMap((depth, d) => {
      const from = nearest[d]?.above[i];
      const into = nearest[d]?.below[i];
      const isStartOnly = isShutAt[i] === true && !has(ins[i], depth);
      const isOwnLine = has(ons[i], depth) && !isStartOnly;
      if (isOwnLine || from === undefined || into === undefined || !has(ins[into], depth))
        return [];
      const c = [...ons[from] ?? [], ...out[from] ?? []].find((o) => o.depth === depth);
      return c ? [c] : [];
    }));
  }
  return out;
}

// src/paint-stroke-fades.ts
var strokeMovesOf = (blocks, motion) => blocks.map((b) => {
  const m = motion.get(b.id);
  const isMoving = m?.box != null;
  const isLeaving = m?.state === "leaving";
  return {
    isMoving,
    isLeaving: isMoving && isLeaving,
    isShut: m?.box === "shut",
    isGone: isMoving && isLeaving && m.box === "shut",
    isHiding: isMoving && (isLeaving || m.waitsForSpace),
    was: m?.reshapedFrom ?? null,
    reshapesTo: m?.reshapesTo ?? null
  };
});
function strokeFadesOf(blocks, passing, moves, fades, still, goes) {
  const none = still(1);
  const hidden = still(0);
  const depths = (cs, i) => new Set([...cs, ...passing[i] ?? []].map((c) => c.depth));
  const ins = blocks.map((b, i) => depths(runsIn(b), i));
  const ons = blocks.map((b, i) => depths(runsOn(b), i));
  const isPassed = (j, depth) => {
    const b = blocks[j];
    return b !== undefined && ins[j]?.has(depth) === true && ons[j]?.has(depth) === true && !meetsAt(b, depth);
  };
  const isGainedAt = (j, depth, by) => {
    const b = blocks[j];
    const was = moves[j]?.was;
    return b !== undefined && was != null && losesAt(b, was, depth, by);
  };
  const isLostAt = (j, depth, by) => {
    const b = blocks[j];
    const next = moves[j]?.reshapesTo;
    return b !== undefined && next != null && losesAt(b, next, depth, by);
  };
  const takesRoom = (i) => !moves[i]?.isShut || moves[i]?.isGone === true;
  const walk = (i, depth, by) => {
    let first = null;
    let shut = null;
    let isCut = false;
    let isLeftBehind = false;
    for (let j = i + by;j >= 0 && j < blocks.length; j += by) {
      const move = moves[j];
      if (move?.isGone) {
        isLeftBehind ||= (by === 1 ? ins[j] : ons[j])?.has(depth) === true;
        continue;
      }
      const isRunInto = (by === 1 ? ins[j] : ons[j])?.has(depth) === true;
      if (move?.isShut && takesRoom(i)) {
        if (isRunInto)
          shut ??= j;
        continue;
      }
      if (!isRunInto)
        break;
      isCut ||= isLostAt(j, depth, by === 1 ? -1 : 1);
      if (!move?.isMoving && !isPassed(j, depth)) {
        const isGained = isGainedAt(i, depth, by) || isGainedAt(j, depth, by === 1 ? -1 : 1);
        const isShownHere = moves[i]?.isMoving === true && !moves[i]?.isGone;
        const comesWith = first ?? (isShownHere ? i : null);
        return isGained && comesWith !== null ? { stays: false, first, end: comesWith, isCut, meets: j, isOnlyLeft: false } : { stays: true, first, end: null, isCut, meets: j, isOnlyLeft: false };
      }
      if (!move?.isMoving)
        continue;
      first ??= j;
      if (!(by === 1 ? ons[j] : ins[j])?.has(depth))
        return { stays: false, first, end: j, isCut, meets: j, isOnlyLeft: false };
    }
    return first === null && shut !== null ? { stays: false, first: shut, end: shut, isCut, meets: shut, isOnlyLeft: false } : { stays: false, first, end: null, isCut, meets: null, isOnlyLeft: first === null && isLeftBehind };
  };
  const reaches = blocks.map(() => new Map);
  const reach = (i, depth, by) => {
    const column = by * (depth + 1);
    const found = reaches[i]?.get(column) ?? walk(i, depth, by);
    reaches[i]?.set(column, found);
    return found;
  };
  const shownLast = (ends) => {
    const moving = ends.filter((j) => j !== null);
    const end = moving.find((j) => moves[j]?.isHiding) ?? moving[0];
    return end === undefined ? none : fades[end] ?? none;
  };
  const leavingFades = new Set(fades.filter((_, j) => moves[j]?.isLeaving));
  const fadesOut = (fade) => leavingFades.has(fade) ? fade : (el, id) => goes(el, id, fade, false);
  const joinedFade = (up, down, depth) => {
    const upAt = up?.meets ?? null;
    const downAt = down?.meets ?? null;
    const ends = [
      upAt !== null ? { j: upAt, fade: () => base[upAt]?.below(depth) } : null,
      downAt !== null ? { j: downAt, fade: () => base[downAt]?.above(depth) } : null
    ].filter((e) => e !== null);
    const end = ends.find((e) => moves[e.j]?.isHiding) ?? ends[0];
    const fade = end?.fade();
    if (fade === undefined)
      return null;
    return leavingFades.has(fade) ? fade : (el, id) => goes(el, id, fade, true);
  };
  const base = blocks.map((_, i) => {
    const own = fades[i] ?? none;
    if (moves[i]?.isMoving) {
      const off = moves[i]?.isGone ? hidden : own;
      const endOf = (r) => r.isOnlyLeft ? i : r.stays ? null : r.end ?? r.first ?? undefined;
      const sideOf = (by) => (depth) => {
        const hasIn = ins[i]?.has(depth) === true;
        const hasOn = ons[i]?.has(depth) === true;
        const isThrough = hasIn && hasOn;
        if (moves[i]?.isGone && !isThrough)
          return off;
        const up = hasIn ? reach(i, depth, -1) : null;
        const down = hasOn ? reach(i, depth, 1) : null;
        if ((by === -1 ? up : down)?.isOnlyLeft)
          return hidden;
        const above = up ? endOf(up) : i;
        const below = down ? endOf(down) : i;
        const fade = above === undefined || below === undefined ? off : shownLast([above, below]);
        const isLost = isLostAt(i, depth, -1) || isLostAt(i, depth, 1);
        return isLost || up?.isCut || down?.isCut ? fadesOut(fade) : fade;
      };
      return { own, above: sideOf(-1), below: sideOf(1), none };
    }
    const endOf = (depth, by) => {
      const { stays, first, end } = reach(i, depth, by);
      return stays ? null : end ?? first;
    };
    const side = (by) => (depth) => isPassed(i, depth) ? shownLast([endOf(depth, -1), endOf(depth, 1)]) : shownLast([endOf(depth, by)]);
    const isCut = (depth, by) => isLostAt(i, depth, by) || reach(i, depth, by).isCut || isPassed(i, depth) && reach(i, depth, by === 1 ? -1 : 1).isCut;
    const kept = (by) => (depth) => reach(i, depth, by).isOnlyLeft ? hidden : isCut(depth, by) ? fadesOut(side(by)(depth)) : side(by)(depth);
    return { own, above: kept(-1), below: kept(1), none };
  });
  const columnFades = base.map((fadesHere, i) => {
    if (!moves[i]?.isMoving || moves[i]?.isGone)
      return fadesHere;
    const side = (part) => (depth) => {
      const isLost = isLostAt(i, depth, -1) || isLostAt(i, depth, 1);
      if (!isLost)
        return fadesHere[part](depth);
      const up = ins[i]?.has(depth) ? reach(i, depth, -1) : null;
      const down = ons[i]?.has(depth) ? reach(i, depth, 1) : null;
      return joinedFade(up, down, depth) ?? fadesHere[part](depth);
    };
    return { ...fadesHere, above: side("above"), below: side("below") };
  });
  return columnFades.map((f, i) => {
    const isWaitingForSpace = moves[i]?.isShut === true && !moves[i]?.isLeaving;
    if (moves[i]?.isGone)
      return { ...f, arm: () => hidden };
    return { ...f, arm: (depth) => isWaitingForSpace || f.above(depth) === none ? f.own : f.above(depth) };
  });
}
function workedOut(f, b, passes, feeds) {
  const tree = "tree" in b ? b.tree ?? [] : [];
  const depths = new Set([...runsIn(b), ...runsOn(b), ...tree, ...passes, ...feeds].map((c) => c.depth).concat(0));
  const at = (part) => {
    const found = new Map([...depths].map((depth) => [depth, f[part](depth)]));
    return (depth) => {
      const fade = found.get(depth);
      if (fade === undefined)
        throw new Error(`no fade worked out at depth ${depth}`);
      return fade;
    };
  };
  return { ...f, above: at("above"), below: at("below"), arm: at("arm") };
}
function feedsOf(blocks, moves) {
  return blocks.map((b, i) => {
    if (b.kind === "card" || moves[i]?.isMoving || moves[i]?.isGone)
      return [];
    let next = i + 1;
    while (moves[next]?.isGone === true)
      next++;
    const below = blocks[next];
    if (!below || !moves[next]?.isMoving)
      return [];
    const depth = depthOf2(b);
    const own = new Set(runsOn(b).map((c) => c.depth));
    return runsIn(below).filter((c) => c.depth === depth && !c.isDashed && !own.has(c.depth));
  });
}

// src/paint-strokes.ts
import { div as div9 } from "gpui-kit";
var TREE_LINE_SHARE = 0.2;
var lineColor = (t, under = t.background) => mixInto(t.foreground, flatten(under, t.background), TREE_LINE_SHARE);
var PATH_X = EDGE + 4;
var insetOf = (b, p) => b.isAtText ? p.statusInset : 0;
var strokeInsetOf = (b, p) => insetOf(b, p) + p.edge - EDGE;
function lineEl2(id, c, top, height, p, fade, inset) {
  const el = div9().id(id).absolute().left(inset + PATH_X + c.depth * p.step).spring("left", HEIGHT_SPRING).top(top).w(1).border_l_1().border_color(lineColor(p.t, p.under));
  const sized = height === null ? el.bottom(0) : el.h(height);
  return fade(c.isDashed ? sized.border_dashed() : sized, id);
}
var PATH = { depth: 0, isDashed: false };
function joinedStarts(blocks, passing, starts, hasLeft) {
  const depths = (cs, i) => new Set([...cs, ...passing[i] ?? []].map((c) => c.depth));
  const isJoined = (j, i) => {
    const above = blocks[j];
    const b = blocks[i];
    if (!above || !b || starts[j] == null || starts[i] == null)
      return false;
    const ons = depths(runsOn(above), j);
    return [...depths(runsIn(b), i)].some((d) => ons.has(d));
  };
  const out = blocks.map(() => null);
  let run = [];
  const endRun = () => {
    const lastStart = Math.max(...run.map((j) => starts[j] ?? -Infinity));
    for (const j of run)
      out[j] = starts[j] == null ? null : lastStart;
    run = [];
  };
  for (const i of blocks.keys()) {
    if (hasLeft[i])
      continue;
    const last = run.at(-1);
    if (last === undefined || !isJoined(last, i))
      endRun();
    run.push(i);
  }
  endRun();
  return out;
}
var spaceColumnEl = (key, b, c, f, p) => {
  const isPathLine = c.depth === 0 && "path" in b && b.path !== undefined;
  const id = isPathLine ? `space path ${key}` : `space column ${key} ${stepOf(b, c.depth)}`;
  return lineEl2(id, c, 0, null, p, f.above(c.depth), strokeInsetOf(b, p));
};
function contentStrokeEls(key, b, top, paint, f, passes, feeds) {
  const path = "path" in b ? b.path : undefined;
  const tree = "tree" in b ? b.tree ?? [] : [];
  const armAt = Math.round(top + LINE_HEIGHT / 2);
  const downFrom = path?.is === "milestone" ? armAt + PATH_MARK_CLEAR_PT : top + LINE_HEIGHT;
  const isOnFill = isOnCards(paint) && "isSelected" in b && b.isSelected;
  const p = isOnFill ? { ...paint, under: paint.t.selected } : paint;
  const inset = strokeInsetOf(b, p);
  const idOf = (name, part) => `stroke ${key} ${name} ${part}`;
  const upper = (c, name, height) => lineEl2(idOf(name, "top"), c, 0, height, p, f.above(c.depth), inset);
  const lower = (c, name, from) => lineEl2(idOf(name, "bottom"), c, from, null, p, f.below(c.depth), inset);
  const whole = (c, name) => {
    const isSplit = f.above(c.depth) !== f.below(c.depth);
    const abovePart = lineEl2(idOf(name, "top"), c, 0, isSplit ? armAt + 1 : null, p, f.above(c.depth), inset);
    const belowPart = lineEl2(idOf(name, "bottom"), c, armAt + 1, isSplit ? null : 0, p, f.below(c.depth), inset);
    return [abovePart, belowPart];
  };
  const below = (c, name) => lower(c, name, downFrom);
  const lacking = (part) => lineEl2(idOf("path", part), PATH, armAt + 1, 0, p, part === "top" ? f.above(0) : f.below(0), inset);
  const pathEls = (side) => {
    if (side.is === "work") {
      const [line] = pathColumn(side.line);
      return line ? whole(line, "path") : [lacking("top"), lacking("bottom")];
    }
    const [above] = pathColumn(side.above);
    const [under] = pathColumn(side.below);
    return [
      above ? upper(above, "path", armAt - PATH_MARK_CLEAR_PT) : lacking("top"),
      under ? below(under, "path") : lacking("bottom")
    ];
  };
  const reaches = new Map;
  const reachOf = (c) => {
    const r = reaches.get(c.depth) ?? { isDashed: true, toEnd: false, toArm: false, lowerFrom: null };
    r.isDashed &&= c.isDashed;
    reaches.set(c.depth, r);
    return r;
  };
  const reachWhole = (c) => void (reachOf(c).toEnd = true);
  const reachBelow = (c) => {
    const r = reachOf(c);
    r.lowerFrom = Math.min(r.lowerFrom ?? Infinity, downFrom);
  };
  const arms = tree.flatMap(({ depth, is }) => {
    const c = { depth, isDashed: false };
    if (is === "down")
      reachBelow(c);
    else if (is === "last")
      reachOf(c).toArm = true;
    else if (is !== "arm")
      reachWhole(c);
    if (is === "down" || is === "past")
      return [];
    const id = `stroke ${key} arm ${stepOf(b, depth)}`;
    const arm = div9().id(id).absolute().left(inset + PATH_X + depth * p.step + 1).spring("left", HEIGHT_SPRING).top(armAt).w(p.step - (PATH_X - EDGE) - 1 - SMALL_GAP).spring("width", HEIGHT_SPRING).h(1).border_t_1().border_color(lineColor(p.t, p.under));
    return [f.arm(depth)(arm, id)];
  });
  passes.forEach(reachWhole);
  feeds.forEach(reachBelow);
  const columnEls = [...reaches].flatMap(([depth, r]) => {
    const c = { depth, isDashed: r.isDashed };
    const isSplit = f.above(depth) !== f.below(depth);
    const hasUpper = r.toEnd || r.toArm;
    const upperHeight = r.toEnd && !isSplit ? null : hasUpper ? armAt + 1 : 0;
    const lowerFrom = r.toEnd ? armAt + 1 : r.lowerFrom ?? armAt + 1;
    const lowerHeight = r.toEnd ? isSplit ? null : 0 : r.lowerFrom === null ? 0 : null;
    const id = (part) => `stroke ${key} column ${stepOf(b, depth)} ${part}`;
    return [
      lineEl2(id("top"), c, hasUpper ? 0 : armAt + 1, upperHeight, p, f.above(depth), inset),
      lineEl2(id("bottom"), c, lowerFrom, lowerHeight, p, f.below(depth), inset)
    ];
  });
  return [...path ? pathEls(path) : [], ...columnEls, ...arms];
}

// src/unseen-space.ts
var AT_ONCE_SPRING = { response: 1, damping: 1, epsilon: 0.5 };
var EMPTY_SHARE = 1 / 4;

class UnseenSpace {
  window = null;
  spans = new Map;
  listEnd = 0;
  leftOut = new Set;
  shut = new Set;
  atOnce = new Set;
  look(window2) {
    this.window = window2 !== null && window2.height > 0 ? window2 : null;
  }
  close(shut) {
    const starting = [...shut].filter((id) => !this.shut.has(id));
    const kept = [...this.atOnce].filter((id) => shut.has(id));
    this.atOnce = new Set([...kept, ...this.unseenOf(starting, shut)]);
    this.shut = new Set(shut);
  }
  isAtOnce(id) {
    return this.atOnce.has(id);
  }
  drew(items, parts) {
    this.spans = new Map;
    this.leftOut = new Set(parts.flatMap((part) => part.is === "space" ? part.ids : []));
    let y = EDGE;
    for (const part of parts) {
      const item = part.is === "space" ? undefined : items[part.index];
      const ids = part.is === "space" ? part.ids : item ? [item.block.id] : [];
      const height = part.is === "block" ? item?.height ?? 0 : part.height;
      const isShut = ids.every((id) => this.shut.has(id));
      const top = y + (item?.above ?? 0);
      y = isShut ? y : top + height;
      for (const id of ids)
        this.spans.set(id, { top, bottom: y });
    }
    this.listEnd = y + END_SPACE;
  }
  isInWindow(id, { y, height }) {
    const span = this.leftOut.has(id) ? undefined : this.spans.get(id);
    if (span === undefined)
      return false;
    const isRoomForLine = height - EDGE - END_SPACE >= LINE_PT;
    const [from, to] = isRoomForLine ? [y + EDGE, y + height - END_SPACE] : [y, y + height];
    const seen = Math.min(span.bottom, to) - Math.max(span.top, from);
    return isRoomForLine ? seen >= Math.min(LINE_PT, span.bottom - span.top) : seen > 0;
  }
  unseenOf(starting, shut) {
    if (this.window === null || starting.length === 0)
      return [];
    const from = this.window.y;
    const to = from + this.window.height;
    const isRowKeptInWindow = [...this.spans].some(([id, { top, bottom }]) => !shut.has(id) && bottom > from + EDGE && top < to - END_SPACE);
    const isAtEnd = this.listEnd - to < 1;
    const closesAbove = isRowKeptInWindow ? isAtEnd ? from : -Infinity : from + this.window.height * EMPTY_SHARE;
    return starting.filter((id) => {
      const span = this.spans.get(id);
      return span !== undefined && (span.bottom <= closesAbove || span.top >= to);
    });
  }
}

// src/paint-box-fade.ts
var LEADING_PX = (LINE_HEIGHT - TEXT) / 2;
var slidePxOf = (b) => Math.min(SLIDE_PX, padOf(b) + LEADING_PX);
function boxFadeOf(b, m, isMeasured, startsAt, p) {
  const isTakenAtOnce = !isMeasured && p.wasLeftOut(b.id);
  const isShown = m?.box === "open" && m.isShown && (isMeasured || isTakenAtOnce);
  const isStopped = m?.fadeStopsUntil != null && p.now < m.fadeStopsUntil;
  const key = m?.springId ?? b.id;
  const isCopyLeaving = m?.state === "leaving" && m.isStart && isShown && isCopyId(b.id);
  const previousKindOpacity = isCopyLeaving ? p.fades.shownOf(`kind ${key}`, p.now) : null;
  const startAt = startsAt ?? p.now;
  const glide = { duration: isTakenAtOnce ? 0 : m?.fadeMs ?? 0, startsAt: startAt, isStopped };
  const slideGlide = { duration: glide.duration, delay: Math.max(0, startAt - p.now), easing: "ease-out" };
  const name = `box ${key}`;
  const opacity = previousKindOpacity ?? (isShown ? 1 : 0);
  const fade = (e, id) => m?.box ? fadeEl(e, name, opacity, previousKindOpacity === null ? glide : { ...glide, duration: 0 }, p, id) : id === undefined ? e : stillEl(e, id, 1, p);
  const slide = (e) => {
    if (!m?.box)
      return e;
    const stoppedAt = isStopped ? p.fades.handedOf(name) : null;
    const top = slideOffset(stoppedAt ?? (isShown ? 1 : 0), slidePxOf(b));
    return e.relative().top(top).transition("top", stoppedAt !== null ? { ...slideGlide, duration: 0 } : slideGlide);
  };
  return { m, isShown, fade, slide };
}

// src/paint-kind-fade.ts
function kindFadeEl(el, key, s, size, boxFadesAt, p) {
  const { height, from, boxAt, slackPx } = size;
  const swapInAt = height === undefined ? null : boxAt + enterDelayMs(height, { x: from ?? height, v: 0 }, slackPx);
  const boxOpenAt = boxFadesAt === undefined ? swapInAt : boxFadesAt;
  const inAt = swapInAt === null || boxOpenAt === null ? null : Math.max(swapInAt, boxOpenAt);
  const fade = swapPartFade(s, inAt);
  return fadeEl(el, `kind ${key}`, fade.opacity, fade, p);
}

// src/paint-highlight.ts
import { div as div10 } from "gpui-kit";
var isRowHoverable = (b, m) => b.kind === "row" && b.isSelectable && m?.state !== "leaving" && m?.blockSwap?.isOut !== true && !isOpenRow(b);
function highlightOf(b, m, p, name, fade, isSelectionTaken) {
  const isHighlightable = b.kind === "row" || b.kind === "card" && !isCardName(b);
  const isSelected = isHighlightable && b.isSelected;
  const isHeld = isSelected && m?.state !== "leaving";
  const isGliding = m?.box != null;
  const fadeName = `highlight ${b.id}`;
  const id = `highlight ${name}`;
  const isLayerHidden = p.fades.elementShownOf(id, p.now) === 0;
  const goesMs = !isHeld && !isSelectionTaken && !isLayerHidden ? LEAVE_FADE_MS : 0;
  if (isHighlightable)
    p.fades.fade(fadeName, isHeld ? 1 : 0, goesMs, p.now, p.now);
  const isGoing = isHighlightable && !isHeld && Math.max(p.fades.shownOf(fadeName, p.now) ?? 0, p.fades.elementShownOf(id, p.now) ?? 0) > 0;
  const highlighted = (e) => e.bg(p.t.selected).when(isRowHoverable(b, m), (h) => h.hover((s) => s.bg(hoverOf(p))).active((s) => s.bg(pressedOverOf(p.t, p.t.selected))));
  const fill = fillOf(b, p);
  const layer = () => div10().id(id).absolute().top(fill.top).bottom_0().left(fill.left).right(fill.right).rounded(fill.radius);
  const goingLayer = () => fadeEl(layer().bg(p.t.selected), fadeName, 0, { duration: goesMs }, p, id);
  const layers = isHeld ? [isGliding ? fade(highlighted(layer()), id) : highlighted(layer())] : isGoing ? [goingLayer()] : [];
  return { box: (e) => e, layers };
}

// src/paint-space.ts
var springHeight = (el, isAtOnce) => el.spring("height", isAtOnce ? AT_ONCE_SPRING : HEIGHT_SPRING);
var shutsAtOnce = (id, p) => p.motion.get(id)?.box === "shut" && p.unseen.isAtOnce(id);
var springBox = (id, height, isAtOnce = false) => springHeight(v_flex4().id(id).flex_none().overflow_hidden().when(height !== undefined, (e) => e.h(height ?? 0)), isAtOnce);
var sizeEl = (key, p, el, name = key) => div11().id(`size ${name}`).flex_none().on_size_change(p.sizeReport(key)).child(el);
function fitEl(key, p, el, isPaneSized = false) {
  const height = isPaneSized || p.isAtOnce(key) ? undefined : p.heights.get(key);
  return springBox(`fit ${key}`, height).mx(-TEXT_PILL_PAD_X).px(TEXT_PILL_PAD_X).child(sizeEl(key, p, el));
}
function titleEl(r, p, el) {
  const key = titleId(r.id);
  const isTitleMoving = (p.motion.get(r.id)?.title ?? null) !== null;
  const isTakenAtOnce = p.isAtOnce(key) && (isOpenRow(r) || !isTitleMoving);
  const height = isTakenAtOnce ? undefined : titleHeightOf(r, p);
  return springBox(`fit ${key}`, height).mx(-TEXT_PILL_PAD_X).px(TEXT_PILL_PAD_X).child(sizeEl(key, p, el));
}
function contentEl(b, m, p, el, strokes, fade, isSelectionTaken, copy, frame) {
  const id = b.id;
  const isRow = b.kind === "row";
  const formKey = m?.blockSwap?.formKey ?? null;
  const sizeName = isCopyId(id) ? id : m?.springId ?? id;
  const highlight = highlightOf(b, m, p, sizeName, fade, isSelectionTaken);
  return highlight.box(springBox(contentBoxId(id, m), contentBoxHeight(b, m, fitHeight(b, m, p), p), shutsAtOnce(id, p))).when(frame.length + strokes.length + highlight.layers.length > 0 || copy !== null, (e) => e.relative()).children(frame).children(highlight.layers).child(isRow ? el : sizeEl(id, p, formKey !== null ? sizeEl(formKey, p, el) : el, sizeName)).children(strokes).children(copy === null ? [] : [copy]);
}
var OUT_OF_SIGHT = -1e5;
function reflowCopyEl(b, drawing, el, p) {
  const copy = p.reflow.copyOf(b);
  if (copy === null)
    return null;
  return div11().id(copy.key).absolute().top(OUT_OF_SIGHT).left(0).w_full().on_size_change(p.sizeReport(copy.key)).child(v_flex4().pr(copy.paint.insets.wrapOf(drawing, insetOf(b, copy.paint), p.now)).child(el(b, copy.paint)));
}
function spaceEl(s, p, columns) {
  const id = `space ${p.motion.get(s.block.id)?.springId ?? s.block.id}`;
  const box = springHeight(div11().id(id).flex_none(), shutsAtOnce(s.block.id, p)).when(columns.length > 0, (e) => e.relative()).children(columns);
  return p.isAtOnce(id) ? box.pt(s.above) : box.h(s.above);
}
function emptyBoxEl(s, height, p, columns, strokes) {
  const b = s.block;
  const m = p.motion.get(b.id);
  return v_flex4().id(`box ${m?.springId ?? b.id}`).flex_none().child(spaceEl(s, p, columns)).child(springBox(contentBoxId(b.id, m), m?.box === "shut" ? 0 : height, shutsAtOnce(b.id, p)).when(strokes.length > 0, (e) => e.relative()).children(strokes));
}
var HEIGHTS_PER_PART = 40;
function* spacedRows(shown, paint, el) {
  const { blocks, p } = paint.reflow.begin(shown, paint);
  const targets = new Map(shown.map((b) => [b.id, b]));
  const isShut = (b) => p.motion.get(b.id)?.box === "shut";
  const heldForm = (b) => {
    const m = p.motion.get(b.id);
    if (!m?.former)
      return b;
    const isNewFormUnmeasured = fitHeight(b, { ...m, former: null }, p) === undefined;
    return isNewFormUnmeasured ? m.former : b;
  };
  const spaces = spacesOf(blocks, isShut, heldForm);
  const drawn = spaces.map((s) => s.block);
  const passing = passingOf(drawn, isShut);
  yield;
  p.unseen.close(new Set([...p.motion].flatMap(([id, m]) => m.state === "leaving" && m.box === "shut" ? [id] : [])));
  const heights = [];
  for (const b of drawn) {
    if (heights.length % HEIGHTS_PER_PART === 0)
      yield;
    heights.push(fitHeight(b, p.motion.get(b.id), p));
  }
  yield;
  const aimAt = (b, height) => {
    const m = p.motion.get(b.id);
    const start = m?.waitsForSpace && height !== undefined ? shutTo(height, m.shutForMs) : undefined;
    return p.boxes.aimedAt(contentBoxId(b.id, m), contentBoxHeight(b, m, height, p), p.now, start, shutsAtOnce(b.id, p));
  };
  const aims = drawn.map((b, i) => aimAt(b, heights[i]));
  yield;
  p.reflow.settle(drawn.map((b, i) => {
    const m = p.motion.get(b.id);
    return { block: b, fit: heights[i], box: contentBoxId(b.id, m), isShut: m?.box === "shut" };
  }), p);
  const starts = drawn.map((b, i) => {
    const m = p.motion.get(b.id);
    const height = heights[i];
    if (!m?.waitsForSpace || height === undefined)
      return null;
    const opensNextDraw = m.state === "entering" && m.isStart && m.box === "shut";
    const opensAt = opensNextDraw ? p.now + NEXT_FRAME_MS : m.box === "shut" ? p.now : aims[i] ?? p.now;
    const from = m.box === "open" ? p.boxes.fromOf(contentBoxId(b.id, m)) : undefined;
    return opensAt + enterDelayMs(height, from ?? shutTo(height, m.shutForMs));
  });
  yield;
  const moves = strokeMovesOf(drawn, p.motion);
  const startsAt = joinedStarts(drawn, passing, starts, moves.map((move) => move.isGone));
  const looks = drawn.map((b, i) => boxFadeOf(b, p.motion.get(b.id), heights[i] !== undefined, startsAt[i] ?? null, p));
  yield;
  const strokeFades = strokeFadesOf(drawn, passing, moves, looks.map((l) => l.fade), (opacity) => (e, id) => stillEl(e, id, opacity, p), (e, id, otherwise, isFollowing) => goingEl(e, id, p, (x) => otherwise(x, id), isFollowing));
  yield;
  const feeds = feedsOf(drawn, moves);
  const itemsBy = (isSettled) => spaces.map((s, i) => ({
    ...s,
    height: heights[i],
    isSettled: isSettled(s.block.id),
    isPanelLeftOut: p.motion.get(s.block.id)?.isPanelLeftOut ?? false
  }));
  let items = itemsBy((id) => p.heights.isSettled(id));
  const isSelectionTaken = drawn.some((b) => isKeyStop(b) && b.isSelected && p.motion.get(b.id)?.state !== "leaving");
  const drawOf = (part) => {
    if (part.is === "space")
      return () => div11().id(`left out ${part.ids[0]}`).flex_none().h(part.height);
    const i = part.index;
    const s = spaces[i];
    const look = looks[i];
    const fades = strokeFades[i];
    if (!s || !look || !fades)
      throw new Error(`no look for block ${i}`);
    const b = s.block;
    if (b.kind === "row" && part.is === "block")
      workOutTitle(b, p.motion.get(b.id)?.swap?.from ?? null, p.heights);
    const passes = passing[i] ?? [];
    const fed = feeds[i] ?? [];
    const f = workedOut(fades, b, passes, fed);
    const comesIn = runsIn(b);
    const { wasLeftOut } = p;
    const intoSpace = [...comesIn, ...passes.filter((c) => !comesIn.some((o) => o.depth === c.depth))];
    const spaceColumns = (key) => intoSpace.map((c) => spaceColumnEl(key, b, c, f, p));
    const lineAt = Math.round(firstLineAt(b));
    const cardLook = b.cardId ? looks[drawn.findIndex((x) => x.id === b.cardId)] : undefined;
    const { fade: frameFade } = cardLook ?? look;
    const frame = b.cardId ? (part, key) => frameEls(b, part, key, p).map((e) => frameFade(e, `frame ${part} ${key}`)) : () => [];
    const frameEnd = (key) => frameEndEls(b, key, p).map((e) => frameFade(e, `frame end ${key}`));
    const isStart = isCardStart(b);
    const isEnd = b.kind === "cardEnd";
    const over = (key) => [
      ...contentStrokeEls(key, b, lineAt, p, f, passes, fed),
      ...isStart ? frameEnd(key) : []
    ];
    if (part.is === "box") {
      const key = look.m?.springId ?? b.id;
      const columns = () => [...frame("space", key), ...spaceColumns(key)];
      return () => {
        const box = emptyBoxEl(s, heights[i] ?? part.height, p, columns(), [...frame("content", key), ...over(key)]);
        return isEnd ? box.relative().children(frameEnd(key)) : box;
      };
    }
    return () => {
      const own = {
        ...p,
        wasLeftOut,
        sizeReport: (sizeKey, isWidthDrawn) => p.sizeReport(sizeKey, isWidthDrawn, b.id)
      };
      const { m, fade, slide } = look;
      const key = m?.springId ?? b.id;
      const inset = insetOf(b, p);
      const drawn = v_flex4().id(`drawing ${key}`).relative().left(inset).spring("left", HEIGHT_SPRING).pr(p.insets.wrapOf(`drawing ${key}`, inset, p.now)).child(el(b, own));
      const swap = m?.blockSwap ?? null;
      const isKindFaded = m !== undefined && swap !== null && swap.parts === null && (!m.box || m.isShown && m.state !== "leaving");
      const boxFadesAt = m?.box === "open" && m.waitsForSpace ? startsAt[i] ?? null : undefined;
      const drawing = isKindFaded ? kindFadeEl(drawn, key, swap, kindSizeOf(b, m, swap, p), boxFadesAt, p) : fade(drawn);
      const box = v_flex4().id(`box ${key}`).flex_none().child(spaceEl(s, p, [...frame("space", key), ...spaceColumns(key)])).child(contentEl(b, m, own, slide(drawing), over(key), fade, isSelectionTaken, reflowCopyEl(targets.get(b.id) ?? b, `drawing ${key}`, el, p), frame("content", key)));
      return isEnd ? box.relative().children(frameEnd(key)) : box;
    };
  };
  const keyOf = (part) => {
    if (part.is === "space")
      return `left out ${part.ids[0]}`;
    const id = drawn[part.index]?.id ?? "";
    return `box ${p.motion.get(id)?.springId ?? id}`;
  };
  const blockOf = (part) => part.is === "block" ? drawn[part.index] : undefined;
  const leftOutBy = (part) => part.is === "space" ? part.ids : part.is === "box" ? [drawn[part.index]?.id ?? ""] : [];
  let last = new Map;
  const pick = function* (unseen, isStale) {
    const parts = p.partsOf ? p.partsOf(items) : items.map((_, index) => ({ is: "block", index }));
    unseen.drew(items, parts);
    p.heights.leaveOut(parts.flatMap(leftOutBy));
    const blockRows = new Map;
    const rows = [];
    for (const part of parts) {
      yield;
      const block = blockOf(part);
      const kept = part.is === "block" && block !== undefined && !isStale(block.id) ? last.get(part.index) : undefined;
      const row = kept ?? { key: keyOf(part), draw: drawOf(part), blockId: block?.id, endsAt: timeEndsAt(block) };
      if (part.is === "block")
        blockRows.set(part.index, row);
      const item = part.is === "block" ? items[part.index] : undefined;
      if (item && item.block.id === p.selected)
        rows.push(rowMark2(item, p.listRoom));
      rows.push(row);
    }
    last = blockRows;
    return rows;
  };
  const pickAgain = function* (unseen) {
    const { newlySized } = p.heights;
    drawn.forEach((b, i) => {
      if (!newlySized.has(b.id))
        return;
      heights[i] = fitHeight(b, p.motion.get(b.id), p);
      aimAt(b, heights[i]);
    });
    items = itemsBy((id) => !newlySized.has(id));
    const rows = yield* pick(unseen, (id) => newlySized.has(id));
    p.heights.settle();
    return rows;
  };
  return { rows: yield* pick(p.unseen, () => false), pickAgain };
}

// src/paint-message.ts
var BOX = "fit message";
function messageEl(d, p) {
  const { t } = p;
  const m = d.message;
  const text = v_flex5().w_full().items_center().gap(INSIDE_GAP).child(div12().font_semibold().text_center().text_color(m.isError ? t.ansi1 : t.foreground).child(m.title)).when(m.hint !== null, (e) => e.child(div12().whitespace_normal().text_center().text_color(t.muted).child(withWholeCommand(m.hint ?? ""))));
  const faded = fadeEl(v_flex5().id("message text").flex_none().w_full().child(sizeEl(d.key, p, text)), "message", d.fade.opacity, d.fade, p);
  return v_flex5().flex_1().justify_center().items_center().p(END_SPACE).child(springBox(BOX, d.height).w_full().child(faded));
}

class MessageLook {
  state = null;
  made = 0;
  forget() {
    this.state = null;
  }
  draw(m, p, isResized) {
    const state = stepMessage(this.state, m, p.now, p.heights, () => `message ${this.made++}`);
    this.state = state;
    const drawn = messageDrawn(state, p.now, p.heights, isResized, (h) => p.boxes.aimedAt(BOX, h, p.now));
    return { draw: () => messageEl(drawn, p), nextAt: messageNextAt(state, p.now) };
  }
}

// src/block-text.ts
function readOnce(read) {
  const known = new WeakMap;
  return (b) => {
    const text = known.get(b) ?? read(b);
    known.set(b, text);
    return text;
  };
}
var blockText = readOnce((b) => JSON.stringify(b));
var formOf2 = readOnce((b) => JSON.stringify(b, (key, value) => key === "age" ? undefined : value));

// src/count-left.ts
var endsAt2 = (c) => c.backAt === null ? c.leftAt + NEXT_FRAME_MS + LEAVE_FADE_MS : c.backAt + ENTER_FADE_MS;
function countOf(b) {
  if (b.kind === "heading")
    return b.count;
  if (b.kind === "status")
    return b.fold?.isFolded === true ? b.fold.count : null;
  return;
}
var foldLeftOf = (was, b) => b.kind === "status" && b.fold === undefined && was?.kind === "status" && was.fold !== undefined ? { isOpen: !was.fold.isFolded, level: was.fold.level } : null;
function stepCountLeft(last, was, b, now) {
  const count = countOf(b);
  if (count === undefined)
    return null;
  const isLive = last !== null && now < endsAt2(last);
  const fading = isLive && last.backAt === null ? last : null;
  const fold = foldLeftOf(was, b);
  const wasCount = was?.kind === b.kind ? countOf(was) : null;
  if (fold)
    return { count: wasCount ?? fading?.count ?? null, fold, leftAt: now, backAt: null };
  if (b.kind === "status" && b.fold !== undefined && last?.fold != null)
    return null;
  if (count !== null)
    return isLive ? { ...last, backAt: last.backAt ?? now } : null;
  if (wasCount != null)
    return { count: wasCount, fold: null, leftAt: now, backAt: null };
  return fading;
}
var countLeftTimes = (c) => c === null ? [] : [c.leftAt + NEXT_FRAME_MS, endsAt2(c)];
var leaveFade = (left, now) => ({
  opacity: now !== left.leftAt ? 0 : 1,
  duration: LEAVE_FADE_MS
});
function countFade(shown, left, now) {
  const count = shown ?? left?.count ?? null;
  if (count === null)
    return null;
  const isGoing = shown === null && left !== null;
  const isBack = shown !== null && left?.backAt != null;
  if (isGoing)
    return { count, ...leaveFade(left, now) };
  return { count, opacity: 1, duration: isBack ? ENTER_FADE_MS : 0 };
}

// src/field-wait.ts
var MAX_WAIT_MS = HEIGHT_SETTLE_MS - ENTER_FADE_MS;
function stepFieldWait(last, b, space, now) {
  if (b.kind !== "row" || !last)
    return null;
  const wait = last.fieldWait;
  if (b.field === null)
    return wait === null || wait.goneShown !== null ? wait : goneWait(wait, now);
  if (last.block.kind !== "row" || last.block.field === null)
    return { since: now, waitMs: null, goneShown: null };
  if (wait === null || wait.waitMs !== null)
    return wait;
  return isGrowingFrom(last.restSpace, space) ? { ...wait, waitMs: now - wait.since + enterDelayMs(space.to, space.from) } : wait;
}
function goneWait(w, now) {
  const opening = fieldOpening(w, now);
  return opening === null ? null : { ...w, goneShown: opening.isOpen && now >= opening.startsAt };
}
function fieldOpening(w, now) {
  if (w === null)
    return null;
  if (w.goneShown !== null)
    return { isOpen: w.goneShown, startsAt: now, isStopped: true };
  const fadesAt = w.since + (w.waitMs ?? MAX_WAIT_MS);
  if (now >= fadesAt + ENTER_FADE_MS)
    return null;
  const isOpen = now > w.since && (w.waitMs !== null || now >= fadesAt);
  return { isOpen, startsAt: fadesAt };
}
var fieldTimes = (w) => w === null || w.goneShown !== null ? [] : [w.since + NEXT_FRAME_MS, w.since + (w.waitMs ?? MAX_WAIT_MS) + ENTER_FADE_MS, w.since + MAX_WAIT_MS];

// src/form-back.ts
var panelLinesOf = (r) => JSON.stringify([
  r.body.map((l) => [l.part, l.lead, l.text, l.tree, l.optionId]),
  r.buttons.map((b) => [b.id, b.label]),
  r.field !== null,
  r.warning ?? null,
  r.sideBySide ?? null
]);
var isBackTo = (s, b) => s?.inAt === null && b.kind === "row" && isSettledRow(s.from) === isSettledRow(b) && s.from.settled?.label === b.settled?.label && isOpenRow(s.from) === isOpenRow(b) && (!isOpenRow(b) || panelLinesOf(s.from) === panelLinesOf(b));

// src/panel-steps.ts
function timed(now, from, fades) {
  let at = now;
  let opacity = from;
  return fades.map((step) => {
    const started = { ...step, at, from: opacity };
    at += Math.max(step.ms, NEXT_FRAME_MS);
    opacity = step.to;
    return started;
  });
}
var turnBackSteps = (now, space, height, opacity) => timed(now, opacity, turnBackFades(height, space ? spaceNow(space, now) : { x: height, v: 0 }, opacity));
function stepsBackFromLeave(now, glide, space, steps, height) {
  const shutAt = glide?.shutAt ?? null;
  const isShutting = shutAt !== null && now > shutAt;
  const spaceAt = isShutting ? { x: 0, v: 0 } : space ? spaceNow(space, now) : { x: height, v: 0 };
  return timed(now, steps ? opacityAt(steps, now) : 1, faintWhileGrowingFades(height, spaceAt));
}
function closingShownOf(track, heldUntil, now) {
  if (heldUntil <= track.since)
    return 0;
  return 1 - easeOut(Math.min(1, Math.max(0, (now - heldUntil + LEAVE_FADE_MS) / LEAVE_FADE_MS)));
}
var faintCloseSteps = (now, steps) => {
  const opacity = opacityAt(steps, now);
  return timed(now, opacity, faintCloseFades(opacity));
};
function opacityAt(steps, now) {
  const step = steps.findLast((s) => s.at <= now) ?? steps[0];
  if (!step)
    return 0;
  const share = step.ms > 0 ? Math.min(1, Math.max(0, (now - step.at) / step.ms)) : 1;
  return step.from + (step.to - step.from) * eased(share, step.isEasedIn);
}
function panelShownOf(t, height, now) {
  if (t.track.state !== "opening")
    return 1;
  if (t.panelSteps)
    return opacityAt(t.panelSteps, now);
  return easeOut(Math.min(1, Math.max(0, (now - fadeInAt(t, height)) / ENTER_FADE_MS)));
}
function closingFormOf(state, block, opened) {
  const isLeavingMidClose = state === "leaving" && opened !== null && opened !== block;
  return block.kind === "row" && (state === "closing" || isLeavingMidClose) ? opened : null;
}
function panelOf(state, isStart, last, closing, b) {
  const isLeftPanelShown = last?.swap?.inAt === null && isOpenRow(last.swap.from) && (state !== "opening" || isBackTo(last.swap, b));
  const wasPanelFolding = last?.track.state === "opening" || last?.track.state === "closing" && last.opened !== null || isLeftPanelShown;
  const isFrom = isStart && !wasPanelFolding;
  if (state === "opening")
    return isFrom ? 0 : 1;
  if (closing)
    return state === "closing" && isFrom ? 1 : 0;
  return null;
}
function panelFadeFromOf(track, last, space, height, drawnAt) {
  if (track.state !== "opening" || height <= 0)
    return null;
  const was = last?.track.state === "opening" && last.track.since === track.since ? last.panelFadeFrom : null;
  if (was !== null && was !== undefined && was <= drawnAt)
    return was;
  return Math.max(track.since + NEXT_FRAME_MS, space.at) + enterDelayMs(height);
}
function panelShowsWhole(t, height, contentHeight, now) {
  if (height <= 0)
    return false;
  if (t.track.state === "entering") {
    const contentFadesAt = (t.glide?.opensAt ?? t.track.since) + NEXT_FRAME_MS + enterDelayMs(contentHeight);
    return drawsPanel(t.track) && t.glide?.box === "open" && t.glide.isShown && now >= contentFadesAt;
  }
  if (t.track.state !== "open" && t.track.state !== "opening")
    return false;
  const fadesAt = t.panelSteps ? t.track.since : fadeInAt(t, height);
  return t.track.state === "open" || now >= fadesAt && !isPanelFaintShort(t, height, now);
}
var fadeInAt = (t, height) => t.panelFadeFrom ?? t.track.since + NEXT_FRAME_MS + enterDelayMs(height);
var isPanelFaint = (t, now) => t.track.state === "opening" && t.panelSteps !== null && now < (t.panelSteps.at(-1)?.at ?? now);
function isPanelFaintShort(t, height, now) {
  if (isPanelFaint(t, now))
    return true;
  return t.track.state === "opening" && t.panelSteps !== null && isSpaceShort(t, height, now) && opacityAt(t.panelSteps, now) <= FAINT_OPACITY;
}
var isSpaceShort = (t, height, now) => t.panelSpace !== null && enterDelayMs(height, spaceNow(t.panelSpace, now)) > 0;
function closeFadeMs(t, height, now) {
  const isEasingIn = t.track.state === "opening" && t.panelSteps?.findLast((s) => s.at <= now)?.isEasedIn === true;
  return isEasingIn && isSpaceShort(t, height, now) ? LEAVE_FADE_MS * panelShownOf(t, height, now) : LEAVE_FADE_MS;
}
var addsTitleLine = (opened, b) => b.kind === "row" && b.feedback !== null && !isStatusUnder(b) && !b.isLineWaiting && (isStatusUnder(opened) || opened.feedback?.text !== b.feedback.text);
var bringsStatusUnder = (was, b) => b.kind === "row" && b.feedback !== null && isStatusUnder(b) && (was?.kind !== "row" || was.feedback?.text !== b.feedback.text);
function panelPressOf(track, last, closing, b, under, now, isInput, isShown) {
  if (!isInput)
    return null;
  if (track.state === "closing")
    return track.since === now && isShown && closing && addsTitleLine(closing, b) ? "close" : null;
  const isUnderNew = under?.since === now && under.isInput && bringsStatusUnder(last?.block, b);
  const isTurnedBack = last?.track.state === "closing";
  return track.state === "opening" && isUnderNew && !isShown && !isTurnedBack && last?.isPanelPressed !== true ? "open" : null;
}
function pressedSteps(now, press, heldUntil, track, height) {
  const outAt = now + NEXT_FRAME_MS;
  if (press === "close")
    return [
      { at: now, from: 1, to: FAINT_OPACITY, ms: 0 },
      { at: outAt, from: FAINT_OPACITY, to: 0, ms: Math.max(0, heldUntil - outAt) }
    ];
  const delay = height === undefined ? HEIGHT_SETTLE_MS - ENTER_FADE_MS : enterDelayMs(height);
  const fadeAt = Math.max(outAt, track.since + NEXT_FRAME_MS + delay);
  const openAt = track.since + moveMs(track);
  return [
    { at: now, from: 0, to: FAINT_OPACITY, ms: 0 },
    { at: fadeAt, from: FAINT_OPACITY, to: 1, ms: Math.max(0, Math.min(ENTER_FADE_MS, openAt - fadeAt)) }
  ];
}
function fadeWithUnder(steps, track, underAt, now) {
  const fade = steps?.at(-1);
  if (!steps || !fade || track.state !== "opening" || underAt === null || fade.at <= now)
    return steps;
  const at = Math.min(underAt, track.since + moveMs(track) - ENTER_FADE_MS);
  if (at <= fade.at)
    return steps;
  return [...steps.slice(0, -1), { ...fade, at, ms: ENTER_FADE_MS }];
}
var pressedCloseSteps = (now, shown) => shown <= FAINT_OPACITY ? timed(now, 0, [{ to: 0, ms: 0 }]) : timed(now, shown, [{ to: 0, ms: LEAVE_FADE_MS }]);
function stepPanel(track, last, now, height, press, heldUntil, underAt = null, isShown = true) {
  const isStart = track.since === now;
  const lastSteps = last?.panelSteps ?? null;
  const none = { steps: null, isPressed: false };
  const isLeavingWhileOpening = isStart && track.state === "leaving" && last?.track.state === "opening";
  if (isLeavingWhileOpening && last) {
    const shown = panelShownOf(last, height ?? 0, now);
    return { steps: timed(now, shown, [{ to: shown, ms: 0 }]), isPressed: false };
  }
  if (track.state === "leaving")
    return isStart ? none : { steps: lastSteps, isPressed: false };
  const isClosingUnshown = isStart && track.state === "closing" && last?.track.state === "entering" && !isShown;
  if (isClosingUnshown)
    return { steps: timed(now, 0, [{ to: 0, ms: 0 }]), isPressed: false };
  if (track.state !== "opening" && track.state !== "closing")
    return none;
  if (press)
    return { steps: pressedSteps(now, press, heldUntil, track, height), isPressed: true };
  const isListedAgain = isStart && track.state === "opening" && last?.track.state === "leaving" && last.opened !== null;
  if (isListedAgain)
    return { steps: stepsBackFromLeave(now, last.glide, last.panelSpace, lastSteps, height ?? 0), isPressed: false };
  if (isStart && track.state === "opening" && last?.track.state === "closing" && last.opened !== null) {
    const from = lastSteps ? opacityAt(lastSteps, now) : closingShownOf(last.track, last.panelHeldUntil, now);
    return { steps: turnBackSteps(now, last.panelSpace, height ?? 0, from), isPressed: false };
  }
  if (isStart && track.state === "closing" && last && isPanelFaintShort(last, height ?? 0, now) && lastSteps) {
    const steps = last.isPanelPressed ? timed(now, 0, [{ to: 0, ms: 0 }]) : faintCloseSteps(now, lastSteps);
    return { steps, isPressed: false };
  }
  const isClosingWhileFadingIn = isStart && track.state === "closing" && last?.track.state === "opening" && isShown;
  if (isClosingWhileFadingIn && last) {
    const shown = panelShownOf(last, height ?? 0, now);
    return { steps: timed(now, shown, [{ to: 0, ms: closeFadeMs(last, height ?? 0, now) }]), isPressed: false };
  }
  const isPressed = last?.isPanelPressed ?? false;
  const isPressedOpenClosing = isPressed && last?.track.state === "opening" && track.state === "closing";
  if (isPressedOpenClosing && lastSteps)
    return { steps: pressedCloseSteps(now, opacityAt(lastSteps, now)), isPressed: false };
  const isTurnedBack = last?.track.state !== track.state && !isPressed;
  if (isStart || isTurnedBack)
    return none;
  return { steps: isPressed ? fadeWithUnder(lastSteps, track, underAt, now) : lastSteps, isPressed };
}

// src/form-swap.ts
var faintFrom = (s) => s.isFaint && s.inAt !== null ? s.inAt + NEXT_FRAME_MS : Infinity;
var waitShownOf = (s, now) => now >= faintFrom(s) ? FAINT_OPACITY : WAIT_OPACITY;
function linesShownOf(s, now) {
  const isFaintBy = (at) => at >= faintFrom(s);
  if (s.inWait === null)
    return isFaintBy(now) ? FAINT_OPACITY : 0;
  const waited = isFaintBy(s.inWait.from + s.inWait.ms) ? FAINT_OPACITY : 0;
  if (s.inWait.isPressed)
    return 1;
  return waited + (1 - waited) * easeOut(Math.min(1, Math.max(0, (now - s.inWait.from - s.inWait.ms) / ENTER_FADE_MS)));
}
var endsAt3 = (s) => s.inWait === null ? Infinity : s.inWait.from + s.inWait.ms + ENTER_FADE_MS;
var MEASURE_WAIT_MS = 100;
var shownAgeOf = (r) => r.isAgeHidden ? null : r.age;
var isAgeChanged = (a, b) => shownAgeOf(a) !== shownAgeOf(b) || a.source !== b.source;
function stepSwap(last, was, b, now, panelShown = 1, isUnderAtRest = false, isInput = false) {
  if (b.kind !== "row" || was?.kind !== "row")
    return null;
  const live = last !== null && now < endsAt3(last) ? last : null;
  const isSettled = isSettledRow(b);
  const replacesSettledOutcome = was.settled !== null && b.settled !== null && was.settled.label !== b.settled.label && was.buttons.length > 0 && b.buttons.length === 0;
  if (!replacesSettledOutcome && isSettled === (live ? live.isSettled : isSettledRow(was)))
    return live;
  if (live?.inAt === null) {
    if (isBackTo(live, b))
      return {
        ...live,
        isSettled,
        showsAt: now,
        inAt: now - NEXT_FRAME_MS,
        isOpenForm: isOpenRow(b),
        inWait: { from: now, ms: 0 },
        isBack: true
      };
    return {
      ...live,
      isSettled,
      isMarkFaded: live.isMarkFaded || live.from.mark === null !== (b.mark === null),
      isAgeSwapped: live.isAgeSwapped || isAgeChanged(live.from, b),
      isFaint: live.isFaint || isInput
    };
  }
  const isMarkFaded = was.mark === null !== (b.mark === null);
  const isAgeSwapped = isAgeChanged(was, b);
  const fromShown = live === null ? 1 : linesShownOf(live, now);
  const showsAt = now + NEXT_FRAME_MS + leaveFaintMs(fromShown);
  const swap = {
    from: was,
    isSettled,
    isMarkFaded,
    isAgeSwapped,
    since: now,
    showsAt,
    leftAt: null,
    inAt: null,
    isOpenForm: false,
    fromShown,
    panelShown,
    isUnderAtRest,
    isFaint: isInput
  };
  return { ...swap, restIn: undefined, inWait: null };
}
var isTurnedBackOpen = (s) => s?.isBack === true && !s.isSettled;
var isBackWhole = (s) => isTurnedBackOpen(s) && s !== null && s.panelShown >= 1;
function closeAfterTurnBack(track, last, now) {
  const isClockKept = track?.state === "closing" && last?.track.state === "opening" && track.since === last.track.since;
  const isShownWhole = isBackWhole(last?.swap ?? null);
  return track && isClockKept && isShownWhole ? { state: "closing", since: now, hasOpenForm: track.hasOpenForm } : track;
}
var leaveSwap = (s, now) => s !== null && s.inAt === null && s.leftAt === null && now > s.since ? { ...s, leftAt: now, showsAt: now + leaveFaintMs(s.fromShown) } : s;
function takeSwap(last, drawn, now, rest) {
  const s = leaveSwap(last, now);
  const isTaken = s !== null && s.inAt === null && now >= s.showsAt && isSettledRow(drawn) === s.isSettled;
  return isTaken ? { ...s, inAt: now, restIn: rest, isOpenForm: drawn.kind === "row" && isOpenRow(drawn) } : s;
}
function waitSwap(s, space, rest, now) {
  if (s?.inAt === null || s?.inAt === undefined || s.inWait !== null || now <= s.inAt)
    return s;
  const isNewHeight = rest === undefined || s.restIn === undefined ? rest !== s.restIn : Math.abs(rest - s.restIn) > HEIGHT_SPRING.epsilon;
  const isMeasured = isNewHeight || now >= s.inAt + NEXT_FRAME_MS + MEASURE_WAIT_MS;
  if (!isMeasured)
    return s;
  return { ...s, inWait: { from: now, ms: enterDelayMs(space.to, spaceNow(space, now)) } };
}
function pressSwap(s, isPressed, now) {
  const isWaiting = s !== null && s.inAt !== null && s.inAt < now && (s.inWait === null || now < s.inWait.from + s.inWait.ms);
  return isPressed && isWaiting ? { ...s, inWait: { from: now, ms: 0, isPressed: true } } : s;
}
var swapHoldsUntil = (s, now) => s === null ? 0 : (s.inAt ?? Math.max(s.showsAt, now)) + NEXT_FRAME_MS;
var swapWaitsUntil = (s) => s?.inAt === null ? s.showsAt + NEXT_FRAME_MS : 0;
var WAIT_OPACITY = 0.001;
function swapMotion(s, now) {
  if (s === null)
    return null;
  const { from, isMarkFaded, isAgeSwapped } = s;
  if (s.inAt === null) {
    const panel = s.panelShown < 1 ? s.panelShown : null;
    return {
      from,
      isMarkFaded,
      isAgeSwapped,
      opacity: now === s.since ? s.fromShown : 0,
      fadeMs: LEAVE_FADE_MS,
      panel,
      isUnderAtRest: s.isUnderAtRest,
      isWaiting: false
    };
  }
  const isWaiting = s.inWait === null || now < s.inWait.from + s.inWait.ms;
  const isFaint = now >= faintFrom(s);
  const fadeMs = s.inWait?.isPressed ? 0 : isWaiting ? isFaint ? FAINT_FADE_MS : 0 : ENTER_FADE_MS;
  return {
    from: null,
    isMarkFaded,
    isAgeSwapped,
    opacity: isWaiting ? waitShownOf(s, now) : 1,
    fadeMs,
    panel: null,
    isUnderAtRest: false,
    isWaiting
  };
}
var swapTimes = (s) => s === null ? [] : [
  s.since + NEXT_FRAME_MS,
  s.showsAt,
  ...s.inAt === null ? [] : [s.inAt + NEXT_FRAME_MS, s.inAt + NEXT_FRAME_MS + MEASURE_WAIT_MS],
  ...s.inWait === null ? [] : [s.inWait.from + s.inWait.ms, endsAt3(s)]
];
function swapPanelSteps(track, swap, now) {
  const isOpen = track.state === "opening" || track.state === "open";
  if (!isOpen || swap === null || swap.isSettled)
    return null;
  if (isBackWhole(swap))
    return { steps: timed(now, 1, [{ to: 1, ms: 0 }]), isWithLines: true };
  if (swap.isBack === true)
    return null;
  if (swap.inAt === null || !swap.isOpenForm || swap.inWait?.isPressed === true)
    return null;
  const wait = swap.inWait;
  const faintAt = faintFrom(swap);
  const isFaint = faintAt < (wait === null ? Infinity : wait.from + wait.ms);
  const waited = isFaint ? FAINT_OPACITY : 0;
  const held = [
    { at: swap.inAt, from: 0, to: 0, ms: 0 },
    ...isFaint ? [{ at: faintAt, from: 0, to: FAINT_OPACITY, ms: FAINT_FADE_MS }] : []
  ];
  const steps = wait === null ? held : [...held, { at: wait.from + wait.ms, from: waited, to: 1, ms: ENTER_FADE_MS }];
  return { steps, isWithLines: true };
}

// src/title-motion.ts
var AT_ONCE = { delayMs: 0, ms: 0 };
var isAbove = (height, low) => height !== undefined && height > low + 0.5;
var boxNow = (g, now) => springStep(g.box, g.boxTo, now - g.boxAt);
function aimed(g, to, now) {
  if (to === g.boxTo && (g.swapsAt !== null || !g.isTaller))
    return g;
  const box = boxNow(g, now);
  const restsAt = now + titleSwapMs(to, box);
  const swapsAt = !g.isTaller ? g.swapsAt : isAbove(to, g.low) ? restsAt : null;
  const fadesUntil = g.isTaller ? restsAt + ENTER_FADE_MS : restsAt;
  return { ...g, box, boxAt: now, boxTo: to, swapsAt, endsAt: Math.max(g.endsAt, fadesUntil + FRAME_MS) };
}
function growing({ live, tallForm, low, to, now }, from) {
  const box = live ? boxNow(live, now) : { x: from, v: 0 };
  const endsAt = now + 2 * FRAME_MS + HEIGHT_SETTLE_MS;
  return aimed({
    isTaller: true,
    tallForm,
    low,
    isFaded: true,
    since: now,
    swapsAt: null,
    swapDrawnAt: null,
    box,
    boxAt: now,
    boxTo: live?.boxTo ?? from,
    endsAt
  }, to, now);
}
function shrinking({ live, tallForm, low, to, now }, height, heldMs) {
  const box = live ? boxNow(live, now) : { x: height, v: 0 };
  const endsAt = now + HEIGHT_SETTLE_MS + FRAME_MS;
  const isFaded = heldMs >= LEAVE_FADE_MS;
  const swapsAt = isFaded ? now + FRAME_MS : now;
  return aimed({
    isTaller: false,
    tallForm,
    low,
    isFaded,
    since: now,
    swapsAt,
    swapDrawnAt: null,
    box,
    boxAt: now,
    boxTo: live?.boxTo ?? height,
    endsAt
  }, to, now);
}
function stepTitle(...args) {
  const g = stepGlide(...args);
  const now = args[3];
  if (g === null)
    return null;
  const hasSwapped = g.swapsAt !== null && now >= g.swapsAt;
  return { ...g, swapDrawnAt: hasSwapped ? g.swapDrawnAt ?? now : null };
}
function stepGlide(last, was, is, now, height, heldMs = 0) {
  if (is === null)
    return null;
  const live = last !== null && now < last.endsAt ? last : null;
  const rest = is.height;
  const to = (is.isOpen || heldMs > 0) && isAbove(height, rest) ? height : rest;
  const wasOpen = was?.isOpen ?? false;
  const whole = { live, tallForm: "whole", low: rest, to, now };
  const from = was?.height ?? rest;
  if (is.isOpen && !wasOpen)
    return growing({ ...whole, low: Math.min(from, live?.low ?? from) }, from);
  if (!is.isOpen && wasOpen)
    return isAbove(height, rest) ? shrinking(whole, height, heldMs) : null;
  const cut = { live, tallForm: "cut", low: LINE_PT, to, now };
  const isLineChange = !is.isOpen && was !== null && was.isOneLine !== is.isOneLine;
  if (isLineChange && !is.isOneLine)
    return isAbove(rest, LINE_PT) ? growing(cut, LINE_PT) : null;
  if (isLineChange)
    return isAbove(height, LINE_PT) ? shrinking(cut, height, heldMs) : null;
  if (!live)
    return null;
  if (live.isTaller && live.swapsAt === null && now !== live.since && !isAbove(height, live.low))
    return null;
  return aimed(live, to, now);
}
function titleMotion(g, now) {
  if (g === null)
    return null;
  const hasSwapped = g.swapsAt !== null && now >= g.swapsAt;
  const fades = g.isFaded ? titleFades(g.isTaller) : { taken: AT_ONCE, left: AT_ONCE };
  const swappedAt = g.swapDrawnAt ?? now;
  const fromSwap = (f) => ({ startsAt: swappedAt + f.delayMs, ms: f.ms });
  return {
    tallForm: g.tallForm,
    isShortOneLine: !isAbove(g.low, LINE_PT),
    isTallShown: g.isTaller === hasSwapped,
    tall: fromSwap(g.isTaller ? fades.taken : fades.left),
    short: fromSwap(g.isTaller ? fades.left : fades.taken)
  };
}
var titleTimes = (g) => g === null ? [] : [g.swapsAt ?? 0, g.endsAt];

// src/tracked-times.ts
var trackedTimes = (t) => [
  ...isMoving(t.track.state) ? [t.track.since + moveMs(t.track)] : [],
  ...t.glide ? [t.glide.endsAt, t.glide.opensAt ?? 0, t.glide.shutAt ?? 0, t.glide.fadeStopsUntil ?? 0] : [],
  ...titleTimes(t.title),
  ...underTimes(t.under),
  ...underTimes(t.status),
  ...underTimes(t.label),
  ...prTailTimes(t.prTail),
  ...underTimes(t.warning),
  ...swapTimes(t.swap),
  ...fieldTimes(t.fieldWait),
  ...blockSwapTimes(t.blockSwap),
  ...countLeftTimes(t.countLeft),
  t.panelHeldUntil,
  ...(t.panelSteps ?? []).flatMap((step) => [step.at, step.at + step.ms])
];

// src/near-view.ts
var UNMEASURED = LINE_PT + 2 * ROW_PAD_PT;
var MEASURED_PER_DRAW = 12;

class NearView {
  kept = new Map;
  last = null;
  drawn = { from: -Infinity, to: Infinity };
  view = { y: 0, height: 0 };
  nextAt = null;
  get lastDrawn() {
    return this.last?.forms ?? null;
  }
  isShortAt(place, y, height) {
    if (this.last?.place !== place || this.isAt(y, height))
      return false;
    return y - height / 2 < this.drawn.from || y + height * 1.5 > this.drawn.to;
  }
  isAt(y, height) {
    return this.view.y === y && this.view.height === height;
  }
  forget() {
    this.last = null;
    this.nextAt = null;
  }
  partsOf(items, view, tracks, now, isFirst) {
    const { place, wrapsAt } = view;
    const lastDraw = this.last?.place === place && this.last.wrapsAt === wrapsAt ? this.last : null;
    const last = lastDraw?.forms ?? null;
    const was = this.kept.get(place);
    const isOnlyView = isFirst || last === null;
    const forms = new Map;
    const movingWhole = new Set;
    const kept = new Map;
    let y = view.start;
    let closedY = view.start;
    const startedWith = new Map;
    let isSettling = false;
    const placed = items.map(({ block, above, height, isSettled: isSizeSettled, isPanelLeftOut }) => {
      const form = formOf2(block);
      const old = was?.get(block.id);
      const isKept = old !== undefined && old.form === form && old.wrapsAt === wrapsAt;
      const isRewrapped = old !== undefined && old.form === form && old.wrapsAt !== wrapsAt;
      const isFromLastDraw = height !== undefined && last?.get(block.id) === form;
      const tracked = tracks.rows.get(block.id);
      const isMoving = !isStill(tracked, now);
      const slide = isMoving && tracked ? slideOf(block.id, tracked) : null;
      const isMovingWhole = isMoving && slide === null;
      if (isMovingWhole || isPanelLeftOut)
        movingWhole.add(block.id);
      const isSettled = isSizeSettled && !isPanelLeftOut;
      const hasJustStopped = !isMovingWhole && lastDraw?.movingWhole.has(block.id) === true;
      const isMeasured = isFromLastDraw && isSettled && !hasJustStopped;
      isSettling ||= isFromLastDraw && (!isSizeSettled || hasJustStopped);
      const isRestingForm = isMeasured && (!isMoving || slide !== null);
      const estimate = isRewrapped ? { form, wrapsAt: "" } : { form: "", wrapsAt };
      const known = isFromLastDraw ? { ...isRestingForm ? { form, wrapsAt } : estimate, height } : old;
      if (known)
        kept.set(block.id, known);
      const isGuessed = isOnlyView && !isFromLastDraw && !isKept && !isRewrapped;
      const top = y;
      const content = known?.height ?? UNMEASURED;
      const openAbove = slide === null ? 0 : startedWith.get(slide) ?? 0;
      const showsFrom = closedY + openAbove;
      y += above + content;
      if (!isMoving)
        closedY += above + (isGuessed ? Math.min(content, UNMEASURED) : content);
      if (slide !== null)
        startedWith.set(slide, openAbove + above + content);
      return {
        block,
        form,
        content,
        top,
        showsFrom,
        bottom: y,
        isMoving,
        isSliding: slide !== null,
        isMeasured: isMeasured || isKept && !hasJustStopped,
        isRewrapped
      };
    });
    this.kept.set(place, kept);
    const aimed = placed.find(({ block }) => block.id === view.aim);
    const shownY = aimed ? Math.min(aimed.top - view.start, Math.max(view.y, aimed.bottom + view.end - view.height)) : view.y;
    this.view = { y: shownY, height: view.height };
    const topmostIn = (listEnd) => Math.min(shownY, Math.max(0, listEnd + view.end - view.height));
    const from = topmostIn(y);
    const closedFrom = topmostIn(closedY);
    const to = shownY + view.height;
    const reach = isOnlyView ? 0 : view.height;
    let toMeasure = isOnlyView ? 0 : MEASURED_PER_DRAW;
    let isLeftUnmeasured = false;
    const isDrawn = placed.map(({ block, top, showsFrom, bottom, isMoving, isSliding, isMeasured, isRewrapped }) => {
      const isNear = bottom > closedFrom - reach && showsFrom < to + reach;
      const isOpen = block.kind === "row" && isOpenRow(block);
      if (isNear || isOpen || isMoving && !isSliding)
        return true;
      if (isMeasured)
        return false;
      if (top < from && !isRewrapped)
        return true;
      if (isMoving)
        return false;
      if (toMeasure > 0)
        return toMeasure-- > 0;
      isLeftUnmeasured = true;
      return false;
    });
    const parts = [];
    this.drawn = { from: -Infinity, to: Infinity };
    placed.forEach(({ block, form, content, top, showsFrom, bottom, isMoving }, index) => {
      if (isDrawn[index]) {
        forms.set(block.id, form);
        parts.push({ is: "block", index });
        return;
      }
      if (bottom <= from)
        this.drawn.from = bottom;
      else
        this.drawn.to = Math.min(this.drawn.to, showsFrom);
      if (isMoving) {
        parts.push({ is: "box", index, height: content });
        return;
      }
      const space = parts.at(-1);
      if (space?.is === "space") {
        space.height += bottom - top;
        space.ids.push(block.id);
      } else
        parts.push({ is: "space", ids: [block.id], height: bottom - top });
    });
    this.last = { place, wrapsAt, forms, movingWhole };
    const isMoreDue = isLeftUnmeasured || isSettling || isOnlyView && forms.size < items.length;
    this.nextAt = isMoreDue ? now + NEXT_FRAME_MS : null;
    return parts;
  }
}
var isStill = (tracked, now) => tracked !== undefined && trackedTimes(tracked).every((at) => at <= now);
function slideOf(id, { track, glide, blockSwap }) {
  if (glide === null || blockSwap !== null)
    return null;
  const { state, since } = track;
  const isLeaving = state === "leaving";
  const isOpening = state === "entering" || !isMoving(state);
  if (!isLeaving && !(isOpening && glide.waitsForSpace))
    return null;
  const isTurnedBack = isLeaving ? glide.shutAt === null || glide.shutAt < since + HOLD_MS : glide.opensAt === null || glide.shutForMs !== null;
  return isTurnedBack ? id : isLeaving ? `leaving ${since}` : `entering ${glide.opensAt}`;
}

// src/reflow-hold.ts
var PAGE_KEY = "reflow page";
var OPEN_SLACK_PX = 0.5;
var STEP_EPSILON = 0.01;
var geometryOf = (blocks, p) => ({
  step: p.step,
  room: p.rowTextRoom,
  inset: p.statusInset,
  atText: new Map(blocks.map((b) => [b.id, b.isAtText === true]))
});
var hasAtText = (g) => [...g.atText.values()].some((at) => at);
var movesLines = (from, to) => Math.abs(from.step - to.step) >= STEP_EPSILON || Math.abs(from.inset - to.inset) >= STEP_EPSILON || [...to.atText].some(([id, at]) => (from.atText.get(id) ?? at) !== at);
var isReflowed = (b) => b.kind !== "pr" && (b.kind !== "row" || b.tree !== undefined && b.depth > 0);
function heldAt(b, isAtText) {
  if (b.isAtText === true === isAtText)
    return b;
  if (isAtText)
    return { ...b, isAtText: true };
  const own = { ...b };
  delete own.isAtText;
  return own;
}
var openMs = (from, to) => Math.max(0, springFrames(from, to).findIndex((x) => Math.abs(to - x) <= OPEN_SLACK_PX)) * FRAME_MS;
var noop = () => {};

class ReflowHold {
  shown = null;
  waiting = null;
  round = 0;
  floor = null;
  copyPaint = null;
  nextAt = null;
  begin(blocks, p) {
    const to = geometryOf(blocks, p);
    if (this.floor !== null && p.now >= this.floor.until)
      this.floor = null;
    const shown = this.shown;
    const w = this.waiting;
    const isMovedAtOnce = shown === null || p.isAtOnce(PAGE_KEY) || shown.room !== to.room;
    const isDue = w !== null && !movesLines(w.to, to) && w.movesAt !== null && p.now >= w.movesAt;
    if (isMovedAtOnce)
      this.floor = null;
    else if (isDue)
      this.floor = { heights: this.copyHeights(blocks, w.round, p), until: p.now + HEIGHT_SETTLE_MS };
    if (isMovedAtOnce || isDue || !movesLines(shown, to)) {
      this.shown = to;
      this.waiting = null;
      this.copyPaint = null;
      return { blocks, p };
    }
    if (w === null || movesLines(w.to, to))
      this.waiting = { to, round: ++this.round, since: p.now, movesAt: null };
    this.copyPaint = {
      ...p,
      ...{ press: noop, select: noop, collapse: noop, pick: noop, sizeReport: () => noop },
      insets: p.insets.peeking(),
      fades: new HeldFades,
      boxes: new BoxAims,
      idScope: `reflow ${this.round}`
    };
    return {
      blocks: blocks.map((b) => heldAt(b, shown.atText.get(b.id) ?? b.isAtText === true)),
      p: {
        ...p,
        step: shown.step,
        statusInset: hasAtText(shown) ? shown.inset : to.inset
      }
    };
  }
  copyOf(b) {
    const paint = this.copyPaint;
    const w = this.waiting;
    return paint === null || w === null || !isReflowed(b) ? null : { key: copyKeyOf(w.round, b.id), paint };
  }
  floorOf(id, p) {
    const w = this.waiting;
    if (w !== null)
      return p.heights.get(copyKeyOf(w.round, id));
    return this.floor?.heights.get(id);
  }
  settle(drawn, p) {
    const w = this.waiting;
    if (w !== null) {
      const copies = drawn.filter((d) => isReflowed(d.block) && !d.isShut);
      const heights = copies.map((d) => p.heights.get(copyKeyOf(w.round, d.block.id)));
      const opensAt = copies.flatMap((d, i) => {
        const to = heights[i];
        if (to === undefined || to <= (d.fit ?? 0) + OPEN_SLACK_PX)
          return [];
        const from = p.boxes.fromOf(d.box) ?? { x: d.fit ?? 0, v: 0 };
        return [(p.boxes.at(d.box) ?? p.now) + openMs(from, to)];
      });
      const isMeasured = heights.every((h) => h !== undefined);
      const movesAt = isMeasured ? Math.max(p.now, ...opensAt) : w.since + HEIGHT_SETTLE_MS;
      this.waiting = { ...w, movesAt };
    }
    const ends = [this.waiting?.movesAt ?? null, this.floor?.until ?? null].filter((at) => at !== null);
    this.nextAt = ends.length === 0 ? null : Math.min(...ends);
  }
  copyHeights(blocks, round, p) {
    return new Map(blocks.flatMap((b) => {
      const height = p.heights.get(copyKeyOf(round, b.id));
      return height === undefined ? [] : [[b.id, height]];
    }));
  }
}
var copyKeyOf = (round, id) => `reflow ${round} ${id}`;

// ../core/view/next-session.ts
var NEXT_SESSION_HEADING = {
  needsYou: "Waiting in another session",
  findings: "Finds in another session"
};
function asksIn({ asks }) {
  const [oldest] = [...asks].sort((a, b) => a.at - b.at);
  if (oldest === undefined)
    return null;
  const stop = asks.find((ask) => ask.kind === "stop");
  if (stop)
    return { what: "Stopped", at: stop.at };
  const dialog = asks.find((ask) => ask.kind === "permission" || ask.kind === "dialog");
  if (dialog)
    return { what: "Waits in its terminal", at: dialog.at };
  const questions = asks.filter((ask) => ask.kind === "question").length;
  const tasks = asks.length - questions;
  if (tasks === 0)
    return { what: plural(questions, "question", "questions"), at: oldest.at };
  if (questions === 0)
    return { what: plural(tasks, "task", "tasks"), at: oldest.at };
  return { what: `${asks.length} asks`, at: oldest.at };
}
function findsIn({ findings }) {
  const issues = findings.filter((f) => f.kind === "issue").length;
  if (issues > 0)
    return plural(issues, "issue", "issues");
  return findings.length > 0 ? plural(findings.length, "opportunity", "opportunities") : null;
}
function waitingIn(summary, tab) {
  const session = { sessionKey: summary.sessionKey, name: sessionDisplayName(summary.name) };
  if (tab === "findings") {
    const what = findsIn(summary);
    return what === null ? null : { ...session, what, at: null };
  }
  const waiting = asksIn(summary);
  return waiting && { ...session, what: waiting.what, at: waiting.at > 0 ? waiting.at : null };
}
var withAllUnder = (node) => [node.summary.sessionKey, ...node.children.flatMap(withAllUnder)];
function longestWaiting(sessions) {
  const asks = sessions.flatMap((s) => s.asks.map((ask) => ({ sessionKey: s.sessionKey, ask, session: s })));
  return asks.sort((a, b) => compareSummaryAsks(a, b, "desktop"))[0]?.session ?? null;
}
function firstToFix(sessions) {
  const finds = sessions.flatMap((s) => s.findings.map((finding) => ({ finding, session: s })));
  const [first] = finds.sort((a, b) => Number(b.finding.kind === "issue") - Number(a.finding.kind === "issue") || a.finding.at - b.finding.at || a.session.sessionKey.localeCompare(b.session.sessionKey));
  return first?.session ?? null;
}
function nextSession({ tree, isUnreadable }, pageKey, tab) {
  const page = tree.byKey.get(pageKey);
  const onPage = new Set(page ? withAllUnder(page) : [pageKey]);
  const others = [...tree.byKey.values()].map((node) => node.summary).filter((s) => {
    const isAnswering = s.state !== "ended" && s.state !== "unreachable";
    return isAnswering && !onPage.has(s.sessionKey) && !isUnreadable(s.sessionKey);
  });
  const next = tab === "needsYou" ? longestWaiting(others) : firstToFix(others);
  return next && waitingIn(next, tab);
}

// src/next-line.ts
var nextLineId = (id) => `next ${id}`;
var isSameSession = (a, b) => a.sessionKey === b.sessionKey;
var isNextTab = (tab) => tab === "needsYou" || tab === "findings";

class NextLine {
  on = "";
  isShown = false;
  line = null;
  pointer = { overAt: null };
  nextAt = null;
  draw(pages, blocks, now, isFirst, sight, heights) {
    const pageKey = pages?.page.key ?? null;
    const tab = pages?.page.ui.tab ?? "overview";
    const on = `${pageKey} ${tab}`;
    const isSameTab = this.on === on;
    const empty = blocks.find((b) => b.kind === "empty");
    const last = isSameTab && this.isShown ? this.line : null;
    this.on = on;
    this.isShown = empty !== undefined;
    if (pages === null || pageKey === null || !isNextTab(tab))
      this.line = null;
    else if (empty) {
      const height = heights.get(nextLineId(empty.id));
      const held = this.pointer.overAt === sight.timesHidden ? this.held(last, pages.sessions, tab) : null;
      this.line = this.stepped(last, held ?? nextSession(pages.sessions, pageKey, tab), now, isFirst, height);
    } else if (!isSameTab)
      this.line = null;
    const motion = underMotion(this.line, now);
    const changesAt = underTimes(this.line).filter((at) => at > now);
    this.nextAt = changesAt.length > 0 ? Math.min(...changesAt) : null;
    const { pointer } = this;
    if (motion === null || !isNextTab(tab))
      return null;
    const over = (isOver) => {
      pointer.overAt = isOver ? sight.timesHidden : null;
    };
    return { tab, motion, over };
  }
  stepped(last, next, now, isFirst, height) {
    const atRest = next && { line: next, since: -Infinity, isLeaving: false, isInput: false };
    const line = last === null || isFirst ? atRest : stepLine(last, next, true, now, false, isSameSession, height);
    const isSameLine = last !== null && line !== null && !line.isLeaving && isSameSession(last.line, line.line);
    if (!isSameLine)
      this.pointer = { overAt: null };
    return line;
  }
  held(last, { tree }, tab) {
    if (last === null || last.isLeaving)
      return null;
    const listed = tree.byKey.get(last.line.sessionKey);
    return listed ? waitingIn(listed.summary, tab) ?? last.line : null;
  }
}

// src/slide.ts
var SLIDE_MS = 260;
var IN_VIEW = 0;
var RIGHT = 1;
var UNDER = -1 / 4;
var FIRST_PAGE = [{ box: 0, place: "", from: IN_VIEW, to: IN_VIEW, startedAt: 0, view: null }];
var endOf = (startedAt) => startedAt + SLIDE_MS + NEXT_FRAME_MS;
var hasLeft = ({ view, startedAt }, now) => view !== null && startedAt !== null && now >= endOf(startedAt);
function topOf(slide) {
  const top = slide.find((page) => page.view === null);
  if (top === undefined)
    throw new Error("no page on top");
  return top;
}
var pagesAt = (slide, now) => slide.filter((page) => !hasLeft(page, now));
var isLeaving = (slide, place, now) => pagesAt(slide, now).some((page) => page.view !== null && page.place === place);
var setOffAt = (slide, now) => slide.map((page) => page.startedAt === null ? { ...page, startedAt: now } : page);
var atRest = (slide) => [
  { ...topOf(slide), from: IN_VIEW, to: IN_VIEW, startedAt: 0 }
];
function movedTo(last, { to, turn, view }, now) {
  const pages = setOffAt(pagesAt(last, now), now);
  const newBox = Math.max(...last.map((page) => page.box)) + 1;
  if (turn === null || view === null) {
    const box = pages.length > 1 ? newBox : topOf(last).box;
    return [{ box, place: to, from: IN_VIEW, to: IN_VIEW, startedAt: 0, view: null }];
  }
  const isIn = turn === "in";
  const isTurnedBack = isLeaving(last, to, now);
  const leavesTo = isIn ? UNDER : RIGHT;
  const moved = pages.map((page) => {
    if (page.view === null)
      return { ...page, from: isTurnedBack ? leavesTo : page.to, to: leavesTo, startedAt: null, view };
    return page.place === to ? { ...page, from: IN_VIEW, to: IN_VIEW, startedAt: null, view: null } : page;
  });
  if (isTurnedBack)
    return moved;
  const entering = { box: newBox, place: to, from: isIn ? RIGHT : UNDER, to: IN_VIEW, startedAt: null, view: null };
  const at = isIn ? moved.length : moved.findIndex((page) => page.view === view);
  return moved.toSpliced(at, 0, entering);
}
function slideEndsAt(slide) {
  const ends = slide.flatMap(({ view, startedAt }) => view === null || startedAt === null ? [] : [endOf(startedAt)]);
  return ends.length === 0 ? null : Math.min(...ends);
}
var leftOf = ({ from, to, startedAt }, width) => (startedAt === null ? from : to) * (Number.isFinite(width) ? width : 0);

// src/reshape-hold.ts
var isTreeKind = (b) => b.kind === "status" || b.kind === "note" || b.kind === "card" || b.kind === "underway";
var treeOf = (b) => ("tree" in b) ? b.tree : undefined;
var pathOf = (b) => ("path" in b) ? b.path : undefined;
var strokesOf = (b) => [treeOf(b), pathOf(b)];
var isReshaped = (was, b) => isTreeKind(was) && isTreeKind(b) && was.kind === b.kind && (was.depth !== b.depth || JSON.stringify(strokesOf(was)) !== JSON.stringify(strokesOf(b)));
var reshapedAs = (was, b) => isReshaped(was, b) && isTreeKind(was) && isTreeKind(b) ? { ...was, depth: b.depth, tree: treeOf(b), path: pathOf(b) } : was;
var holdsShape = (was, b, isHolding) => isHolding && isReshaped(was, b);

// src/held-form.ts
function heldForm(b, was, motion) {
  const last = was.rows.get(b.id)?.block;
  const m = motion.get(b.id);
  const isSwappedIn = (m?.blockSwap?.formKey ?? null) !== null;
  const isHeld = last !== undefined && b.kind !== "row" && b.kind !== "empty" && m !== undefined && !isMoving(m.state) && !isSwappedIn && !isReshaped(last, b);
  return isHeld && JSON.stringify(last) !== JSON.stringify(b) ? last : b;
}
function heldTabs(tabs, last, motion) {
  if (![...motion.values()].some((m) => m.isStart))
    return tabs;
  return tabs.map((t) => {
    const was = last.find((l) => l.id === t.id);
    return was ? { ...t, badge: was.badge } : t;
  });
}

// src/tab-counts.ts
class TabCounts {
  last = [];
  changes = new Map;
  nextAt = null;
  draw(tabs, motion, now, isFirst) {
    const shown = heldTabs(tabs, this.last, motion);
    if (isFirst)
      this.changes.clear();
    for (const t of shown) {
      const was = isFirst ? undefined : this.last.find((l) => l.id === t.id);
      if (was?.badge && t.badge === null)
        this.changes.set(t.id, { is: "leaving", since: now, badge: was.badge });
      if (was && was.badge === null && t.badge !== null) {
        const change = this.changes.get(t.id);
        const isFadingOut = change !== undefined && formAt(change, now)?.count === "fading";
        if (isFadingOut)
          this.changes.delete(t.id);
        else
          this.changes.set(t.id, { is: "opening", since: now, badge: t.badge });
      }
    }
    this.last = shown;
    const ends = [];
    const drawn = shown.map((t) => {
      const change = this.changes.get(t.id);
      const form = change ? formAt(change, now) : null;
      if (!change || !form) {
        this.changes.delete(t.id);
        return { ...t, count: "rest" };
      }
      ends.push(change.since + form.untilMs);
      return { ...t, badge: t.badge ?? change.badge, count: form.count };
    });
    this.nextAt = ends.length === 0 ? null : Math.min(...ends);
    return drawn;
  }
}
var FORMS = {
  opening: [{ count: "opening", untilMs: HEIGHT_SETTLE_MS }],
  leaving: [
    { count: "fading", untilMs: LEAVE_FADE_MS },
    { count: "closing", untilMs: LEAVE_FADE_MS + HEIGHT_SETTLE_MS }
  ]
};
var formAt = (change, now) => FORMS[change.is].find((f) => now - change.since < f.untilMs) ?? null;

// src/tracks.ts
var NO_TRACKS = { rows: new Map, order: [], drawnAt: 0, resting: new Map };

// src/draw-memory.ts
var firstMemory = (pages) => ({
  pages,
  typing: null,
  on: { page: pages.page, view: null, all: null, runs: null },
  terminal: null,
  runTimes: [],
  blocks: [],
  hints: {},
  lastDraw: NO_DRAW,
  tracks: NO_TRACKS,
  tracksOf: "",
  timeLeft: new Map,
  linesAbove: NO_LINES_ABOVE,
  tabCounts: new TabCounts,
  heights: new Heights,
  listHeight: null,
  fetched: new FetchedReads,
  message: new MessageLook,
  fades: new HeldFades,
  boxes: new BoxAims,
  insets: new InsetWraps,
  reflow: new ReflowHold,
  near: new NearView,
  unseen: new UnseenSpace,
  nextLine: new NextLine,
  slide: FIRST_PAGE
});
var nextMemory = (last) => ({
  ...last,
  tabCounts: copied(last.tabCounts),
  heights: copied(last.heights),
  fetched: copied(last.fetched),
  message: copied(last.message),
  fades: begun(last.fades),
  boxes: begun(last.boxes),
  insets: begun(last.insets),
  reflow: copied(last.reflow),
  near: copied(last.near),
  unseen: copied(last.unseen),
  nextLine: copied(last.nextLine)
});
function begun(from) {
  const next = copied(from);
  next.begin();
  return next;
}
function copied(from) {
  const own = Object.entries(from).map(([key, value]) => [
    key,
    value instanceof Map ? new Map(value) : value instanceof Set ? new Set(value) : value
  ]);
  return Object.assign(Object.create(Object.getPrototypeOf(from)), Object.fromEntries(own));
}

// src/drawn-facts.ts
var FACTS = ["props", "focused", "panes", "terminals", "spaces", "settings", "theme"];
function drawnFacts(herdr, isFocused) {
  const { width } = window.viewport_size();
  return JSON.stringify([...FACTS.map((fact) => herdr[fact]()), width, isFocused]);
}

// ../core/remote/herdr-labels.ts
var SESSION_LABEL = "inbox.session";
function agentsPerTab(terminals, runsAgent) {
  const counts = new Map;
  for (const t of terminals) {
    const tab = t.labels?.["herdr.tab"];
    const sessionId = t.labels?.[SESSION_LABEL];
    const runsSession = sessionId !== undefined && isSessionFile(`${sessionId}.json`);
    if (tab && (runsSession || runsAgent(t)))
      counts.set(tab, (counts.get(tab) ?? 0) + 1);
  }
  return counts;
}
var PANEL_LABEL = "inbox.panel";
var HOME_LABEL = "inbox.home";
var PANEL_REQUEST_LABEL = "inbox.panel-request";
var PANEL_OPENED_LABEL = "inbox.panel-opened";
var PRESS_LABEL = "inbox.press";

// ../core/remote/session-parent.ts
function text2(value) {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}
function parentClaims(t) {
  const label = (name) => text2(t?.labels?.[name]);
  const herdr = text2(t?.parent);
  const domain = label("fleet.domain");
  const labels = [label("inbox.parent"), label("fleet.parent")].filter((ref) => ref !== null);
  const role = inferTerminalRole({
    explicitRole: label("inbox.role") ?? label("fleet.role"),
    namesParent: labels.length > 0 || herdr !== null || domain !== null,
    hasTask: label("fleet.task") !== null
  });
  return { labels, herdr, role, domain };
}
function isAgentRunning(t) {
  return t.state === "live" && reportedApp(t) !== null;
}
var isBlockedState = (state) => state === "blocked" || state === "error";
function reportedApp(t) {
  const report = typeof t.status === "object" && t.status !== null ? t.status : t.report;
  return typeof report?.app === "string" ? report.app : null;
}
function sessionParent(claims, find, domainCoordinator, self) {
  const named = [
    ...claims.labels.map((ref) => [ref, "label"]),
    ...claims.herdr === null ? [] : [[claims.herdr, "herdr"]]
  ];
  for (const [ref, from] of named) {
    const key = find(ref, from === "herdr" ? "herdr" : "label");
    if (key !== null && key !== self)
      return { key, from };
  }
  const byDomain = claims.role !== "coordinator" && claims.domain !== null ? domainCoordinator(claims.domain) : null;
  return byDomain !== null && byDomain !== self ? { key: byDomain, from: "domain" } : null;
}
function domainCoordinatorFinder(coordinators) {
  return (domain, machine) => coordinators.filter((c) => c.domain === domain && c.machine === machine).pop()?.key ?? null;
}
function addressesOf(ref, machine, herdrParent) {
  if (ref.includes("/"))
    return [ref];
  const on = (m) => m === null ? ref : `${m}/${ref}`;
  const slash = herdrParent?.indexOf("/") ?? -1;
  const parentMachine = herdrParent !== null && slash > 0 ? herdrParent.slice(0, slash) : null;
  const addresses = herdrParent === null ? [on(machine)] : [on(machine), on(parentMachine)];
  return [...new Set(addresses)];
}

// src/machine.ts
function machineOf(address) {
  const slash = address.indexOf("/");
  return slash > 0 ? address.slice(0, slash) : null;
}
function hostOf(machine) {
  if (machine === null)
    return "local";
  return machine === "local" ? "machine local" : machine;
}
function addressOn(machine, terminal) {
  return machine === null || terminal.includes("/") ? terminal : `${machine}/${terminal}`;
}
function appHomeOf(label) {
  return label !== undefined && isAbsolutePath(label) ? label : null;
}
var REMOTE_APP_HOME = ["sh", "-c", 'printf %s "${HERDR_APP_HOME:-$HOME/.config/herdr-app}"'];
var REMOTE_WRITE = [
  "sh",
  "-c",
  `case "$1" in /*) ;; *) echo "$1 is not absolute" >&2; exit 22 ;; esac; tmp="$1.$$.tmp"; trap 'rm -f "$tmp"' EXIT; mkdir -p "$(dirname "$1")" && printf %s "$2" > "$tmp" && ln "$tmp" "$1"`,
  "sh"
];
var REMOTE_SUM = ["cksum"];

// src/follow.ts
var NOT_ASKED = () => false;
function codexOf(t) {
  const isLocalCodex = t !== undefined && t.program?.key === "codex" && !t.address.includes("/");
  return isLocalCodex ? t.foreground ?? null : null;
}
function shownOf(where, address, isOnSharedDaemon) {
  const t = where.terminals.find((x) => x.address === address);
  const sessionId = t?.labels?.[SESSION_LABEL];
  const isSafeSessionId = sessionId !== undefined && isSessionFile(`${sessionId}.json`);
  if (!isSafeSessionId) {
    const codex = codexOf(t);
    const isCodexOnSharedDaemon = codex === null ? false : isOnSharedDaemon(codex);
    return { is: "no-inbox", terminal: address, program: t?.program?.name ?? null, isCodexOnSharedDaemon };
  }
  const machine = machineOf(address);
  const appHome = appHomeOf(t?.labels?.[HOME_LABEL]);
  return t?.program?.shell ? { is: "ended", terminal: address } : { is: "session", terminal: address, sessionId, machine, appHome, agent: agentNameOfApp(reportedApp(t ?? {})) };
}
function splitPaneOf(beside, panes, terminals) {
  const labelled = terminals.find((t) => t.address === beside)?.labels?.[PANEL_LABEL];
  const pane = beside && labelled ? addressOn(machineOf(beside), labelled) : undefined;
  return panes.some((p) => p.pane === pane && p.mod === "inbox") ? pane : undefined;
}
function tabOf(placement, panes, focusedTab, drawnTab) {
  const headed = panes.find((p) => p.pane === placement.pane);
  if (headed)
    return headed.tab;
  return (placement.isOverlay ? focusedTab : null) ?? drawnTab;
}
function placementOf(given) {
  const fields = given !== null && typeof given === "object" ? given : {};
  const pane = typeof fields.pane === "string" ? fields.pane : undefined;
  const beside = typeof fields.beside === "string" ? fields.beside : undefined;
  return { pane, beside, isOverlay: fields.overlay !== undefined };
}
function follow2(where, tab, last, isOnSharedDaemon = NOT_ASKED) {
  const inTab = where.panes.flatMap((p) => p.tab === tab && p.terminal ? [p.terminal] : []);
  const focused = where.focused?.tab === tab ? where.focused.terminal : null;
  const isLabeled = (address) => Boolean(where.terminals.find((x) => x.address === address)?.labels?.[SESSION_LABEL]);
  const address = [focused, last].find((a) => a !== null && inTab.includes(a)) ?? inTab.find(isLabeled) ?? inTab[0] ?? null;
  return address === null ? { is: "no-terminal" } : shownOf(where, address, isOnSharedDaemon);
}

// ../core/remote/ps-etime.ts
function etimeSeconds(etime) {
  const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/.exec(etime.trim());
  if (!m)
    return null;
  const [, days = "0", hours = "0", minutes = "0", seconds = "0"] = m;
  return ((Number(days) * 24 + Number(hours)) * 60 + Number(minutes)) * 60 + Number(seconds);
}

// ../core/remote/codex-daemon.ts
var PS_TIMEOUT_MS = 5000;
var OWN_DAEMON_START_SECONDS = 30;
var isSharedDaemon = (command) => /(^|\/)codex\s.*\bapp-server\b/.test(command) && /--managed-daemon\b|--listen[ =]unix:\/\//.test(command);
var OWN_SERVER_OPTIONS = [
  "--no-daemon",
  "-c",
  "--config",
  "--enable",
  "--disable",
  "--search",
  "--strict-config",
  "--oss",
  "--dangerously-bypass-hook-trust",
  "--remote"
];
var VALUE_OPTIONS = new Set([
  "-c",
  "--config",
  "--enable",
  "--disable",
  "--remote",
  "--remote-auth-token-env",
  "-i",
  "--image",
  "-m",
  "--model",
  "--local-provider",
  "-p",
  "--profile",
  "-s",
  "--sandbox",
  "-C",
  "--cd",
  "--add-dir",
  "-a",
  "--ask-for-approval"
]);
var PRINT_OPTIONS = ["-h", "--help", "-V", "--version"];
var NO_CONVERSATION_COMMANDS = new Set([
  "agents",
  "exec",
  "e",
  "review",
  "login",
  "logout",
  "mcp",
  "mcp-server",
  "plugin",
  "app-server",
  "remote-control",
  "app",
  "completion",
  "update",
  "doctor",
  "sandbox",
  "debug",
  "apply",
  "a",
  "queue",
  "archive",
  "delete",
  "migrate-rollouts",
  "migrate-nfs-db",
  "unarchive",
  "cloud",
  "exec-server",
  "features",
  "help"
]);
var isOwnServerOption = (arg) => OWN_SERVER_OPTIONS.some((o) => arg === o || arg.startsWith(`${o}=`) || o === "-c" && arg.startsWith("-c"));
function codexArgs(argv) {
  const at = argv.findIndex((a) => /(^|\/)codex(\.js)?$/.test(a));
  return argv.slice(at === -1 ? 1 : at + 1);
}
function commandOf(args) {
  for (let i = 0;i < args.length; i++) {
    const arg = args[i] ?? "";
    if (arg === "--")
      return;
    if (!arg.startsWith("-"))
      return arg;
    if (VALUE_OPTIONS.has(arg))
      i++;
  }
  return;
}
function joinsSharedDaemon(argv) {
  const args = codexArgs(argv);
  const command = commandOf(args);
  const isPrintOnly = args.some((a) => PRINT_OPTIONS.includes(a));
  const isOwnServer = args.some(isOwnServerOption);
  return !isPrintOnly && !isOwnServer && !(command !== undefined && NO_CONVERSATION_COMMANDS.has(command));
}
function processesOf(stdout) {
  return stdout.split(`
`).flatMap((line) => {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line);
    const elapsedSeconds = m ? etimeSeconds(m[3] ?? "") : null;
    return m && elapsedSeconds !== null ? [{ pid: Number(m[1]), parent: Number(m[2]), elapsedSeconds, command: m[4] ?? "" }] : [];
  });
}
function isOnSharedDaemon(cli, stdout) {
  const processes = processesOf(stdout);
  const own = processes.find((p) => p.pid === cli.pid);
  if (!own || !joinsSharedDaemon(cli.argv))
    return false;
  const parents = new Map(processes.map((p) => [p.pid, p.parent]));
  const descendsFromCli = (pid) => {
    const seen = new Set;
    for (let at = parents.get(pid);at !== undefined && at > 1 && !seen.has(at); at = parents.get(at)) {
      if (at === own.pid)
        return true;
      seen.add(at);
    }
    return false;
  };
  return processes.some((p) => isSharedDaemon(p.command) && (descendsFromCli(p.pid) || p.elapsedSeconds >= own.elapsedSeconds - OWN_DAEMON_START_SECONDS));
}
async function codexOnSharedDaemon(cli, run) {
  const r = await run(["ps", "-xo", "pid=,ppid=,etime=,command="], { cwd: "/", timeoutMs: PS_TIMEOUT_MS }).catch(() => null);
  return r?.code === 0 && isOnSharedDaemon(cli, r.stdout);
}

// src/reads.ts
function heldAfter(held, got, machine, now) {
  const answered = held.unreachable === null ? null : { read: held.read, unreachable: null };
  if (got.is === "unchanged")
    return answered;
  if (got.is === "unreachable")
    return { read: held.read, unreachable: held.unreachable ?? { machine: machine ?? "", since: now, why: got.why } };
  return { read: got, unreachable: null };
}
var READ_LEASE_MS = 60000;
function endsWithin(work, ms, timer) {
  return new Promise((resolve) => {
    const bound = timer.after(ms, () => resolve(false));
    const ended = () => {
      bound.cancel();
      resolve(true);
    };
    work.then(ended, ended);
  });
}

class ReadGate {
  leaseMs;
  running = new Map;
  constructor(leaseMs = READ_LEASE_MS) {
    this.leaseMs = leaseMs;
  }
  run(key, isCheck, cx, read) {
    const lease = this.ask(key, isCheck, Date.now());
    if (lease === null)
      return;
    try {
      cx.spawn(async (runCx) => {
        await this.readAll(lease, isCheck, (check) => read(runCx, check, lease));
      });
    } catch {
      this.release(lease);
    }
  }
  async runHere(key, isCheck, read) {
    const lease = this.ask(key, isCheck, Date.now());
    if (lease !== null)
      await this.readAll(lease, isCheck, (check) => read(check, lease));
  }
  async readAll(lease, isCheck, read) {
    try {
      for (let check = isCheck;check !== null; check = this.next(lease, Date.now()))
        await read(check);
    } finally {
      this.release(lease);
    }
  }
  ask(key, isCheck, now) {
    const held = this.running.get(key);
    if (held === undefined || now - held.since >= this.leaseMs) {
      const lease = { key, since: now, pendingCheck: held?.pendingCheck ?? null };
      this.running.set(key, lease);
      return lease;
    }
    held.pendingCheck = isCheck && held.pendingCheck !== false;
    return null;
  }
  holds(lease) {
    return this.running.get(lease.key) === lease;
  }
  next(lease, now) {
    if (!this.holds(lease))
      return null;
    const check = lease.pendingCheck;
    if (check === null)
      this.running.delete(lease.key);
    else {
      lease.pendingCheck = null;
      lease.since = now;
    }
    return check;
  }
  renew(lease, now) {
    if (this.holds(lease))
      lease.since = now;
  }
  release(lease) {
    if (this.holds(lease))
      this.running.delete(lease.key);
  }
}

// src/codex-daemon.ts
var FIRST_WAIT_MS = 2000;
var ASKS = 6;
var waitAfter = (asks) => FIRST_WAIT_MS * 2 ** (asks - 1);
var keyOf = (cli) => [cli.pid, ...cli.argv].join("\x00");

class CodexDaemonAnswers {
  run;
  answers = new Map;
  asking = new ReadGate;
  constructor(run) {
    this.run = run;
  }
  isOn(cli, now, cx) {
    const key = keyOf(cli);
    const last = this.answers.get(key);
    const isDue = last === undefined || !last.isOn && last.asks < ASKS && now - last.at >= waitAfter(last.asks);
    if (isDue)
      this.ask(cli, key, last?.asks ?? 0, now, cx);
    return last?.isOn ?? null;
  }
  ask(cli, key, asks, now, cx) {
    const lease = this.asking.ask(key, false, now);
    if (lease === null)
      return;
    try {
      cx.spawn(async (cx) => {
        try {
          const isOn = await codexOnSharedDaemon(cli, this.run);
          const answer = { isOn, asks: asks + 1, at: Date.now() };
          this.answers.set(key, answer);
          if (isOn || answer.asks === 1)
            cx.notify();
          if (!isOn && answer.asks < ASKS)
            cx.timer.after(waitAfter(answer.asks), (cx) => cx.notify());
        } finally {
          this.asking.release(lease);
        }
      });
    } catch {
      this.asking.release(lease);
    }
  }
}

// src/go-there.ts
function goToTerminal(herdr, terminal) {
  const hasPane = herdr.panes().some((pane) => pane.terminal === terminal);
  herdr.run(hasPane ? "pane.focus" : "terminal.peek", { terminal });
}

// src/keys.ts
var TAB_KEYS = new Map(shownTabs().map((t) => [t.hotkey, t.id]));
var rowStepOf = (key) => key === "j" ? 1 : key === "k" ? -1 : null;
function stepTab(tabs, by) {
  const at = tabs.findIndex((t) => t.isSelected);
  return tabs[(at + by + tabs.length) % tabs.length]?.id ?? null;
}
var event = (e) => ({ is: "event", event: e });
function keyMove(key, tabs, blocks, typing, isHelpShown = false, isBehind = () => false, isOutOfView = () => false) {
  if (isHelpShown)
    return key === "?" || key === "backspace" || key === "escape" ? { is: "help" } : null;
  if (typing !== null)
    return key === "escape" ? event({ type: "close-field", id: typing, isDiscard: false }) : null;
  if (key === "escape")
    return { is: "leave" };
  if (key === "?")
    return { is: "help" };
  if (key === "backspace")
    return { is: "back" };
  if (key === "left" || key === "right") {
    const tab = stepTab(tabs, key === "right" ? 1 : -1);
    return tab ? { is: "tab", tab } : null;
  }
  const numbered = tabs.find((t) => t.id === TAB_KEYS.get(key));
  if (numbered)
    return { is: "tab", tab: numbered.id };
  const rowStep = rowStepOf(key);
  if (rowStep !== null) {
    const ids = blocks.filter(isKeyStop).map((r) => r.id);
    return ids.length > 0 ? event({ type: "step", by: rowStep, ids }) : null;
  }
  if (key === FOLD_ALL_KEY)
    return event({ type: "fold-all", isOpening: null });
  if (key === UNDO_KEY)
    return isBehind() ? null : event({ type: "undo-key" });
  const selected = blocks.find((b) => b.kind === "row" && b.isSelected);
  const onShown = (stop, move) => {
    if (isBehind(stop.id))
      return null;
    return isOutOfView(stop.id) ? { is: "show-selected" } : move;
  };
  if (key === "enter") {
    const stop = blocks.find((b) => isKeyStop(b) && b.isSelected);
    return stop && "opens" in stop && stop.opens ? onShown(stop, { is: "open", key: stop.opens, line: stop.id }) : null;
  }
  if (key === COLLAPSE_KEY && selected?.isSelectable)
    return onShown(selected, event({ type: "collapse", id: selected.id, isCollapsed: !selected.isCollapsed }));
  const lineButtons = (b) => b.kind === "line" || b.kind === "banner" ? b.buttons : b.kind === "empty" ? b.under?.buttons ?? [] : [];
  const pressedOf = (buttons) => buttons.find((b) => b.hotkey === key && !b.isOut);
  const pressed = pressedOf(selected?.buttons ?? []);
  if (selected && pressed)
    return onShown(selected, { is: "press", button: pressed });
  const line = blocks.find((b) => pressedOf(lineButtons(b)));
  const linePressed = line && !isBehind(line.id) ? pressedOf(lineButtons(line)) : undefined;
  return linePressed ? { is: "press", button: linePressed } : null;
}

// src/page-rows.ts
var hasOwnRow = ({ ui, view }) => ui.typing !== null || view !== null && selectedOf(ui, view, ui.tab) !== null;
var listOf = ({ all, runs }, id) => all ?? (runs?.ids.has(id) ? runs : null);
function clickOwnTitle({ page, runs }, { id, isCollapsed, isAll }, cx) {
  const isCursorElsewhere = runs !== null && runs.list.selectedKey !== null;
  const view = page.view;
  const isHeldOpen = view !== null && openRowOf(page.ui, view, page.ui.tab) === id;
  if (isCursorElsewhere && isHeldOpen && !isAll) {
    runs.list.yieldCursor();
    return cx.notify();
  }
  page.apply(titleClickEvents(page.ui, id, isCollapsed, isAll), cx);
}
var typingListOf = ({ all, runs }) => all ?? (runs !== null && runs.list.typing !== null ? runs : null);
function applyKeyEvent(on, event, cx) {
  if (event.type === "step")
    return stepRows(on, event, cx);
  if (event.type === "undo-key")
    return undoLast(on, event, cx);
  const from = event.type === "collapse" ? listOf(on, event.id) : event.type === "close-field" ? typingListOf(on) : on.all;
  if (from)
    from.list.apply(event, cx);
  else
    on.page.apply([event], cx);
}
function undoLast({ page, view, all, runs }, event, cx) {
  const { tab } = page.ui;
  const from = all ?? runs;
  const targets = [...from?.rows.actions.values() ?? []];
  const theirs = latestUndo(targets.flatMap((t) => t.closedAt === undefined ? [] : [{ at: t.closedAt, target: t }]));
  const isOwnShown = all === null && view !== null && tab !== "overview";
  const ownLists = isOwnShown ? drawnLists(view, () => true, (r) => r) : null;
  const own = isOwnShown && ownLists ? latestUndo(tabUndos(tab, ownLists, view.prs.drawn)) : null;
  const isTheirsLast = theirs !== null && (!own || theirs.at > own.at);
  if (from !== null && isTheirsLast)
    from.list.pressTarget(theirs.target, from.rows, cx);
  else if (all === null)
    page.apply([event], cx);
}
function stepRows({ page, all, runs }, event, cx) {
  if (all)
    return all.list.apply(event, cx);
  if (runs === null)
    return page.apply([event], cx);
  const { ids, by } = event;
  const view = page.view;
  const from = runs.list.selectedKey ?? (view && selectedOf(page.ui, view, page.ui.tab));
  const at = from === null ? -1 : ids.indexOf(from);
  const to = ids[steppedIndex(at, by, ids.length)];
  if (to === undefined)
    return;
  if (runs.ids.has(to))
    return runs.list.stepRow([to], by, cx);
  const isFromOwn = from !== null && at >= 0 && !runs.ids.has(from);
  const own = ids.filter((id) => !runs.ids.has(id));
  page.apply([isFromOwn ? { ...event, ids: own } : { type: "select", tab: page.ui.tab, id: to, by: "key" }], cx);
}

// src/key-moves.ts
function tabsOf(pages) {
  if (pages.top.is !== "session")
    return [];
  return shownTabs().map(({ id }) => ({ id, isSelected: id === pages.page.ui.tab }));
}
var aheadOn = ({ page, list }) => ({
  page,
  view: null,
  all: list && { list, rows: list.drawn },
  runs: null
});

class KeyMoves {
  pane;
  rowsAhead = 0;
  constructor(pane) {
    this.pane = pane;
  }
  run(drawn, key, typing, cx) {
    const { pane } = this;
    const ahead = pane.steps.isPageBehind ? pane.nextPages() : null;
    const { place, isHelpShown } = ahead ?? drawn;
    const rowStep = rowStepOf(key);
    const isForRowsAhead = ahead !== null && rowStep !== null && typing === null && !isHelpShown;
    if (isForRowsAhead) {
      cx.stop_propagation();
      this.rowsAhead += rowStep;
      return true;
    }
    const tabs = ahead ? tabsOf(ahead) : drawn.tabs;
    const isBehind = (blockId) => pane.steps.isBehind(blockId) || blockId === undefined && drawn.page.hasNewPress;
    const isOutOfView = (blockId) => pane.scroll?.isInView(blockId) === false;
    const move = keyMove(key, tabs, drawn.blocks, typing, isHelpShown, isBehind, isOutOfView);
    if (move === null)
      return false;
    cx.stop_propagation();
    const showSelected = () => {
      pane.scroll?.showSelected();
      cx.notify();
    };
    const toPage = (turn) => {
      this.rowsAhead = 0;
      pane.movePage(place, turn, cx);
    };
    if (move.is === "help")
      toPage((pages) => pages.toggleHelp(cx));
    else if (move.is === "back")
      toPage((pages) => pages.back(cx));
    else if (move.is === "open")
      toPage((pages) => pages.open(move.key, cx, move.line));
    else if (move.is === "tab")
      toPage((pages) => pages.pick(move.tab, cx));
    else if (move.is === "leave")
      pane.focusTerminal();
    else if (move.is === "show-selected")
      showSelected();
    else if (move.is === "press")
      pane.pressButton(drawn, move.button, { isKey: true, isAll: false }, cx);
    else {
      applyKeyEvent(typing === null && ahead ? aheadOn(ahead) : drawn, move.event, cx);
      if (move.event.type === "step")
        showSelected();
    }
    return true;
  }
  turned(cx) {
    if (this.rowsAhead === 0 || this.pane.steps.isPageBehind)
      return;
    this.pane.steps.moved();
    cx.timer.after(0, (own) => {
      const { pages, blocks, drawn } = this.pane;
      const ids = blocks.filter(isKeyStop).map((b) => b.id);
      const by = this.rowsAhead > 0 ? 1 : -1;
      const isOnRows = pages.typing === null && !pages.isHelpShown && ids.length > 0;
      for (let left = Math.abs(this.rowsAhead);isOnRows && left > 0; left -= 1)
        applyKeyEvent(drawn.on, { type: "step", by, ids }, own);
      if (isOnRows)
        this.pane.scroll?.showSelected();
      this.rowsAhead = 0;
      own.notify();
    });
  }
}

// ../core/domain/children.ts
var ENDED = new Set(["completed", "failed", "killed", "stopped"]);
var delegateRef = (name) => `herdr:${name}`;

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
var CLEARED_TOKENS = Object.fromEntries([STATUS_TOKEN, STOP_TOKEN, FOCUS_TOKEN, ...Object.values(COUNT_TOKENS)].map((name) => [name, null]));
var HERDR_CHECK_MS = 30000;
var HERDR_FORMAT = 1;
function publishedSessionsFolder(appHome) {
  return joinPath(appHome, "inbox", "sessions");
}
function publishedSessionPath(appHome, sessionId) {
  return joinPath(publishedSessionsFolder(appHome), sessionFile(sessionId));
}
function pressFolder(appHome, sessionId) {
  sessionFile(sessionId);
  return joinPath(appHome, "inbox", "presses", sessionId);
}

// src/press-file.ts
var pressPath = (appHome, sessionId, pressId) => joinPath(pressFolder(appHome, sessionId), `${pressId}.json`);
var newPressId = (now, random) => `${now.toString(36)}-${Math.floor(random * 36 ** 6).toString(36)}`;

// src/collapse.ts
class CollapseSaves {
  unsaved = new Map;
  writes = new ReadGate;
  save({ io, homeKey, to, read, row, collapse }, cx) {
    if (!read.savesCollapses)
      return;
    const id = newPressId(collapse.at, io.random());
    const file = { format: HERDR_FORMAT, id, collapse: { row, ...collapse } };
    const path = pressPath(to.appHome, to.sessionId, id);
    this.unsaved.set(JSON.stringify([homeKey, row]), {
      io,
      path,
      terminal: read.envelope.terminal,
      file,
      mayExist: false
    });
    this.retry(cx);
  }
  retry(cx) {
    for (const [key, pending] of this.unsaved) {
      const lease = this.writes.ask(key, false, pending.io.now());
      if (!lease)
        continue;
      const write = async () => {
        try {
          while (this.writes.holds(lease)) {
            const current = this.unsaved.get(key);
            if (!current)
              return;
            this.writes.renew(lease, current.io.now());
            const finished = await writeCollapse(current).catch(() => false);
            if (!this.writes.holds(lease))
              return;
            if (this.unsaved.get(key) !== current)
              continue;
            if (finished)
              this.unsaved.delete(key);
            return;
          }
        } finally {
          this.writes.release(lease);
        }
      };
      cx.startTask(write, () => this.writes.release(lease));
      if (!this.writes.holds(lease))
        return;
    }
  }
}
async function writeCollapse(pending) {
  const { io, path, file, terminal } = pending;
  if (pending.mayExist) {
    const gone = await io.isGone(path);
    if (gone === null)
      return false;
    if (!gone)
      await io.wake(terminal, file.id);
    return true;
  }
  pending.mayExist = true;
  const failure = await io.write(path, JSON.stringify(file));
  if (failure !== null) {
    pending.mayExist = typeof failure !== "string";
    return false;
  }
  await io.wake(terminal, file.id);
  return true;
}

// src/paint-field.ts
import { div as div13 } from "gpui-kit";
import { Textarea, TextareaState, v_flex as v_flex6 } from "gpui-base";

// src/enter-edit.ts
function isEnterEdit(before, after) {
  let start = 0;
  while (start < before.length && before[start] === after[start])
    start++;
  const room = Math.min(before.length, after.length) - start;
  let end = 0;
  while (end < room && before[before.length - 1 - end] === after[after.length - 1 - end])
    end++;
  return after.slice(start, after.length - end) === `
`;
}

// src/paint-field.ts
var draftOf = ({ rowId, page, list }) => list ? list.drafts.get(rowId) ?? "" : page.ui.drafts[rowId]?.text ?? "";
var editDraft2 = ({ rowId, page, list }, text, cx) => {
  if (list)
    list.editDraft(rowId, text, cx);
  else
    page.apply([{ type: "edit-draft", id: rowId, text }], cx);
};
function typeAhead(of, { keystroke, key_char }, cx) {
  const draft = draftOf(of);
  const isBackspace = keystroke === "backspace";
  const isLetter = key_char !== undefined && key_char >= " ";
  if (isBackspace)
    editDraft2(of, [...draft].slice(0, -1).join(""), cx);
  else if (isLetter)
    editDraft2(of, draft + key_char, cx);
  return isBackspace || isLetter;
}
function openField2({ hint, onEdit, steps, ...of }, hasKeys, focusedTerminal) {
  const { rowId, page, list } = of;
  const draft = draftOf(of);
  const state = TextareaState.new({ placeholder: (list ? list.typingHint : hint) ?? "", value: draft });
  state.set_selected_range({ start: draft.length, end: draft.length });
  state.set_auto_grow(1, REPLY_FIELD_LINES);
  const terminal = focusedTerminal();
  let isClosed = false;
  const close = () => {
    isClosed = true;
    return state;
  };
  const field = { rowId, owner: list ?? page, state, hasKeys, isShown: false, terminal, close };
  const edited = (value, cx) => editDraft2(of, value, cx);
  let text = state.value();
  let before = text;
  state.on("change", (_e, cx) => {
    if (isClosed)
      return;
    before = text;
    text = state.value();
    onEdit();
    edited(text, steps.inputContextOf(cx));
  });
  state.on("submit", (e, eventCx) => {
    if (e.shift || isClosed)
      return;
    const cx = steps.inputContextOf(eventCx);
    if (isEnterEdit(before, text)) {
      text = before;
      state.set_value(before);
      edited(text, cx);
    }
    if (!field.isShown || steps.isBehind(rowId))
      return;
    if (list)
      list.sendDraft(rowId, cx);
    else
      page.apply(buttonEvents({ is: "send", rowId }, page.ui, "key"), cx);
  });
  state.on("focus", () => {
    field.hasKeys = true;
    field.terminal = focusedTerminal();
  });
  state.on("blur", () => void (field.hasKeys = false));
  return field;
}
function controlsOpening(key, opening, p, isInert = false, hasStatus = true) {
  if (isInert)
    return { isOpen: true, startsAt: p.now, ...opening, isStopped: true };
  if (!hasStatus)
    return opening;
  const height = p.heights.get(key);
  if (p.isAtOnce(key) || height === undefined || opening?.isStopped)
    return opening;
  const startsAt = boxOpensAt(p, `fit ${key}`, height, enterDelayMs(height));
  if (!opening && p.now >= startsAt + ENTER_FADE_MS)
    return null;
  return { isOpen: opening?.isOpen ?? true, startsAt: Math.max(opening?.startsAt ?? 0, startsAt) };
}
function fieldEl(f, p, indent, isInert = false, opening = null, place = f.rowId, radius = BOX_RADIUS) {
  const { t } = p;
  const state = p.input(f.rowId);
  const glide = { duration: ENTER_FADE_MS, startsAt: opening?.startsAt, isStopped: opening?.isStopped ?? false };
  const fieldKey = `text field ${place}`;
  const faded = (e) => opening === null ? e : fadeEl(e.id(fieldKey), fieldKey, opening.isOpen ? 1 : FAINT_OPACITY, glide, p);
  const box = state ? faded(div13()).min_h(BUTTON_H).px(INSET).py(SMALL_GAP).rounded(radius).border_1().border_color(t.input).child(Textarea.new(state).w_full()) : null;
  const input = box ? [fieldGuardEl(box, p, isInert)] : [];
  const key = `buttons ${place}`;
  const label = p.motion.get(place)?.label;
  const exit = f.buttons.find((b) => b.does.is === "leave");
  const isLeaving = label != null && exit != null && label.line !== exit.label;
  const buttons = isLeaving ? f.buttons.map((b) => b === exit ? { ...b, label: label.line } : b) : f.buttons;
  const actions = buttonsEl(buttons, p, 0, (b) => isInert || isLeaving && b.does.is === "leave", false, undefined, (b, el) => label && b.does.is === "leave" ? fadedLabel(div13().child(el), `exit label ${place}`, label, p) : el);
  return v_flex6().pl(indent).child(v_flex6().w_full().max_w(TEXT_FIELD_MAX_WIDTH_PT).children(input).child(actions.justify_end().when(opening !== null, (e) => fadeEl(e.id(key), key, opening?.isOpen ? 1 : 0, glide, p))));
}

// src/list-places.ts
var SCROLLED_SESSIONS = 8;
var TABS = shownTabs().map((t) => t.id);
var placeIn2 = (slot, tab) => `${slot} ${tab}`;
var LIST_PLACES = [
  "all",
  "help",
  ...Array.from({ length: SCROLLED_SESSIONS }, (_, slot) => TABS.map((tab) => placeIn2(slot, tab))).flat()
];

class SessionPlaces {
  homes = Array.from({ length: SCROLLED_SESSIONS }, () => null);
  slots = this.homes.map((_, slot) => slot);
  of(homeKey, tab) {
    const own = this.homes.indexOf(homeKey);
    const slot = own >= 0 ? own : this.slots.at(-1) ?? 0;
    this.homes[slot] = homeKey;
    this.slots = [slot, ...this.slots.filter((s) => s !== slot)];
    return { place: placeIn2(slot, tab), taken: own >= 0 ? [] : this.placesIn(slot) };
  }
  allOf(homeKey) {
    return TABS.map((tab) => this.of(homeKey, tab).place);
  }
  placesIn(slot) {
    return TABS.map((tab) => placeIn2(slot, tab));
  }
}

// src/kept-pages.ts
function keptPages(pages, recent, isListed) {
  const worthKeeping = keptUiStates(Object.fromEntries(pages), null);
  const lastShown = [...pages.values()].filter(isListed).sort((a, b) => b.shownAt - a.shownAt).slice(0, SCROLLED_SESSIONS);
  const awaitsPress = (p) => isListed(p) ? p.queue.holdsPresses("session") : p.queue.holdsLivePress();
  return new Map([...pages].filter(([key, p]) => recent.includes(p) || lastShown.includes(p) || (key in worthKeeping) || awaitsPress(p)));
}

// src/nav-stack.ts
var HOME = { base: "home", opened: [], isHelpShown: false, leftKey: null };
var isShowable = (key, { tree, isUnreadable }) => {
  const node = tree.byKey.get(key);
  return node !== undefined && node.summary.state !== "ended" && !isUnreadable(key);
};
function homeKeys({ tree, followedKey }) {
  if (followedKey === null)
    return [];
  return [...liveAncestorsOf(tree, followedKey).map((node) => node.summary.sessionKey), followedKey];
}
function sessionsOf(stack, live) {
  const keys = [...stack.base === "home" ? homeKeys(live) : [], ...stack.opened];
  return keys.filter((key, at) => at === keys.length - 1 || keys.lastIndexOf(key) === at && isShowable(key, live));
}
function pathOf2(stack, live) {
  const keys = sessionsOf(stack, live);
  const top = keys.at(-1);
  const hasOthers = [...live.tree.byKey].some(([key, node]) => key !== top && node.summary.state !== "ended");
  const pages = [
    ...hasOthers ? [{ is: "all" }] : [],
    ...keys.map((key) => ({ is: "session", key }))
  ];
  return pages.length > 0 ? pages : [{ is: "none" }];
}
function settled(next, live) {
  const isHome = JSON.stringify(pathOf2(next, live)) === JSON.stringify(pathOf2(HOME, live));
  return isHome ? { ...HOME, leftKey: next.leftKey } : next;
}
function openSession(stack, key, live) {
  if (sessionsOf(stack, live).at(-1) === key)
    return { ...stack, isHelpShown: false };
  return settled({ ...stack, opened: [...stack.opened, key], isHelpShown: false, leftKey: null }, live);
}
function goBack(stack, live) {
  if (stack.isHelpShown)
    return { ...stack, isHelpShown: false };
  const keys = sessionsOf(stack, live);
  const leftKey = keys.at(-1);
  if (leftKey === undefined || pathOf2(stack, live).length < 2)
    return stack;
  const rest = keys.slice(0, -1);
  const homeAt = stack.base === "home" && live.followedKey !== null ? rest.indexOf(live.followedKey) : -1;
  if (homeAt >= 0)
    return { base: "home", opened: rest.slice(homeAt + 1), isHelpShown: false, leftKey };
  return settled({ base: "all", opened: rest, isHelpShown: false, leftKey }, live);
}
var moved = (stack) => stack.leftKey === null ? stack : { ...stack, leftKey: null };
var toggleHelp = (stack) => ({ ...stack, isHelpShown: !stack.isHelpShown });
function followTerminal(stack, live) {
  const isAllChosen = stack.base === "all" && sessionsOf(stack, live).length === 0;
  return isAllChosen ? stack : HOME;
}

// src/scope.ts
function sessionsAt(provider, followedKey, now) {
  const listed = provider.list(now);
  const isUnreadable = (key) => {
    const held = provider.entryOf(key)?.held;
    return held !== undefined && held.read?.is !== "read" && (held.unreachable !== null || unreadableOf(held.read) !== null);
  };
  return { ...listed, tree: buildSessionTree(listed.summaries), followedKey, isUnreadable };
}
var scopedViewOf = (sessions, scope, settled) => buildScopedView({
  summaries: sessions.summaries,
  scope,
  degradedSources: sessions.degraded,
  unreadSessionKeys: sessions.unread,
  terminals: sessions.terminals,
  mode: "desktop",
  focusedSessionKey: sessions.followedKey,
  settled
}, sessions.tree);
function sessionNameOf(tree, key) {
  const node = tree.byKey.get(key);
  return node === undefined ? null : sessionDisplayName(node.summary.name);
}

// src/run-here.ts
var isOpenedHere = (target, projectFolder, appHome) => /^https?:\/\//.test(target) || isAbsolutePathOn(appHome, target) || target.startsWith("~/") || projectFolder !== null;
function isRunHere(effects, projectFolder, machine = null, appHome = null) {
  return effects.length > 0 && effects.every((e) => e.kind === "copy" || e.kind === "open" && (machine !== null || isOpenedHere(e.target, projectFolder, appHome)));
}
var isOnlyThere = (target) => !/^https?:\/\//i.test(target) || isLoopbackLink(target);
async function runHere(effects, pending, io) {
  const parts = pending.parts.map((p) => ({ ...p }));
  for (const [i, e] of effects.entries()) {
    if (e.kind === "copy") {
      io.copy(e.text);
      continue;
    }
    const isElsewhere = io.machine !== null && isOnlyThere(e.target);
    const error = isElsewhere ? `it is on ${io.machine}` : await openTarget(io.run, io.probe, e.target, io.projectFolder ?? "/", io.home);
    if (error === null)
      continue;
    parts[i] = { ...parts[i], error };
    return { ...pending, state: "failed", parts: parts.slice(0, i + 1) };
  }
  return { ...pending, state: "done", parts };
}
var firstError = (r) => r.parts.find((p) => p.error !== null)?.error ?? null;
var ranParts = (r) => r.parts.flatMap(({ kind, name, isCommand }) => kind === "open" || kind === "copy" ? [{ kind, name, isCommand }] : []);

// src/look-presses.ts
function timePress(page, pane, c, cx) {
  if (page.entry === null)
    return null;
  const { queue } = page.entry;
  const rowId = pressRowId(c.press);
  let isMadeAgain = false;
  const tellIfAway = () => {
    const reason = page.isCurrent() || isMadeAgain ? null : queue.refusalOf("session", c.pressId);
    if (reason !== null)
      pane.refused(rowId, reason === NEVER_STARTED ? neverStartedLine(c.press).text : reason);
  };
  const tellEnd = (later) => {
    tellIfAway();
    if (page.isCurrent())
      page.hearPresses(later);
    else
      later.notify();
  };
  const press = { queue, sender: "session", uiPressId: c.pressId, press: c.press };
  const start = new PressStart(press, cx, (later, end) => {
    isMadeAgain = end === "made-again";
    if (end !== "went-out")
      tellEnd(later);
  });
  return { start, tellIfAway, tellEnd };
}
function sendPress(page, pane, c, timed, from, cx) {
  const { entry } = page;
  if (entry === null || timed === null)
    return;
  const { queue, machine, readable } = entry;
  const { start, tellIfAway, tellEnd } = timed;
  const options = pressSending(c, from?.button ?? buttonOf(pane.blocks, c.press), entry.view);
  const shown = from?.view ?? pane.viewDrawn(page);
  const whenShown = shown === null ? [] : drawnPreconditions(shown, c.press);
  const when = whenShown.length > 0 ? whenShown : c.when;
  const sending = { ...options, onTaken: start.taken };
  const sent = pane.scopes.provider.send(entry, c.press, { holds: c.holds, when }, sending);
  if (sent.is === "refused")
    return tellIfAway();
  const projectFolder = readable?.projectFolder ?? null;
  const send = async (cx) => {
    await sent.finish((effects, pending) => runHere(effects, pending, pane.hereIo(projectFolder, machine, cx)), () => cx.notify());
    fadeLines(queue, cx);
    tellIfAway();
    if (!page.isCurrent())
      return cx.notify();
    page.hearPresses(cx);
    checkOuts(page, queue, cx);
  };
  cx.startTask(send, (reason, later) => {
    sent.drop(reason);
    if (later !== undefined)
      tellEnd(later);
  });
}
function fadeLines(queue, cx) {
  const endsAt = queue.fadesAt();
  if (endsAt === null)
    return;
  const at = Math.min(endsAt, queue.tintStepAt() ?? endsAt);
  cx.timer.after(Math.max(0, at - Date.now()), (cx) => {
    queue.fade();
    cx.notify();
    fadeLines(queue, cx);
  });
}
function checkOuts(page, queue, cx) {
  page.outTimer?.cancel();
  const at = queue.nextCheckAt();
  page.outTimer = at === null ? null : cx.timer.after(Math.max(0, at - Date.now()), (cx) => page.load(cx));
}

// ../core/remote/summary.ts
function cutSummaryText(text, max = 140) {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`;
}
function holdsUpSubjectsOf(s, itemId) {
  return heldWorkOf(s.ledger.overview, itemId).map((w) => w.name);
}
function toSummaryRowFeedback(row, s) {
  const last = s.lastActions[row.id];
  const f = row.feedback;
  const explained = isAgain(last, "explain", pressOutAction(last, f) === "explain");
  if (!f)
    return explained ? { text: "", explained: true } : null;
  const isExplaining = outAction(last, f) === "explain";
  return {
    text: cutSummaryText(feedbackText(f, "herdr", row.otherMachine?.name ?? null), 100),
    tone: feedbackTone(f),
    ...isExplaining ? { isExplaining: true } : {},
    ...explained ? { explained: true } : {}
  };
}
var MAX_OPTION_NOTE = 400;
function toOptionDescriptions(options, descriptions) {
  const noted = options.flatMap((option) => {
    const note = Object.hasOwn(descriptions, option) ? descriptions[option] : undefined;
    return note ? [[option, cutSummaryText(note, MAX_OPTION_NOTE)]] : [];
  });
  return noted.length > 0 ? Object.fromEntries(noted) : null;
}
function toSummaryAsk(s, row, view, openDialog) {
  const item = row.item;
  const isDialog = row.type === "dialog";
  const underAsk = item?.context ?? item?.instructions ?? (isDialog ? row.contextLine : null);
  const isPermission = isDialog && (openDialog?.kind === "permission" || row.id.startsWith("dialog:permission:"));
  const kind = isPermission ? "permission" : isDialog ? "dialog" : row.type === "task" ? "task" : "question";
  const desktopOnly = kind === "task" && (item?.options.length ?? 0) === 0 && (item?.helps.length ?? 0) > 0 && item.helps.every((h) => h.kind === "open" || h.kind === "terminal");
  const feedback = toSummaryRowFeedback(row, s);
  const options = (item?.options ?? []).slice(0, MAX_OPTIONS);
  const optionDescriptions = toOptionDescriptions(options, item?.optionDescriptions ?? {});
  return {
    id: row.id,
    kind,
    title: cutSummaryText(row.title, 160),
    context: underAsk ? cutSummaryText(underAsk, 160) : null,
    options,
    ...optionDescriptions ? { optionDescriptions } : {},
    rec: item?.rec ?? null,
    recReason: item?.recReason ? cutSummaryText(item.recReason, 120) : null,
    isDesignChoice: item?.kind === "question" && item.isDesignChoice === true && item.options.length >= 2,
    desktopOnly,
    at: isDialog ? row.at ?? 0 : row.at ?? s.presence.lastReplyAt ?? 0,
    holdsUp: holdsUpSubjectsOf(s, row.id),
    actions: row.actions.map((a) => a.label).slice(0, 6),
    rowVersion: view.drawnVersions.rows[row.id] ?? null,
    ...feedback ? { feedback } : {}
  };
}
function toSummaryFinding(row, view, s) {
  if (!row.finding)
    return null;
  const feedback = toSummaryRowFeedback(row, s);
  return {
    id: row.id,
    kind: row.finding.kind,
    title: cutSummaryText(row.title, 140),
    detail: row.detail ? cutSummaryText(row.detail, 140) : null,
    path: row.finding.path,
    at: row.at ?? row.finding.at,
    rowVersion: view.drawnVersions.rows[row.id] ?? null,
    ...feedback ? { feedback } : {}
  };
}
function toSummaryPr(s, view, agent, d) {
  const isSent = threadSentIn(view.lastActions);
  const status = readiness(d.pr, isSent, agent);
  const hasDanger = status.status === "blocked";
  const tone = hasDanger ? "error" : status.status === "waiting" ? "warning" : "notice";
  return {
    ref: d.pr.ref,
    number: d.pr.number,
    title: cutSummaryText(d.pr.title, 120),
    status: cutSummaryText(status.text, 120),
    tone,
    isBranchOwner: s.prViews.branchRef === d.pr.ref || view.prs.branchRef === d.pr.ref,
    updatedAt: d.pr.fetchedAt ?? 0,
    actions: [],
    headSha: d.pr.headSha ?? null,
    ...d.pr.url ? { url: d.pr.url } : {},
    needsYou: prNeedsYou(d.pr, isSent)
  };
}
function latestOutcomes(outcomes, max = 16) {
  if (!outcomes)
    return;
  const entries = Object.entries(outcomes);
  if (entries.length === 0)
    return;
  if (entries.length <= max)
    return Object.fromEntries(entries);
  return Object.fromEntries(entries.sort((a, b) => b[1].at - a[1].at).slice(0, max));
}
var MAX_SUMMARY_DELEGATES = 12;
function toSummaryDelegates(s) {
  const all = (s.ledger.overview?.children ?? []).filter((c) => c.kind === "delegate").map((c) => ({
    name: c.name,
    status: c.endedAt !== null ? "finished" : c.delegateState ?? "working",
    summary: c.summary ? cutSummaryText(c.summary, 100) : null,
    ref: c.ref
  }));
  const inStatus = (is) => all.filter((d) => is(d.status));
  const byNeed = [
    ...inStatus((s) => s === "blocked"),
    ...inStatus((s) => s !== "blocked" && s !== "finished"),
    ...inStatus((s) => s === "finished")
  ];
  const kept = new Set(byNeed.slice(0, MAX_SUMMARY_DELEGATES));
  return all.filter((d) => kept.has(d));
}
function withOpenDialog(view, openDialog, agent) {
  const hasDialogRow = view.needsYou.questions.some((r) => r.type === "dialog");
  return openDialog && !hasDialogRow ? withDialogRow(view, openDialog, agent) : view;
}
var openAskRows = (view) => [...view.needsYou.questions, ...view.needsYou.tasks].filter((r) => r.state.is === "open");
function sessionSummaryOf(input) {
  const { session: s } = input;
  const view = withOpenDialog(input.view, input.openDialog ?? null, input.agent);
  const asks = [];
  if (s.stop) {
    const resume = resumeOf(s.stop, s.lastActions, s.presence.turnsStarted, s.sent);
    const canResume = isResumable(s.stop) && (input.remoteActions?.includes("resume") ?? false) && !resume.isSent;
    asks.push({
      id: "session",
      kind: "stop",
      title: `Stopped: ${stopText(s.stop)}`,
      context: null,
      options: [],
      rec: null,
      recReason: null,
      isDesignChoice: false,
      desktopOnly: false,
      at: s.stop.at,
      holdsUp: [],
      actions: canResume ? ["Resume"] : [],
      rowVersion: view.drawnVersions.rows.session ?? null,
      stopKind: s.stop.kind,
      lastResume: resume.pressedAt !== null ? {
        at: resume.pressedAt,
        failure: resume.failure,
        ...resume.isUnconfirmed ? { isUnconfirmed: true } : {}
      } : null
    });
  }
  for (const r of openAskRows(view))
    asks.push(toSummaryAsk(s, r, view, input.openDialog ?? null));
  const findings = view.findings.rows.filter((r) => r.state.is === "open").map((r) => toSummaryFinding(r, view, s)).filter((f) => f !== null);
  const prs = view.prs.drawn.filter((d) => d.state.is === "open").map((d) => toSummaryPr(s, view, input.agent, d));
  const delegates = toSummaryDelegates(s);
  const inferredRole = input.role ?? (delegates.length > 0 ? "coordinator" : input.nativeParentKey ? "delegate" : "standalone");
  const state = input.state ?? (s.stop ? "stopped" : asks.length > 0 ? "waiting" : s.presence.isTurnRunning ? "running" : "idle");
  const head = view.statusPage.head ? {
    title: cutSummaryText(view.statusPage.head.title, 100),
    description: view.statusPage.head.description ? cutSummaryText(view.statusPage.head.description, 140) : null
  } : null;
  const pressOutcomes = latestOutcomes(input.pressOutcomes, 16);
  return {
    format: 1,
    sessionKey: input.sessionKey,
    sessionId: input.sessionId,
    provider: input.provider,
    client: input.client,
    host: input.host,
    name: cutSummaryText(input.name, 80),
    project: input.project,
    agent: input.agent,
    role: inferredRole,
    explicitParentKey: input.explicitParentKey ?? null,
    nativeParentKey: input.nativeParentKey ?? null,
    state,
    writtenAt: input.writtenAt,
    pid: input.pid ?? null,
    goal: s.ledger.overview?.goal?.text ? cutSummaryText(s.ledger.overview.goal.text, 120) : null,
    head,
    isTurnRunning: s.presence.isTurnRunning,
    isStopped: s.stop !== null,
    stopReason: s.stop ? stopText(s.stop) : null,
    counts: {
      needsYou: asks.length,
      findings: findings.length,
      prs: prs.length
    },
    asks,
    findings,
    prs,
    delegates,
    ...input.role === "coordinator" ? { hasCoordinatorLabel: true } : {},
    unreachableSince: input.unreachableSince ?? null,
    unreachableWhy: input.unreachableWhy ?? null,
    capabilities: {
      canFocus: input.canFocus ?? false,
      remoteActions: input.remoteActions ?? []
    },
    ...pressOutcomes ? { pressOutcomes } : {}
  };
}

// src/provider-summary.ts
function emptySummary(entry) {
  return {
    format: 1,
    sessionKey: entry.sessionKey,
    sessionId: entry.sessionId,
    provider: "herdr",
    client: "herdr",
    host: entry.machine ?? "local",
    name: entry.name,
    project: null,
    agent: entry.agent,
    role: entry.role ?? "standalone",
    explicitParentKey: entry.explicitParentKey,
    nativeParentKey: entry.nativeParentKey,
    state: entry.ended ? "ended" : entry.unreachable ? "unreachable" : "idle",
    writtenAt: 0,
    pid: null,
    goal: null,
    head: null,
    isTurnRunning: false,
    isStopped: false,
    stopReason: null,
    counts: { needsYou: 0, findings: 0, prs: 0 },
    asks: [],
    findings: [],
    prs: [],
    delegates: [],
    ...entry.role === "coordinator" ? { hasCoordinatorLabel: true } : {},
    unreachableSince: entry.unreachable?.since ?? null,
    unreachableWhy: entry.unreachable?.why ?? null,
    capabilities: { canFocus: true, remoteActions: [] }
  };
}
var isSameFacts = (a, b) => a.name === b.name && a.role === b.role && a.explicitParentKey === b.explicitParentKey && a.nativeParentKey === b.nativeParentKey && a.ended === b.ended;
function summaryOf(entry, read, view, shown, shownView, now) {
  const { unreachable } = entry.held;
  return sessionSummaryOf({
    sessionKey: entry.sessionKey,
    sessionId: entry.sessionId,
    provider: "herdr",
    client: read.envelope.host,
    host: entry.machine ?? "local",
    name: entry.name,
    project: read.projectFolder,
    agent: read.envelope.agent,
    role: entry.role ?? undefined,
    explicitParentKey: entry.explicitParentKey,
    nativeParentKey: entry.nativeParentKey,
    state: entry.ended ? "ended" : unreachable ? "unreachable" : undefined,
    writtenAt: read.envelope.writtenAt || now,
    session: shown.session,
    view: { ...shownView, drawnVersions: view.drawnVersions },
    openDialog: read.openDialog,
    canFocus: true,
    remoteActions: read.envelope.remoteActions ?? [],
    unreachableSince: unreachable?.since ?? null,
    unreachableWhy: unreachable?.why ?? null
  });
}
function sharedSummary(entry, read, view, now) {
  const { stored } = entry;
  const { unreachable } = stored.held;
  const last = stored.summary;
  if (last?.view === view && last.unreachable === unreachable && isSameFacts(last.facts, entry))
    return last.summary;
  const summary = summaryOf(entry, read, view, read, view, now);
  const { name, role, explicitParentKey, nativeParentKey, ended } = entry;
  stored.summary = { view, unreachable, facts: { name, role, explicitParentKey, nativeParentKey, ended }, summary };
  return summary;
}
function summarize(entry, now) {
  const { readable: read, view, queue } = entry;
  entry.pressed = null;
  if (read === null || view === null)
    entry.summary = emptySummary({ ...entry, unreachable: entry.held.unreachable });
  else if (queue.shown.length === 0)
    entry.summary = sharedSummary(entry, read, view, now);
  else {
    const presses = queue.shown;
    const shown = withReadShown(read, presses);
    const shownView = readView(shown, now, NO_HOLDS, {}, entry.machine);
    entry.pressed = { read, presses, view: shownView };
    entry.summary = summaryOf(entry, read, view, shown, shownView, now);
  }
  entry.summarized = entry.stored.revision;
  entry.summarizedPresses = queue.shown;
}
function builtView(entry, read, presses) {
  if (presses.length === 0)
    return entry.readable === read ? entry.view : null;
  const { pressed } = entry;
  return pressed?.read === read && pressed.presses === presses ? pressed.view : null;
}

// src/ages.ts
var DAY_MS3 = 24 * 60 * 60000;
var wholeDays = (ms) => Math.floor(ms / DAY_MS3);
var isPrReadOld = (ms) => ms >= PR_FRESH_MS;
function agesOf({ ledger, stop }, view) {
  const prs = view.prs.drawn.map((d) => d.pr);
  const closedIds = new Set([...ledger.closed, ...ledger.closedFindings].map((c) => c.id));
  const presses = Object.entries(view.lastActions).filter(([id]) => !closedIds.has(id));
  const sync = view.sync.status;
  const childEnds = (ledger.overview?.children ?? []).map((c) => c.endedAt);
  const agos = [
    ...allRows(view).map((r) => rowAgeAt(r.feedback, r.at)),
    ...presses.map(([, last]) => last.at),
    ...prs.flatMap((pr) => [...(pr.threads ?? []).map((t) => t.at), ...(pr.checks ?? []).map((c) => c.finishedAt)]),
    ...childEnds,
    sync.is === "stale" ? sync.since : null,
    ledger.prOrder?.at,
    stop?.at
  ];
  return [
    [ago, agos],
    [agoText, ledger.items.map((i) => i.earlier?.at)],
    [wholeDays, (ledger.overview?.subjects ?? []).map((s) => s.changedAt)],
    [isPrReadOld, prs.map((pr) => pr.fetchedAt)]
  ];
}
var hasAgeTurned = (s, view, since, now) => agesOf(s, view).some(([read, times]) => times.some((at) => at != null && read(now - at) !== read(since - at)));
var hasRowAgeTurned = (times, since, now) => times.some((at) => ago(now - at) !== ago(since - at));

// src/own-step.ts
async function ownStep(work, clock) {
  const step = { hasStarted: false, end: null };
  const run = async () => {
    try {
      await clock.sleep(0);
      step.hasStarted = true;
      step.end = { value: work() };
    } catch (error) {
      step.end = { error };
    }
  };
  run();
  do
    await clock.sleep(0);
  while (!step.hasStarted && step.end === null);
  const { end } = step;
  if (end !== null && "error" in end)
    throw end.error;
  return end;
}
var FIRST_WAIT_MS2 = 2000;
var LONGEST_WAIT_MS2 = 60000;
var LONGEST_WAIT_AFTER_CHANGE_MS = 1e4;

class CutTries {
  cut = null;
  generation = 0;
  get isCut() {
    return this.cut !== null;
  }
  isDue(work, now) {
    return now >= this.dueAt(work);
  }
  dueAt(work) {
    if (this.cut === null)
      return -Infinity;
    const longest = work === this.cut.work ? LONGEST_WAIT_MS2 : LONGEST_WAIT_AFTER_CHANGE_MS;
    return this.cut.at + Math.min(longest, FIRST_WAIT_MS2 * 2 ** (this.cut.count - 1));
  }
  onCutIfDue(work, now) {
    if (!this.isDue(work, now))
      return null;
    const started = this.generation;
    return (at) => {
      if (started === this.generation)
        this.cutOff(work, at);
    };
  }
  cutOff(work, now) {
    this.generation++;
    this.cut = { work, count: (this.cut?.count ?? 0) + 1, at: now };
  }
  finished() {
    this.generation++;
    this.cut = null;
  }
}

// src/view-inputs.ts
var LIST_INPUT_STEP_MS = 250;
var viewInputsOf = (ui, now) => ({ holds: holdsOf(ui, now), notes: notesOf(ui) });
var placingTimes = ({ ledger, lastActions }) => [
  ...[...ledger.closed, ...ledger.closedFindings].map((c) => ({ at: closedAt(c), isHeld: false })),
  ...Object.values(lastActions).map((last) => ({ at: last.at, isHeld: isHeldSend(last) }))
];
function viewInputsKey({ holds, notes }, times) {
  const { shownSince, timesAway, listInput, ...whole } = holds;
  if (shownSince === null)
    return JSON.stringify([whole, notes, false]);
  let isCancelShown = false;
  let firstSeen = null;
  const unseen = [];
  for (const { at, isHeld } of times) {
    isCancelShown ||= isHeld;
    if (!isShownSince(at, shownSince))
      continue;
    if (!isSeenAt(at, holds))
      unseen.push(at);
    else if (firstSeen === null || at < firstSeen)
      firstSeen = at;
  }
  if (firstSeen === null)
    return JSON.stringify([whole, notes, isCancelShown]);
  const laterUnseen = unseen.filter((at) => at > firstSeen);
  return JSON.stringify([whole, notes, isCancelShown, firstSeen, laterUnseen, listInput]);
}

// src/view-cache.ts
var timesOf = (read, readShown) => [
  ...placingTimes(read.session),
  ...readShown === read ? [] : placingTimes(readShown.session)
];

class ViewCache {
  shown;
  kept = null;
  started = null;
  tries = new CutTries;
  isAged = false;
  isUnused = false;
  timer = null;
  constructor(shown) {
    this.shown = shown;
  }
  drawn(now, cx) {
    const s = this.shown();
    if (s === null)
      return null;
    const kept = this.keptFor(s, now) ?? this.kept;
    this.isUnused = false;
    if (kept !== null && this.timer === null)
      this.wakeAt(kept.until, now, cx);
    return kept?.view ?? null;
  }
  keptView(s) {
    return this.keptFor(s, Date.now())?.view ?? null;
  }
  get lastView() {
    return this.kept?.view ?? null;
  }
  isUnusedOf(read) {
    return this.isUnused && this.kept?.read === read;
  }
  hasBegun(s) {
    const now = Date.now();
    const isStarted = this.started !== null && isFor(this.started, s, now);
    return !this.tries.isCut && (isStarted || this.keptFor(s, now) !== null);
  }
  isDue(read) {
    return this.tries.isDue(read, Date.now());
  }
  buildPart(cx) {
    const s = this.shown();
    const now = Date.now();
    const isBuilt = s !== null && !this.isAged && this.current(s, now) !== null;
    if (s === null || isBuilt || !this.tries.isDue(s.read, now))
      return false;
    this.tries.cutOff(s.read, now);
    this.wakeAt(this.tries.dueAt(s.read), now, cx);
    const { started } = this;
    if (started === null || !isFor(started, s, now))
      this.started = start(s, now);
    else {
      this.keep(started, drawableReadView(started.read, started.undrawable), started.now);
      this.wakeAt(this.kept?.until ?? Infinity, now, cx);
    }
    this.tries.finished();
    return true;
  }
  adopt(s, view, now) {
    const times = timesOf(s.read, withReadShown(s.read, s.shown));
    const inputsKey = viewInputsKey(viewInputsOf(s.ui, now), times);
    if (inputsKey !== viewInputsKey(viewInputsOf(freshUi(HERDR_LOOK), now), times))
      return false;
    this.keep({ ...s, times, inputsKey }, view, now);
    return true;
  }
  rest() {
    this.timer?.cancel();
    this.timer = null;
  }
  prepare(cx, isAged = false) {
    this.isAged ||= isAged;
    const s = this.shown();
    if (s === null)
      return this.rest();
    const now = Date.now();
    const kept = this.current(s, now);
    if (kept !== null)
      this.wakeAt(kept.until, now, cx);
  }
  turnAges(since, cx) {
    const k = this.kept;
    if (k === null || !hasAgeTurned(k.read.session, k.view, since, Date.now()))
      return;
    this.prepare(cx, true);
    cx.notify();
  }
  wakeAt(until, now, cx) {
    this.timer?.cancel();
    this.timer = until === Infinity ? null : cx.timer.after(Math.max(0, until - now), (cx) => cx.notify());
  }
  current(s, now) {
    const k = this.keptFor(s, now);
    return k !== null && now < k.until ? k : null;
  }
  keptFor(s, now) {
    const k = this.kept;
    if (k === null || !isFor(k, s, now))
      return null;
    if (k.ui === s.ui)
      return k;
    const until = now < k.until ? readWakeAt(s.ui, k.view, now) ?? Infinity : k.until;
    this.kept = { ...k, ui: s.ui, until };
    return this.kept;
  }
  keep(builtFor, view, now) {
    const { read, ui, shown, machine, times, inputsKey } = builtFor;
    this.kept = { read, ui, shown, machine, times, inputsKey, view, until: readWakeAt(ui, view, now) ?? Infinity };
    this.started = null;
    this.isAged = false;
    this.isUnused = true;
    return this.kept;
  }
}
var isFor = (b, s, now) => b.read === s.read && b.shown === s.shown && b.machine === s.machine && (b.ui === s.ui || b.inputsKey === viewInputsKey(viewInputsOf(s.ui, now), b.times));
function start(s, now) {
  const { read, ui, shown, machine } = s;
  const inputs = viewInputsOf(ui, now);
  const readShown = withReadShown(read, shown);
  const undrawable = undrawableReadView(readShown, now, inputs.holds, inputs.notes, machine);
  const times = timesOf(read, readShown);
  return { ...s, now, undrawable, times, inputsKey: viewInputsKey(inputs, times) };
}

// src/wake.ts
function nextDrawAt(now, moved, heldAt) {
  const isStarting = [...moved.motion.values()].some((m) => m.isStart);
  const wakeAt = [
    isStarting ? now + NEXT_FRAME_MS : null,
    moved.nextAt,
    timeLeftNextAt(moved.blocks, now),
    ...heldAt
  ].filter((at) => at !== null);
  return wakeAt.length === 0 ? null : Math.min(...wakeAt);
}
function scheduleWake(look, at, view, cx) {
  const readAt = at === null ? null : readWakeAt(look.ui, view, Date.now());
  const isRead = readAt !== null && at !== null && readAt <= at;
  if (look.wake !== null && look.wake.at === at && look.wake.isRead === isRead)
    return;
  look.wake?.timer.cancel();
  look.wake = null;
  if (at === null)
    return;
  const timer = cx.timer.after(Math.max(0, at - Date.now()), (cx) => {
    look.wake = null;
    if (isRead)
      look.load(cx);
    else
      look.apply([{ type: "tick" }], cx);
  });
  look.wake = { at, isRead, timer };
}

// src/session-page.ts
class SessionPage {
  entry;
  pane;
  ui;
  shownAt;
  read = null;
  heardRead = null;
  viewed = null;
  waitingSteps = [];
  shownRead = [];
  runsOthers = false;
  isTabSettled = false;
  isOpened = false;
  keepsTab = false;
  outTimer = null;
  revealed = null;
  wake = null;
  viewCache = new ViewCache(() => {
    const read = this.comingRead ?? this.readSession;
    return read && this.shownFor(read);
  });
  comingRead = null;
  answered = { shown: 0, coming: 0 };
  constructor(entry, pane, ui = freshUi(HERDR_LOOK), shownAt = Date.now()) {
    this.entry = entry;
    this.pane = pane;
    this.ui = ui;
    this.shownAt = shownAt;
  }
  get key() {
    return this.entry?.sessionKey ?? null;
  }
  get homeKey() {
    return this.entry?.homeKey ?? null;
  }
  get machine() {
    return this.entry?.machine ?? null;
  }
  get unreachable() {
    return this.entry?.held.unreachable ?? null;
  }
  get queue() {
    return this.entry?.queue ?? this.pane.idleQueue;
  }
  get readSession() {
    return this.read?.is === "read" ? this.read : null;
  }
  get view() {
    return this.viewed !== null && this.viewed.read === this.read ? this.viewed.view : null;
  }
  settleTab(runsOthers, isEveryRead) {
    const { ui } = this;
    if (runsOthers !== this.runsOthers) {
      this.runsOthers = runsOthers;
      this.ui = { ...ui, host: { ...ui.host, keepsTab: runsOthers } };
    }
    if (this.isTabSettled)
      return;
    if (runsOthers && ui.typing === null)
      this.ui = { ...this.ui, tab: "overview", isOpening: false, opensOnAsks: false };
    this.isTabSettled = runsOthers || isEveryRead || ui.typing !== null;
  }
  settleOn(tab) {
    this.ui = { ...this.ui, tab };
    this.isTabSettled = true;
  }
  isCurrent() {
    return this.pane.isCurrent(this);
  }
  enter(cx, keepsTab = false) {
    this.keepsTab = keepsTab;
    if (this.entry === null)
      return;
    const now = Date.now();
    const { read } = this.entry.held;
    const isHeard = this.isOpened && read === this.heardRead;
    if (read?.is === "read" && !isHeard) {
      const ui = this.isOpened ? this.ui : this.openedUi();
      const view = this.adopted(read, ui, now);
      if (view !== null) {
        this.ui = ui;
        this.hear(read, cx, view);
        this.heardRead = read;
        this.takeNext(null);
      } else
        this.took(cx);
    } else if (isHeard)
      cx.timer.after(0, (cx) => this.isCurrent() && this.hearPresses(cx));
    else
      this.read = read;
    this.pane.entered(this, cx);
  }
  adopted(read, ui, now) {
    const { entry, queue, machine } = this;
    const view = entry && builtView(entry, read, queue.shown);
    return view && this.viewCache.adopt({ read, ui, shown: queue.shown, machine }, view, now) ? view : null;
  }
  openedUi() {
    const ui = { ...opened(this.ui, this.shownAt), rowsSeen: this.ui.rowsSeen };
    return this.keepsTab || this.runsOthers ? { ...ui, isOpening: false, opensOnAsks: false } : ui;
  }
  leave(now) {
    this.ui = { ...closed(this.ui), isVisible: true };
    this.shownAt = now;
    this.isOpened = false;
    this.outTimer?.cancel();
    this.outTimer = null;
    this.wake?.timer.cancel();
    this.wake = null;
    this.viewCache.rest();
    this.comingRead = null;
    this.waitingSteps = [];
  }
  shownFor(read) {
    const { ui, queue, machine } = this;
    return { read, ui, shown: queue.shown, machine };
  }
  took(cx) {
    const held = this.entry?.held.read ?? null;
    const isNew = held !== this.heardRead || !this.isOpened;
    if (isNew && held?.is === "read") {
      if (!this.isOpened)
        this.ui = this.openedUi();
      const view = this.adopted(held, this.ui, Date.now());
      if (view !== null)
        this.take(held, view, cx);
      else if (this.comingRead === null)
        this.takeNext(held);
    } else {
      this.takeNext(null);
      this.read = held;
      this.pane.tookRead(this, Date.now());
    }
    cx.notify();
  }
  hostFacts(read) {
    return { ...hostFactsOf(read), keepsTab: this.runsOthers };
  }
  take(read, view, cx) {
    this.hear(read, cx, view);
    this.viewCache.prepare(cx);
    this.heardRead = read;
    this.answered.shown = this.answered.coming;
    this.takeNext(this.newestRead === read ? null : this.newestRead);
  }
  takeNext(read) {
    this.comingRead = read;
    this.answered.coming = this.queue.answered;
    if (read === null)
      this.answered.shown = this.queue.answered;
  }
  get newestRead() {
    const read = this.entry?.held.read;
    return read?.is === "read" ? read : null;
  }
  pickComing() {
    const read = this.comingRead;
    if (read === null)
      return;
    const isAnswered = this.answered.coming !== this.queue.answered;
    if (isAnswered || !this.viewCache.hasBegun(this.shownFor(read)))
      this.takeNext(this.newestRead);
  }
  prepareForStep(cx) {
    const read = this.readSession;
    const isAnswered = this.answered.shown !== this.queue.answered;
    const isPageDue = this.comingRead !== null && !isAnswered && read !== null && this.viewCache.isUnusedOf(read);
    if (isPageDue)
      return this.runWaitingSteps(cx);
    this.pickComing();
    const isPressedOnly = read !== null && this.comingRead === null && this.isShownNew;
    if (isPressedOnly)
      this.adopted(read, this.ui, Date.now());
    if (this.viewCache.buildPart(cx))
      return true;
    const isHeard = this.comingRead === null ? this.tookBuilt() && this.hearShown(cx) : this.takeComing(cx);
    return isHeard || this.runWaitingSteps(cx);
  }
  tookBuilt() {
    const read = this.readSession;
    const view = read && this.viewCache.keptView(this.shownFor(read));
    if (read === null || view === null)
      return false;
    this.viewed = { read, view };
    return true;
  }
  runWaitingSteps(cx) {
    if (this.waitingSteps.length === 0 || this.isShownNew)
      return false;
    const steps = this.waitingSteps;
    this.waitingSteps = [];
    this.advance(steps, cx);
    return true;
  }
  takeComing(cx) {
    const read = this.comingRead;
    const view = read && this.viewCache.keptView(this.shownFor(read));
    if (read === null || view === null)
      return false;
    this.take(read, view, cx);
    return true;
  }
  hear(read, cx, view) {
    if (!this.isOpened)
      this.ui = recordTabs(this.ui, view, this.hostFacts(read), Date.now()).ui;
    this.isOpened = true;
    this.read = read;
    this.viewed = { read, view };
    this.pane.tookRead(this, Date.now());
    this.advance([{ type: "read", host: this.hostFacts(read) }], cx);
  }
  settled(cx) {
    if (this.comingRead === null)
      this.takeNext(null);
    this.hearPresses(cx);
    checkOuts(this, this.queue, cx);
  }
  hearPresses(cx) {
    if (this.comingRead === null && this.hearEnds(cx))
      this.viewCache.prepare(cx);
    cx.notify();
  }
  load(cx, isCheck = false) {
    if (this.key !== null)
      this.pane.read(this.key, cx, isCheck);
  }
  apply(events, cx, from = null) {
    const isWaiting = this.isShownNew || this.waitingSteps.length > 0;
    if (isWaiting && events.every((e) => e.type === "step")) {
      this.waitingSteps.push(...events);
      this.pane.applied(this, false, Date.now());
      return cx.notify();
    }
    if (events.some(isPick))
      this.waitingSteps = [];
    const isEndHeard = this.hearEnds(cx);
    const isDrawn = this.advance(events, cx, from) || isEndHeard;
    if (this.isCurrent())
      this.viewCache.prepare(cx);
    if (isDrawn)
      cx.notify();
  }
  advance(events, cx, from = null) {
    const now = Date.now();
    const { view } = this;
    if (view === null)
      return false;
    const isMove = events.some(isLookMove);
    if (events.some((e) => e.type === "read"))
      this.shownRead = this.queue.shown;
    if (isMove) {
      this.isTabSettled = true;
      this.pane.moving(this, now);
    }
    const applied = applyEvents(this.ui, view, events, now);
    this.ui = { ...this.ui, nextPressId: applied.ui.nextPressId };
    const sends = applied.commands.map((c) => {
      const timed = c.kind === "press" ? timePress(this, this.pane, c, cx) : null;
      return () => c.kind === "press" ? sendPress(this, this.pane, c, timed, from, cx) : this.run(c, cx);
    });
    this.ui = applied.ui;
    if (isMove)
      this.pane.applied(this, events.every(isPressOnly), now);
    for (const send of sends)
      send();
    if (this.isCurrent())
      scheduleWake(this, applied.nextWakeAt, view, cx);
    else
      this.ui = closed(this.ui);
    const isDrawn = !events.every((e) => e.type === "list-input" || e.type === "edit-draft");
    return this.hearEnds(cx) || this.isShownNew || isDrawn;
  }
  get isShownNew() {
    return this.readSession !== null && this.shownRead !== this.queue.shown;
  }
  get hasNewPress() {
    return this.readSession !== null && this.queue.shown.some((s) => !this.shownRead.includes(s));
  }
  hearShown(cx) {
    const read = this.readSession;
    if (read === null || !this.isShownNew)
      return false;
    this.advance([{ type: "read", host: this.hostFacts(read) }], cx);
    return true;
  }
  hearEnds(cx) {
    if (this.view === null || !this.queue.holdsEnded("session"))
      return false;
    this.advance(this.queue.takeEnded("session").map((e) => ({ type: "press-settled", pressId: e.uiPressId, outcome: e.outcome })), cx);
    return true;
  }
  run(c, cx) {
    if (c.kind === "save-collapse")
      this.saveCollapse(c.id, c.isCollapsed, cx);
    else if (c.kind === "read")
      this.load(cx);
    else if (c.kind === "reveal")
      this.revealed = { tab: c.tab, id: c.id };
    else if (c.kind === "tab-shown" && c.startsOver && this.isCurrent())
      this.pane.startOver(this, c.tab);
  }
  drew(revealed, cx) {
    if (this.revealed === revealed)
      this.revealed = null;
    const isReadDue = this.comingRead !== null && this.viewCache.isDue(this.comingRead);
    if (isReadDue)
      cx.timer.after(0, (cx) => cx.notify());
  }
  saveCollapse(row, isCollapsed, cx) {
    const read = this.readSession;
    if (this.entry === null || read === null)
      return;
    const { place, homeKey, sessionId } = this.entry;
    const to = { appHome: place.appHome(), sessionId };
    this.pane.collapses.save({ io: place.io, homeKey, to, read, row, collapse: { isCollapsed, at: Date.now() } }, cx);
  }
}

// src/pane-pages.ts
var EVERY_SESSION = { kind: "all" };

class PanePages {
  pane;
  stack = HOME;
  page;
  kept = new Map;
  sessions;
  path = [{ is: "none" }];
  leftPage;
  entering = null;
  turn = null;
  pressedLine = null;
  leftLine = null;
  shown = null;
  under = null;
  constructor(pane) {
    this.pane = pane;
    this.page = new SessionPage(null, pane);
    this.leftPage = this.page;
    this.sessions = sessionsAt(pane.scopes.provider, null, Date.now());
  }
  get top() {
    return this.path.at(-1) ?? { is: "none" };
  }
  get isHelpShown() {
    return this.stack.isHelpShown;
  }
  get isInboxShown() {
    return !this.isHelpShown && this.shown === null;
  }
  get list() {
    return this.shown?.list ?? null;
  }
  sync(followedKey, isMoved, now, cx) {
    const { place } = this;
    this.sessions = sessionsAt(this.pane.scopes.provider, followedKey, now);
    if (isMoved)
      this.stack = followTerminal(this.stack, this.sessions);
    const isLeavingAll = this.top.is === "all" && pathOf2(this.stack, this.sessions).at(-1)?.is !== "all";
    if (!isMoved && isLeavingAll && this.isReplyOpen)
      this.stack = { ...this.stack, base: "all" };
    this.settle("follow", cx);
    if (this.place !== place)
      this.turn = null;
    this.kept = keptPages(this.kept, [this.page, this.pane.page, this.leftPage], (page) => this.listedOf(page) !== undefined);
    this.pane.scopes.dropClosed(new Set([...this.kept.values()].map((page) => page.key)));
  }
  get typing() {
    return this.fieldList ? this.fieldList.typing : this.typingOn(this.page);
  }
  get fieldList() {
    const { list, under } = this;
    return list ?? (under !== null && under.list.typing !== null ? under.list : null);
  }
  get fieldOwner() {
    return this.fieldList ?? this.page;
  }
  get isReplyOpen() {
    return this.typing !== null;
  }
  typingOn(page) {
    const isMessage = page === this.page && (this.followed.is !== "session" || page.readSession === null);
    return isMessage ? null : page.ui.typing;
  }
  dropField(page) {
    if (this.typingOn(page) === null)
      page.ui = { ...page.ui, typing: null };
  }
  dropOwnField() {
    const { page, under } = this;
    if (page.ui.typing === null || under === null || under.list.selectedKey === null)
      return false;
    page.ui = { ...page.ui, typing: null };
    return true;
  }
  closeField() {
    if (this.fieldList)
      this.fieldList.leave();
    else
      this.page.ui = { ...this.page.ui, typing: null };
  }
  get place() {
    return JSON.stringify([this.top, this.isHelpShown]);
  }
  get isTurnedBack() {
    return isLeaving(this.pane.drawn.slide, this.place, Date.now());
  }
  leaveTab(cx) {
    if (this.isReplyOpen)
      return;
    if (JSON.stringify(this.stack) === JSON.stringify(HOME))
      return;
    this.stack = HOME;
    this.settle("follow", cx);
    this.turn = null;
  }
  open(key, cx, line, tab) {
    if (this.pane.scopes.provider.entryOf(key) === undefined)
      return;
    this.pressedLine = line ?? null;
    this.stack = openSession(this.stack, key, this.sessions);
    this.settle("open", cx, tab);
    this.turn = "in";
  }
  back(cx) {
    this.pressedLine = null;
    this.stack = goBack(this.stack, this.sessions);
    this.settle("back", cx);
    this.turn = "back";
  }
  toggleHelp(cx) {
    this.stack = toggleHelp(this.stack);
    if (this.isHelpShown && !this.isTurnedBack)
      this.pane.startHelpOver();
    this.settle("back", cx);
    this.turn = this.isHelpShown ? "in" : "back";
  }
  moved() {
    this.stack = moved(this.stack);
  }
  cameFrom(blocks) {
    const { leftKey } = this.stack;
    if (leftKey === null || this.top.is !== "all" || !this.list?.isOpening)
      return null;
    const above = liveAncestorsOf(this.sessions.tree, leftKey).map((node) => node.summary.sessionKey);
    const keys = [...above, leftKey];
    const pressed = blocks.find((b) => b.id === this.leftLine && ("opens" in b) && b.opens && keys.includes(b.opens));
    if (pressed)
      return pressed.id;
    const shown = keys.map((key) => blocks.find((b) => ("opens" in b) && b.opens === key));
    return shown.findLast((b) => b !== undefined)?.id ?? null;
  }
  pick(tab, cx) {
    const { page } = this;
    this.moved();
    page.isTabSettled = true;
    this.under?.list.yieldCursor();
    this.settle("back", cx);
    if (page.view === null)
      page.ui = { ...page.ui, tab };
    else
      page.apply([{ type: "show-tab", tab }], cx);
  }
  listedOf(page) {
    const listed = page.key === null ? undefined : this.pane.scopes.provider.entryOf(page.key);
    return listed?.homeKey === page.homeKey ? listed : undefined;
  }
  settle(move, cx, tab) {
    const { stack, sessions, pane } = this;
    const now = Date.now();
    this.path = pathOf2(stack, sessions);
    for (const page of this.kept.values())
      page.entry = this.listedOf(page) ?? page.entry;
    const comesAs = move === "open" && this.isTurnedBack ? "back" : move;
    this.show(this.top.is === "session" ? this.top.key : null, comesAs, now);
    if (tab !== undefined)
      this.page.settleOn(tab);
    const { page, top } = this;
    const { key } = page;
    const runsOthers = key !== null && hasCoordinatorPage(sessions.tree, key);
    const runs = key === null ? null : runsOthers ? pane.scopes.runBy(key) : pane.scopes.existingList(key);
    const isReplying = runs !== null && runs.typing !== null;
    this.under = key !== null && runs !== null && (runsOthers || isReplying) ? { list: runs, scope: { kind: "fleet", rootKey: key } } : null;
    page.settleTab(runsOthers, sessions.unread.length === 0);
    this.shown = top.is === "all" ? { list: pane.scopes.all, scope: EVERY_SESSION } : null;
    const isCovered = stack.isHelpShown || this.shown !== null;
    if (page.ui.isHelpShown !== isCovered)
      page.ui = helpShown(page.ui, isCovered, now);
    if (this.entering === null)
      return;
    page.enter(cx, this.entering === "back" || tab !== undefined);
    this.entering = null;
  }
  turned(from) {
    if (from.page !== this.page && from.page.isCurrent())
      return;
    const isListLeft = from.list !== this.list;
    if (isListLeft && from.list !== null) {
      from.list.leave();
      from.list.isOpening = true;
      const { pressedLine } = this;
      const isKeyStop = pressedLine !== null && from.list.drawn.rowIds.includes(pressedLine);
      if (isKeyStop)
        from.list.selectedKey = pressedLine;
      this.leftLine = pressedLine;
    }
    this.pressedLine = null;
    if (isListLeft && this.list !== null)
      this.page.ui = { ...this.page.ui, typing: null };
    if (from.under !== null && from.under.list !== this.under?.list) {
      from.under.list.leave();
      from.under.list.isOpening = true;
    }
    if (from.page === this.page)
      return;
    from.page.leave(Date.now());
    this.leftPage = from.page;
  }
  stay(coming, tab) {
    const { page } = this;
    const now = Date.now();
    if (coming.page !== page)
      coming.page.leave(now);
    if (this.isInboxShown && page.ui.tab !== tab)
      page.ui = shownTab(page.ui, tab, now);
  }
  show(key, move, now) {
    const { pane, page: last } = this;
    const entry = key === null ? undefined : pane.scopes.provider.entryOf(key);
    const known = entry ? this.kept.get(entry.homeKey) : [...this.kept.values()].find((p) => key !== null && p.key === key);
    if (known === last || known === undefined && entry === undefined && last.key === null)
      return;
    if (last !== pane.page)
      last.leave(now);
    if (known !== undefined && known === pane.page) {
      this.page = known;
      this.entering = null;
      return;
    }
    const ui = move === "open" ? freshUi(HERDR_LOOK) : freshUi(HERDR_LOOK, last.ui.tab);
    const page = known ?? new SessionPage(entry ?? null, pane, ui);
    page.shownAt = now;
    if (move === "open")
      page.isTabSettled = false;
    const { homeKey } = page;
    if (homeKey !== null) {
      this.kept = new Map(this.kept).set(homeKey, page);
      if (move !== "back")
        pane.startSessionOver(homeKey);
    }
    this.entering = move;
    this.page = page;
  }
  get followed() {
    const { entry } = this.page;
    const { atTerminal } = this.pane;
    const isAtTerminal = entry?.sessionKey === this.sessions.followedKey && atTerminal.is !== "no-inbox";
    if (entry === null || isAtTerminal)
      return atTerminal;
    if (this.listedOf(this.page) === undefined)
      return { is: "gone" };
    const { terminal, sessionId, machine, agent, place } = entry;
    if (entry.ended)
      return { is: "ended", terminal };
    return { is: "session", terminal, sessionId, machine, appHome: appHomeOf(place.appHome()), agent };
  }
  get otherTerminal() {
    const { followed, page } = this;
    const isOther = page.key !== null && page.key !== this.sessions.followedKey;
    return isOther && followed.is === "session" ? followed.terminal : null;
  }
  nameOf(page) {
    if (page.is === "all")
      return "All sessions";
    const ownName = this.page.entry === null ? "Inbox" : sessionDisplayName(this.page.entry.name);
    return page.is === "session" ? sessionNameOf(this.sessions.tree, page.key) ?? ownName : ownName;
  }
  get bar() {
    const { top, isHelpShown } = this;
    const above = isHelpShown ? top : this.path.at(-2);
    return {
      title: isHelpShown ? HELP_COPY.name : this.nameOf(top),
      back: above ? { label: above.is === "all" ? BACK_TO_ALL : this.nameOf(above) } : null
    };
  }
}

// src/pane-sight.ts
var HIDDEN_LOOKS = 2;
var LATE_DRAW_MS = 250;
var HIDDEN_PAGE_MS = 5000;
var APP_HIDDEN_PAGE_MS = 2000;
var UNUSED_TURN_MS = 4000;
var LONGEST_READ_MS = 3000;
var isPast = (at, ms, now) => Math.abs(now - at) >= ms;

class PaneSight {
  static hiddenPageAt = -Infinity;
  static longestWaitFrom = Infinity;
  state = "in";
  drawDueSince = null;
  isPageDue = false;
  missedLooks = 0;
  wasInFront = true;
  isBehind = false;
  pageAt = -Infinity;
  awaited = new Map;
  shows = null;
  returns = { made: 0, shown: 0 };
  cameAt = 0;
  drawnAt = 0;
  isAway = false;
  isInUse = false;
  timesHidden = 0;
  get isOut() {
    return this.state === "out";
  }
  drawAsked(now) {
    this.drawDueSince ??= now;
    this.isPageDue = true;
  }
  acted() {
    const wasSortedAfresh = this.isSortedAfresh;
    this.isInUse = true;
    return wasSortedAfresh;
  }
  get isSortedAfresh() {
    return this.state !== "in" && !this.isInUse;
  }
  used(now) {
    this.acted();
    this.missedLooks = 0;
    if (!this.isOut)
      this.drawnAt = now;
  }
  looked(isInFront) {
    const isLeft = this.wasInFront && !isInFront;
    this.wasInFront = isInFront;
    this.isBehind ||= !isInFront;
    const isDrawDue = this.drawDueSince !== null;
    this.missedLooks = isDrawDue ? this.missedLooks + 1 : 0;
    if (this.missedLooks >= (isInFront ? HIDDEN_LOOKS : 1) && !this.isOut) {
      this.state = "out";
      this.wasHidden();
    }
    return !isDrawDue && (isLeft || this.isOut && isInFront);
  }
  wasHidden() {
    this.isInUse = false;
    this.timesHidden += 1;
  }
  wentAway(tab, focusedTab) {
    const wasAway = this.isAway;
    this.isAway = focusedTab !== tab;
    return this.isAway && !wasAway;
  }
  drew(now) {
    const isLate = this.drawDueSince !== null && isPast(this.drawDueSince, LATE_DRAW_MS, now);
    const isBack = this.isOut || isLate && this.isBehind;
    this.isBehind = false;
    this.drawDueSince = null;
    this.missedLooks = 0;
    if (isBack) {
      if (!this.isOut)
        this.wasHidden();
      this.isPageDue = true;
      this.came(now);
    } else
      this.drawnAt = now;
    return isBack;
  }
  takesHiddenPage(now, isPlaced) {
    if (this.pageAt > now)
      this.pageAt = -Infinity;
    if (!this.isOut || !isPast(this.pageAt, HIDDEN_PAGE_MS, now))
      return false;
    PaneSight.longestWaitFrom = Math.min(PaneSight.longestWaitFrom, this.pageAt);
    const isFirst = this.pageAt === PaneSight.longestWaitFrom || isPast(PaneSight.hiddenPageAt, UNUSED_TURN_MS, now);
    if (!isFirst || !isPast(PaneSight.hiddenPageAt, APP_HIDDEN_PAGE_MS, now))
      return false;
    this.pageAt = now;
    PaneSight.longestWaitFrom = Infinity;
    if (!isPlaced())
      return false;
    PaneSight.hiddenPageAt = now;
    return true;
  }
  readsStarted(keys, now) {
    this.awaited = new Map([...this.awaited, ...keys.map((key) => [key, now])]);
    if (!this.isOut)
      this.came(now);
  }
  came(now) {
    this.state = "back";
    this.cameAt = now;
    this.returns.made += 1;
  }
  readEnded(key, begunAt) {
    const from = this.awaited.get(key);
    if (from === undefined || begunAt < from)
      return;
    if (this.isPageDue)
      this.returns.made += 1;
    this.stopWaiting((other) => other === key);
  }
  stopWaiting(isOver) {
    this.awaited = new Map([...this.awaited].filter(([key, from]) => !isOver(key, from)));
    this.settle();
  }
  get isWaiting() {
    const { shows } = this;
    return shows === "list" ? this.awaited.size > 0 : shows !== null && this.awaited.has(shows);
  }
  settle() {
    const isShown = this.returns.shown === this.returns.made;
    if (this.state === "back" && isShown && !this.isPageDue && !this.isWaiting)
      this.state = "in";
  }
  pageBegins(now, shows, isBehind = false) {
    const { made } = this.returns;
    this.isPageDue = false;
    this.shows = shows;
    this.stopWaiting((_, from) => isPast(from, LONGEST_READ_MS, now));
    if (this.state === "in" && this.isWaiting)
      this.state = "back";
    const isNextAtRest = isBehind && this.state === "back" && !isPast(this.cameAt, LONGEST_READ_MS, now);
    if (isNextAtRest)
      this.returns.made += 1;
    return {
      isAtRest: this.state !== "in",
      isSortedAfresh: this.isSortedAfresh,
      isNextAtRest,
      shown: () => {
        this.returns.shown = Math.max(this.returns.shown, made);
        this.settle();
      }
    };
  }
  hiddenUi(ui) {
    const newRows = Object.fromEntries(Object.entries(ui.newRows).map(([id, row]) => {
      const isUnseen = ui.isVisible && row.shownAt !== null && row.shownAt > this.drawnAt;
      return [id, isUnseen ? { ...row, shownAt: null } : row];
    }));
    return visible({ ...ui, newRows }, false, this.drawnAt);
  }
}
var holdersOn = ({ page, shown, under }) => [
  page,
  ...[shown, under].flatMap((rows) => rows?.list.settled ?? [])
];
function hide({ sight, shownNext }) {
  for (const shown of holdersOn(shownNext))
    shown.ui = sight.hiddenUi(shown.ui);
}
function lookAtPane(look, focusedTab, cx) {
  const { sight, tab } = look;
  if (sight.looked(look.isInFront()))
    cx.notify();
  if (sight.isOut && look.shownNext.page.ui.isVisible)
    hide(look);
  if (focusedTab === null || tab === null || !sight.wentAway(tab, focusedTab))
    return;
  look.nextPages().leaveTab(cx);
  cx.notify();
}
function hearInSight(page, cx) {
  cx.timer.after(0, (own) => page.isCurrent() && page.apply([{ type: "tick" }], own));
}
function readAtRest({ sight }, page, cx) {
  if (page.key !== null && page.read !== null)
    sight.readsStarted([page.key], Date.now());
  page.load(cx, true);
  hearInSight(page, cx);
}
function readAllAtRest(look, cx) {
  const { sight, scopes } = look;
  const from = Date.now();
  look.track(cx);
  sight.readsStarted(scopes.provider.live.map((session) => session.sessionKey), from);
  if (look.shownNext.list === null)
    readAtRest(look, look.shownNext.page, cx);
  scopes.refresh(cx);
}
function cameBack2(look, cx) {
  const { shownNext } = look;
  const { page } = shownNext;
  const { opensOnAsks } = page.ui;
  hide(look);
  for (const shown of holdersOn(shownNext))
    shown.ui = visible(shown.ui, true, Date.now());
  page.ui = { ...page.ui, opensOnAsks };
  cx.timer.after(0, (own) => readAllAtRest(look, own));
}
function readHooksOf(look, cx) {
  const shownOf = (key, home) => [look.page, look.shownNext.page].find((page) => page.key === key && page.homeKey === home);
  return {
    held: (key, home) => shownOf(key, home)?.took(cx),
    settled: (key, home) => shownOf(key, home)?.settled(cx),
    changed: () => cx.notify(),
    ended: (key, begunAt) => look.sight.readEnded(key, begunAt)
  };
}

// src/reduced-motion.ts
var READ = ["defaults", "read", "com.apple.universalaccess", "reduceMotion"];
var READ_MS = 5000;
var READ_CODE = 0;
var UNSET_CODE = 1;

class ReducedMotion {
  run;
  herdr;
  isOn = false;
  wasActive = null;
  reads = new ReadGate;
  constructor(run, herdr) {
    this.run = run;
    this.herdr = herdr;
  }
  check(cx) {
    const isActive = this.herdr.window()?.active === true;
    const isDue = this.wasActive === null || isActive && !this.wasActive;
    this.wasActive = isActive;
    if (!isDue)
      return;
    this.reads.run("reduced motion", true, cx, async () => {
      const { code, stdout } = await this.run(READ, { cwd: "/", timeoutMs: READ_MS });
      if (code === READ_CODE)
        this.isOn = stdout.trim() === "1";
      else if (code === UNSET_CODE)
        this.isOn = false;
    });
  }
}

// src/refusal-notice.ts
class RefusalNotice {
  refusal = null;
  note(blockId, reason, now) {
    this.refusal = { blockId, reason, at: now };
  }
  forget() {
    this.refusal = null;
  }
  draw(isRowDrawn, now) {
    if (this.refusal === null || now >= this.refusal.at + SETTLED_MS)
      return null;
    const { blockId, reason, at } = this.refusal;
    return isRowDrawn(blockId) ? null : { text: reason, endsAt: at + SETTLED_MS };
  }
}

// ../core/remote/herdr-read.ts
var isRecord2 = (x) => typeof x === "object" && x !== null && !Array.isArray(x);
var SOURCE_FIELDS = ["host", "agent", "sessionId", "terminal"];
function lastPressOf2(x) {
  if (!isRecord2(x) || typeof x.id !== "string")
    return null;
  if (x.outcome === "refused")
    return typeof x.why === "string" ? { id: x.id, outcome: "refused", why: x.why } : null;
  return x.outcome === "applied" || x.outcome === "stale" ? { id: x.id, outcome: x.outcome } : null;
}
function readSession(text) {
  if (text === null)
    return { is: "missing" };
  let file;
  try {
    file = JSON.parse(text);
  } catch {
    return { is: "torn" };
  }
  if (!isRecord2(file))
    return { is: "refused", reason: "not an object" };
  const { format } = file;
  if (typeof format === "number" && format > HERDR_FORMAT)
    return { is: "newer", format };
  if (format !== HERDR_FORMAT)
    return { is: "refused", reason: `unknown format ${String(format)}` };
  const missing = SOURCE_FIELDS.find((field) => typeof file[field] !== "string" || file[field].trim() === "");
  if (missing)
    return { is: "refused", reason: `no ${missing}` };
  if (typeof file.writtenAt !== "number")
    return { is: "refused", reason: "no writtenAt" };
  if (!isRecord2(file.session))
    return { is: "refused", reason: "no session" };
  const envelope = file;
  const saved = file.session;
  const session = upgradeSession(saved);
  return {
    is: "read",
    envelope,
    signInHost: isClientId(envelope.host) ? envelope.host : { agent: envelope.agent },
    session,
    published: asSaved(saved, session),
    isTrimmed: file.trimmed === true,
    savesCollapses: "collapsed" in file.session,
    recordsLookCopies: file.recordsLookCopies === true,
    lastPress: lastPressOf2(file.lastPress),
    projectFolder: typeof file.projectFolder === "string" && isAbsolutePath(file.projectFolder) ? file.projectFolder : null,
    isFetchingPrs: file.isFetchingPrs === true,
    isReadFailed: file.isReadFailed === true,
    isSendHeld: file.isSendHeld === true,
    isNotTakingPresses: file.isNotTakingPresses === true,
    turnReadFailedAt: typeof file.turnReadFailedAt === "number" ? file.turnReadFailedAt : null,
    openDialog: file.openDialog === "question" || file.openDialog === "permission" ? { kind: file.openDialog, text: typeof file.openDialogText === "string" ? file.openDialogText : null } : null
  };
}
var TORN_RETRY_MS = 30;
var TORN_RETRIES = 5;
var isTooLargeError = (error) => /exceeds (?:the )?1 MiB/.test(String(error));
var failedRead = (error) => isTooLargeError(error) ? { is: "too-large" } : { is: "read-failed", reason: String(error) };
async function readSessionFile(read, path, sleep, parse = readSession) {
  for (let n = 0;; n++) {
    const got = await read(path).then(parse, failedRead);
    if (got.is !== "torn" || n >= TORN_RETRIES)
      return got;
    await sleep(TORN_RETRY_MS);
  }
}

// src/place.ts
var WINDOWS_MACHINE = { is: "unsupported" };
var UNCHANGED = { is: "unchanged" };
var fileOf = new WeakMap;
var fileNameOf = (read) => (read && fileOf.get(read)) ?? null;
async function parsed(text, file, clock, tries) {
  const cut = tries.onCutIfDue(file, Date.now());
  if (!cut)
    return UNCHANGED;
  const step = await ownStep(() => readSession(text), clock);
  if (step === null)
    cut(Date.now());
  return step?.value ?? UNCHANGED;
}
var UNKNOWN_HOME = "app-home-not-read";
var REMOTE_TIMEOUT_MS = 1e4;
var CKSUM_READ_FAILED = 1;
var READ_TIMEOUT_MS = 30000;
function within(p, ms, clock) {
  return new Promise((resolve, reject) => {
    const deadline = clock.timer.after(ms, () => reject(new Error(`no answer within ${ms / 1000} s`)));
    p.then((value) => {
      deadline.cancel();
      resolve(value);
    }, (e) => {
      deadline.cancel();
      reject(e);
    });
  });
}
function placesOn(calls, local, ioOn) {
  const here = {
    machine: null,
    io: local,
    appHome: calls.appHome,
    async read(sessionId, clock, held = () => null, tries = new CutTries) {
      const parse = async (text) => {
        if (text === null)
          return readSession(null);
        if (text === fileNameOf(held()))
          return UNCHANGED;
        const read = await parsed(text, text, clock, tries);
        if (read.is !== "unchanged")
          fileOf.set(read, text);
        return read;
      };
      const path = publishedSessionPath(calls.appHome(), sessionId);
      return readSessionFile(calls.readTextFile, path, (ms) => clock.sleep(ms), parse);
    }
  };
  const asked = new Map;
  function remote(machine, labelledHome) {
    const run = (argv, clock) => {
      const [command = "", ...args] = argv;
      return within(calls.exec(command, args, { on: machine, timeout: REMOTE_TIMEOUT_MS }), REMOTE_TIMEOUT_MS, clock);
    };
    async function homeOf(clock) {
      const known = labelledHome ?? asked.get(machine);
      if (known !== undefined)
        return known;
      const r = await run(REMOTE_APP_HOME, clock).catch((e) => String(e));
      if (typeof r === "string")
        return { is: "unreachable", why: r };
      const found = r.stdout.trim();
      if (r.code !== 0 || !found.startsWith("/"))
        return { is: "read-failed", reason: `no app home on ${machine}` };
      asked.set(machine, found);
      return found;
    }
    return {
      machine,
      io: ioOn(machine),
      appHome: () => labelledHome ?? asked.get(machine) ?? UNKNOWN_HOME,
      async read(sessionId, clock, held = () => null, tries = new CutTries) {
        if (labelledHome !== null && isWindowsPath(labelledHome))
          return WINDOWS_MACHINE;
        const home = await homeOf(clock);
        if (typeof home !== "string")
          return home;
        const path = publishedSessionPath(home, sessionId);
        const summed = await run([...REMOTE_SUM, path], clock).catch((e) => String(e));
        if (typeof summed === "string")
          return { is: "unreachable", why: summed };
        const sum = summed.code === 0 ? summed.stdout.split(" ").slice(0, 2).join(" ") : "";
        if (sum !== "" && (sum === fileNameOf(held()) || !tries.isDue(sum, Date.now())))
          return UNCHANGED;
        let failure = null;
        const readText = (p) => within(calls.readTextFile(p, { on: machine }), READ_TIMEOUT_MS, clock).catch((e) => {
          if (!isTooLargeError(e))
            failure = String(e);
          throw e;
        });
        const parse = async (text) => text === null ? readSession(null) : parsed(text, sum || text, clock, tries);
        const read = await readSessionFile(readText, path, (ms) => clock.sleep(ms), parse);
        const isUnreadableThere = summed.code === CKSUM_READ_FAILED;
        if (failure !== null && !isUnreadableThere)
          return { is: "unreachable", why: failure };
        if (read.is === "unchanged")
          return UNCHANGED;
        const isKnownBySum = sum !== "" && read.is !== "torn" && read.is !== "missing";
        if (isKnownBySum)
          fileOf.set(read, sum);
        return read;
      }
    };
  }
  return (machine, labelledHome = null) => machine === null ? here : remote(machine, labelledHome);
}

// src/session-store.ts
var NO_VIEW = { readable: null, view: null, viewEndsAt: null };

class StoredSession {
  machine;
  held = { read: null, unreachable: null };
  readable = null;
  view = null;
  viewEndsAt = null;
  heldChanges = 0;
  revision = 0;
  summary = null;
  tries = new CutTries;
  agedViewTries = new CutTries;
  started = 0;
  newest = 0;
  constructor(machine) {
    this.machine = machine;
  }
  startRead() {
    return ++this.started;
  }
  async endRead(number, got, clock, held, isNewest) {
    const isCurrent = () => number >= this.newest && isNewest();
    const keep = (answer, viewed = {}) => {
      if (!isCurrent())
        return;
      this.newest = number;
      this.hold(answer, viewed);
    };
    const file = got.is === "read" ? fileNameOf(got) : null;
    const isHeldAlready = () => file !== null && file === fileNameOf(held());
    if (!isCurrent())
      return;
    if (got.is !== "read")
      keep(got);
    else if (isHeldAlready())
      keep(UNCHANGED);
    else
      await this.buildView(got, this.tries, clock, isCurrent, (viewed) => isHeldAlready() ? keep(UNCHANGED) : keep(got, viewed));
    const { readable, viewEndsAt } = this;
    const isViewOver = viewEndsAt !== null && viewEndsAt <= Date.now();
    if (readable === null || !isViewOver || !isCurrent())
      return;
    await this.buildView(readable, this.agedViewTries, clock, () => isCurrent() && this.readable === readable, (viewed) => {
      Object.assign(this, viewed);
      this.revision++;
    });
  }
  async buildView(read, tries, clock, isCurrent, keep) {
    const file = fileNameOf(read);
    const cut = tries.onCutIfDue(file, Date.now());
    if (!cut)
      return;
    const started = await ownStep(() => {
      const now = Date.now();
      return { now, undrawable: undrawableReadView(read, now, NO_HOLDS, {}, this.machine) };
    }, clock);
    if (!isCurrent())
      return;
    const finished = started && await ownStep(() => {
      if (!isCurrent())
        return;
      const { now, undrawable } = started.value;
      const view = drawableReadView(read, undrawable);
      keep({ readable: read, view, viewEndsAt: readWakeAt(freshUi(HERDR_LOOK), view, now) });
    }, clock);
    if (!isCurrent())
      return;
    if (finished === null)
      cut(Date.now());
    else
      tries.finished();
  }
  hold(got, viewed) {
    const next = heldAfter(this.held, got, this.machine, Date.now());
    if (next === null)
      return;
    if (next.read?.is === "missing") {
      this.tries.finished();
      this.agedViewTries.finished();
      this.summary = null;
      Object.assign(this, NO_VIEW);
    } else {
      if (viewed.readable)
        this.agedViewTries.finished();
      Object.assign(this, viewed);
    }
    this.held = next;
    this.revision++;
    this.heldChanges++;
  }
  startFrom(other) {
    this.held = other.held;
    this.readable = other.readable;
    this.view = other.view;
    this.viewEndsAt = other.viewEndsAt;
    this.revision++;
    this.heldChanges++;
  }
}
var fileKeyOf = (machine, labelledHome, sessionId) => `${machine ?? ""}\x00${labelledHome ?? ""}\x00${sessionId}`;

class SessionStore {
  sessions = new Map;
  at(fileKey, machine, before = null) {
    const stored = this.sessions.get(fileKey)?.deref() ?? this.add(fileKey, machine);
    if (before !== null && stored.held.read === null)
      stored.startFrom(before);
    return stored;
  }
  add(fileKey, machine) {
    for (const [key, ref] of this.sessions)
      if (ref.deref() === undefined)
        this.sessions.delete(key);
    const stored = new StoredSession(machine);
    this.sessions.set(fileKey, new WeakRef(stored));
    return stored;
  }
}

// src/pane-width.ts
var WIDTH_KEY = "inbox.paneWidth";
var PLACED_KEY = "inbox.placed-panes";
var CLOSE_ENOUGH = 8;
var MIN_TERMINAL = 240;
var SETTLE_MS = 400;

class PaneWidth {
  app;
  ownPane;
  isChecking;
  windowWidth = 0;
  isPlaced = false;
  reported = null;
  settled = null;
  asked = null;
  timer = null;
  constructor(app, ownPane, isChecking) {
    this.app = app;
    this.ownPane = ownPane;
    this.isChecking = isChecking;
  }
  measured(width, cx) {
    const isDrawn = Number.isFinite(width) && width > 0;
    if (!isDrawn || this.isChecking())
      return;
    this.reported = width;
    this.place(width);
    this.timer?.cancel();
    this.timer = cx.timer.after(SETTLE_MS, () => {
      this.place(width);
      this.settle(width);
    });
  }
  tracked(cx) {
    const { reported } = this;
    if (this.isPlaced || reported === null || this.ownPane() === undefined)
      return;
    cx.spawn(async () => this.place(reported));
  }
  close() {
    this.timer?.cancel();
  }
  split() {
    const panes = this.app.panes();
    const own = panes.find((p) => p.pane === this.ownPane());
    if (own === undefined)
      return null;
    const tabPanes = panes.filter((p) => p.tab === own.tab).map((p) => p.pane);
    const hasDivider = !own.zoomed && tabPanes.length > 1;
    return hasDivider ? { pane: own.pane, tabPanes } : null;
  }
  listAsPlaced(own) {
    const stored = this.app.shared?.(PLACED_KEY);
    const placed = Array.isArray(stored) ? stored : [];
    if (placed.includes(own))
      return false;
    const open = this.app.panes().map((p) => p.pane);
    this.app.setShared?.(PLACED_KEY, [...placed.filter((p) => open.some((o) => o === p)), own]);
    return true;
  }
  place(width) {
    const own = this.ownPane();
    if (this.isPlaced || own === undefined)
      return;
    this.isPlaced = true;
    if (!this.listAsPlaced(own))
      return;
    const split = this.split();
    const kept = this.app.shared?.(WIDTH_KEY);
    if (split === null || typeof kept !== "number" || !Number.isFinite(kept) || kept <= 0)
      return;
    const from = width / zoomOf(this.app.settings());
    const widest = Math.max(from, 2 * from - MIN_TERMINAL);
    const wider = Math.min(kept, widest) - from;
    if (Math.abs(wider) < CLOSE_ENOUGH)
      return;
    this.asked = { from: Math.round(from), isWider: wider > 0 };
    const direction = wider > 0 ? "left" : "right";
    this.app.run("pane.resize", { pane: split.pane, direction, px: Math.round(Math.abs(wider)) });
  }
  isOwnResize(width) {
    const asked = this.asked;
    if (asked === null || width === asked.from)
      return false;
    this.asked = null;
    return asked.isWider ? width > asked.from : width < asked.from;
  }
  settle(width) {
    const split = this.split();
    if (split === null)
      return;
    const zoom = zoomOf(this.app.settings());
    const arrangement = JSON.stringify([this.windowWidth, zoom, split.tabPanes, this.app.layout?.()]);
    const last = this.settled;
    const now = { width: Math.round(width / zoom), arrangement };
    const isOwnResize = this.isOwnResize(now.width);
    const isSameArrangement = last?.arrangement === arrangement;
    if (isSameArrangement && Math.abs(last.width - now.width) < CLOSE_ENOUGH)
      return;
    this.settled = now;
    if (isSameArrangement && !isOwnResize)
      this.app.setShared?.(WIDTH_KEY, now.width);
  }
}

// src/paint-list.ts
import { div as div14 } from "gpui-kit";
import { ScrollHandle, Scrollbar, v_flex as v_flex7 } from "gpui-base";
var LIST_ID = "inbox-list";
var BAR_LANE = 16;
var UNREAD_EDGES = { isAbove: true, isBelow: true };
var END_SLACK = 1;
function edgesOf(scroll) {
  const y = scroll.offset().y;
  return {
    isAbove: y > END_SLACK,
    isBelow: y + scroll.viewport_size().height < scroll.content_size().height - END_SLACK
  };
}
var EDGES = "list edges";
var EDGE_READ_LEASE_MS = 1000;
var CHILDREN_BEFORE = 1;
function childOf2(rows, isIt) {
  const at = rows.findIndex(isIt);
  return at < 0 ? null : CHILDREN_BEFORE + at;
}
var FOLLOW_FRAMES = Math.ceil(1000 / NEXT_FRAME_MS);
function lastUnder(blocks, at) {
  if (blocks[at]?.kind !== "pr")
    return at;
  const next = blocks.findIndex((b, i) => i > at && b.kind !== "heading" && b.kind !== "row");
  return (next < 0 ? blocks.length : next) - 1;
}

class ListScroll {
  memory;
  scrolled;
  handles;
  edges = new Map;
  lastReads = new Map;
  sessions = new SessionPlaces;
  startingOver = new Set;
  shown = null;
  landing = null;
  reads = new ReadGate(EDGE_READ_LEASE_MS);
  rowSteps = 0;
  shownSteps = 0;
  followed = null;
  constructor(memory, scrolled) {
    this.memory = memory;
    this.scrolled = scrolled;
    this.handles = new Map(LIST_PLACES.map((place) => [place, ScrollHandle.new()]));
  }
  of(place) {
    return this.handles.get(place) ?? null;
  }
  startOver(place) {
    this.startingOver.add(place);
  }
  get startsOver() {
    return [...this.startingOver];
  }
  drew(cx, place, list, revealed, startedOver) {
    for (const over of startedOver) {
      this.lastReads.set(over, this.readAt(over));
      this.handles.get(over)?.scroll_to_item(0);
      this.startingOver.delete(over);
    }
    this.land(place, list, place === this.shown ? null : revealed);
    this.follow(place, list);
    this.watch(cx, place);
  }
  showSelected() {
    this.rowSteps += 1;
    this.landing = null;
  }
  stopFollowing() {
    this.shownSteps = this.rowSteps;
    this.followed = null;
    this.scrolled();
  }
  aimIn(place, selected, rowSteps) {
    const isAsked = place === this.shown && rowSteps > this.shownSteps;
    const isFollowed = this.followed?.place === place && this.followed.id === selected;
    return isAsked || isFollowed ? selected : null;
  }
  follow(place, { rows, selected, rowSteps, isMoving }) {
    const id = this.aimIn(place, selected, rowSteps);
    const child = childOf2(rows, isMark);
    const isMeasured = rows.find(isMark)?.isMeasured ?? false;
    this.shownSteps = Math.max(this.shownSteps, rowSteps);
    this.followed = null;
    if (id === null || child === null)
      return;
    const framesLeft = isMoving ? FOLLOW_FRAMES : 0;
    if (isMoving || !isMeasured)
      this.followed = { place, id, child, framesLeft };
    this.handles.get(place)?.scroll_to_item(child);
  }
  keepUp() {
    const { followed } = this;
    if (followed === null || followed.place !== this.shown || followed.framesLeft === 0)
      return false;
    this.followed = { ...followed, framesLeft: followed.framesLeft - 1 };
    this.handles.get(followed.place)?.scroll_to_item(followed.child);
    return true;
  }
  isInView(id) {
    if (this.followed?.id === id && this.followed.place === this.shown)
      return true;
    const handle = this.shown === null ? undefined : this.handles.get(this.shown);
    const height = handle?.viewport_size().height ?? 0;
    return !handle || height === 0 || this.memory().unseen.isInWindow(id, { y: handle.offset().y, height });
  }
  land(place, { blocks, rows }, opened) {
    const id = opened ?? (this.landing?.place === place ? this.landing.id : null);
    const at = id === null ? -1 : blocks.findIndex((b) => b.id === id);
    const target = opened === null ? id : blocks[lastUnder(blocks, at)]?.id;
    const child = at < 0 ? null : childOf2(rows, (row) => row.blockId === target);
    if (child !== null)
      this.handles.get(place)?.scroll_to_item(opened === null ? child - 1 : child + 1);
    this.landing = opened !== null && at >= 0 ? { place, id: opened } : null;
  }
  placeOf(homeKey, tab) {
    const { place, taken } = this.sessions.of(homeKey, tab);
    for (const other of taken)
      this.startOver(other);
    return place;
  }
  startTabOver(homeKey, tab) {
    this.startOver(this.placeOf(homeKey, tab));
  }
  startSessionOver(homeKey) {
    for (const place of this.sessions.allOf(homeKey))
      this.startOver(place);
  }
  edgesAt(place) {
    return this.edges.get(place) ?? UNREAD_EDGES;
  }
  readAt(place) {
    const read = this.lastReads.get(place) ?? { y: 0, height: 0 };
    return this.startingOver.has(place) ? { ...read, y: 0 } : read;
  }
  scrolledY(place) {
    return this.handles.get(place)?.offset().y ?? 0;
  }
  watch(cx, place = this.shown) {
    this.shown = place;
    const lease = this.reads.ask(EDGES, false, Date.now());
    if (lease === null)
      return;
    try {
      cx.spawn(async (cx) => {
        try {
          await cx.sleep(NEXT_FRAME_MS);
        } finally {
          this.reads.release(lease);
        }
        if (this.read().isDue)
          cx.notify();
        if (this.keepUp())
          this.watch(cx);
      });
    } catch {
      this.reads.release(lease);
    }
  }
  read() {
    const place = this.shown;
    const handle = place === null ? undefined : this.handles.get(place);
    if (place === null || handle === undefined)
      return { isMoved: false, isDue: false };
    const was = this.edgesAt(place);
    const now = edgesOf(handle);
    this.edges.set(place, now);
    const y = handle.offset().y;
    const { height } = handle.viewport_size();
    const isMoved = this.readAt(place).y !== y;
    this.lastReads.set(place, { y, height });
    const isEdgeChanged = was.isAbove !== now.isAbove || was.isBelow !== now.isBelow;
    return { isMoved, isDue: isEdgeChanged || this.landing !== null || this.memory().near.isShortAt(place, y, height) };
  }
}
function listEl(parts) {
  const { p, scroll, place, rows, isLeaving, own, scrolling, onHeight, onUse, onClick } = parts;
  const handle = scroll?.of(place) ?? null;
  const edges = scroll?.edgesAt(place) ?? UNREAD_EDGES;
  const edgePaint = { ...p, now: Date.now() };
  const moved = (eventCx, isWatchedStill) => {
    const cx = scrolling(eventCx);
    const read = scroll?.read();
    if (read?.isDue)
      cx.notify();
    if (read?.isMoved || isWatchedStill)
      scroll?.watch(cx);
  };
  const used = (cx) => {
    if (isLeaving)
      return;
    moved(cx, true);
    onUse(own(cx));
  };
  return div14().flex_1().min_h(0).relative().child(v_flex7().id(LIST_ID).when(handle !== null, (e) => handle ? e.track_scroll(handle) : e).absolute().inset_0().overflow_y_scroll().on_size_change(onHeight).on_scroll_wheel((_e, cx) => {
    scroll?.stopFollowing();
    used(cx);
  }).on_mouse_move((_e, cx) => used(cx)).on_click((_e, cx) => onClick(own(cx))).on_window_mouse_move((e, cx) => {
    if (e.pressed_button === "left" && !isLeaving)
      moved(cx, false);
  }).child(div14().flex_none().h(EDGE)).children([...rows, div14().flex_none().h(END_SPACE)])).child(scrollFadeEl(edgePaint, "top", edges.isAbove)).child(scrollFadeEl(edgePaint, "bottom", edges.isBelow)).child(Scrollbar.vertical(LIST_ID).absolute().inset_0()).child(div14().absolute().top(0).right(0).size(0).on_mouse_down_out(({ local_position: at }) => {
    const height = handle?.viewport_size().height ?? 0;
    const isOnBar = at !== undefined && at.x >= -BAR_LANE && at.x <= 0 && at.y >= 0 && at.y <= height;
    if (isOnBar && !isLeaving)
      scroll?.stopFollowing();
  }));
}

// src/paint-env.ts
function paintEnvOf(theme, settings) {
  const mono = theme.typography?.mono ?? "Menlo";
  return { t: theme, mono, zoom: zoomOf(settings) };
}

// src/draw-help.ts
function helpBlocks(version) {
  const keys = helpKeys("herdr");
  const heading = (id, text, aside) => ({
    kind: "heading",
    id,
    text,
    count: null,
    mark: null,
    buttons: [],
    isLabel: false,
    ...aside === undefined ? {} : { aside }
  });
  const keyIdOf = (k) => `key ${k.keys}`;
  const markIdOf = (m) => `mark ${m.mark}`;
  const helpColumn = [...keys.map(keyIdOf), ...MARK_LEGEND.map(markIdOf)];
  const line = (id, name, does) => ({
    kind: "status",
    id,
    depth: 0,
    mark: null,
    name,
    isBold: true,
    nameLevel: "plain",
    stall: null,
    does,
    under: [],
    buttons: [],
    helpColumn
  });
  return [
    heading("help keys", HELP_COPY.keys, version ?? undefined),
    ...keys.map((k) => line(keyIdOf(k), k.keys, k.does)),
    heading("help indicators", HELP_COPY.indicators),
    ...MARK_LEGEND.map((m) => ({
      kind: "status",
      id: markIdOf(m),
      depth: 0,
      mark: { text: m.mark, tone: m.tone, isRunning: m.isRunning },
      name: "",
      isBold: false,
      nameLevel: "plain",
      stall: null,
      does: m.words,
      under: [],
      buttons: [],
      helpColumn
    }))
  ];
}

// src/held-drawn.ts
function heldAsDrawn(held, last, moved) {
  const given = new Map(held.blocks.map((b) => [b.id, b]));
  const unseen = moved.blocks.flatMap((b) => b.kind === "row" && moved.motion.get(b.id)?.swap?.from != null ? [heldKey(b)] : []);
  const drawn = unseen.length === 0 ? held.held : { ...held.held, afterTitle: without2(held.held.afterTitle, unseen) };
  const isClosingHeld = (m) => m !== undefined && m.closing !== null && !m.isPanelLeftOut;
  const isKept = (b) => given.get(b.id) !== b || isClosingHeld(moved.motion.get(b.id));
  const keys = moved.blocks.flatMap((b) => b.kind === "row" && given.has(b.id) && isKept(b) ? [b.id, `settled ${b.id}`] : []);
  if (keys.length === 0)
    return drawn;
  const now = drawn;
  const pick = (to, from) => {
    const out = new Map(to);
    for (const k of keys) {
      const v = from.get(k);
      if (v === undefined)
        out.delete(k);
      else
        out.set(k, v);
    }
    return out;
  };
  const pickSet = (to, from) => {
    const out = new Set(to);
    for (const k of keys)
      if (from.has(k))
        out.add(k);
      else
        out.delete(k);
    return out;
  };
  return {
    held: pick(now.held, last.held),
    lineless: pickSet(now.lineless, last.lineless),
    bare: pickSet(now.bare, last.bare),
    comes: pick(now.comes, last.comes),
    afterTitle: pick(now.afterTitle, last.afterTitle),
    goes: pick(now.goes, last.goes),
    bodies: pick(now.bodies, last.bodies),
    added: pick(now.added, last.added),
    dropped: pick(now.dropped, last.dropped)
  };
}
var without2 = (map, keys) => {
  const out = new Map(map);
  for (const k of keys)
    out.delete(k);
  return out;
};

// src/moved-blocks.ts
function heaviestRun(at, weights) {
  const best = [];
  const before = [];
  at.forEach((value, i) => {
    best[i] = weights[i] ?? 0;
    before[i] = -1;
    for (let j = 0;j < i; j++) {
      const through = (best[j] ?? 0) + (weights[i] ?? 0);
      if ((at[j] ?? 0) < value && through >= (best[i] ?? 0)) {
        best[i] = through;
        before[i] = j;
      }
    }
  });
  const run = new Set;
  const last = best.reduce((top, w, i) => w >= (best[top] ?? -1) ? i : top, -1);
  for (let i = last;i >= 0; i = before[i] ?? -1)
    run.add(i);
  return run;
}
function movedOf(blocks, was) {
  const drawnAt = new Map(was.order.map((id, i) => [id, i]));
  const kept = blocks.filter((b) => was.rows.get(b.id) !== undefined);
  const at = kept.map((b) => drawnAt.get(b.id) ?? 0);
  if (at.every((x, i) => i === 0 || (at[i - 1] ?? 0) < x))
    return new Set;
  const weights = kept.map((b) => was.rows.get(b.id)?.track.state === "leaving" ? 1 : kept.length + 1);
  const stays = heaviestRun(at, weights);
  return new Set(kept.filter((_, i) => !stays.has(i)).map((b) => b.id));
}

// src/motion-step.ts
var isFolding = (state) => state === "opening" || state === "closing";
function stepTrackedBlock(ctx, block, track, last, springId = null) {
  const { now, isFirst, isInput, isPageForming, isAnswer, isFieldPressed, isHolding, isGliding } = ctx;
  const {
    holdsUntil,
    closeHoldsUntil,
    opensRow,
    was,
    sizes,
    isInputTo,
    isPanelShown,
    panelHolds,
    swaps,
    blockSwaps,
    reshapesTo
  } = ctx;
  const heightOf = (key) => sizes.get(key);
  const isAtRest = last !== undefined && !isMoving(track.state);
  const reshapedFrom = !isAtRest ? null : isReshaped(last.block, block) ? last.block : isGliding ? last.reshapedFrom : null;
  const carriesReshape = reshapedFrom !== null && reshapedFrom === last?.reshapedFrom;
  const isOpen = block.kind === "row" && isOpenRow(block);
  const opened = isOpen ? block : drawsPanel(track) && isMoving(track.state) ? last?.opened ?? null : null;
  const isStart = track.since === now && isMoving(track.state);
  const isPressed = block.kind === "field" && isInput;
  const closing = closingFormOf(track.state, block, opened);
  const isLineCome = isLineComeInClose(track.state, last?.isLineCome === true, block);
  const isCloseStart = isStart && track.state === "closing";
  const panelHeldUntil = closing === null ? 0 : isCloseStart ? panelHolds.get(block.id) ?? now : last?.panelHeldUntil ?? 0;
  const isFormLeft = track.state === "closing" || track.state === "settling";
  const leftUntil = track.state === "closing" ? panelHeldUntil : swaps.get(block.id)?.showsAt ?? now;
  const isFadingIn = last?.glide != null && last.glide.shutAt === null && now < last.glide.endsAt;
  const fadeStop = isStart && isFormLeft && isFadingIn ? leftUntil : isFormLeft ? last?.glide?.fadeStopsUntil ?? null : null;
  const glideNow = glideOf(track, isStart, last?.glide ?? null, now, Math.max(holdsUntil, closeHoldsUntil), isPressed, isFieldPressed, heightOf(block.id));
  const glide = stopFade(glideNow, fadeStop, now);
  const isReleased = isInputTo(block.id) && opensRow && track.state === "closing";
  const isInputMove = isStart ? isInputTo(block.id) : (last?.isInputMove ?? false) || isReleased;
  const status = stepPrStatus(last?.status ?? null, block, now, isFirst);
  const prTail = block.kind === "pr" ? stepPrTail(last?.prTail ?? null, block, now, isFirst, isInputTo(block.id), isAnswer) : null;
  const warning = stepWarning(last?.warning ?? null, last?.block, block, now, isFirst, isInputTo(block.id), isAnswer);
  const panelHeight = heightOf(panelId(block.id));
  const wasClosing = last?.track.state === "closing" && last.opened !== null && track.state === "closed";
  const isHeldForLeave = isHolding && track.state === "closing" && track.since >= holdsUntil - HOLD_MS && !isInputMove;
  const rest = heightOf(restId(block.id));
  const swap = takeSwap(swaps.has(block.id) ? swaps.get(block.id) ?? null : stepSwap(last?.swap ?? null, last?.block, block, now), block, now, rest);
  const swapsSettledForm = swap?.from.settled != null && block.kind === "row" && block.settled !== null;
  const label = swapsSettledForm ? null : stepRowLabel(last?.label ?? null, last?.block, block, now);
  const closeHeldUntil = closing === null ? 0 : Math.max(isHeldForLeave ? holdsUntil : 0, panelHeldUntil);
  const heldUntil = Math.max(closeHeldUntil, swapHoldsUntil(swap, now));
  const isHeld = heldUntil > now;
  const isLeftOut = closing !== null && !isHeld && (!isStart || isFolding(last?.track.state));
  const holdsPanel = drawsPanel(track) && !isLeftOut;
  const isPanelLeftOut = isLeftOut || wasClosing && block.kind === "row";
  const leftOut = isPanelLeftOut ? panelHeight ?? 0 : 0;
  const restSpace = aimSpace(isPageForming ? null : last?.restSpace ?? null, (rest ?? 0) - leftOut, now);
  const panelFadeFrom = panelFadeFromOf(track, last, restSpace, panelHeight ?? 0, was.drawnAt);
  const under = pushUnder(stepUnder(last?.under ?? null, block, now, isInputTo(block.id), heightOf(underId(block.id)), last?.block, isAnswer), underPushMs(last, block, restSpace), now);
  const isShown = last !== undefined && isPanelShown(last, block.id);
  const press = panelPressOf(track, last, closing, block, under, now, isInputTo(block.id), isShown);
  const underAt = underFadesAt(under, heightOf(underId(block.id)));
  const { steps: stepped, isPressed: isPanelPressed } = stepPanel(track, last, now, panelHeight, press, panelHeldUntil, underAt, isShown);
  const isPressedFaint = isPanelPressed && isPanelFaint({ track, panelSteps: stepped }, now);
  const isUnderWithPanel = isPressedFaint && (underAt === null || (stepped?.at(-1)?.at ?? now) >= underAt);
  const underNow = underMotion(under, now);
  const waited = pressSwap(waitSwap(swap, restSpace, rest, now), isPressedFaint, now);
  const swapPanel = isPanelPressed ? null : swapPanelSteps(track, waited, now);
  const panelSteps = swapPanel?.steps ?? stepped;
  const panelStep = panelSteps?.findLast((step) => step.at <= now) ?? null;
  const fieldWait = stepFieldWait(last, block, restSpace, now);
  const panelSpace = aimSpace(last?.panelSpace ?? null, holdsPanel ? panelHeight ?? last?.panelSpace?.to ?? 0 : 0, now);
  const title = block.kind === "row" && last ? stepTitle(last.title, titleRestOf(last.block, last.swap, sizes), titleRestOf(block, swap, sizes), now, heightOf(titleId(block.id)), Math.max(0, heldUntil - now)) : null;
  const countLeft = stepCountLeft(last?.countLeft ?? null, last?.block, block, now);
  const tracked = {
    track,
    block,
    opened,
    glide,
    title,
    springId,
    isInputMove,
    under,
    label,
    status,
    prTail,
    warning,
    panelSpace,
    panelSteps,
    isPanelPressed,
    panelHeldUntil,
    panelFadeFrom,
    swap: waited,
    restSpace: isPageForming ? null : restSpace,
    fieldWait,
    blockSwap: blockSwaps.get(block.id) ?? null,
    countLeft,
    reshapedFrom,
    isLineCome
  };
  const rowMotion = {
    state: track.state,
    isStart,
    box: glide?.box ?? null,
    isShown: glide?.isShown ?? true,
    fadeMs: glide?.fadeMs ?? 0,
    waitsForSpace: glide?.waitsForSpace ?? false,
    shutForMs: glide?.shutForMs ?? null,
    fadeStopsUntil: glide?.fadeStopsUntil ?? null,
    panel: panelStep?.to ?? panelOf(track.state, isStart, last, closing, block),
    panelFadesAt: track.state === "opening" ? track.since + NEXT_FRAME_MS + enterDelayMs(panelHeight ?? 0) : null,
    panelFadeMs: panelStep?.ms ?? null,
    isPanelEasedIn: panelStep?.isEasedIn === true,
    isPanelPressed,
    isPanelWithLines: swapPanel?.isWithLines === true,
    closing,
    isLineCome,
    isPanelLeftOut,
    restFadesAt: spaceFadesAt(restSpace),
    title: titleMotion(title, now),
    isHeightHeld: isHeld,
    springId,
    under: underNow && isUnderWithPanel ? { ...underNow, opacity: null } : underNow,
    status: underMotion(status, now),
    label: underMotion(label, now),
    prTail: prTail && prTailMotion(prTail, now),
    warning: underMotion(warning, now),
    former: last && last.block.kind !== block.kind ? last.block : null,
    reshapedFrom,
    reshapesTo: reshapesTo.get(block.id) ?? null,
    blockSwap: blockSwapMotion(blockSwaps.get(block.id) ?? null, now, heightOf),
    swap: swapMotion(waited, now),
    field: fieldOpening(fieldWait, now),
    countLeft
  };
  return { tracked, rowMotion, carriesReshape };
}

// src/resting-rows.ts
function notedSizes(sizes) {
  let heights = new Map;
  let widths = new Map;
  return {
    sizes: {
      get: (key) => {
        const height = sizes.get(key);
        heights.set(key, height);
        return height;
      },
      widthOf: (key) => {
        const width = sizes.widthOf(key);
        widths.set(key, width);
        return width;
      },
      once: (_, work) => work()
    },
    start: () => {
      heights = new Map;
      widths = new Map;
    },
    reads: () => ({ heights, widths })
  };
}
function hasSameSizes(reads, sizes) {
  let isSame = true;
  for (const [key, height] of reads.heights)
    if (sizes.get(key) !== height)
      isSame = false;
  for (const [key, width] of reads.widths)
    if (sizes.widthOf(key) !== width)
      isSame = false;
  return isSame;
}
var isSameForm = (a, b) => a === b || blockText(a) === blockText(b);
function withSpaceOf(row, isPageForming, now) {
  const { restSpace, block } = row.tracked;
  const isSpaceKept = restSpace !== null && !isPageForming;
  if (isSpaceKept)
    return row;
  const space = aimSpace(null, row.reads.heights.get(restId(block.id)) ?? 0, now);
  const spaceNext = isPageForming ? null : space;
  const tracked = restSpace === spaceNext ? row.tracked : { ...row.tracked, restSpace: spaceNext };
  return { ...row, tracked, motion: { ...row.motion, restFadesAt: spaceFadesAt(space) } };
}
function stillResting(blocks, was, moved, sizes, isPageForming, now) {
  const resting = new Map;
  for (const b of blocks) {
    const row = was.resting.get(b.id);
    const isAsKept = row !== undefined && was.rows.get(b.id) === row.tracked;
    if (!isAsKept || moved.has(b.id))
      continue;
    if (isSameForm(b, row.tracked.block) && hasSameSizes(row.reads, sizes))
      resting.set(b.id, withSpaceOf(row, isPageForming, now));
  }
  return resting;
}
function isSameTrack(a, b) {
  for (const key in a)
    if (key !== "block" && a[key] !== b[key])
      return false;
  return true;
}
function restingRow(last, tracked, motion, reads, now) {
  const isSettled = last !== undefined && tracked.reshapedFrom === null && isSameTrack(tracked, last) && trackedTimes(tracked).every((at) => at <= now);
  return isSettled && isSameForm(last.block, tracked.block) ? { reads, tracked, motion } : null;
}

// src/motion.ts
var NO_IDS = new Set;
var ROWS_PER_PART = 20;
var targetOf = (b) => b.kind !== "row" ? "closed" : b.settled ? "settled" : isOpenRow(b) ? "open" : "closed";
function* moveRows(blocks, last, now, isFirst, isInput = false, sizes = NO_SIZES, fetched = NO_IDS, isPageForming = false, isAnswer = false) {
  const noted = notedSizes(sizes);
  const heightOf = (key) => noted.sizes.get(key);
  const isInputTo = (id) => isInput && !fetched.has(id);
  const was = isFirst ? NO_TRACKS : last;
  const wasDrawn = new Set(was.order);
  const moved = movedOf(blocks, was);
  const copies = new Map([...moved].map((id) => [id, copyIdOf(id, now)]));
  const isDrawn = new Set(blocks.map((b) => b.id));
  const stillAtRest = stillResting(blocks, was, moved, sizes, isPageForming, now);
  const stepping = blocks.filter((b) => !stillAtRest.has(b.id));
  yield;
  const isFieldBack = (id) => !wasDrawn.has(id) || was.rows.get(id)?.track.state === "leaving";
  const isFieldPressed = !isFirst && isInput && stepping.some((b) => b.kind === "field" && isFieldBack(b.id));
  const startsLeave = was.order.some((id) => {
    const isLeft = copies.has(id) || !isDrawn.has(id);
    const old = was.rows.get(id);
    return isLeft && old !== undefined && old.track.state !== "leaving" && old.glide?.box !== "shut" && !isShownAtOnce(old.glide, now, heightOf(id));
  });
  const holdsUntil = leaveHoldUntil(was.rows, isDrawn, startsLeave, isFieldPressed, now);
  const isHolding = holdsUntil > now;
  const isPanelShown = (t, id) => panelShowsWhole(t, heightOf(panelId(id)) ?? 0, (heightOf(titleId(id)) ?? 0) + (heightOf(restId(id)) ?? 0), now);
  const panelFadeWaitMs = (t) => t.track.state === "open" ? NEXT_FRAME_MS : 0;
  const panelHolds = new Map(stepping.flatMap((b) => {
    const old = was.rows.get(b.id);
    const isClosing = b.kind === "row" && !moved.has(b.id) && targetOf(b) === "closed";
    if (!old || !isClosing || !isPanelShown(old, b.id))
      return [];
    return [[b.id, now + panelFadeWaitMs(old) + closeFadeMs(old, heightOf(panelId(b.id)) ?? 0, now)]];
  }));
  const swaps = new Map;
  for (const [i, b] of stepping.entries()) {
    if (i % ROWS_PER_PART === 0)
      yield;
    const old = moved.has(b.id) ? undefined : was.rows.get(b.id);
    const closingFrom = old?.track.state === "closing" && old.panelHeldUntil > now ? old.opened : null;
    const shown = closingFrom ? 0 : old ? panelShownOf(old, heightOf(panelId(b.id)) ?? 0, now) : 1;
    const isUnderAtRest = underMotion(old?.under ?? null, now)?.opacity === null;
    const from = closingFrom ?? old?.block;
    swaps.set(b.id, stepSwap(old?.swap ?? null, from, b, now, shown, isUnderAtRest, isInputTo(b.id)));
  }
  const closeHoldsUntil = Math.max(0, ...[...swaps.values()].map(swapWaitsUntil), ...stepping.map((b) => {
    const old = was.rows.get(b.id);
    const isStillClosing = old !== undefined && targetOf(b) === "closed";
    return panelHolds.get(b.id) ?? (isStillClosing ? old.panelHeldUntil : 0);
  }));
  const opensAfterClose = closeHoldsUntil - NEXT_FRAME_MS;
  const opensRow = stepping.some((b) => {
    const old = was.rows.get(b.id);
    return old !== undefined && targetOf(b) === "open" && targetOf(old.block) !== "open";
  });
  const waiting = new Map;
  const reshapesTo = new Map;
  const blockSwaps = new Map;
  const rows = new Map;
  const motion = new Map;
  const resting = new Map;
  const isGliding = [...was.rows.values()].some((t) => t.glide !== null && now < t.glide.endsAt);
  const carriesReshape = new Set;
  const stepCtx = {
    now,
    isFirst,
    isInput,
    isPageForming,
    isAnswer,
    isFieldPressed,
    isHolding,
    isGliding,
    holdsUntil,
    closeHoldsUntil,
    opensRow,
    was,
    sizes: noted.sizes,
    isInputTo,
    isPanelShown,
    panelHolds,
    swaps,
    blockSwaps,
    reshapesTo
  };
  const add = (block, track, last, springId = null) => {
    const res = stepTrackedBlock(stepCtx, block, track, last, springId);
    if (res.carriesReshape)
      carriesReshape.add(block.id);
    rows.set(block.id, res.tracked);
    motion.set(block.id, res.rowMotion);
    return res;
  };
  for (const [i, b] of blocks.entries()) {
    if (i % ROWS_PER_PART === 0)
      yield;
    noted.start();
    const rest = stillAtRest.get(b.id);
    if (rest) {
      rows.set(b.id, rest.tracked);
      motion.set(b.id, rest.motion);
      resting.set(b.id, rest);
      continue;
    }
    const isMoved = moved.has(b.id);
    const old = isMoved ? undefined : was.rows.get(b.id);
    const isBoxAtRest = old !== undefined && (old.glide === null || now >= old.glide.endsAt);
    const blockSwap = isFirst ? null : stepBlockSwap(old?.blockSwap ?? null, old?.block, b, now, isSwapStartable(old, now, isInputTo(b.id)), isInputTo(b.id), heightOf(b.id));
    if (blockSwap)
      blockSwaps.set(b.id, blockSwap);
    const waitsForBox = !isFirst && !isBoxAtRest && waitsForBoxRest(blockSwap, old?.block, b, old?.glide?.isShown === true, isInputTo(b.id));
    const given = waitsForBox && old ? reshapedAs(old.block, b) : swapDrawn(blockSwap, b);
    const opens = old !== undefined && targetOf(b) === "open" && targetOf(old.block) !== "open";
    const waitsForLeave = opens && !isInputTo(b.id) && isHolding;
    const isClosedSettleUndone = old?.track.state === "settling" && old.swap !== null && !isOpenRow(old.swap.from) && b.kind === "row" && !b.settled && isInputTo(b.id);
    const isTurningBack = old?.track.state === "closing" && old.swap?.inAt !== null || isTurnedBackOpen(swaps.get(b.id) ?? null) || isClosedSettleUndone;
    const isPressShown = isInputTo(b.id) && bringsStatusUnder(old?.block, b);
    const waitsForClose = opens && old.block.kind === "row" && opensAfterClose > now && !isTurningBack && !isPressShown;
    const waitsToReshape = old !== undefined && holdsShape(old.block, b, isHolding);
    const drawn = waitsForLeave || waitsToReshape ? old.block : waitsForClose ? { ...old.block, isSelected: true, isCollapsed: true } : given;
    if (waitsForLeave || waitsToReshape || waitsForClose || given !== b)
      waiting.set(b.id, drawn);
    if (waitsToReshape)
      reshapesTo.set(b.id, b);
    const stepped = stepRow(old?.track, targetOf(drawn), now, isMoved || !isFirst && !wasDrawn.has(b.id));
    const track = closeAfterTurnBack(stepped, old, now);
    if (!track)
      continue;
    const { tracked, rowMotion } = add(drawn, track, old, isMoved ? `${b.id}${MOVED_TO}${now}` : old?.springId ?? null);
    const nowResting = drawn === b ? restingRow(old, tracked, rowMotion, noted.reads(), now) : null;
    if (nowResting)
      resting.set(b.id, nowResting);
  }
  yield;
  noted.start();
  const lastDrawn = [];
  const leaving = new Set;
  for (const [i, id] of was.order.entries()) {
    if (i > 0 && i % ROWS_PER_PART === 0)
      yield;
    const old = was.rows.get(id);
    const copyId = copies.get(id);
    if (!old)
      continue;
    const block = copyId === undefined ? old.block : { ...old.block, id: copyId };
    lastDrawn.push(block);
    if (copyId === undefined && (isDrawn.has(id) || rows.has(id)))
      continue;
    const isGliding = old.glide !== null && now < old.glide.endsAt;
    const track = stepRow(old.track, "gone", now) ?? (isGliding ? old.track : null);
    if (!track)
      continue;
    add(block, track, old, old.springId ?? (copyId === undefined ? null : id));
    leaving.add(block.id);
  }
  yield;
  const listed = blocks.map((b) => waiting.get(b.id) ?? b);
  const shown = withLeaving(listed, lastDrawn, (b) => b.id, (b) => leaving.has(b.id));
  const isStarting = [...motion.values()].some((m) => m.isStart);
  if (isStarting)
    for (const id of carriesReshape) {
      const row = rows.get(id);
      const m = motion.get(id);
      if (row)
        rows.set(id, { ...row, reshapedFrom: null });
      if (m)
        motion.set(id, { ...m, reshapedFrom: null });
    }
  yield;
  const isUnchanged = (id) => stillAtRest.has(id) && stillAtRest.get(id)?.tracked === rows.get(id);
  const drawn = isStarting ? shown.map((b) => isUnchanged(b.id) ? b : heldForm(b, was, motion)) : shown;
  const steppingTimes = [...rows].flatMap(([id, t]) => stillAtRest.has(id) ? [] : trackedTimes(t));
  const ends = [...steppingTimes, holdsUntil, closeHoldsUntil, opensAfterClose].filter((at) => at > now);
  return {
    blocks: drawn,
    tracks: { rows, order: shown.map((b) => b.id), drawnAt: now, resting },
    motion,
    nextAt: ends.length ? Math.min(...ends) : null
  };
}

// src/paint-events.ts
var pageEvents = (host, drawnOn, place, takeKeys, by) => ({
  takeKeys: (on) => by(on, takeKeys),
  press: (b, on, isAll) => by(on, (c) => host.pressButton(drawnOn, b, { isKey: false, isAll: isAll === true }, c)),
  collapse: (id, isCollapsed, on, isAll) => by(on, (c) => {
    const from = listOf(drawnOn, id);
    if (from)
      from.list.toggleCollapse(id, c);
    else
      clickOwnTitle(drawnOn, { id, isCollapsed, isAll: isAll === true }, c);
  }),
  select: (id, on) => by(on, (c) => {
    const from = listOf(drawnOn, id);
    if (from)
      from.list.selectRow(id, c);
    else
      clickOwnTitle(drawnOn, { id, isCollapsed: false, isAll: false }, c);
  }),
  pick: (tab, on) => by(on, (c) => host.movePage(place, (to) => to.pick(tab, c), c)),
  open: (key, on, line, tab) => by(on, (c) => host.movePage(place, (to) => to.open(key, c, line, tab), c)),
  redraw: (on) => by(on, (c) => c.notify())
});

// src/page-tabs.ts
var ownTabCells = (view, under, ui) => tabCells(view && withUnshownReplies(view, ui.pressesOut), under, ui.tab);

// src/paint-bar.ts
import { div as div16 } from "gpui-kit";
import { h_flex as h_flex6 } from "gpui-base";

// src/paint-chevron.ts
import { PathBuilder as PathBuilder2, div as div15 } from "gpui-kit";
import { h_flex as h_flex5 } from "gpui-base";
var SIZE_PX = 12;
var STROKE_PX = 1;
var GRID = 24;
var CORNERS = {
  folded: [
    [9, 18],
    [15, 12],
    [9, 6]
  ],
  open: [
    [6, 9],
    [12, 15],
    [18, 9]
  ]
};
var pathOf3 = (isOpen) => {
  const [first, ...rest] = CORNERS[isOpen ? "open" : "folded"].map(([x, y]) => [`${x / GRID * 100}%`, `${y / GRID * 100}%`]);
  const path = PathBuilder2.stroke(STROKE_PX).move_to(first[0], first[1]);
  return rest.reduce((p, [x, y]) => p.line_to(x, y), path).build();
};
var FOLDED_PATH = pathOf3(false);
var OPEN_PATH = pathOf3(true);
function chevronEl(isOpen, t, isLive, color) {
  const path = isOpen ? OPEN_PATH : FOLDED_PATH;
  const shape = (c) => window.paint_path(path, c).absolute().top(0).left(0).size(`${SIZE_PX}px`);
  return div15().relative().flex_none().w(SIZE_PX).h(SIZE_PX).child(shape(color)).when(isLive, (e) => e.child(div15().absolute().top(0).left(0).w(SIZE_PX).h(SIZE_PX).opacity(0).hover((x) => x.opacity(1)).child(shape(t.foreground))));
}
function foldChevronEl(t, fold) {
  const color = fold.level === "faint" ? faintOf(t) : t.muted;
  return h_flex5().flex_none().items_center().h(LINE_HEIGHT).ml(SMALL_GAP).text_color(color).child((fold.chevronFade ?? ((el) => el))(chevronEl(fold.isOpen, t, fold.isLive, color))).children(fold.count === undefined ? [] : [
    fold.count.fade(div15().id(fold.count.id).ml(SMALL_GAP).child(`${fold.count.value}`).when(fold.isLive, (c) => c.hover((x) => x.text_color(t.foreground))))
  ]);
}
var PAGE_ARROW_W = SPACE_UNIT;
var PAGE_ARROW_H = 3 * SPACE_UNIT;
var PAGE_ARROW_PATH = PathBuilder2.stroke(1).move_to("12.5%", "25%").line_to("87.5%", "50%").line_to("12.5%", "75%").build();
var pageArrowEl = (color) => h_flex5().flex_none().w(PAGE_ARROW_W).h(LINE_HEIGHT).items_center().child(window.paint_path(PAGE_ARROW_PATH, color).w(PAGE_ARROW_W).h(PAGE_ARROW_H));
var TERMINAL_ARROW = 2 * SPACE_UNIT;
var TERMINAL_ARROW_PATH = PathBuilder2.stroke(STROKE_PX).move_to("12.5%", "87.5%").line_to("87.5%", "12.5%").move_to("25%", "12.5%").line_to("87.5%", "12.5%").line_to("87.5%", "75%").build();
var terminalArrowEl = (color) => window.paint_path(TERMINAL_ARROW_PATH, color).flex_none().w(TERMINAL_ARROW).h(TERMINAL_ARROW);

// src/paint-bar.ts
var BACK_MAX_W = 130;
var helpIconEl = (t, isSelected) => h_flex6().w(HELP_ICON).h(HELP_ICON).flex_none().items_center().justify_center().rounded(HELP_ICON / 2).border_1().border_color(isSelected ? t.foreground : t.muted).when(!isSelected, (e) => e.hover((s) => s.border_color(t.foreground))).text_size(HELP_ICON_TEXT).font_semibold().child(HELP_COPY.icon);
var barButtonEl = (id, onClick, { t }) => h_flex6().id(id).h(BUTTON_H).px(FILL_PAD_X_PT).ml(-FILL_PAD_X_PT).items_center().rounded(FILL_RADIUS).hover((s) => s.bg(t.hover)).active((s) => s.bg(pressedFillOf(t))).on_click((_e, cx) => onClick(cx));
function backEl(back, onBack, p) {
  const isBare = p.isNarrow && back.label !== BACK_TO_ALL;
  return barButtonEl("back", onBack, p).flex_none().mr(EDGE).text_color(p.t.muted).accessibility_label(`Back to ${back.label}`).child(div16().flex_none().max_w(BACK_MAX_W).truncate().child(isBare ? "‹" : `‹ ${back.label}`));
}
var nameEl = (name) => div16().id("page-title").min_w(0).truncate().font_semibold().child(name);
var goThereEl = (name, onGo, p) => barButtonEl("go-there", onGo, p).relative().min_w(0).gap(SMALL_GAP).accessibility_label(`${name}, go to its terminal`).child(nameEl(name)).child(terminalArrowEl(p.t.muted)).child(h_flex6().id("go-there bright").absolute().top(0).bottom(0).left(0).right(0).pr(FILL_PAD_X_PT).items_center().justify_end().opacity(0).hover((s) => s.opacity(1)).child(terminalArrowEl(p.t.foreground)));
function barEl(parts, p) {
  const { bar, isHelpShown, onBack, onHelp, onGo } = parts;
  const { t } = p;
  return h_flex6().id("page-bar").flex_none().px(EDGE).py(CONTROL_GAP).items_center().children(bar.back ? [backEl(bar.back, onBack, p)] : []).child(h_flex6().flex_1().min_w(0).items_center().when(onGo !== null, (e) => e.mr(CONTROL_GAP)).child(onGo ? goThereEl(bar.title, onGo, p) : nameEl(bar.title))).child(h_flex6().id("help").flex_none().h(BUTTON_H).px(FILL_PAD_X_PT).mr(-FILL_PAD_X_PT).items_center().rounded(FILL_RADIUS).accessibility_label(HELP_COPY.name).when(isHelpShown, (e) => e.text_color(t.foreground)).when(!isHelpShown, (e) => e.text_color(t.muted).hover((s) => s.text_color(t.foreground)).active((s) => s.text_color(t.foreground).bg(pressedFillOf(t)))).on_click((_e, cx) => onHelp(cx)).child(helpIconEl(t, isHelpShown)));
}

// src/paint-screen.ts
import { div as div17 } from "gpui-kit";
import { Textarea as Textarea2, v_flex as v_flex8 } from "gpui-base";
function rootScreenEl(t, onWidth) {
  return v_flex8().id("inbox").size_full().min_h(0).relative().overflow_hidden().bg(t.background).text_color(t.foreground).text_size(TEXT).line_height(LINE).on_size_change(onWidth);
}
var topEls = ({ bar, tabs, banners, note }, p) => [
  bar,
  ...tabs.length > 0 ? [fitEl("tabs", p, tabsEl(tabs, p))] : [],
  fitEl("chrome", p, v_flex8().children(banners.map((b) => bannerEl(b, p).mt(EDGE))).when(note !== null, (e) => e.child(sessionNoteEl(note ?? "", p))))
];
var paneEl = ({ root, focus, own, onKey }, pages) => root.when(focus !== null, (e) => focus ? e.track_focus(focus) : e).on_key_down((event, cx) => onKey(event, own(cx))).children(pages);
var heldFieldEl = (field) => div17().absolute().top(0).left(0).w_full().h(0).overflow_hidden().opacity(0).child(Textarea2.new(field).w_full());
var messagePageEls = ({ top, paint, message }) => [
  ...topEls(top, paint),
  ...message
];
function listPageEls(args) {
  const { top, paint, listPlace, heldField } = args;
  const list = listEl({
    p: paint,
    scroll: args.scroll,
    place: listPlace,
    rows: args.rows,
    isLeaving: args.isLeaving,
    own: args.own,
    scrolling: args.scrolling,
    onHeight: args.onListHeight,
    onUse: args.onListUse,
    onClick: args.onListClick
  });
  return [...topEls(top, paint), list, ...heldField === null ? [] : [heldFieldEl(heldField)]];
}

// src/paint-slide.ts
import { div as div18 } from "gpui-kit";
import { v_flex as v_flex9 } from "gpui-base";
var EDGE_LINE = 1;
function nextPageMemory(host, pages, isShort, now) {
  const last = host.drawn;
  const { place } = pages;
  const canSlide = !host.sight.isOut && !host.reducedMotion.isOn && Number.isFinite(host.paneWidth) && !isShort;
  const move = { to: place, turn: canSlide ? pages.turn : null, view: host.steps.onScreen?.leaving ?? null };
  const shown = host.sight.isOut ? atRest(last.slide) : pagesAt(last.slide, now);
  const slide = place === topOf(last.slide).place ? shown : movedTo(last.slide, move, now);
  const turnedBack = last.slide.find((page) => page.view !== null && page.box === topOf(slide).box)?.view;
  const { heights, listHeight, fades, boxes, insets } = turnedBack?.memory ?? last;
  return { ...nextMemory({ ...last, heights, listHeight, fades, boxes, insets }), slide };
}
var stop = (_event, cx) => cx.stop_propagation();
var coverEl = () => div18().id("leaving cover").absolute().inset_0().on_mouse_down("left", stop).on_mouse_up("left", stop).on_scroll_wheel(stop);
var edgeEl = (t) => div18().absolute().top(0).bottom(0).left(-EDGE_LINE).w(EDGE_LINE).bg(t.border);
var slidingEl = (page, width, isSliding, isOver, t) => v_flex9().id(`page ${page.box}`).absolute().top(0).left(leftOf(page, width)).size_full().when(isSliding, (e) => e.bg(t.background).transition("left", { duration: SLIDE_MS, easing: "ease-out" })).when(isOver, (e) => e.child(edgeEl(t)));
function slidingPage(parts) {
  const { memory, els, pane, width, t } = parts;
  const { box } = topOf(memory.slide);
  const rows = parts.rows.map((row) => ({ ...row, key: `page ${box} ${row.key}` }));
  const leaving = memory.slide.flatMap(({ view }) => view ?? []);
  const rowsOf = (views, page) => {
    const before = leaving.slice(0, leaving.indexOf(page)).reduce((count, other) => count + other.rows.length, rows.length);
    return views.slice(before, before + page.rows.length);
  };
  return {
    memory,
    rows: [...rows, ...leaving.flatMap((page) => page.rows)],
    leaving: { rows: rows.map(({ key, draw }) => ({ key, draw })), els: (views) => els(views, true), memory },
    screen: (views) => {
      const pages = pagesAt(memory.slide, Date.now());
      const isSliding = pages.length > 1;
      return pane(pages.map((page, at) => {
        const el = slidingEl(page, width(), isSliding, at > 0, t);
        const { view } = page;
        if (view === null)
          return el.children(els(views.slice(0, rows.length), false));
        return el.children(view.els(rowsOf(views, view))).child(coverEl());
      }));
    },
    rest: () => void (memory.slide = atRest(memory.slide))
  };
}
function setOffSlide(memory, cx) {
  const isStart = memory.slide.some((page) => page.startedAt === null);
  if (!isStart)
    return;
  memory.slide = setOffAt(memory.slide, Date.now());
  cx.timer.after(NEXT_FRAME_MS, (own) => own.notify());
}
var isSameBox = (a, b) => topOf(a.slide).box === topOf(b.slide).box;
function takeListHeight(host, memory, height, cx) {
  const isOnTop = isSameBox(host.drawn, memory);
  const shown = isOnTop ? host.drawn : memory;
  const waiting = host.steps.page?.memory;
  if (shown.listHeight === height)
    return;
  shown.listHeight = height;
  if (waiting && isSameBox(waiting, memory))
    waiting.listHeight = height;
  if (isOnTop)
    cx.notify();
}

// src/paint-blocks.ts
import { div as div39 } from "gpui-kit";
import { h_flex as h_flex22, v_flex as v_flex17 } from "gpui-base";

// src/paint-empty.ts
import { div as div20 } from "gpui-kit";
import { h_flex as h_flex8, v_flex as v_flex11 } from "gpui-base";

// src/paint-title-tint.ts
function newRowTint(r, p) {
  const share = steppedTitleTint(newRowIn(p.newRows, r.id, p.tab), p.now);
  return share > 0 ? { tone: p.t.ansi4, share } : null;
}
function settledMarkTint({ id, settled }, p) {
  if (!settled?.markTint)
    return null;
  const share = steppedTitleTint(closedMarkClock(p.closedSeen, id, settled.at, p.now), p.now);
  return share > 0 ? { tone: colorOf(p.t, settled.markTint), share } : null;
}
function titleColorOf(r, p) {
  const own = r.isDim ? p.t.muted : p.t.foreground;
  const tint = newRowTint(r, p);
  return tint ? mixInto(tint.tone, own, tint.share) : own;
}
function resultTintOf(id, f, p) {
  const share = steppedTitleTint(resultClock(p.closedSeen, id, shownResultOf(f), p.now), p.now);
  return share > 0 ? mixInto(colorOf(p.t, "done"), p.t.muted, share) : null;
}
function markTintOf(r, p) {
  const tint = r.settled ? settledMarkTint(r, p) : newRowTint(r, p);
  const isResultMark = r.mark?.text === SUBJECT_MARKS.done.mark;
  if (!tint)
    return isResultMark ? resultTintOf(r.id, r.feedback, p) : null;
  const own = r.mark === null || r.mark.tone === null ? p.t.muted : colorOf(p.t, r.mark.tone);
  return mixInto(tint.tone, own, tint.share);
}

// src/paint-next-line.ts
import { div as div19 } from "gpui-kit";
import { h_flex as h_flex7, v_flex as v_flex10 } from "gpui-base";

// src/paint-session-link.ts
var sessionLinkEl = (el, { key, line, tab }, p, isInert) => el.rounded(FILL_RADIUS).when(p.leftKey === key, (e) => e.bg(p.t.raised).text_color(p.t.foreground)).when(!isInert, (e) => e.when(p.leftKey !== key, (x) => x.hover((s) => s.bg(p.t.hover))).active((s) => s.bg(pressedFillOf(p.t))).on_click((e, cx) => e.click_count > 1 ? undefined : p.open(key, cx, line, tab)));

// src/paint-next-line.ts
function lineEl3(id, to, next, p, isInert) {
  const { t } = p;
  const waits = to.at === null ? to.what : `${to.what}${DOT}${shortAgo(p.now - to.at)}`;
  const link = h_flex7().id(`${id} ${to.sessionKey}`).min_w(0).flex_wrap().justify_center().gap_x(INSET).px(TEXT_PILL_PAD_X).py(LINK_PAD).accessibility_label(`Open ${to.name}: ${waits}`).child(div19().min_w(0).max_w_full().truncate().child(to.name)).child(h_flex7().flex_none().gap(SMALL_GAP).text_color(t.muted).child(waits).child(pageArrowEl(t.muted))).when(!isInert, (e) => e.on_hover((isOver, cx) => {
    next.over(isOver);
    if (!isOver)
      p.redraw(cx);
  }).on_mouse_move(() => next.over(true)));
  return sessionLinkEl(link, { key: to.sessionKey, tab: next.tab }, p, isInert);
}
function nextLineEl(id, next, p, isInert) {
  const { line, opacity, fadeMs, startsAt } = next.motion;
  const key = nextLineId(id);
  const height = p.heights.get(key);
  const isGoing = opacity === 0;
  return v_flex10().id(key).w(0).min_w_full().items_center().pt(SECTION_GAP).on_size_change(p.sizeReport(key)).child(div19().text_center().whitespace_normal().text_color(p.t.muted).child(NEXT_SESSION_HEADING[next.tab])).child(h_flex7().w_full().justify_center().child(lineEl3(key, line, next, p, isInert || isGoing))).when(opacity !== null, (e) => fadeEl(e, key, opacity ?? 1, { duration: fadeMs, startsAt: startsAt ?? boxOpensAt(p, key, height, enterDelayMs(height ?? 0)) }, p));
}

// src/paint-empty.ts
function emptyEl(b, p, isInert) {
  return v_flex11().items_center().justify_center().when(p.listRoom !== null, (e) => e.min_h(p.listRoom ?? 0)).p(END_SPACE).child(fitEl(contentKey(b), p, emptyContentEl(b, p, isInert)));
}
var contentKey = (b) => `${b.id} content`;
function controlsEl(b, p, isInert, hasFeedback) {
  const key = `${b.id} field`;
  const field = b.under?.field ?? null;
  const buttons = b.under?.buttons ?? [];
  const height = p.heights.get(key) ?? 0;
  const opening = {
    isOpen: height > 0 || p.isAtOnce(contentKey(b)),
    startsAt: boxOpensAt(p, key, height, enterDelayMs(height))
  };
  const fieldBox = field ? div20().w_full().pt(CONTROL_GAP).child(fieldEl(field, p, 0, isInert, hasFeedback ? controlsOpening(`controls ${b.id}`, opening, p, isInert) : opening, b.id)) : div20();
  return v_flex11().w_full().items_center().child(sizeEl(key, p, fieldBox).w_full()).when(buttons.length > 0, (e) => e.child(h_flex8().flex_wrap().justify_center().gap(CONTROL_GAP).pt(CONTROL_GAP).children(buttons.map((x) => buttonEl(x, p, isInert)))));
}
function titleWithMarkEl(title, isRunning, p) {
  const mark = { text: isRunning ? RUNNING_MARK : "", tone: null, isRunning };
  return h_flex8().w_full().child(div20().flex_1().min_w(0)).child(div20().min_w(0).text_center().whitespace_normal().text_color(p.t.foreground).font_semibold().child(title)).child(div20().flex_1().min_w(CONTROL_GAP + MARK_W).child(div20().pl(CONTROL_GAP).child(markEl(mark, p.t))));
}
function emptyContentEl(b, p, isInert) {
  const { t } = p;
  const { empty, under } = b;
  const feedback = feedbackEls(b, p);
  const centred = (text, color = t.foreground) => div20().text_center().whitespace_normal().text_color(color).child(text);
  return v_flex11().items_center().max_w(EMPTY_STATE_MAX_WIDTH_PT).gap(INSIDE_GAP).child(b.titleMark ? titleWithMarkEl(empty.title, b.titleMark.isRunning, p) : centred(empty.title).font_semibold()).when(empty.hint !== null, (e) => e.child(centred(empty.hint ?? "", t.muted))).when(under?.text != null, (e) => e.child(centred(under?.text ?? "").pt(CONTROL_GAP))).when((under?.buttons.length ?? 0) > 0 || under?.field != null, (e) => e.child(feedback.length ? fitEl(`controls ${b.id}`, p, controlsEl(b, p, isInert, true)) : controlsEl(b, p, isInert, false))).children(feedback).children(p.next ? [nextLineEl(b.id, p.next, p, isInert)] : []);
}
function feedbackEls(b, p) {
  const feedback = b.under?.feedback ?? null;
  const m = p.motion.get(b.id);
  const atRest = feedback && { line: feedback, opacity: null, fadeMs: 0, startsAt: p.now };
  const u = m && !p.isAtOnce(contentKey(b)) ? m.under : atRest;
  if (!u)
    return [];
  const key = underId(b.id);
  const height = p.heights.get(key);
  const startsAt = u.startsAt ?? boxOpensAt(p, key, height, enterDelayMs(height ?? 0));
  return [
    div20().id(key).text_center().whitespace_normal().text_color(resultTintOf(b.under?.id ?? b.id, u.line, p) ?? colorOf(p.t, u.line.tone)).pt(CONTROL_GAP).on_size_change(p.sizeReport(key)).child(u.line.text).when(u.opacity !== null, (e) => fadeEl(e, key, u.opacity ?? 1, { duration: u.fadeMs, startsAt }, p))
  ];
}

// src/paint-card.ts
import { div as div27 } from "gpui-kit";
import { h_flex as h_flex12, v_flex as v_flex14 } from "gpui-base";

// src/paint-press-layers.ts
import { div as div21 } from "gpui-kit";
function pressLayers({ b, label, press, isSelected }, bright, p, isInert) {
  const { t } = p;
  const fill = fillOf(b, p);
  const layer = () => div21().absolute().top(fill.top).bottom(0).left(fill.left).right(fill.right);
  const under = layer().id(scopedId(`press ${b.id}`, p)).rounded(fill.radius).when(!isInert, (e) => e.accessibility_label(label).when(!isSelected, (h) => h.hover((s) => s.bg(hoverOf(p)))).active((s) => s.bg(isSelected ? pressedOverOf(t, t.selected) : pressedFillOf(t))).on_click((e, cx) => {
    const isSecondClick = e.click_count > 1;
    if (!isSecondClick)
      press(cx, e.modifiers.alt);
  }));
  const over = layer().id(scopedId(`bright ${b.id}`, p)).opacity(isSelected ? 1 : 0).when(!isInert, (e) => e.hover((s) => s.opacity(1))).children(bright.map((e) => e.absolute().top(firstLineAt(b) - fill.top)));
  return { under, over };
}

// src/paint-status-line.ts
import { div as div26 } from "gpui-kit";
import { h_flex as h_flex11, v_flex as v_flex13 } from "gpui-base";

// src/paint-notes.ts
import { div as div23 } from "gpui-kit";
import { h_flex as h_flex9 } from "gpui-base";

// src/paint-goal-bar.ts
import { div as div22 } from "gpui-kit";
var SEGMENT_H = SMALL_GAP;
var SEGMENT_GAP = SMALL_GAP;
var startOf = (n, bar, room) => Math.round(n * (room + SEGMENT_GAP) / bar.slots);
var restColorOf = (s, t) => s?.tone && s.state !== "done" ? colorOf(t, s.tone) : faintOf(t);
function slotEl(s, n, bar, room, p) {
  const { t } = p;
  const left = startOf(n, bar, room);
  const width = Math.max(SEGMENT_H, startOf(n + 1, bar, room) - left - SEGMENT_GAP);
  const isDone = s?.state === "done";
  const fading = (part, isShown, el) => {
    const name = `goal segment ${n} ${part}`;
    return fadeEl(el.id(scopedId(name, p)), name, isShown ? 1 : 0, { duration: LEAVE_FADE_MS }, p);
  };
  const layer = () => div22().absolute().top(0).left(0).w(width).h(SEGMENT_H).rounded(SEGMENT_H / 2);
  const toCome = div22().absolute().top((SEGMENT_H - 1) / 2).left(0).w(width).h(1).bg(restColorOf(s, t));
  const fill = div22().id(scopedId(`goal segment ${n} fill ${p.rowTextRoom}`, p)).absolute().top(0).left(0).h(SEGMENT_H).overflow_hidden().w(isDone ? width : 0).spring("width", HEIGHT_SPRING).child(layer().bg(t.foreground)).child(fading("green", s?.tone === "success", layer().bg(colorOf(t, "success"))));
  return div22().id(scopedId(`goal segment ${n} ${p.rowTextRoom}`, p)).absolute().top((LINE_HEIGHT - SEGMENT_H) / 2).left(left).spring("left", HEIGHT_SPRING).h(SEGMENT_H).overflow_hidden().w(s ? width : 0).spring("width", HEIGHT_SPRING).child(fading("to come", s?.state === "to-come", toCome)).child(fading("under way", s !== undefined && s.state !== "to-come", layer().bg(restColorOf(s, t)))).child(fill);
}
function goalBarEl(bar, isAtEdge, p) {
  const room = isAtEdge ? p.rowTextRoom + TEXT_X - EDGE : p.rowTextRoom;
  return div22().relative().flex_1().h(LINE_HEIGHT).accessibility_label(bar.label).children(Array.from({ length: bar.slots }, (_, n) => slotEl(bar.segments[n], n, bar, room, p)));
}

// src/paint-notes.ts
var ruleLine = (t) => div23().flex_1().border_t(1).border_color(t.border);
function ruleEl(b, p) {
  const { t } = p;
  if (b.text === null)
    return h_flex9().pl(p.edge).pr(p.edge).child(ruleLine(t));
  return h_flex9().pl(p.edge).pr(p.edge).gap(CONTROL_GAP).items_center().child(div23().flex_none().text_color(b.isTitle ? t.foreground : t.muted).when(b.isTitle, (e) => e.font_semibold()).child(b.text)).child(ruleLine(t));
}
var lineInsetOf = (isAtEdge) => isAtEdge ? 0 : TEXT_X - EDGE;
function noteEl(b, p, buttons = []) {
  const { t } = p;
  const line = nestedEl(h_flex9(), `indent ${b.id}`, b.depth, p, lineInsetOf(b.isAtEdge)).pl(p.edge);
  if (b.bar)
    return line.child(goalBarEl(b.bar, b.isAtEdge, p));
  const text = div23().min_w(0).when(b.isStrong, (e) => e.font_semibold()).text_color(b.isStrong ? t.foreground : b.level === "faint" ? faintOf(t) : colorOf(t, b.tone)).child(b.text);
  return line.flex_wrap().gap_x(CONTROL_GAP).items_baseline().whitespace_normal().when(b.isStrong, (e) => e.text_size(HEAD_TEXT).line_height(HEAD_LINE)).child(text).when(buttons.length > 0, (e) => e.child(h_flex9().flex_none().items_center().gap(CONTROL_GAP).children(buttons)));
}

// src/paint-help-line.ts
import { div as div25 } from "gpui-kit";
import { h_flex as h_flex10, v_flex as v_flex12 } from "gpui-base";

// src/paint-width-copy.ts
import { div as div24 } from "gpui-kit";
var widthCopyEl = (id, key, text, p) => div24().id(id).absolute().top(0).left(0).opacity(0).h(0).whitespace_nowrap().on_size_change(p.sizeReport(key, true)).child(text);

// src/paint-help-line.ts
function wordsFitOf(column, p) {
  const words = column.map((id) => p.heights.widthOf(helpWordKey(id)));
  const isMeasured = words.every((w) => w !== undefined);
  const widestWord = Math.max(0, ...words.map((w) => w ?? 0));
  if (!isMeasured)
    return "measuring";
  return widestWord > p.rowTextRoom - HELP_COLUMN + 0.5 ? "under" : "beside";
}
function helpLineEl(s, does, p) {
  const { t } = p;
  const fit = wordsFitOf(s.helpColumn ?? [s.id], p);
  const isUnder = fit === "under";
  const isMeasuring = fit === "measuring";
  const words = div25().when(!isUnder, (e) => e.flex_1()).min_w(0).whitespace_normal().text_color(t.muted).when(isMeasuring, (e) => e.opacity(0)).child(does);
  return (isUnder ? v_flex12() : h_flex10().items_start()).relative().pl(EDGE + HELP_INDENT).pr(EDGE).pb(LIST_GAP).child(h_flex10().flex_none().when(!isUnder, (e) => e.w(HELP_COLUMN)).when(isMeasuring, (e) => e.opacity(0)).child(s.mark ? markEl(s.mark, t) : div25().font_semibold().child(s.name))).child(words).child(widthCopyEl(`help word ${s.id}`, helpWordKey(s.id), does.split(/\s+/).join(`
`), p));
}

// src/paint-status-line.ts
var statusPartEl = (text) => div26().min_w(0).max_w_full().whitespace_normal().child(text);
var lastWordEl = (word, after) => h_flex11().flex_wrap().items_start().min_w(0).max_w_full().child(word).children(after);
var fillReachEl = (el, pad) => el.px(pad).mx(-pad);
var nameColorOf = (level, t) => level === "faint" ? faintOf(t) : level === "supporting" ? supportingOf(t) : t.muted;
var SHOWN_PART = { opacity: 1, duration: LEAVE_FADE_MS };
function partsOf3(prefix, id, mark, p) {
  const m = p.motion.get(id);
  const swap = m?.blockSwap ?? null;
  const inAt = swap?.inWaitMs == null ? null : (p.boxes.at(contentBoxId(id, m)) ?? p.now) + swap.inWaitMs;
  const from = swap?.from;
  const isMarkKept = from !== undefined && (from.kind === "status" || from.kind === "heading") && from.mark !== null && mark !== null;
  const partEl = (part, el) => {
    const name = `${prefix} ${part} ${id}`;
    const fade = swap?.parts?.includes(part) && !(part === "mark" && isMarkKept) ? swapPartFade(swap, inAt) : SHOWN_PART;
    return fadeEl(el.id(scopedId(name, p)), name, fade.opacity, fade, p);
  };
  return { partEl, areButtonsLeaving: swap?.isOut === true && swap.parts?.includes("buttons") === true };
}
var labelTextEl = (text, count, isCut) => h_flex11().min_w(0).max_w_full().items_start().child(div26().min_w(0).when(isCut, (e) => e.truncate()).when(!isCut, (e) => e.whitespace_normal()).child(text)).children(count === null ? [] : [div26().flex_none().pl(SMALL_GAP).child(`${count}`)]);
function labelEl2(b, p, isInert) {
  const { t } = p;
  const { partEl, areButtonsLeaving } = partsOf3("label", b.id, b.mark, p);
  const buttons = h_flex11().flex_none().flex_wrap().max_w_full().gap(CONTROL_GAP).items_center().children(lineEndButtonEls(b.buttons, p, isInert || areButtonsLeaving, fillPadOf(b, p)));
  if (b.opens !== undefined)
    return sessionLabelEl(b, b.opens, buttons, p, isInert);
  const isNameCut = p.isNarrow && b.isNameCut === true;
  const name = labelTextEl(b.text, b.count, isNameCut);
  return h_flex11().when(!isNameCut, (e) => e.flex_wrap()).pl(p.edge).pr(p.edge).gap(CONTROL_GAP).items_center().child(h_flex11().min_w(0).items_center().when(b.mark !== null, (e) => e.child(partEl("mark", markEl(b.mark, t)))).child(partEl("name", name.text_color(b.mark?.tone ? colorOf(t, b.mark.tone) : t.muted)))).child(ruleLine(t).min_w(isNameCut ? 0 : END_SPACE)).child(partEl("buttons", buttons));
}
function sessionLabelEl(b, opens, buttons, p, isInert) {
  const { t } = p;
  const fill = fillOf(b, p);
  const line = h_flex11().id(`open ${b.id}`).flex_1().min_w(0).px(p.edge - fill.left).py(LINK_PAD).gap(CONTROL_GAP).items_center().text_color(t.muted).accessibility_label(`Open ${b.text}`).child(labelTextEl(b.text, b.count, true)).child(ruleLine(t).min_w(0)).child(pageArrowEl(t.muted));
  return h_flex11().mx(fill.left).items_center().child(sessionLinkEl(line, { key: opens, line: b.id }, p, isInert).rounded(fill.radius)).when(b.buttons.length > 0, (e) => e.child(buttons.ml(CONTROL_GAP)));
}
function foldLeftEls(id, left, p) {
  if (left?.fold == null)
    return [];
  const fade = leaveFade(left, p.now);
  const fadeOf = (name) => (el) => fadeEl(el.id(name), name, fade.opacity, fade, p);
  const countId = `fold count ${id}`;
  const count = left.count === null ? {} : { count: { id: countId, value: left.count, fade: fadeOf(countId) } };
  return [
    foldChevronEl(p.t, {
      isOpen: left.fold.isOpen,
      isLive: false,
      level: left.fold.level,
      chevronFade: fadeOf(`fold chevron ${id}`),
      ...count
    })
  ];
}
function statusEl(s, p, isInert) {
  const { t } = p;
  if (s.does !== undefined)
    return helpLineEl(s, s.does, p);
  const { partEl, areButtonsLeaving } = partsOf3("status", s.id, s.mark, p);
  const words = nameWords(s.name).map((word) => word.replaceAll(" ", NO_BREAK_SPACE));
  const nameWordEl = (text) => statusPartEl(text).when(s.isBold, (e) => e.font_semibold()).when(s.nameLevel !== "plain", (e) => e.text_color(nameColorOf(s.nameLevel, t))).when(s.nameTone !== undefined, (e) => e.text_color(colorOf(t, s.nameTone ?? "needsYou")));
  const stall = s.stall ? [statusPartEl(s.stall.text).text_color(colorOf(t, s.stall.tone))] : [];
  const toggle = s.fold?.toggle;
  const left = p.motion.get(s.id)?.countLeft ?? null;
  const count = countFade(s.fold?.isFolded === true ? s.fold.count : null, left, p.now);
  const countId = `fold count ${s.id}`;
  const chevron = s.fold ? [
    foldChevronEl(t, {
      isOpen: !s.fold.isFolded,
      isLive: toggle !== undefined && !isInert,
      level: s.fold.level,
      ...count ? { count: { id: countId, value: count.count, fade: (el) => fadeEl(el, countId, count.opacity, count, p) } } : {}
    })
  ] : foldLeftEls(s.id, left, p);
  const nameEl = h_flex11().id(`fold ${s.id}`).items_start().rounded(FILL_RADIUS).when(toggle !== undefined && !isInert, (e) => e.active((s) => s.bg(pressedFillOf(t))).on_click((e, cx) => toggle && e.click_count <= 1 ? p.press(toggle, cx, e.modifiers.alt) : undefined)).child(partEl("mark", markEl(s.mark, t))).child(partEl("name", h_flex11().relative().flex_1().min_w(0).flex_wrap().children(words.slice(0, -1).map((word) => nameWordEl(`${word}${NO_BREAK_SPACE}`))).child(lastWordEl(nameWordEl(`${words.at(-1) ?? ""}${s.stall ? STALL_GAP : ""}`), [...stall, ...chevron]))));
  const textEls = [
    partEl("under", v_flex13().children(s.under.map((l) => lineEl(l.text, l.level === "faint" ? faintOf(t) : t.muted)))),
    partEl("was", v_flex13().children(s.was ? [lineEl(s.was, faintOf(t))] : []))
  ];
  const headEls = s.opens === undefined ? [fillReachEl(nameEl, fillPadOf(s, p)), ...textEls] : [
    sessionLinkEl(fillReachEl(v_flex13().id(scopedId(`open ${s.id}`, p)), fillPadOf(s, p)).child(nameEl.child(pageArrowEl(t.muted).ml(SMALL_GAP))).children(textEls), { key: s.opens, line: s.id }, p, isInert).rounded(fillOf(s, p).radius)
  ];
  return nestedEl(v_flex13(), `indent ${s.id}`, s.depth, p).pl(p.edge).children(headEls).when(s.buttons.length > 0, (e) => e.child(partEl("buttons", div26().child(slidEl(buttonsEl(s.buttons, p, 0, isInert || areButtonsLeaving), `status buttons at ${s.id}`, nestedButtonsX(p.step), p)))));
}

// src/paint-card.ts
var CARD_NAME_TEXT = 17;
var CARD_NAME_LINE = 24;
var pressLabelOf = (b) => `${SESSION_CARD_COPY.open}: ${[b.name, ...b.isOneLine ? [b.note, b.origin, b.sentence] : []].filter((text) => text !== null).join(", ")}`;
var noteEls = (b, t) => b.note === null ? [] : [div27().flex_none().ml(INSET).text_color(t.muted).child(b.note)];
var originEls = (b, t) => b.origin === null ? [] : [div27().min_w(0).truncate().ml(INSET).text_color(t.muted).child(b.origin)];
function insideNameEl(b, p) {
  const { t } = p;
  const { partEl } = partsOf3("card", b.id, null, p);
  const name = div27().min_w(0).flex_shrink_1().whitespace_normal().font_semibold().text_size(HEAD_TEXT).child(b.name);
  return h_flex12().items_start().child(partEl("name", name)).children(originEls(b, t).map((origin) => partEl("under", origin))).children(noteEls(b, t).map((note) => partEl("note", note))).child(div27().flex_1().min_w(INSET)).child(pageArrowEl(faintOf(t)));
}
var oneLineName = (b, color) => div27().min_w(0).truncate().font_semibold().text_color(color).child(b.name);
function oneLineEl(b, p) {
  const { t } = p;
  const { partEl } = partsOf3("card", b.id, null, p);
  const does = [b.origin, b.sentence].filter((text) => text !== null).join(SEP);
  const named = h_flex12().min_w(0).max_w_full().child(partEl("name", oneLineName(b, supportingOf(t)))).children(noteEls(b, t).map((note) => partEl("note", note)));
  const sentence = partEl("under", div27().flex_1().min_w(MIN_TEXT_COLUMN_PT).truncate().text_color(t.muted).child(does));
  return h_flex12().items_start().child(h_flex12().flex_1().min_w(0).h(LINE_HEIGHT).overflow_hidden().flex_wrap().items_start().gap_x(NAME_TO_SENTENCE_PT).child(named).child(sentence)).child(pageArrowEl(faintOf(t)).ml(INSET));
}
function cardNameEl(b, p, isInert) {
  const { t } = p;
  const { partEl } = partsOf3("card", b.id, null, p);
  const nameText = () => div27().min_w(0).whitespace_normal().child(b.name);
  const hug = (name, arrow) => h_flex12().min_w(0).items_start().gap(NAME_PAD_X_PT).px(NAME_PAD_X_PT).py(padOf(b)).rounded(FILL_RADIUS).font_semibold().text_size(CARD_NAME_TEXT).line_height(`${CARD_NAME_LINE}px`).child(name).child(h_flex12().flex_none().h(CARD_NAME_LINE).items_center().child(pageArrowEl(arrow)));
  const asides = () => [...originEls(b, t).map((origin) => partEl("under", origin)), ...noteEls(b, t).map((note) => partEl("note", note))].map((aside) => aside.py(padOf(b)).line_height(`${CARD_NAME_LINE}px`));
  const line = () => h_flex12().items_start().pl(p.edge - NAME_PAD_X_PT).pr(p.edge);
  const layer = (name) => div27().id(scopedId(`${name} ${b.id}`, p)).absolute().top(0).bottom(0).left(0).right(0);
  const open = (e, cx) => {
    cx.stop_propagation();
    const isSecondClick = e.click_count > 1;
    if (!isSecondClick)
      p.open(b.opens, cx, b.id);
  };
  const press = layer("press").when(!isInert, (e) => e.accessibility_label(pressLabelOf(b)).on_click(open));
  const bright = layer("bright").opacity(b.isSelected ? 1 : 0).when(!isInert, (e) => e.hover((s) => s.opacity(1))).child(line().child(hug(partsOf3("bright", b.id, null, p).partEl("name", nameText()), t.foreground).id(scopedId(`name fill ${b.id}`, p)).bg(b.isSelected ? t.selected : hoverOf(p)).when(!isInert, (e) => e.active((s) => s.bg(b.isSelected ? pressedOverOf(t, t.selected) : pressedFillOf(t))).on_click(open))).children(asides().map((aside) => aside.opacity(0))));
  return div27().relative().child(press).child(line().child(hug(partEl("name", nameText()), faintOf(t))).children(asides())).child(bright);
}
function cardEl(b, p, isInert) {
  if (isCardName(b))
    return cardNameEl(b, p, isInert);
  const { t } = p;
  const fill = fillOf(b, p);
  const press = {
    b,
    label: pressLabelOf(b),
    press: (cx) => p.open(b.opens, cx, b.id),
    isSelected: b.isSelected
  };
  const brightArrow = pageArrowEl(t.foreground).right(p.edge - fill.right);
  const brightEdge = { ...p, edge: p.edge - fill.right + PAGE_ARROW_W + INSET };
  const brightName = div27().left(0).right(0).child(nestedEl(h_flex12(), `bright indent ${b.id}`, b.depth, brightEdge).pl(p.edge - fill.left).child(partsOf3("bright", b.id, null, p).partEl("name", oneLineName(b, t.foreground))).children(noteEls(b, t).map((note) => note.opacity(0))));
  const layers = pressLayers(press, b.isOneLine ? [brightName, brightArrow] : [brightArrow], p, isInert);
  return div27().relative().line_height(`${LINE_HEIGHT}px`).child(layers.under).child(nestedEl(v_flex14(), `indent ${b.id}`, b.depth, p).pl(p.edge).pt(firstLineAt(b)).pb(padOf(b)).child(b.isOneLine ? oneLineEl(b, p) : insideNameEl(b, p))).child(layers.over);
}
function cardMoreEl(b, p, isInert) {
  const { t } = p;
  const left = p.edge + (b.tree.length === 0 ? MARK_W : 0);
  const words = (color) => h_flex12().gap(SMALL_GAP).text_color(color).child(b.text).child(pageArrowEl(color));
  const press = { b, label: b.text, press: (cx) => p.open(b.opens, cx, b.header), isSelected: false };
  const brightWords = words(t.foreground).left(left + b.depth * p.step - fillOf(b, p).left);
  const layers = pressLayers(press, [brightWords], p, isInert);
  return div27().relative().child(layers.under).child(nestedEl(h_flex12(), `indent ${b.id}`, b.depth, p).pl(left).py(padOf(b)).child(words(t.muted))).child(layers.over);
}

// src/paint-underway.ts
import { div as div28 } from "gpui-kit";
import { h_flex as h_flex13 } from "gpui-base";
var DOT_SIZE = 2 * SPACE_UNIT;
var dotEl = (isWorking, t) => {
  const dot = div28().w(DOT_SIZE).h(DOT_SIZE).rounded(DOT_SIZE / 2);
  return h_flex13().flex_none().w(MARK_W).h(LINE_HEIGHT).items_center().child(isWorking ? dot.bg(colorOf(t, "success")).loop("opacity", { from: 1, to: 0.3, period: RUNNING_PULSE_MS }) : dot.border(1).border_color(faintOf(t)));
};
function underwayEl(b, p, isInert) {
  const { t } = p;
  const { goThere } = b;
  const { partEl, areButtonsLeaving } = partsOf3("underway", b.id, null, p);
  const textRoom = Math.max(0, p.rowTextRoom - b.depth * p.step);
  const sentence = () => div28().flex_1().min_w(Math.min(MIN_TEXT_COLUMN_PT, textRoom)).whitespace_normal().child(b.text);
  const goThereEl = (label, color) => div28().flex_none().mr(-TEXT_END_BEARING_PT).text_color(color).child(label);
  const lineOf = (mark, texts) => h_flex13().flex_1().min_w(0).items_start().child(mark).child(h_flex13().flex_1().min_w(0).flex_wrap().items_start().gap_x(INSET).children(texts));
  const content = nestedEl(h_flex13(), `indent ${b.id}`, b.depth, p).pl(p.edge).pt(firstLineAt(b)).pb(padOf(b)).child(lineOf(partEl("mark", dotEl(b.isWorking, t)), [
    partEl("name", sentence().text_color(b.isWorking ? t.foreground : t.muted)),
    ...goThere ? [partEl("buttons", goThereEl(goThere.label, t.muted))] : []
  ]));
  const row = div28().relative().line_height(`${LINE_HEIGHT}px`);
  if (!goThere)
    return row.child(content);
  const fill = fillOf(b, p);
  const brightGoThere = div28().left(0).right(0).child(nestedEl(h_flex13(), `bright indent ${b.id}`, b.depth, { ...p, edge: p.edge - fill.right }).pl(p.edge - fill.left).child(lineOf(div28().flex_none().w(MARK_W), [sentence().opacity(0), goThereEl(goThere.label, t.foreground)])));
  const layers = pressLayers({
    b,
    label: `${goThere.label}: ${b.text}, ${b.isWorking ? "working" : "not working"}`,
    press: (cx, isAll) => p.press(goThere, cx, isAll),
    isSelected: false
  }, [brightGoThere], p, isInert || areButtonsLeaving);
  return row.child(layers.under).child(content).child(layers.over);
}

// src/paint-row.ts
import { div as div38 } from "gpui-kit";
import { h_flex as h_flex21, v_flex as v_flex16 } from "gpui-base";

// src/paint-title-text.ts
import { div as div29 } from "gpui-kit";
function titleTextEl(r, p, color) {
  const m = p.motion.get(r.id);
  const g = m?.title ?? null;
  const short = shortTitleOf(r, m?.swap?.from ?? null, p.heights);
  const text = div29().flex_1().min_w(0).relative().text_color(color).children(titleCopiesOf(r, p.heights).map((c) => copyEl(c.key, c.text, p)));
  const whole = div29().child(wrappedTitleOf(r, p.heights));
  if (g === null)
    return text.child(isOpenRow(r) ? whole : shortTitleEl(short));
  const form = (id, isShown, fade) => fadeEl(div29().id(id), id, isShown ? 1 : 0, { duration: fade.ms, startsAt: fade.startsAt }, p);
  const isCutTall = g.tallForm === "cut";
  const tall = isCutTall ? shortTitleEl(cutTitleOf(r, p.heights)) : whole;
  const shortForm = shortTitleEl(g.isShortOneLine ? oneLineTitleOf(r, p.heights) : short);
  return text.child(form(`tall ${r.id}`, g.isTallShown, g.tall).child(tall)).child(div29().absolute().top(0).left(0).w_full().child(form(`short ${r.id}`, !g.isTallShown, g.short).child(shortForm)));
}
var copyEl = (key, text, p) => div29().id(`copy ${key}`).absolute().top(0).left(0).w_full().opacity(0).on_size_change(p.sizeReport(key, true)).child(text);
function shortTitleEl(s) {
  if (s.isOneLine)
    return div29().truncate().child(s.text);
  if (s.secondLine !== undefined)
    return div29().child(div29().child(s.text)).child(div29().truncate().child(s.secondLine));
  return div29().when(s.isClipped, (e) => e.max_h(CLIPPED_HEIGHT).overflow_hidden()).child(s.text);
}

// src/paint-row-lines.ts
import { div as div31 } from "gpui-kit";
import { h_flex as h_flex15, v_flex as v_flex15 } from "gpui-base";

// ../core/view/settled-line.ts
function settledLine(room, { button, gap, minResult }) {
  const roomBeside = room - gap - button;
  const isButtonUnder = roomBeside < minResult;
  return { isButtonUnder, resultRoom: isButtonUnder ? room : roomBeside };
}

// src/paint-tree.ts
import { div as div30 } from "gpui-kit";
import { h_flex as h_flex14 } from "gpui-base";
var trunkEl = (top, height, t, isSelected) => {
  const el = div30().absolute().left(PATH_X - EDGE).top(top).w(1).border_l_1().border_color(lineColor(t, isSelected ? t.selected : t.background));
  return height === null ? el.bottom(0) : el.h(height);
};
var armEl = (from, to, top, color) => div30().absolute().left(from).top(top).w(to - from).h(1).border_t_1().border_color(color);
var ARM_END = MARK_W - SMALL_GAP;
var answerKey = (buttonId) => `answer ${buttonId}`;
function isSideBySide(r, p) {
  if (!r.sideBySide)
    return false;
  const widths = r.sideBySide.optionIds.flatMap((id) => {
    const b = r.buttons.find((x) => x.id === id);
    const marked = b?.unmarkedLabel === undefined ? undefined : p.heights.widthOf(markedKey(b));
    return marked ?? p.heights.widthOf(answerKey(id)) ?? [];
  });
  return answersFitLine(widths, CONTROL_GAP, p.rowTextRoom);
}
var answersEl = (answers, p, isInert, isLast, t, isSelected) => {
  const arm = armEl(PATH_X - EDGE, ARM_END, "50%", lineColor(t, isSelected ? t.selected : t.background));
  const isAlone = answers.length === 1;
  const buttons = answers.map((b) => {
    const button = buttonEl(b, p, isInert, isAlone, undefined, isAlone ? p.rowTextRoom : undefined).on_size_change(p.sizeReport(answerKey(b.id), true));
    return answerGuardEl(button, b, p, isInert, isAlone);
  });
  return h_flex14().relative().min_w(0).pl(MARK_W).child(isAlone ? buttons[0] : h_flex14().flex_wrap().gap(CONTROL_GAP).children(buttons)).children(markedLabelEls(answers, p)).children(isLast ? [arm, trunkEl(0, "50%", t, isSelected)] : [arm]);
};

// src/paint-row-lines.ts
var settledLineOf = (p) => settledLine(p.rowTextRoom, { button: TIMED_W, gap: INSET, minResult: MIN_TEXT_COLUMN_PT });
var linesOf = (r, p) => [
  ...r.settled ? [
    {
      text: r.settled.label,
      tone: "muted",
      color: null,
      settled: r,
      isOneLine: true
    }
  ] : [],
  ...r.feedback && !isStatusUnder(r) && !r.isLineWaiting ? [
    {
      ...r.feedback,
      color: resultTintOf(r.id, r.feedback, p),
      cameAt: r.lineCameAt,
      isAgain: r.isLineAgain,
      isSwapped: r.isLineSwapped,
      isStatus: true
    }
  ] : [],
  ...r.heldLine ? [
    {
      ...r.heldLine,
      color: resultTintOf(r.id, r.heldLine, p),
      cameAt: r.lineCameAt,
      isAgain: r.isLineAgain,
      isSwapped: r.isLineSwapped,
      isStatus: true
    }
  ] : []
];
var isOnSettledLine = (b) => b.runsOutAt !== undefined;
function settledLineEl(el, r, above, p, isInert) {
  const buttons = r.buttons.filter(isOnSettledLine);
  if (buttons.length > 0 && settledLineOf(p).isButtonUnder)
    return v_flex15().child(el).child(buttonsEl(buttons, p, r.isAtEdge ? 0 : MARK_W, isInert, false, 0));
  const line = h_flex15().items_start().child(div31().flex_1().min_w(0).child(el));
  if (buttons.length === 0)
    return line;
  return line.child(div31().flex_none().ml(INSET).when(buttons.at(-1)?.emphasis === "quiet", (e) => e.mr(-2 * TEXT_PILL_PAD_X)).child(buttonsEl(buttons, p, 0, isInert, false, above)));
}
var withTrunk = (el, trunk) => trunk ? v_flex15().relative().child(el).child(trunk) : el;
function titleLineEls(r, shown, m, p, lineEl, trunkOf, withPanel) {
  const drawn = (l, n, isFadeStopped = false) => {
    const label = n === 0 && shown === r && r.settled ? m?.label : null;
    const fade = label ? (el) => fadedLabel(div31().child(el), `settled label ${r.id}`, label, p) : undefined;
    const el = lineEl(label ? { ...l, text: label.line } : l, n, fade).id(statusLineId(r.id, n));
    return leavingEl(r, l, el, n, p, trunkOf(n), isFadeStopped);
  };
  const closing = m?.closing ?? null;
  const lines = linesOf(shown, p);
  const isFormLeaving = m?.swap?.from != null;
  if (closing === null)
    return { lines: lines.map((l, n) => drawn(l, n, isFormLeaving)), over: [] };
  const kept = linesOf(closing, p);
  const isAdded = (l) => !kept.some((k) => k.text === l.text);
  const isDropped = (l) => !lines.some((s) => s.text === l.text);
  const fadeName = (n) => addedStatusId(r.id, n);
  if (!m?.isPanelLeftOut) {
    const opacity = m?.isPanelPressed ? FAINT_OPACITY : 0;
    const added = lines.flatMap((l, n) => isAdded(l) ? [fadeEl(lineEl(l, n).id(fadeName(n)), fadeName(n), opacity, { duration: 0 }, p)] : []);
    const over = m?.isPanelPressed && added.length > 0 ? [overEl(added)] : [];
    return { lines: kept.map((l, n) => isDropped(l) ? withPanel(drawn(l, n, true)) : drawn(l, n)), over };
  }
  const comes = lines.map((l, n) => {
    const isMovedByHold = l.cameAt !== undefined || l.leftAt !== undefined || l.isStatus === true && m.isLineCome;
    return !isAdded(l) || isMovedByHold ? drawn(l, n) : addedLineEl(r, m, lineEl(l, n), n, p, trunkOf(n));
  });
  return { lines: comes, over: [] };
}
function addedLineEl(r, m, el, n, p, trunk) {
  const name = addedStatusId(r.id, n);
  const boxKey = addedAboveId(r.id, n);
  const lineKey = addedAboveLineId(r.id, n);
  const height = p.heights.get(lineKey);
  const isShut = m.isStart || (p.fades.shownOf(panelId(r.id), p.now) ?? 0) > 0;
  const boxTo = p.isAtOnce(boxKey) ? undefined : isShut ? 0 : height;
  const isOpening = isShut || height !== undefined && (p.heights.get(boxKey) ?? height) < height - HEIGHT_SPRING.epsilon;
  const opensAt = boxOpensAt(p, `fit ${boxKey}`, boxTo, enterDelayMs(height ?? 0));
  const startsAt = isOpening ? Math.max(m.restFadesAt, opensAt) : m.restFadesAt;
  const fade = isShut ? { opacity: 0, duration: 0 } : { opacity: 1, duration: ENTER_FADE_MS, startsAt };
  const shown = fadeEl(el.id(statusLineId(r.id, n)), name, fade.opacity, fade, p);
  return withTrunk(sizeEl(boxKey, p, springBox(`fit ${boxKey}`, boxTo).child(sizeEl(lineKey, p, shown))), trunk);
}
var overEl = (els) => div31().relative().child(div31().absolute().top(0).left(0).w_full().child(v_flex15().children(els)));
function leavingEl(r, l, el, n, p, trunk, isFadeStopped) {
  const leftAt = l.leftAt;
  if (l.cameAt !== undefined)
    return comingEl(r, l, l.cameAt, el, n, p, trunk, isFadeStopped);
  if (leftAt === undefined) {
    const whole = withTrunk(el, trunk);
    return l.isStatus ? sizeEl(aboveId(r.id), p, sizeEl(aboveLineId(r.id), p, whole)) : whole;
  }
  const name = statusLineId(r.id, n);
  const isStart = p.now === leftAt;
  const shownNow = isStart ? p.fades.shownOf(name, p.now) ?? p.fades.shownOf(addedStatusId(r.id, n), p.now) ?? 1 : p.fades.shownOf(name, p.now) ?? 1;
  const isFading = p.now < leftAt + HOLD_MS && (l.isHidden === true || shownNow > 0);
  const faded = l.isHidden ? el : fadeEl(el, name, isStart ? shownNow : 0, { duration: LEAVE_FADE_MS }, p);
  const shown = withTrunk(faded, trunk);
  const box = springBox(`fit ${aboveId(r.id)}`, isFading ? p.heights.get(aboveLineId(r.id)) : 0);
  return sizeEl(aboveId(r.id), p, box.child(sizeEl(aboveLineId(r.id), p, shown)));
}
function comingEl(r, l, cameAt, el, n, p, trunk, isFadeStopped) {
  const isStart = p.now === cameAt;
  const height = p.heights.get(aboveLineId(r.id));
  const from = l.isAgain ? p.heights.get(aboveId(r.id)) ?? 0 : 0;
  const name = statusLineId(r.id, n);
  const boxId = `fit ${aboveId(r.id)}`;
  const boxTo = isStart ? from : height;
  const fade = {
    duration: ENTER_FADE_MS,
    startsAt: isStart ? p.now : boxOpensAt(p, boxId, boxTo, enterDelayMs(height ?? 0, { x: from, v: 0 })),
    isStopped: isFadeStopped
  };
  const shown = withTrunk(fadeEl(el, name, isStart ? l.isSwapped ? 0 : FAINT_OPACITY : 1, fade, p), trunk);
  const box = springBox(boxId, boxTo);
  return sizeEl(aboveId(r.id), p, box.child(sizeEl(aboveLineId(r.id), p, shown)));
}
function droppedEls(r, lines, els, p, isLeft) {
  const d = r.droppedLines;
  const keys = lines.map(bodyKey);
  const isThere = d !== undefined && d.lines.every((l, i) => keys[d.at + i] === bodyKey(l));
  if (!d || !isThere)
    return null;
  const end = d.at + d.lines.length;
  const name = droppedId(r.id);
  const isHolding = isLeft || p.now < d.leftAt + HOLD_MS;
  const fade = { duration: LEAVE_FADE_MS, isStopped: isLeft };
  const faded = fadeEl(v_flex15().id(name).children(els.slice(d.at, end).flat()), name, p.now === d.leftAt ? 1 : 0, fade, p);
  const isOnTrunk = d.lines.some((l) => l.tree === "tee" || l.tree === "trunk") && !d.lines.some((l) => l.tree === "last");
  const shown = withTrunk(faded, isOnTrunk ? trunkEl(0, null, p.t, r.isSelected) : null);
  const box = springBox(`fit ${name}`, isHolding ? p.heights.get(droppedLinesId(r.id)) : 0);
  return [
    ...els.slice(0, d.at).flat(),
    sizeEl(name, p, box.child(sizeEl(droppedLinesId(r.id), p, shown))),
    ...els.slice(end).flat()
  ];
}
function addedLinesEls(r, lines, els, p, isLeft) {
  const dropped = droppedEls(r, lines, els, p, isLeft);
  if (dropped)
    return dropped;
  const added = r.addedLines;
  const from = added ? addedAt(lines.map(bodyKey), added) : -1;
  if (!added || from < 0)
    return els.flat();
  const end = from + added.keys.length;
  const height = p.heights.get(addedLinesId(r.id));
  const isStart = p.now === added.cameAt || height === undefined;
  const name = addedId(r.id);
  const opacity = isStart ? FAINT_OPACITY : 1;
  const boxTo = isLeft ? p.heights.get(name) ?? 0 : isStart ? 0 : height;
  const opensAt = isStart ? p.now : boxOpensAt(p, `fit ${name}`, boxTo, enterDelayMs(height ?? 0));
  const fade = { duration: ENTER_FADE_MS, startsAt: opensAt, isStopped: isLeft };
  const shown = fadeEl(v_flex15().id(name).children(els.slice(from, end).flat()), name, opacity, fade, p);
  const box = springBox(`fit ${name}`, boxTo);
  return [
    ...els.slice(0, from).flat(),
    sizeEl(name, p, box.child(sizeEl(addedLinesId(r.id), p, shown))),
    ...els.slice(end).flat()
  ];
}

// src/paint-body-line.ts
import { div as div34 } from "gpui-kit";
import { h_flex as h_flex18 } from "gpui-base";

// src/paint-text.ts
import { div as div33 } from "gpui-kit";
import { h_flex as h_flex17 } from "gpui-base";

// src/paint-parted.ts
import { div as div32 } from "gpui-kit";
import { h_flex as h_flex16 } from "gpui-base";
var SEP_W = 9.5;
function partedEl(parts, dotColor) {
  const slot = (n) => h_flex16().flex_none().w(SEP_W).justify_center().text_color(dotColor).when(n > 0, (e) => e.child("·"));
  const items = parts.map((part, n) => h_flex16().items_start().min_w(0).max_w_full().child(slot(n)).child(div32().min_w(0).child(part)));
  return div32().overflow_hidden().min_w(0).child(h_flex16().flex_wrap().items_start().ml(-SEP_W).children(items));
}

// src/paint-text.ts
var wordEls = (text, color) => text.split(" ").filter((word) => word).map((word) => statusPartEl(`${word}${NO_BREAK_SPACE}`).text_color(color));
var CODE_FILL_SHARE = 0.12;
function pieceEl(s, style) {
  let piece = div33().min_w(0).max_w_full().child(s.text);
  if (s.isLinkAddress)
    piece = piece.text_color(style.mutedColor);
  if (s.bold)
    piece = piece.font_semibold();
  if (s.italic)
    piece = piece.italic();
  if (s.strike)
    piece = piece.line_through();
  if (s.link)
    piece = piece.underline();
  if (!s.code)
    return piece;
  if (style.mono)
    piece = piece.font_family(style.mono);
  return piece.bg(style.codeFill).rounded(3).px(2);
}
function styledWordEl(parts, style) {
  const els = parts.map((part) => typeof part === "string" ? part : pieceEl(part, style));
  const [only] = els;
  return only && els.length === 1 ? only : h_flex17().min_w(0).max_w_full().items_baseline().children(els);
}
function styledTextEl(words, color, mono, t) {
  const style = { mutedColor: t.muted, codeFill: tint(color, CODE_FILL_SHARE), mono };
  return h_flex17().flex_wrap().whitespace_normal().text_color(color).children(words.map((word) => typeof word === "string" ? word : styledWordEl(word, style)));
}
var partedTextEl = (text, color, indent, t) => text.includes(DOT) ? div33().pl(indent).pt(INSIDE_GAP).child(partedEl(text.split(DOT).map((part) => statusPartEl(part).text_color(color)), t.muted)) : lineEl(text, color, indent);
function feedbackEl(id, f, p) {
  const { t } = p;
  const color = resultTintOf(id, f, p) ?? colorOf(t, f.tone);
  const isUnderWay = f.tone === "muted" && !isDoneResult(f.source ?? null);
  const cut = f.aged?.lead.length ?? f.text.length;
  if (isUnderWay || cut >= f.text.length)
    return partedTextEl(f.text, color, 0, t).pt(CONTROL_GAP);
  return h_flex17().flex_wrap().pt(CONTROL_GAP).children([...wordEls(f.text.slice(0, cut), color), ...wordEls(f.text.slice(cut), faintOf(t))]);
}

// src/paint-body-line.ts
var bodyLineEl = (l, above, t, isSelected, answers = [], p = null, isInert = false) => {
  const under = isSelected ? t.selected : t.background;
  const color = lineColor(t, under);
  const textColor = l.color ?? bodyTextColor(t, l, under);
  if (answers.length > 0 && p) {
    const trunk = l.tree === "tee" ? [trunkEl(0, null, t, isSelected)] : l.tree === "last" ? [trunkEl(0, above, t, isSelected)] : [];
    return h_flex18().relative().min_w(0).pt(above).child(answersEl(answers, p, isInert, l.tree === "last", t, isSelected)).children(trunk);
  }
  const armAt = above + LINE_HEIGHT / 2;
  const arm = armEl(PATH_X - EDGE + 1, ARM_END, armAt, color);
  const strokes = l.tree === "trunk" ? [trunkEl(0, null, t, isSelected)] : l.tree === "tee" ? [trunkEl(0, null, t, isSelected), arm] : l.tree === "last" ? [trunkEl(0, armAt + 1, t, isSelected), arm] : [];
  const textX = l.isOptionNote ? MARK_W + BUTTON_LABEL_X : l.isAtEdge ? 0 : MARK_W;
  const line = l.isOneLine ? div34().min_w(0).pl(textX).pt(above).text_color(textColor).child(div34().truncate().child(l.text)) : l.words ? styledTextEl(l.words, textColor, p?.mono ?? null, t).pl(MARK_W).pt(above) : l.lead ? h_flex18().flex_wrap().pl(MARK_W).pt(above).children([...wordEls(l.lead, t.foreground), ...wordEls(l.text, textColor)]) : partedTextEl(l.text, textColor, textX, t).pt(above);
  return line.relative().children(strokes);
};

// src/paint-from-line.ts
import { div as div35 } from "gpui-kit";
import { h_flex as h_flex19 } from "gpui-base";
function fromLineEl({ name, origin }, above, { t }) {
  const cutEl = (text) => div35().min_w(0).truncate().child(text);
  return h_flex19().min_w(0).items_center().pl(MARK_W).pt(above).text_color(t.muted).child(div35().flex_none().mr(SMALL_GAP).child(FROM)).children(name === null ? [] : [cutEl(name)]).children(origin === null ? [] : [name === null ? cutEl(origin) : div35().flex_none().child(`${DOT}${origin}`)]);
}

// src/paint-panel-fade.ts
function panelFadeEl(r, m, p, el) {
  const opacity = m?.isPanelWithLines ? null : m?.swap?.panel ?? m?.panel ?? null;
  if (opacity === null)
    return el;
  const stepFadeMs = m?.panelFadeMs ?? null;
  const fadesAt = stepFadeMs === null ? m?.panelFadesAt ?? null : null;
  const isHidden = fadesAt !== null && opacity === 0;
  const boxAt = p.boxes.at(contentBoxId(r.id, m));
  const opensAt = boxAt === undefined ? fadesAt : boxAt + enterDelayMs(p.heights.get(panelId(r.id)) ?? 0);
  const startsAt = fadesAt !== null && !isHidden ? Math.max(fadesAt, opensAt ?? fadesAt) : p.now;
  const duration = isHidden ? 0 : stepFadeMs ?? ROW_FADE_MS[m?.state ?? "open"];
  return fadeEl(el, panelId(r.id), opacity, { duration, startsAt, isEasedIn: m?.isPanelEasedIn === true }, p);
}

// src/paint-warning.ts
import { div as div37 } from "gpui-kit";

// src/paint-pr-status.ts
import { div as div36 } from "gpui-kit";
import { h_flex as h_flex20 } from "gpui-base";
function lineBoxEl(key, height, s, atRest, lineEl, p, name = key) {
  const startsAtOf = (m) => m.startsAt ?? boxOpensAt(p, `fit ${name}`, height, enterDelayMs(height ?? 0));
  const line = s === null ? height === undefined ? atRest : null : s.line;
  const drawn = (line === null ? null : lineEl(line)) ?? div36();
  const faded = s === null || s.opacity === null ? drawn.id(name) : fadeEl(drawn.id(name), name, s.opacity, { duration: s.fadeMs, startsAt: startsAtOf(s) }, p);
  return springBox(`fit ${name}`, height).child(sizeEl(key, p, faded));
}
function prStatusEl(b, p, lineEl) {
  const m = p.motion.get(b.id);
  const isShown = (l) => p.isNarrow || l.status !== null || l.unlisted.length > 0;
  return lineBoxEl(underId(b.id), prStatusHeight(b, m, p), p.isNarrow ? null : m?.status ?? null, b, (l) => isShown(l) ? lineEl(l) : null, p, underId(m?.springId ?? b.id));
}
function prTailEls(b, p, els) {
  const m = p.motion.get(b.id);
  const box = (part) => {
    const key = prTailId(part, b.id);
    const name = prTailId(part, m?.springId ?? b.id);
    const height = prTailHeight(b, part, m, p);
    const t = m?.prTail ?? null;
    if (part === "error")
      return lineBoxEl(key, height, t?.error ?? null, b.error, els.error, p, name);
    if (part === "buttons") {
      const atRest = b.buttons.length > 0 ? b.buttons : null;
      const stays = new Set(b.buttons.map(doesOf2));
      const isGoing = (x) => !stays.has(doesOf2(x));
      const shown = (x, el) => addedEl(x, el, t?.added ?? [], name, height, p);
      return lineBoxEl(key, height, t?.buttons ?? null, atRest, (l) => els.buttons(l, isGoing, shown), p, name);
    }
    return lineBoxEl(key, height, t?.result ?? null, b.feedback, els.result, p, name);
  };
  return PR_TAIL_PARTS.map(box);
}
function addedEl(b, el, added, name, height, p) {
  const u = added.find((a) => a.line === doesOf2(b));
  if (!u || u.opacity === null)
    return el;
  const id = `status added ${name} ${b.id}`;
  const startsAt = u.startsAt ?? boxOpensAt(p, `fit ${name}`, height, enterDelayMs(height ?? 0));
  const box = b.runsOutAt === undefined ? h_flex20().flex_shrink_1().min_w(0) : h_flex20().flex_none();
  return fadeEl(box.id(id).child(el), id, u.opacity, { duration: u.fadeMs, startsAt }, p);
}

// src/paint-warning.ts
function warningBoxEl(id, atRest, p, lineEl, isLeftForm = false) {
  const m = p.motion.get(id);
  const name = warningId(m?.springId ?? id);
  const box = isLeftForm ? heldBoxEl(id, name, atRest, p, lineEl) : lineBoxEl(warningId(id), warningHeight(id, m, p, false), m?.warning ?? null, atRest, lineEl, p, name);
  return sizeEl(warningBoxId(id), p, box);
}
function heldBoxEl(id, name, line, p, lineEl) {
  const key = warningId(id);
  const height = p.heights.get(warningBoxId(id)) ?? 0;
  const isOpen = height >= (p.heights.get(key) ?? 0);
  const drawn = (line === null ? div37() : lineEl(line)).id(name);
  const faded = fadeEl(drawn, name, 0, { duration: isOpen ? LEAVE_FADE_MS : 0 }, p);
  return div37().id(`fit ${name}`).flex_none().overflow_hidden().h(height).child(sizeEl(key, p, faded));
}
var isWarningDrawn = (r, m, p) => r.settled === null && (r.warning !== undefined || Boolean(m?.warning) || (p.heights.get(warningBoxId(r.id)) ?? 0) > 0);
var rowWarningEl = (box, gap, trunk) => div37().relative().pt(gap).child(box).children(trunk ? [trunk] : []);

// src/paint-row.ts
function rowEl(r, p) {
  const { t } = p;
  const m = p.motion.get(r.id);
  const isInert = m?.state === "leaving" || m?.blockSwap?.isOut === true;
  const isOpen = isOpenRow(r);
  const isPressable = r.isSelectable && !isInert;
  const swap = m?.swap ?? null;
  const shown = swap?.from ?? r;
  const hasTree = (m?.closing ?? shown).body.some((l) => l.tree !== undefined);
  const isPanelFadingOut = swap?.panel === 0;
  const isTrunkFadingWithForm = swap !== null && !isPanelFadingOut && (swap.from !== null || swap.isWaiting || m?.isPanelWithLines === true);
  const mark = markEl(shown.mark, t, markTintOf(shown, p)).id(`mark ${r.id}`);
  const trunkFadeEl = (el) => isTrunkFadingWithForm ? swapFadeEl(trunkSwapOf(swap, r, p), el) : panelFadeEl(r, m, p, el);
  const trunk = trunkEl(LINE_HEIGHT, null, t, r.isSelected).id(`trunk ${r.id}`);
  const ageFit = ageFitOf(r, shown, p);
  const isAgeUnder = ageFit === "under";
  const under = [...sourceEls(r, shown, swap, p), ...isAgeUnder ? ageEls(r, shown, swap, p, true) : []];
  const beside = isAgeUnder ? [] : ageEls(r, shown, swap, p, false);
  const fill = fillOf(r, p);
  const isMeasuring = ageFit === "measuring";
  const line = h_flex21().id(`title ${r.id}`).items_start().when(hasTree, (e) => e.relative().child(trunkFadeEl(trunk))).when(!r.isAtEdge, (e) => e.child(swap?.isMarkFaded ? swapFadeEl(swap, mark) : mark)).child(titleBoxEl(r, unseenWhile(isMeasuring, titleTextEl(r, p, titleColorOf(r, p))))).when(ageFit !== null, (e) => e.child(widestWordEl(r, p)).child(widestAgeEl(r, p))).children(beside.map((a) => unseenWhile(isMeasuring, a)));
  const sourceLine = under.length > 0 ? h_flex21().id(`source line ${r.id}`).relative().min_w(0).pl(r.isAtEdge ? 0 : MARK_W).children(under).when(hasTree, (e) => e.child(trunkFadeEl(trunkEl(0, null, t, r.isSelected).id(`trunk ${r.id} source`)))) : null;
  const { lines, over } = titleLineEls(r, shown, m, p, (l, n, fade = (el) => el) => {
    const line = r.isAtEdge ? { ...l, isAtEdge: true } : l;
    const above = partPt(n === 0 ? "title" : "titleStatus", "titleStatus");
    const el = fade(bodyLineEl(line, above, t, r.isSelected));
    if (l.settled)
      return settledLineEl(el, l.settled, above, p, isInert || l.settled !== r);
    return l.isHidden ? el.opacity(0) : el;
  }, (n) => hasTree ? panelFadeEl(r, m, p, trunkEl(0, null, t, r.isSelected).id(`trunk ${r.id} ${n}`)) : null, (el) => panelFadeEl(r, m, p, el));
  const titleEnd = lines.length > 0 ? "titleStatus" : "title";
  return v_flex16().id(`row ${r.id}`).ml(fill.left).mr(fill.right).pl(p.edge - fill.left + r.depth * rowStep(r, p)).pr(p.edge - fill.right).py(padOf(r)).rounded(fill.radius).when(isPressable, (e) => e.when(!r.isSelected, (h) => h.hover((s) => s.bg(hoverOf(p)))).active((s) => s.bg(r.isSelected ? pressedOverOf(t, t.selected) : pressedFillOf(t))).on_click((e, cx) => {
    if (e.click_count > 1)
      return;
    if (isOpen || r.isCollapsed)
      p.collapse(r.id, isOpen, cx, e.modifiers.alt);
    else
      p.select(r.id, cx);
  })).child(titleEl(r, p, line)).child(sizeEl(restId(r.id), p, v_flex16().children(sourceLine ? [sourceLine] : []).child(v_flex16().id(`form ${r.id}`).when(swap !== null, (e) => swapFadeEl(swap, e)).children(lines).children(over).children(panelEl(r, shown, m, p, isInert, titleEnd)))));
}
var titleBoxEl = (r, text) => h_flex21().id(`title text ${r.id}`).flex_1().min_w(0).items_start().child(text);
var WIDEST_AGES = ["now", "00m"];
var widestWordEl = (r, p) => widthCopyEl(`widest word ${r.id}`, widestWordKey(r.id), r.title.split(/\s+/).join(`
`), p);
var widestAgeEl = (r, p) => widthCopyEl(`widest age ${r.id}`, widestAgeKey(r.id), WIDEST_AGES.join(`
`), p);
var unseenWhile = (isUnseen, el) => isUnseen ? el.opacity(0) : el;
function ageFitOf(r, shown, p) {
  if (shown.age === null)
    return null;
  const swapFrom = p.motion.get(r.id)?.swap?.from ?? null;
  const word = p.heights.widthOf(widestWordKey(r.id));
  const age = p.heights.widthOf(widestAgeKey(r.id));
  const isOneLine = !isOpenRow(r) && shortTitleOf(r, swapFrom, p.heights).isOneLine;
  if (word === undefined || age === undefined)
    return isOneLine ? null : "measuring";
  const titleRoom = contentWidth(r, p) - (r.isAtEdge ? 0 : MARK_W);
  return word > titleRoom - INSET - age + 0.5 ? "under" : "beside";
}
var ageSwappedEl = (swap, el) => swap?.isAgeSwapped ? swapFadeEl(swap, el) : el;
function sourceEls(r, shown, swap, p) {
  const { source, opens } = shown;
  if (source === undefined)
    return [];
  const el = div38().id(`source ${r.id}`).flex_shrink_1().min_w(0).truncate().text_ellipsis_middle().text_color(p.t.muted).when(opens !== undefined, (e) => ownPressEl(e, p).hover((s) => s.text_color(p.t.foreground)).active((s) => s.text_color(p.t.foreground)).on_click((e, cx) => {
    cx.stop_propagation();
    const isSecondClick = e.click_count > 1;
    if (!isSecondClick && opens !== undefined)
      p.open(opens, cx);
  })).child(source);
  return [ageSwappedEl(swap, el)];
}
function ageEls(r, shown, swap, p, isUnderTitle) {
  const { isAgeHidden } = shown;
  if (shown.age === null || isAgeHidden && isUnderTitle)
    return [];
  const followsSource = isUnderTitle && shown.source !== undefined;
  const el = div38().id(`age ${r.id}`).flex_none().when(!isUnderTitle, (a) => a.ml(INSET)).when(isOnCards(p), (a) => a.mr(-TEXT_END_BEARING_PT)).text_color(p.t.muted).child(followsSource ? `${DOT}${shown.age}` : shown.age);
  return [isAgeHidden ? el.opacity(0) : ageSwappedEl(swap, el)];
}
function bodyEls(from, isSelected, p, isInert, titleEnd, warn) {
  const buttonOf = (id) => from.buttons.filter((b) => b.id === id);
  const sideBySide = isSideBySide(from, p) ? from.sideBySide : null;
  const answers = sideBySide ? from.buttons.filter((b) => sideBySide.optionIds.includes(b.id)) : [];
  const first = from.body.find((l) => l.optionId);
  const shown = sideBySide ? from.body.flatMap((l) => {
    if (l === first)
      return [
        { ...l, part: "answers", tree: "last" },
        ...sideBySide.recLine ? [
          {
            part: "reason",
            text: sideBySide.recLine,
            tone: "muted",
            isOptionNote: true
          }
        ] : []
      ];
    return l.optionId || l.isOptionNote ? [] : [l];
  }) : withDropped(from, from.body);
  let end = titleEnd;
  let isWarned = false;
  const els = shown.map((l) => {
    const isFirstAnswer = !isWarned && (l.optionId !== undefined || l.part === "answers");
    const warning = isFirstAnswer ? warn(partPt(end, l.part), partPt("status", l.part), l.tree !== undefined) : null;
    const above = warning ? 0 : partPt(end, l.part);
    isWarned ||= isFirstAnswer;
    end = l.part;
    const buttons = l.part === "answers" ? answers : buttonOf(l.optionId);
    const line = l.from ? fromLineEl(l.from, above, p) : bodyLineEl(l, above, p.t, isSelected, buttons, p, isInert);
    return [...warning ? [warning] : [], line];
  });
  return { els: addedLinesEls(from, shown, els, p, isInert), end, isWarned };
}
var swapFadeEl = (swap, el) => swap ? el.opacity(swap.opacity).transition("opacity", { duration: swap.fadeMs, easing: "ease-out" }) : el;
var trunkSwapOf = (swap, r, p) => swap && { ...swap, opacity: swap.opacity * (p.fades.shownOf(panelId(r.id), p.now) ?? 1) };
function panelEl(r, shown, m, p, isLeaving, titleEnd) {
  const from = m?.closing ?? shown;
  const isInert = isLeaving || from !== r;
  const actions = from.buttons.filter((b) => !b.isOption && !(from.settled && isOnSettledLine(b)));
  const hasAnswers = from.buttons.some((b) => b.isOption);
  const followsAnswers = hasAnswers && actions[0]?.emphasis !== "quiet";
  const warn = (gap, gapBelow, isOnTree) => {
    if (!isWarningDrawn(from, m, p))
      return null;
    const line = (text) => bodyLineEl({ part: "status", text, tone: "error" }, 0, p.t, r.isSelected).pb(gapBelow);
    const box = warningBoxEl(r.id, from.warning ?? null, p, line, from !== r);
    return rowWarningEl(box, gap, isOnTree ? trunkEl(0, null, p.t, r.isSelected) : null);
  };
  const body = bodyEls(from, r.isSelected, p, isInert, titleEnd, warn);
  const end = from.field ? "field" : actions.length > 0 ? "buttons" : body.end;
  const next = from.field ? "field" : "buttons";
  const warning = !body.isWarned && end !== body.end ? warn(partPt(body.end, next), partPt("status", next), false) : null;
  const gapOf = (part) => warning ? 0 : partPt(body.end, part);
  const under = underEls(r, from, m, p, partPt(end, "result"));
  const controlsKey = `row controls ${r.id}`;
  const opening = controlsOpening(controlsKey, m?.field ?? null, p, isInert, under.length > 0);
  const firstControl = actions.length ? "buttons" : "field";
  const innerGap = (part) => under.length && part === firstControl ? 0 : gapOf(part);
  const controlsX = from.isAtEdge ? 0 : MARK_W;
  const fieldRadius = isOnCards(p) ? FILL_RADIUS : BOX_RADIUS;
  const endGap = under.length === 0 ? LINE_LEADING_PT : undefined;
  const actionsEndGap = from.field ? undefined : endGap;
  const controls = [
    ...actions.length > 0 ? [
      buttonsEl(actions, p, controlsX, isInert, followsAnswers, innerGap("buttons"), undefined, contentWidth(r, p), actionsEndGap)
    ] : [],
    ...from.field ? [
      fieldEl(from.field, p, controlsX, isInert, opening, r.id, fieldRadius).pt(innerGap("field")).mb(endGap ?? 0)
    ] : []
  ];
  const parts = [
    ...body.els,
    ...warning ? [warning] : [],
    ...under.length && controls.length ? [
      div38().pt(gapOf(firstControl)).child(fitEl(controlsKey, p, v_flex16().py(CONTROL_REACH_PT).children(controls)).my(-CONTROL_REACH_PT))
    ] : controls,
    ...under
  ];
  if (parts.length === 0)
    return [];
  const key = panelId(r.id);
  return [panelFadeEl(r, m, p, v_flex16().id(key).on_size_change(p.sizeReport(key)).children(parts))];
}
var contentWidth = (r, p) => Math.max(0, p.rowTextRoom + MARK_W - r.depth * rowStep(r, p));
var rowStep = (r, p) => r.tree ? p.step : MARK_W;
function underEls(r, from, m, p, above) {
  const line = isStatusUnder(from) ? from.feedback : null;
  const isLeftForm = from !== r;
  const leaving = line && { line, opacity: 0, fadeMs: LEAVE_FADE_MS, startsAt: p.now };
  const atRest = line && { line, opacity: null, fadeMs: 0, startsAt: p.now };
  const isWithForm = m?.swap?.from === from && m.swap.isUnderAtRest;
  const u = isLeftForm ? isWithForm ? atRest : leaving : m ? m.under : atRest;
  if (!u?.line)
    return [];
  const key = underId(r.id);
  const height = p.heights.get(key);
  const startsAt = u.startsAt ?? boxOpensAt(p, key, height, enterDelayMs(height ?? 0));
  return [
    bodyLineEl({ ...u.line, color: resultTintOf(r.id, u.line, p) }, above, p.t, r.isSelected).id(key).on_size_change(p.sizeReport(key)).when(u.opacity !== null, (e) => fadeEl(e, key, u.opacity ?? 1, { duration: u.fadeMs, startsAt }, p))
  ];
}

// src/paint-blocks.ts
function prEl(b, p, isInert) {
  const { t } = p;
  const title = h_flex22().items_start().child(div39().flex_1().min_w(0).font_semibold().whitespace_normal().child(b.title)).when(!p.isNarrow, (e) => e.child(div39().flex_none().ml(INSET).text_color(t.muted).child(b.number)));
  const statusParts = (l) => [
    ...p.isNarrow ? [div39().flex_none().text_color(t.muted).child(b.number)] : [],
    ...l.status ? [statusPartEl(l.status.text).text_color(colorOf(t, l.status.tone))] : [],
    ...l.unlisted.map((u) => statusPartEl(u).text_color(t.muted))
  ];
  const tail = prTailEls(b, p, {
    error: (text) => lineEl(text, t.ansi1, 0),
    buttons: (buttons, isGoing, shown) => buttonsEl(buttons, p, 0, (x) => isInert || isGoing(x), false, CONTROL_GAP, shown),
    result: (f) => feedbackEl(b.id, f, p)
  });
  const warning = warningBoxEl(b.id, b.warning, p, (text) => lineEl(text, colorOf(t, "error"), 0).pt(CONTROL_GAP));
  return v_flex17().pl(p.edge).pr(p.edge).child(sizeEl(prHeadId(b.id), p, title)).child(prStatusEl(b, p, (l) => div39().pt(INSIDE_GAP).child(partedEl(statusParts(l), t.muted)))).children([...tail.slice(0, 1), warning, ...tail.slice(1)]);
}
function textLineEl(b, p, isInert) {
  const { t } = p;
  return v_flex17().pl(p.edge).pr(p.edge).child(warningBoxEl(b.id, b.warning ?? null, p, (text) => lineEl(text, colorOf(t, "error"), 0).pb(LIST_GAP))).child(h_flex22().gap(CONTROL_GAP).items_center().child(div39().flex_1().min_w(0).whitespace_normal().child(b.text ?? "")).when(b.buttons.length > 0, (e) => e.child(h_flex22().flex_none().gap(CONTROL_GAP).children(lineEndButtonEls(b.buttons, p, isInert, fillPadOf(b, p)))))).when(b.under !== null, (e) => e.child(lineEl(b.under ?? "", t.muted, 0))).when(b.feedback !== null, (e) => e.child(feedbackEl(b.id, b.feedback, p)));
}
function countEls(b, left, p) {
  const fade = countFade(b.count, left, p.now);
  if (fade === null)
    return [];
  const name = `count ${b.id}`;
  const el = div39().id(name).pl(SMALL_GAP).text_color(p.t.muted).child(`${fade.count}`);
  return [fadeEl(el, name, fade.opacity, fade, p)];
}
function headingEl(b, p, isInert) {
  if (b.isLabel)
    return labelEl2(b, p, isInert);
  const { t } = p;
  const buttons = h_flex22().flex_none().gap(CONTROL_GAP).items_center().children(lineEndButtonEls(b.buttons, p, isInert, fillPadOf(b, p)));
  return h_flex22().pl(p.edge).pr(p.edge).items_center().when(b.result !== undefined, (e) => e.min_h(BUTTON_H)).child(div39().min_w(0).whitespace_normal().font_semibold().child(b.text)).children(countEls(b, p.motion.get(b.id)?.countLeft ?? null, p)).child(div39().flex_1()).when(b.aside !== undefined, (e) => e.child(div39().flex_none().ml(INSET).font_family(p.mono).text_color(t.muted).child(b.aside ?? ""))).when(b.result !== undefined, (e) => e.child(div39().flex_none().ml(INSET).child(partedEl((b.result ?? []).map((r) => div39().text_color(colorOf(t, r.tone)).child(r.text)), faintOf(t))))).child(buttons);
}
function namedFoldEl(text, chevron, t) {
  const words = text.split(" ").filter((word) => word);
  return h_flex22().flex_wrap().min_w(0).children([
    ...wordEls(words.slice(0, -1).join(" "), t.muted),
    lastWordEl(statusPartEl(words.at(-1) ?? "").text_color(t.muted), [chevron])
  ]);
}
function foldEl(b, p, isInert) {
  const { t } = p;
  const press = {
    id: b.id,
    label: b.text,
    emphasis: "quiet",
    isOut: false,
    hotkey: null,
    does: { is: "view", change: b.change }
  };
  const chevron = foldChevronEl(t, { isOpen: b.isOpen, isLive: !isInert, level: "muted" });
  const text = namedFoldEl(b.text, chevron, t);
  const line = h_flex22().id(`fold press ${b.id}`).min_w(0).items_start().px(fillPadOf(b, p)).mx(-fillPadOf(b, p)).rounded(FILL_RADIUS).text_color(t.muted).accessibility_label(b.text).when(!isInert, (e) => e.active((s) => s.bg(pressedFillOf(t))).on_click((e, cx) => e.click_count > 1 ? undefined : p.press(press, cx, e.modifiers.alt))).child(text);
  return nestedEl(h_flex22(), `fold ${b.id}`, b.depth, p).pl(p.edge + MARK_W).py(padOf(b)).items_start().child(line);
}
function blockEl(b, p) {
  const { t } = p;
  const m = p.motion.get(b.id);
  const isLeaving = m?.state === "leaving";
  const isInert = isLeaving || m?.blockSwap?.isOut === true && m.blockSwap.parts === null;
  if (b.kind === "row")
    return rowEl(b, p);
  if (b.kind === "status")
    return statusEl(b, p, isLeaving);
  if (b.kind === "card")
    return cardEl(b, p, isInert);
  if (b.kind === "underway")
    return underwayEl(b, p, isInert);
  if (b.kind === "cardMore")
    return cardMoreEl(b, p, isInert);
  if (b.kind === "cardEnd")
    return div39().h(CARD_BORDER_PT);
  if (b.kind === "pr")
    return prEl(b, p, isInert);
  if (b.kind === "line")
    return textLineEl(b, p, isInert);
  if (b.kind === "heading")
    return headingEl(b, p, isInert);
  if (b.kind === "empty")
    return emptyEl(b, p, isInert);
  if (b.kind === "fold")
    return foldEl(b, p, isInert);
  if (b.kind === "rule")
    return ruleEl(b, p);
  if (b.kind === "field") {
    const isShownAsOpening = m?.state === "entering" && m.box !== null && m.fadeMs === 0;
    const keepsButtonsFade = isLeaving ? { isOpen: true, startsAt: p.now } : null;
    const height = p.heights.get(b.id);
    const startsAt = (p.boxes.at(contentBoxId(b.id, m)) ?? p.now) + enterDelayMs(height ?? 0);
    const opening = isShownAsOpening ? { isOpen: m.box === "open" && height !== undefined, startsAt } : keepsButtonsFade;
    return nestedEl(div39(), `indent ${b.id}`, 0, p, lineInsetOf(b.isAtEdge)).pl(p.edge).child(fieldEl(b.field, p, 0, isLeaving, opening));
  }
  if (b.kind === "note")
    return noteEl(b, p, (b.buttons ?? []).map((x) => buttonEl(x, p, isLeaving)));
  if (b.kind === "caption")
    return div39().pl(p.edge).pr(p.edge).text_color(t.muted).child(b.text);
  if (b.kind === "banner")
    return bannerEl(b.banner, p, b.buttons.map((x) => buttonEl(x, p, isInert, false, bannerFillOf(b.banner, t))), b.feedback ? feedbackEl(b.id, b.feedback, p) : null, b.after, b.areButtonsUnder === true);
  return div39();
}

// src/all-form.ts
var ALL_FORM = { shown: "list" };

// src/pane-notes.ts
var terminalNotes = (at) => at.is === "no-inbox" && at.isCodexOnSharedDaemon ? [
  {
    kind: "note",
    id: "codex-on-shared-server",
    text: CODEX_ON_SHARED_DAEMON,
    tone: "muted",
    isHead: false,
    isAtEdge: true,
    isStrong: false,
    depth: 0
  }
] : [];
var FIELD_LOST = "Your reply field closed. Press esc to use the keys.";
var bannersOf = (own, refusal) => refusal === null ? own : [bannerOf("press-failed", refusal), ...own];

// src/status-look.ts
var LOOK_TICK_MS = 1000;
var REREAD_MS = 1e4;
var REMOTE_REREAD_MS = 2000;
var AGE_TICK_MS = 60000;
var LOOK_GAP_MS = 3 * LOOK_TICK_MS;
function ownPaneId(knownPane, panes, tab, terminals, followed, { isBeside, current }) {
  if (knownPane)
    return knownPane;
  if (isBeside)
    return panes.some((p) => p.pane === current && p.mod === "inbox") ? current : undefined;
  const inboxPanes = panes.filter((p) => p.tab === tab && p.mod === "inbox").map((p) => p.pane);
  if (inboxPanes.length === 1)
    return inboxPanes[0];
  const labelled = terminals.find((t) => t.address === followed)?.labels?.[PANEL_LABEL];
  const pane = followed !== null && labelled !== undefined ? addressOn(machineOf(followed), labelled) : undefined;
  return pane !== undefined && inboxPanes.includes(pane) ? pane : undefined;
}
function isPaneShown(paneId, panes, spaces, window2, tabId) {
  const own = panes.find((p) => p.pane === paneId);
  const isTabShown = window2?.active === true && isTabInFront(paneId, panes, spaces, tabId);
  const isTabZoomed = spaces.some((s) => s.active && s.tabs.some((t) => t.id === own?.tab && t.zoomed));
  return isTabShown && (own === undefined || !isTabZoomed || own.zoomed);
}
function isTabInFront(paneId, panes, spaces, tabId) {
  const ownTab = paneId === undefined ? tabId : panes.find((p) => p.pane === paneId)?.tab;
  return spaces.some((s) => s.active && s.tabs.some((t) => t.id === ownTab && t.active));
}
function statusPlaced(blocks, heightOf, page, room) {
  const milestones = (page.goal?.milestones ?? []).map((m) => [m.id, seenMilestoneIds(m)]);
  const work = new Map([...everyStatusRow(page).map((r) => [r.id, seenWorkIds(r)]), ...milestones]);
  const rows = [];
  let y = 0;
  for (const { block, above } of spacesOf(blocks, () => false)) {
    const height = heightOf(block.id);
    if (height === undefined)
      return null;
    y += above;
    const ids = work.get(block.id) ?? [];
    if (ids.length > 0)
      rows.push({ top: y + padOf(block), work: ids });
    y += height;
  }
  return { rows, height: y, room };
}
function inViewAt({ rows, room }, scrollY) {
  return rows.filter((r) => r.top >= scrollY && r.top - scrollY + LINE_HEIGHT <= room).flatMap((r) => r.work);
}
var isSameHost = (a, b) => a !== null && b !== null && a.sessionId === b.sessionId && a.place === b.place;
async function writeReport({ sessionId, place, terminal }, file) {
  const home = place.appHome();
  const path = pressPath(home, sessionId, file.id);
  const text = JSON.stringify(file);
  let failure = await place.io.write(path, text);
  if ("look" in file && typeof failure === "string" && place.appHome() === home)
    failure = await place.io.write(path, text);
  if (failure === null)
    await place.io.wake(terminal, file.id);
}
function statusDrawn(entry, read, view, blocks, heights, room) {
  if (entry === null || read === null)
    return null;
  const placed = room === null ? null : statusPlaced(blocks, (k) => heights.get(k), view.statusPage, room);
  const { sessionId, place } = entry;
  const { terminal, writtenAt } = read.envelope;
  return { sessionId, place, terminal, writtenAt, placed };
}
function samePlaces(a, b) {
  if (a === b)
    return true;
  if (!a || !b || a.height !== b.height || a.room !== b.room || a.rows.length !== b.rows.length)
    return false;
  return a.rows.every((row, i) => {
    const other = b.rows[i];
    return other !== undefined && row.top === other.top && row.work.length === other.work.length && row.work.every((id, j) => id === other.work[j]);
  });
}

class StatusLook {
  drawn = null;
  restsFrom = 0;
  run = null;
  drew(drawn, now) {
    if (!isSameHost(drawn, this.drawn) || !samePlaces(drawn?.placed ?? null, this.drawn?.placed ?? null))
      this.restsFrom = now;
    this.drawn = drawn;
  }
  check(isPaneShown, now, scrollY = 0) {
    const d = isPaneShown ? this.drawn : null;
    const run = this.run;
    const goesOn = d !== null && run !== null && isSameHost(run.host, d) && now - run.lastShownAt <= LOOK_GAP_MS;
    const ended = run && !goesOn ? lookOf(run) : null;
    if (!goesOn)
      this.run = d && {
        host: { sessionId: d.sessionId, place: d.place, terminal: d.terminal },
        startedAt: now,
        lastShownAt: now,
        drawnWrittenAt: d.writtenAt,
        shown: {}
      };
    if (this.run && d) {
      this.run.lastShownAt = now;
      this.run.drawnWrittenAt = d.writtenAt;
      const isAtRest = d.placed !== null && now - this.restsFrom >= HEIGHT_SETTLE_MS;
      const shownAt = Math.min(now, d.writtenAt);
      for (const id of isAtRest && d.placed ? inViewAt(d.placed, scrollY) : [])
        this.run.shown[id] = shownAt;
    }
    return ended;
  }
}
function lookOf({ host, startedAt, lastShownAt, drawnWrittenAt, shown }) {
  if (lastShownAt - startedAt < LOOK_MIN_MS)
    return null;
  return { host, look: { startedAt, endedAt: lastShownAt, shown, drawnWrittenAt } };
}
function writeLook({ host, look }) {
  return writeReport(host, { format: HERDR_FORMAT, id: newPressId(look.endedAt, host.place.io.random()), look });
}

// src/paint-scope.ts
var leftOutOf = ({ lastDrawn }) => {
  return (id) => lastDrawn !== null && !lastDrawn.has(id);
};
function* workOutPage(host, env, cx, isShort) {
  const { t, mono, zoom } = env;
  const { steps } = host;
  const paneCx = (eventCx) => steps.contextOf(eventCx);
  const inputCx = (eventCx) => steps.inputContextOf(eventCx);
  const now = Date.now();
  const rowSteps = host.scroll?.rowSteps ?? 0;
  const pages = host.nextPages();
  const { page, isHelpShown, isInboxShown } = pages;
  const { ui } = page;
  const { under } = pages;
  const shownList = isHelpShown ? null : pages.shown;
  const list = shownList?.list ?? null;
  const sight = isInboxShown ? host.sight.pageBegins(now, under ? "list" : page.key, page.comingRead !== null || under !== null && isShort) : host.sight.pageBegins(now, list ? "list" : null, isShort);
  const last = host.drawn;
  const next = nextPageMemory(host, pages, isShort, now);
  const status = copied(host.look.status);
  next.heights.startDraw();
  const view = page.viewCache.drawn(now, cx);
  const at = { tab: ui.tab, hasOwnRow: hasOwnRow({ ui, view }) };
  const runRows = isInboxShown && under ? under.list.draw(pages.sessions, under.scope, at, now, isShort, sight.isSortedAfresh) : null;
  const runBlocks = runRows?.under ?? null;
  yield;
  const look = {
    page,
    followed: pages.followed,
    under: runBlocks,
    paneWidth: host.paneWidth,
    listHeight: next.listHeight
  };
  const fitted = isInboxShown ? fittedScreen(look, ui, view, now, zoom) : null;
  const isOnCards = list !== null && pages.top.is === "all" && ALL_FORM.shown === "cards";
  const fit = fitted?.fit ?? paneFit(look, zoom, false, isOnCards ? CARD_EDGE : EDGE);
  const screen = fitted?.screen ?? null;
  const inbox = screen?.is === "inbox" ? screen : null;
  const scoped = shownList ? shownList.list.draw(pages.sessions, shownList.scope, at, now, isShort, sight.isSortedAfresh) : null;
  yield;
  const rows = scoped?.drawn ?? null;
  next.pages = pages;
  next.typing = pages.typing;
  next.on = {
    page,
    view: isInboxShown ? view : null,
    all: list && rows ? { list, rows } : null,
    runs: under && runRows && runBlocks ? { list: under.list, rows: runRows.drawn, ids: runBlocks.ids } : null
  };
  next.terminal = host.atTerminal.is === "no-terminal" ? null : host.atTerminal.terminal;
  next.runTimes = runBlocks?.times ?? [];
  const activeTab = isInboxShown ? ui.tab : "overview";
  const pageName = page.homeKey ?? pages.top.is;
  const shownName = isHelpShown ? "help" : list ? "list" : ui.tab;
  const tracksOf = `${pageName} ${shownName}`;
  const drawnList = list ?? (runRows ? under?.list : null);
  const isNewPage = tracksOf !== last.tracksOf || isShort;
  const isFirst = isNewPage || sight.isAtRest || drawnList?.isOpening === true;
  const resized = next.heights.takeResized();
  let isForming = false;
  const { place } = pages;
  const drawnOn = next.on;
  const typing = isHelpShown ? null : rows ? rows.typing : runRows?.drawn.typing ?? pages.typingOn(page);
  const drawnKeys = { ...drawnOn, isHelpShown, place, typing };
  const listScroll = list || runBlocks ? host.scroll : null;
  const takeKeys = (keysCx) => {
    const field = isHelpShown ? null : host.input;
    if (field)
      field.state.focus();
    else
      host.takeKeys(keysCx);
  };
  const eventsBy = (by) => pageEvents(host, drawnOn, place, takeKeys, by);
  const paint = {
    t,
    mono,
    ...eventsBy((on, run) => steps.inRow(on, run)),
    leftKey: pages.stack.leftKey,
    next: null,
    motion: new Map,
    heights: next.heights,
    isAtOnce: (key) => isForming || resized.has(key),
    sizeReport: (key, isWidthDrawn, blockId) => {
      next.heights.drawn(key);
      return (size, rowCx) => {
        const isOnTop = isSameBox(host.drawn, next);
        const { heights } = isOnTop ? host.drawn : next;
        const waiting = steps.page && isSameBox(steps.page.memory, next) ? steps.page.memory.heights : heights;
        const isFirstWidth = isWidthDrawn === true && heights.widthOf(key) === undefined;
        const isDrawDue = heights.measure(key, size, zoom, isWidthDrawn, blockId);
        if (waiting !== heights)
          waiting.measure(key, size, zoom, isWidthDrawn, blockId);
        if (isFirstWidth)
          rowCx.notify();
        if (isOnTop)
          steps.sized(isDrawDue);
      };
    },
    now,
    drawnAt: Date.now,
    newRows: newRowsOf(ui),
    closedSeen: new Map(Object.entries(ui.closedSeen)),
    tab: activeTab,
    timeLeft: new Map,
    input: (rowId) => host.input?.rowId === rowId ? host.input.state : null,
    ...fit,
    fades: next.fades,
    boxes: next.boxes,
    insets: next.insets,
    reflow: next.reflow,
    unseen: next.unseen,
    selected: null,
    partsOf: null,
    wasLeftOut: () => false,
    idScope: ""
  };
  host.width.windowWidth = window.viewport_size().width;
  const takeWidth = onSize(host, "paneWidth", (s) => s.width);
  const rootEl = () => rootScreenEl(t, (size, sizeCx) => {
    host.width.measured(size.width, paneCx(sizeCx));
    takeWidth(size, paneCx(sizeCx));
  });
  const topPaint = () => ({ ...paint, ...eventsBy((on, run) => run(inputCx(on))) });
  const { bar, otherTerminal } = pages;
  const hasTabs = !isHelpShown && page.key !== null && (runBlocks !== null || inbox !== null);
  const cells = hasTabs ? ownTabCells(view, runBlocks, ui) : [];
  const topOf = (tabs, refusal) => () => ({
    bar: barEl({
      bar,
      isHelpShown,
      onBack: (on) => host.movePage(place, (to) => to.back(inputCx(on)), inputCx(on)),
      onHelp: (on) => host.movePage(place, (to) => to.toggleHelp(inputCx(on)), inputCx(on)),
      onGo: otherTerminal !== null && !isHelpShown ? () => host.focusTerminal(otherTerminal) : null
    }, topPaint()),
    tabs,
    banners: bannersOf(inbox?.banners ?? [], refusal),
    note: host.isFieldLost ? FIELD_LOST : inbox?.trimmedNote ?? null
  });
  const showed = (shownCx) => {
    host.look.status = status;
    if (scoped)
      list?.drew(scoped);
    if (runRows)
      under?.list.drew(runRows);
    host.turned(paneCx(shownCx));
    sight.shown();
    setOffSlide(next, shownCx);
  };
  const pane = (blocks) => ({
    t,
    width: () => host.paneWidth / zoom,
    pane: (pageEls) => {
      const onKey = (key, keyCx) => host.onKey({ ...drawnKeys, tabs: cells, blocks }, key, keyCx);
      return paneEl({ root: rootEl(), focus: host.focus, own: inputCx, onKey }, pageEls);
    }
  });
  if (screen?.is === "message" && runBlocks === null) {
    next.timeLeft = new Map;
    next.tracksOf = "";
    next.blocks = [];
    next.lastDraw = { ...NO_DRAW, tab: ui.tab };
    status.drew(null, now);
    const refusal = host.notice.draw(() => false, now);
    const message = next.message.draw(screen.message, paint, (key) => resized.has(key));
    const top = topOf(next.tabCounts.draw(cells, new Map, now, true), refusal?.text ?? null);
    return {
      ...slidingPage({
        ...pane([]),
        memory: next,
        rows: [{ key: "message", draw: message.draw }],
        els: (views) => messagePageEls({ top: top(), paint: topPaint(), message: views })
      }),
      isShort: false,
      pickedAgain: () => null,
      picksAgainAt: () => slideEndsAt(next.slide),
      shown: showed,
      drew: () => {
        next.boxes.drew();
        next.insets.drew(now);
        const wakes = [next.fades.drew(), message.nextAt, refusal?.endsAt ?? null].filter((at) => at !== null);
        return wakes.length > 0 ? Math.min(...wakes) : null;
      }
    };
  }
  next.message.forget();
  const shown = isHelpShown ? helpBlocks(helpVersionOf(page.readSession)) : scoped ? [
    ...pages.top.is === "all" ? terminalNotes(host.atTerminal) : [],
    ...bannerBlocks(scoped.banners),
    ...scoped.blocks
  ] : screen?.is === "message" && runBlocks !== null ? messagePageBlocks(screen.message, runBlocks, ui.tab) : inbox?.blocks ?? [];
  next.blocks = shown;
  next.hints = fieldHints(shown);
  const thisDraw = drawOf(activeTab, inbox?.waits ?? [], isInboxShown ? page.queue.outs : [], isInboxShown ? page.read : null);
  const isAnswer = isInboxShown && isAnswerDraw(last.lastDraw, thisDraw, page.entry?.view ?? null);
  next.lastDraw = thisDraw;
  const isOwnMove = host.movedAt > last.tracks.drawnAt;
  const isInput = isAnswer || isOwnMove;
  isForming = next.heights.isForming(isFirst, now, isInput);
  const lastAbove = isFirst ? NO_LINES_ABOVE : last.linesAbove;
  const isAnsweredOnly = isAnswer && !isOwnMove;
  yield;
  const held = holdLinesAbove(shown, lastAbove, now, isForming, isOwnMove, next.fades);
  yield;
  const fetched = yield* next.fetched.drew(isInboxShown ? page.readSession : null, isAnswer, now);
  const moved = yield* moveRows(held.blocks, last.tracks, now, isFirst, isInput, next.heights, fetched, isForming, isAnsweredOnly);
  yield;
  next.linesAbove = heldAsDrawn(held, lastAbove, moved);
  paint.next = next.nextLine.draw(isInboxShown ? pages : null, shown, now, isFirst, host.sight, next.heights);
  next.tracks = moved.tracks;
  next.tracksOf = tracksOf;
  paint.motion = moved.motion;
  const refusal = host.notice.draw((id) => shown.some((b) => b.id === id), now);
  const top = topOf(next.tabCounts.draw(cells, moved.motion, now, isFirst), refusal?.text ?? null);
  const read = ui.tab === "overview" ? page.readSession : null;
  const room = moved.nextAt === null ? paint.listRoom : null;
  status.drew(inbox ? statusDrawn(page.entry, read, inbox.view, moved.blocks, next.heights, room) : null, now);
  next.timeLeft = timeLeftDraws(moved.blocks, last.timeLeft, now);
  paint.timeLeft = next.timeLeft;
  const pagePlace = page.homeKey === null ? "all" : host.scroll?.placeOf(page.homeKey, ui.tab) ?? "all";
  paint.selected = selectedIn(shown);
  const { revealed } = page;
  const comesInto = () => isInboxShown && revealed?.tab === ui.tab ? revealed.id : pages.cameFrom(moved.blocks);
  next.unseen.look(isHelpShown ? null : host.scroll?.readAt(pagePlace) ?? null);
  let { near } = next;
  if (listScroll) {
    const heightBeforeRead = (next.listHeight ?? window.viewport_size().height) / zoom;
    const wrapsAt = `${host.paneWidth} ${zoom}`;
    paint.wasLeftOut = leftOutOf(near);
    paint.partsOf = (items) => {
      const read = listScroll.readAt(pagePlace);
      const height = read.height > 0 ? read.height : heightBeforeRead;
      const aim = listScroll.aimIn(pagePlace, paint.selected, rowSteps) ?? (isNewPage ? comesInto() : null);
      const listView = { place: pagePlace, y: read.y, height, start: EDGE, end: END_SPACE, aim, wrapsAt };
      const isAgain = near !== next.near;
      return near.partsOf(items, listView, moved.tracks, isAgain ? Date.now() : now, isNewPage && !isAgain);
    };
  } else
    next.near.forget();
  const listInput = (listCx) => {
    steps.acted();
    if (list)
      return list.useList();
    if (runRows)
      under?.list.useList();
    const isNew = Date.now() - (page.ui.listInput?.last ?? 0) >= LIST_INPUT_STEP_MS;
    if (isNew && isInboxShown)
      page.apply([{ type: "list-input" }], listCx);
  };
  const listPlace = isHelpShown ? "help" : pagePlace;
  const startsOver = host.scroll?.startsOver ?? [];
  yield;
  const spaced = yield* spacedRows(moved.blocks, paint, blockEl);
  const leavesOutRows = isShort && next.near.nextAt !== null;
  const isAtRest = () => {
    const ownWakes = [held.nextAt, next.nextLine.nextAt, next.tabCounts.nextAt, next.insets.nextAt, next.reflow.nextAt];
    return !isShort && nextDrawAt(now, moved, ownWakes) === null && next.fades.isAtRest(Date.now(), Object.values(SCROLL_FADES));
  };
  const canTakeSizes = () => !isForming && !next.heights.wasForming && takesSizes(moved.motion, next.heights);
  const heldField = () => {
    const { input } = host;
    const isForPage = input !== null && !isHelpShown && input.owner === pages.fieldOwner;
    return isForPage && !hasField(moved.blocks, input.rowId) ? input.state : null;
  };
  const pageOf = (rows, memory) => ({
    ...slidingPage({
      ...pane(shown),
      memory,
      rows,
      els: (rowViews, isLeaving) => listPageEls({
        top: top(),
        listPlace,
        rows: rowViews,
        isLeaving,
        heldField: isLeaving ? null : heldField(),
        paint: topPaint(),
        own: inputCx,
        scrolling: (eventCx) => steps.scrollContextOf(eventCx),
        scroll: host.scroll,
        onListHeight: (size, sizeCx) => takeListHeight(host, memory, size.height, paneCx(sizeCx)),
        onListUse: listInput,
        onListClick: takeKeys
      })
    }),
    isShort: leavesOutRows || isShort && sight.isNextAtRest,
    pickedAgain: () => listScroll && isAtRest() && canTakeSizes() ? pickAgain(memory) : null,
    picksAgainAt: () => slideEndsAt(memory.slide) ?? (leavesOutRows ? null : memory.near.nextAt),
    shown: (shownCx) => {
      const isPickedAgain = memory !== next;
      const { selected } = paint;
      host.scroll?.drew(steps.scrollContextOf(shownCx), listPlace, {
        blocks: moved.blocks,
        rows,
        selected,
        rowSteps,
        isMoving: !isAtRest()
      }, isPickedAgain ? null : comesInto(), isPickedAgain ? [] : startsOver);
      if (isPickedAgain)
        return;
      page.drew(isInboxShown ? revealed : null, paneCx(shownCx));
      showed(shownCx);
    },
    drew: () => {
      next.boxes.drew();
      next.insets.drew(now);
      return nextDrawAt(now, moved, [
        next.fades.drew(),
        held.nextAt,
        next.nextLine.nextAt,
        next.tabCounts.nextAt,
        next.insets.nextAt,
        next.reflow.nextAt,
        scoped?.wakeAt ?? null,
        runRows?.wakeAt ?? null,
        refusal?.endsAt ?? null
      ]);
    }
  });
  const pickAgain = function* (last) {
    near = copied(last.near);
    paint.wasLeftOut = leftOutOf(near);
    const memory = { ...next, near, unseen: copied(next.unseen), slide: pagesAt(last.slide, Date.now()) };
    return pageOf(yield* spaced.pickAgain(memory.unseen), memory);
  };
  return pageOf(spaced.rows, next);
}

// src/paint-steps.ts
import { div as div40 } from "gpui-kit";

// src/paint-context.ts
function paneContext(cx, ask, askLater = ask) {
  const later = (run) => (own) => run(paneContext(own, askLater));
  const { timer } = cx;
  const spawn = (body) => cx.spawn(later(body));
  const startTask = (body, refused) => {
    try {
      spawn(body);
    } catch (e) {
      refused(String(e));
    }
  };
  return Object.create(cx, {
    notify: {
      value: () => {
        ask();
        cx.notify();
      }
    },
    spawn: { value: spawn },
    startTask: { value: startTask },
    timer: {
      value: {
        after: (ms, run) => timer.after(ms, later(run)),
        every: (ms, run) => timer.every(ms, later(run))
      }
    }
  });
}
function handedTask(hand, start) {
  let task = null;
  let isCancelled = false;
  const tryStart = (own) => {
    if (isCancelled)
      return;
    try {
      task = start(own);
    } catch {
      hand(tryStart, true);
    }
  };
  hand(tryStart);
  return {
    cancel: () => {
      isCancelled = true;
      task?.cancel();
    },
    is_done: () => task?.is_done() ?? false
  };
}
function rowContext(cx, ask, hand) {
  const spawn = (body) => handedTask(hand, (own) => own.spawn(body));
  const startTask = (body, refused) => hand((own) => own.startTask(body, (reason) => refused(reason, own)));
  return Object.create(cx, {
    notify: { value: ask },
    spawn: { value: spawn },
    startTask: { value: startTask },
    timer: {
      value: {
        after: (ms, run) => {
          const at = Date.now() + ms;
          return handedTask(hand, (own) => own.timer.after(Math.max(0, at - Date.now()), run));
        },
        every: (ms, run) => handedTask(hand, (own) => own.timer.every(ms, run))
      }
    }
  });
}

// src/paint-row-ends.ts
class RowEnds {
  ends = new Map;
  set({ key, endsAt }, view, cx) {
    if (endsAt === undefined || endsAt <= Date.now() || this.ends.get(key) === endsAt)
      return;
    const drawAnew = (own) => {
      if (this.ends.get(key) === endsAt)
        this.ends.delete(key);
      const shown = view();
      if (shown)
        own.notify(shown);
    };
    try {
      cx.timer.after(endsAt - Date.now(), drawAnew);
      this.ends.set(key, endsAt);
    } catch {}
  }
}

// src/paint-row-view.ts
import { View } from "gpui-kit";

class RowView extends View {
  draw = null;
  init(props) {
    this.draw = props.draw;
  }
  render() {
    if (this.draw === null)
      throw new Error("a row drawn before its init");
    return this.draw();
  }
}

// src/step-tries.ts
var CALL_LIMIT_MS = 500;
var WAITS_MS = [150, 500, 1500, 5000, 1e4];
var LONGEST_WAIT_MS3 = 1e4;
var waitAfter2 = (cuts) => WAITS_MS[Math.max(0, cuts - 1)] ?? LONGEST_WAIT_MS3;
var INPUT_PAUSE_MS = 2 * CALL_LIMIT_MS;
var HIDDEN_AFTER_MS = 1000;

class StepTries {
  timer = null;
  running = null;
  cuts = 0;
  cutAt = -Infinity;
  isAfterCut = false;
  longerAt = -Infinity;
  isHeard = false;
  heardAt = -Infinity;
  wokenAt = null;
  starts(part, cx) {
    this.running = part;
    this.set(CALL_LIMIT_MS, cx, (own) => this.sawOutside(own));
  }
  sawOutside(cx) {
    const { running } = this;
    if (running === null)
      return;
    this.running = null;
    if (running === "page")
      this.isAfterCut = true;
    this.cuts += 1;
    this.cutAt = Date.now();
    this.wakeIn(waitAfter2(this.cuts), cx);
  }
  isShort() {
    return this.isAfterCut || Date.now() < this.longerAt;
  }
  ends() {
    this.running = null;
    this.close();
  }
  finished(isShort) {
    if (!isShort) {
      this.startOver();
      this.isHeard = false;
    } else if (this.isAfterCut)
      this.longerAt = Date.now() + waitAfter2(this.cuts);
    this.isAfterCut = false;
    this.cutAt = -Infinity;
    this.ends();
  }
  heard() {
    const isPaused = Date.now() - this.heardAt > INPUT_PAUSE_MS;
    this.heardAt = Date.now();
    if (this.isHeard && !isPaused)
      return;
    this.isHeard = true;
    this.startOver();
  }
  startOver() {
    this.cuts = 0;
    this.longerAt = -Infinity;
  }
  msUntilNext() {
    return Math.max(0, this.cutAt + waitAfter2(this.cuts) - Date.now());
  }
  wakeAt(at, isShort, cx) {
    const wakesAt = Math.min(at ?? Infinity, isShort ? this.longerAt : Infinity);
    if (wakesAt < Infinity)
      this.wakeIn(Math.max(0, wakesAt - Date.now()), cx);
  }
  isWoken() {
    const { wokenAt } = this;
    this.wokenAt = null;
    if (wokenAt !== null && Date.now() - wokenAt > HIDDEN_AFTER_MS)
      this.startOver();
    return wokenAt !== null;
  }
  close() {
    this.timer?.cancel();
    this.timer = null;
  }
  wakeIn(ms, cx) {
    this.set(ms, cx, (own) => {
      this.wokenAt = Date.now();
      own.notify();
    });
  }
  set(ms, cx, run) {
    this.close();
    this.timer = cx.timer.after(ms, run);
  }
}

// src/paint-steps.ts
var CALL_MS = 50;
var MOST_DROPPED = 2;
var PANE = "the pane itself";
var MOST_DRAWS_AGAIN = 3;
var newView = (cx, Class, props) => cx.new(Class, props);

class PaneSteps {
  work;
  latest = null;
  onScreen = null;
  rows = new Map;
  shows = new Map;
  tries = new StepTries;
  half = null;
  dropped = 0;
  isAsked = true;
  isAnew = true;
  isTimerForRows = false;
  nextStep = null;
  factsOfStep = "";
  moves = { made: 0, toPage: 0, inStep: 0, onScreen: 0 };
  wasFocused = null;
  handed = [];
  wake = null;
  going = new Set;
  cutDraws = 0;
  isDrawAgainSet = false;
  stuck = new Set;
  replaced = [];
  ends = new RowEnds;
  isInRow = false;
  constructor(work) {
    this.work = work;
  }
  get page() {
    return this.latest?.page ?? null;
  }
  get isUndrawn() {
    return this.latest !== null && !this.latest.isDrawn;
  }
  init(cx) {
    if (!this.work.isChecking()) {
      this.wakeOnAsk(cx);
      cx.timer.every(LOOK_TICK_MS, (own) => this.stepHidden(own));
    }
    if (!this.work.isPlaced())
      return;
    this.tries.starts("prepare", cx);
    this.step(cx, Date.now());
  }
  wakeOnAsk(cx) {
    cx.spawn(async (paneCx) => {
      for (;; ) {
        await new Promise((resolve) => {
          this.wake = resolve;
        });
        paneCx.notify();
      }
    });
  }
  stepHidden(cx) {
    const isPageDue = this.isAsked && this.half === null;
    if (!isPageDue || !this.work.sight.takesHiddenPage(Date.now(), () => this.work.isPlaced()))
      return;
    this.work.hide();
    this.setStep(cx);
  }
  contextOf(cx) {
    return paneContext(cx, () => this.askFromPane());
  }
  askFromPane() {
    this.askAnew();
    this.work.sight.drawAsked(Date.now());
  }
  inputContextOf(cx) {
    return paneContext(cx, () => this.askForInput(), () => this.askFromPane());
  }
  inRow(cx, run) {
    const ask = () => {
      this.askForInput();
      this.wakePane();
    };
    this.isInRow = true;
    this.acted();
    run(rowContext(cx, ask, (task, isAgain) => this.hand(task, isAgain)));
    this.isInRow = false;
  }
  acted() {
    const couldSort = this.work.sight.acted();
    if (couldSort && this.half !== null)
      this.askAnew();
  }
  scrollContextOf(cx) {
    return paneContext(cx, () => {
      this.isAsked = true;
      this.tries.heard();
    });
  }
  sized(isDrawDue) {
    if (this.half !== null)
      this.askAnew();
    else if (isDrawDue)
      this.isAsked = true;
    else
      return;
    this.wakePane();
  }
  dropHalf() {
    if (this.half === null)
      return;
    this.half = null;
    this.dropped += 1;
  }
  hand(task, isAgain = false) {
    this.handed.push(task);
    if (!isAgain)
      this.wakePane();
  }
  startHanded(cx) {
    for (let left = this.handed.length;left > 0; left -= 1)
      this.handed.shift()?.(cx);
  }
  releaseOnceDrawn(held) {
    this.going.add(held);
  }
  close() {
    this.tries.close();
  }
  wakePane() {
    const { wake } = this;
    this.wake = null;
    wake?.();
  }
  render(cx) {
    this.tries.sawOutside(cx);
    this.isInRow = false;
    if (this.work.sight.drew(Date.now())) {
      this.page?.rest();
      this.work.cameBack(this.contextOf(cx));
      this.askAnew();
    }
    const { latest } = this;
    if (!this.work.isChecking())
      this.setCalls(cx);
    if (latest === null)
      return div40();
    const { page, undrawn } = latest;
    const screen = page.screen(page.rows.map((row) => this.viewOf(row.key)));
    if (undrawn.has(PANE)) {
      this.onScreen = page;
      this.moves.onScreen = this.moves.inStep;
      page.shown(cx);
      if (latest.isAllNew)
        latest.leaving = [...this.going];
      undrawn.delete(PANE);
      this.stuck.delete(PANE);
    }
    return screen;
  }
  setCalls(cx) {
    if (this.handed.length > 0)
      cx.timer.after(0, (own) => this.startHanded(this.contextOf(own)));
    if (this.isUndrawn)
      cx.timer.after(0, (own) => this.drew(own));
    else if (this.facts() !== this.factsOfStep)
      this.askAnew();
    this.hearFocus();
    this.setStep(cx);
  }
  hearFocus() {
    const focused = this.work.focused();
    if (focused !== this.wasFocused)
      this.tries.heard();
    this.wasFocused = focused;
  }
  facts() {
    return this.work.facts();
  }
  askAnew() {
    this.dropHalf();
    this.askWhole();
  }
  askForInput() {
    this.work.sight.used(Date.now());
    this.askAnew();
    this.tries.heard();
  }
  askWhole() {
    this.isAsked = true;
    this.isAnew = true;
  }
  viewOf(key) {
    const view = this.rows.get(key);
    if (view === undefined)
      throw new Error(`no view for the row ${key}`);
    return view;
  }
  drawRow(key) {
    const draw = this.latest?.draws.get(key);
    const el = draw?.() ?? div40();
    if (draw)
      this.shows.set(key, draw);
    this.latest?.undrawn.delete(key);
    this.stuck.delete(key);
    return el;
  }
  moved(isToPage = false) {
    this.moves.made += 1;
    if (isToPage)
      this.moves.toPage = this.moves.made;
  }
  get isPageBehind() {
    return this.moves.toPage > this.moves.onScreen;
  }
  isBehind(blockId) {
    if (this.moves.made !== this.moves.onScreen)
      return true;
    const row = this.onScreen?.rows.find((r) => r.blockId === blockId);
    return row !== undefined && this.shows.get(row.key) !== row.draw;
  }
  setStep(cx) {
    if (this.tries.isWoken()) {
      if (this.isTimerForRows)
        this.isAsked = true;
      else
        this.askWhole();
    }
    if (this.isAsked)
      this.stepIn(this.tries.msUntilNext(), cx);
  }
  stepIn(ms, cx) {
    const at = Date.now() + ms;
    if (this.nextStep !== null && this.nextStep.at <= at)
      return;
    this.nextStep?.timer.cancel();
    this.nextStep = { at, timer: cx.timer.after(ms, (own) => this.stepIfAsked(own)) };
  }
  stepIfAsked(cx) {
    const startedAt = Date.now();
    this.nextStep = null;
    this.tries.sawOutside(cx);
    const { half } = this;
    if (half !== null)
      return this.goOn(half, cx, startedAt);
    const isWaitingForDraw = this.isUndrawn && !this.work.sight.isOut;
    if (!this.isAsked || isWaitingForDraw || !this.work.isPlaced())
      return;
    if (this.tries.msUntilNext() > 0)
      return this.setStep(cx);
    const pickedAgain = this.pickedAgain();
    if (pickedAgain !== null) {
      this.isAsked = false;
      return this.goOn(pickedAgain, cx, startedAt);
    }
    this.tries.starts("prepare", cx);
    if (!this.work.prepare(this.contextOf(cx)))
      return this.step(cx, startedAt);
    this.tries.ends();
    this.stepIn(0, cx);
  }
  pickedAgain() {
    const isWhole = this.isAnew || this.tries.isShort() || this.facts() !== this.factsOfStep;
    return isWhole ? null : this.page?.pickedAgain() ?? null;
  }
  step(cx, startedAt) {
    this.isAsked = false;
    this.isAnew = false;
    this.factsOfStep = this.facts();
    this.moves.inStep = this.moves.made;
    this.goOn(this.work.workOut(this.contextOf(cx), this.tries.isShort()), cx, startedAt);
  }
  goOn(work, cx, startedAt) {
    this.tries.starts("page", cx);
    const isBegun = this.half === work;
    this.half = null;
    const hasDroppedMost = this.dropped >= MOST_DROPPED;
    if (hasDroppedMost)
      this.dropped = 0;
    const isInOneCall = hasDroppedMost || this.work.isChecking();
    const until = isInOneCall ? Infinity : startedAt + CALL_MS;
    let part = isBegun ? work.next() : null;
    while (part?.done !== true && Date.now() < until)
      part = work.next();
    if (part?.done === true)
      return this.show(part.value, cx);
    this.tries.ends();
    this.half = work;
    this.stepIn(0, cx);
  }
  show(page, cx) {
    this.dropped = 0;
    const draws = new Map(page.rows.map((row) => [row.key, row.draw]));
    const changed = [...draws].flatMap(([key, draw]) => this.isDrawnBy(key, draw) ? [] : [key]);
    for (const key of changed) {
      const kept = this.rows.get(key);
      const isStuck = this.stuck.has(key);
      if (kept && isStuck)
        this.replaced.push(kept);
      if (kept && !isStuck)
        cx.notify(kept);
      else
        this.rows.set(key, newView(cx, RowView, { draw: () => this.drawRow(key) }));
    }
    const undrawn = new Set([PANE, ...changed]);
    const isAllNew = changed.length === draws.size;
    this.latest = { page, draws, undrawn, isDrawn: false, isAllNew, leaving: [] };
    this.tries.finished(page.isShort);
    cx.notify();
    if (!this.work.isChecking())
      for (const row of page.rows)
        this.ends.set(row, () => this.rows.get(row.key), cx);
  }
  isDrawnBy(key, draw) {
    const { latest } = this;
    return latest !== null && latest.draws.get(key) === draw && !latest.undrawn.has(key);
  }
  drew(cx) {
    const { latest } = this;
    if (latest === null || latest.isDrawn)
      return;
    const { undrawn } = latest;
    const isWaiting = [...undrawn].some((key) => !this.stuck.has(key));
    if (isWaiting && this.cutDraws < MOST_DRAWS_AGAIN)
      return this.setDrawAgain(cx);
    for (const key of undrawn)
      this.stuck.add(key);
    this.cutDraws = undrawn.size === 0 ? 0 : this.cutDraws + 1;
    const tryAt = undrawn.size === 0 ? null : Date.now() + waitAfter2(this.cutDraws);
    this.isTimerForRows = false;
    if (undrawn.has(PANE)) {
      latest.isDrawn = true;
      this.tries.wakeAt(tryAt, false, cx);
      return this.setStep(cx);
    }
    this.tries.starts("drew", cx);
    for (const [key, view] of this.rows) {
      if (latest.draws.has(key))
        continue;
      this.rows.delete(key);
      this.shows.delete(key);
      view.release();
    }
    for (const view of this.replaced.splice(0))
      view.release();
    for (const held of undrawn.size === 0 ? latest.leaving : []) {
      this.going.delete(held);
      held.release();
    }
    const wakeAt = Math.min(latest.page.drew(this.contextOf(cx)) ?? Infinity, tryAt ?? Infinity);
    const rowsAt = latest.page.picksAgainAt() ?? Infinity;
    latest.isDrawn = true;
    this.tries.ends();
    this.isTimerForRows = rowsAt < wakeAt;
    this.tries.wakeAt(Math.min(wakeAt, rowsAt), latest.page.isShort, cx);
    if (this.facts() !== this.factsOfStep)
      this.askAnew();
    this.setStep(cx);
  }
  setDrawAgain(cx) {
    if (this.isDrawAgainSet)
      return;
    this.isDrawAgainSet = true;
    this.cutDraws += 1;
    cx.timer.after(waitAfter2(this.cutDraws), (own) => this.drawAgain(own));
  }
  drawAgain(cx) {
    this.isDrawAgainSet = false;
    if (!this.isUndrawn)
      return;
    for (const key of this.latest?.undrawn ?? []) {
      const view = this.rows.get(key);
      if (view)
        cx.notify(view);
    }
    cx.notify();
  }
}

// src/cached-session.ts
var NOTHING_HEARD = { heldChanges: 0, isUnreachable: false, marks: null };

class CachedSession {
  stored;
  heard = NOTHING_HEARD;
  tries = new CutTries;
  summary;
  summarized = 0;
  summarizedPresses;
  pressed = null;
  constructor(listed, stored, now) {
    this.stored = stored;
    Object.assign(this, listed);
    this.summary = emptySummary({ ...listed, unreachable: null });
    this.summarizedPresses = listed.queue.shown;
    if (stored.revision > 0)
      summarize(this, now);
  }
  get isPressedSince() {
    return this.summarizedPresses !== this.queue.shown;
  }
  get held() {
    return this.stored.held;
  }
  get readable() {
    return this.stored.readable;
  }
  get view() {
    return this.stored.view;
  }
}

// src/settled-views.ts
var rowsIn2 = new WeakMap;
function rowsOf(view) {
  if (view === null)
    return [];
  const rows = rowsIn2.get(view) ?? settledRowsOf(view);
  rowsIn2.set(view, rows);
  return rows;
}
var rowsOnTheirWay = (entry) => rowsOf(entry.pressed?.view ?? entry.view);
var lastPlaced = new WeakMap;
function lastPlacedAt(read) {
  const at = lastPlaced.get(read) ?? placingTimes(read.session).reduce((last, t) => Math.max(last, t.at), 0);
  lastPlaced.set(read, at);
  return at;
}

class SettledViews {
  ui = freshUi(HERDR_LOOK);
  broughtBack = new Set;
  kept = new Map;
  leave() {
    if (this.ui.shownSince === null)
      return;
    this.ui = { ...closed(this.ui), isVisible: true };
    this.broughtBack = new Set;
    for (const key of [...this.kept.keys()])
      this.drop(key);
  }
  use(now) {
    if (now - (this.ui.listInput?.last ?? 0) < LIST_INPUT_STEP_MS)
      return;
    this.ui = { ...this.ui, listInput: withListInput(this.ui.listInput, now) };
  }
  bringBack(blockId) {
    this.broughtBack = new Set([...this.broughtBack, blockId]);
  }
  holdsFor(press, now) {
    return press.action === "undo" ? holdsOf(this.ui, now) : NO_HOLDS;
  }
  buildPart(entries, cx) {
    const now = Date.now();
    if (this.ui.shownSince === null)
      this.ui = opened(this.ui, now);
    const listed = new Set(entries.filter((e) => this.mayHold(e, now)));
    for (const [key, { entry }] of [...this.kept])
      if (!listed.has(entry))
        this.drop(key);
    for (const entry of listed) {
      const { cache } = this.kept.get(entry.sessionKey) ?? this.start(entry);
      if (cache.buildPart(cx))
        return true;
      cache.prepare(cx);
    }
    return false;
  }
  rowsBySession(entries) {
    return new Map([...entries].flatMap((entry) => {
      const rows = this.rowsFor(entry);
      return rows.length > 0 ? [[entry.sessionKey, rows]] : [];
    }));
  }
  rowsFor(entry) {
    const kept = this.kept.get(entry.sessionKey);
    const shown = this.shownOf(entry);
    const onTheirWay = rowsOnTheirWay(entry);
    if (kept?.entry !== entry || shown === null)
      return onTheirWay;
    const view = kept.cache.keptView(shown);
    if (view !== null)
      return rowsOf(view);
    const sentIds = new Set(onTheirWay.map(({ row }) => row.id));
    const others = rowsOf(kept.cache.lastView).filter(({ row }) => !sentIds.has(row.id));
    return others.length === 0 ? onTheirWay : [...onTheirWay, ...others];
  }
  shownOf({ readable: read, queue, machine }) {
    return read === null ? null : { read, ui: this.ui, shown: queue.shown, machine };
  }
  start(entry) {
    const kept = { entry, cache: new ViewCache(() => this.shownOf(entry)) };
    this.kept.set(entry.sessionKey, kept);
    return kept;
  }
  drop(key) {
    this.kept.get(key)?.cache.rest();
    this.kept.delete(key);
  }
  mayHold(entry, now) {
    const { readable, queue, sessionKey } = entry;
    if (readable === null || entry.ended)
      return false;
    const isKept = this.kept.get(sessionKey)?.entry === entry && this.rowsFor(entry).length > 0;
    const isJustSettled = now - lastPlacedAt(readable) < SETTLED_MS;
    return isKept || isJustSettled || queue.shown.length > 0 || rowsOnTheirWay(entry).length > 0;
  }
}

// src/entry-reads.ts
var pressesOf = ({ queue: { lines, outs } }) => JSON.stringify([lines, outs.map((o) => [o.rowId, o.shown, o.pending])]);
var marksOf = (entry) => {
  const sent = rowsOnTheirWay(entry).map(({ row, state }) => [row.id, state]);
  return JSON.stringify([isUnread(entry), unreadableOf(entry.held.read), isHeldNotTakingPresses(entry), sent]);
};
var isSameSummary = (a, b) => a === b || JSON.stringify({ ...a, writtenAt: 0 }) === JSON.stringify({ ...b, writtenAt: 0 });
function isUnread(entry) {
  return entry.held.read === null && entry.readable === null && entry.held.unreachable === null;
}
async function hearStored(entry, clock, hooks, isNewest = () => true) {
  const { stored, queue, sessionKey, summary, heard } = entry;
  const { revision } = stored;
  const isRetelling = entry.tries.isCut;
  if (!entry.tries.isDue(revision, Date.now()))
    return;
  const inStep = async (work) => {
    const step = await ownStep(work, clock);
    if (step === null)
      entry.tries.cutOff(revision, Date.now());
    return step !== null && isNewest();
  };
  const presses = pressesOf(entry);
  while (entry.heard.heldChanges !== stored.heldChanges) {
    let heldChanges = stored.heldChanges;
    const isTold = await inStep(() => {
      if (!isNewest())
        return;
      heldChanges = stored.heldChanges;
      queue.copies.took(stored.held.read);
      hooks.held?.(sessionKey, entry.homeKey);
    });
    if (!isTold)
      return;
    entry.heard = { ...entry.heard, heldChanges };
  }
  const { read, unreachable } = stored.held;
  entry.heard = { ...entry.heard, isUnreachable: unreachable !== null };
  const { view } = stored;
  const isAnswered = read?.is === "read" && view !== null && unreachable === null;
  if (isAnswered && heard.isUnreachable)
    queue.restartWaits();
  const isSettling = isAnswered && queue.isAwaiting();
  if (isSettling) {
    await queue.settle(view, read.lastPress, read.envelope.agent, clock.timer);
    if (!isNewest())
      return;
  }
  if (entry.summarized !== stored.revision || entry.isPressedSince || isSettling || isRetelling) {
    const isSummarized = await inStep(() => {
      summarize(entry, Date.now());
      if (isSettling || isRetelling)
        hooks.settled?.(sessionKey, entry.homeKey);
    });
    if (!isSummarized)
      return;
  }
  entry.tries.finished();
  const marks = marksOf(entry);
  const isChanged = isRetelling || marks !== heard.marks || pressesOf(entry) !== presses || !isSameSummary(entry.summary, summary);
  entry.heard = { ...entry.heard, marks };
  if (isChanged)
    hooks.changed?.();
}

// src/terminal-records.ts
function terminalRecordsOf(listed, inSpaces) {
  const tabById = new Map;
  for (const space of inSpaces) {
    for (const tab of space.tabs)
      tabById.set(tab.id, tab);
  }
  return listed.map(({ address, parent, title, name, cwd, labels, program, foreground, state, status, report }) => {
    const tabId = labels?.["herdr.tab"];
    const tab = tabId ? tabById.get(tabId) : undefined;
    return {
      address,
      parent: typeof parent === "string" ? parent : null,
      tabName: tab ? tab.named ? tab.name ?? null : null : undefined,
      title: typeof title === "string" ? title : null,
      name: typeof name === "string" ? name : null,
      cwd: typeof cwd === "string" ? cwd : null,
      labels,
      program,
      foreground,
      state,
      status,
      report
    };
  });
}
function liveTerminalOf(t) {
  const machine = machineOf(t.address);
  const sessionId = t.labels?.[SESSION_LABEL];
  const hasEnded = t.state !== "live" || t.program?.shell === true;
  return {
    address: t.address,
    host: machine ?? "local",
    ref: delegateRef(t.name || t.address.slice(t.address.indexOf("/") + 1)),
    sessionKey: sessionId === undefined ? null : sessionKeyOf2("herdr", hostOf(machine), sessionId),
    isBlocked: !hasEnded && isBlockedState(t.status)
  };
}

// src/press-target.ts
var readTarget = (read) => ({
  terminal: read.envelope.terminal,
  projectFolder: read.projectFolder,
  agent: read.envelope.agent,
  isNotTakingPresses: read.isNotTakingPresses
});

// src/row-lines.ts
class RowLines {
  all = {};
  fadesAtOf = new Map;
  clear(rowId) {
    if (this.all[rowId] === undefined)
      return;
    const { [rowId]: _removed, ...others } = this.all;
    this.all = others;
  }
  set(rowId, line) {
    const was = this.all[rowId];
    const now = was?.unsent === undefined ? line : besideUnsent(line, { ...was, text: was.unsent });
    if (now === null)
      this.clear(rowId);
    else
      this.all = { ...this.all, [rowId]: now };
  }
  fadeAt(line, at) {
    this.fadesAtOf.set(line, at);
  }
  nextFadeAt() {
    if (this.fadesAtOf.size === 0)
      return null;
    let next = null;
    for (const line of Object.values(this.all)) {
      const at = this.fadesAtOf.get(line);
      if (at !== undefined && (next === null || at < next))
        next = at;
    }
    return next;
  }
  nextTintStepAt(now) {
    if (this.fadesAtOf.size === 0)
      return null;
    const steps = Object.values(this.all).flatMap((line) => this.fadesAtOf.has(line) && line.source.is === "local" && isDoneResult(line.source) ? tintStepsAfter(line.source.result.at, now) : []);
    return steps.length ? Math.min(...steps) : null;
  }
  fade(now) {
    if (this.fadesAtOf.size === 0)
      return;
    for (const [rowId, line] of Object.entries(this.all))
      if ((this.fadesAtOf.get(line) ?? Infinity) <= now)
        this.set(rowId, null);
    const shown = new Set(Object.values(this.all));
    for (const line of this.fadesAtOf.keys())
      if (!shown.has(line))
        this.fadesAtOf.delete(line);
  }
}

// ../core/remote/herdr-press-write.ts
function pressFileText(id, pressedAt, press, holds, result = null, when = []) {
  const { replies, discarded, shownSince, listInput } = holds;
  return JSON.stringify({
    format: HERDR_FORMAT,
    id,
    pressedAt,
    press,
    holds: { replies, discarded, shownSince, listInput },
    ...result ? { result } : {},
    ...when.length > 0 ? { when } : {}
  });
}

// src/press-queue.ts
var refusedOutcome = (error, isMadeAgain) => ({
  error,
  note: null,
  isUnconfirmed: false,
  ...isMadeAgain ? { isMadeAgain } : {}
});
var endKey = (sender, uiPressId) => `${sender} ${uiPressId}`;

class PressQueue {
  io;
  outs = [];
  shown = [];
  rowLines = new RowLines;
  copies = new CommandCopies;
  ended = [];
  answered = 0;
  lastExpiresAt = 0;
  unread = new Set;
  newest = new Map;
  settling = Promise.resolve();
  settlingNow = null;
  constructor(io) {
    this.io = io;
  }
  keep(outs) {
    this.outs = outs;
    const shown = outs.flatMap((o) => o.shown ? [o.shown] : []);
    const isSame = shown.length === this.shown.length && shown.every((s, i) => s === this.shown[i]);
    if (!isSame)
      this.shown = shown;
  }
  get lines() {
    return this.rowLines.all;
  }
  send(target, press, o) {
    const { effects, label, kind, reply, sender, uiPressId } = o;
    const rowId = pressRowId(press);
    const refuse = (reason) => {
      this.endUntaken(sender, uiPressId, rowId, reason);
      o.onTaken?.();
      return { is: "refused" };
    };
    if ("refusal" in target)
      return refuse(target.refusal);
    const isRunHereOnly = kind === "local" && isRunHere(effects, target.projectFolder, target.machine, target.appHome);
    if (target.isNotTakingPresses && !isRunHereOnly)
      return refuse(notTakingPressesReason(target.agent));
    const onRow = this.outs.filter((o) => o.rowId === rowId);
    if (isButtonOut(this.outs, press))
      return refuse("the last press of this button has not finished.");
    const now = this.io.now();
    const pressId = newPressId(now, this.io.random());
    const pending = unshownPressFeedback(kind, effects, now);
    const deadlines = target.when.flatMap((c) => c.kind === "expires-at" ? [c.at] : []);
    const expiresAt = Math.min(now + PRESS_LIFETIME_MS, ...deadlines);
    this.lastExpiresAt = Math.max(this.lastExpiresAt, expiresAt);
    const out = {
      pressId,
      sender,
      uiPressId,
      rowId,
      path: pressPath(target.appHome, target.sessionId, pressId),
      action: outAction2(press),
      kind,
      label,
      ...reply !== undefined ? { reply } : {},
      pending,
      result: null,
      machine: target.machine,
      before: rowSignature(target.view, rowId),
      isStarted: false,
      isWritten: false,
      expiresAt,
      waitingSince: null,
      isTaken: false,
      shown: isShownAtPress(press, kind) ? { press, at: now } : null,
      behind: onRow.at(-1)?.pressId ?? null,
      ...!isPrPress(press) && savesLastAction(press) ? { lastAtPress: target.view.lastActions[rowId]?.at ?? null } : {}
    };
    this.keep([...this.outs, out]);
    for (const key of [rowId, againKeyOf(press)])
      this.newest.set(key, endKey(sender, uiPressId));
    o.onTaken?.();
    this.rowLines.clear(rowId);
    return {
      is: "sent",
      finish: (runHere, ran) => this.finish(out, now, target, press, effects, runHere, ran),
      drop: (why) => this.drop(out, why)
    };
  }
  async finish(out, pressedAt, target, press, effects, runHere, ran) {
    if (!this.outs.includes(out))
      return;
    const pending = out.pending?.is === "local" ? out.pending.result : null;
    let failed;
    try {
      if (pending && isRunHere(effects, target.projectFolder, target.machine, target.appHome)) {
        out.isStarted = true;
        out.waitingSince = this.io.now();
        out.result = await runHere(effects, pending);
        ran();
        if (!this.outs.includes(out))
          return;
      }
      if (target.isNotTakingPresses) {
        const line = out.result ? resultLine(out.result, out.machine) : notSentLine(notTakingPressesReason(target.agent));
        const isEnded = this.end(out, line);
        if (isEnded && out.result && firstError(out.result) === null)
          this.rowLines.fadeAt(line, this.io.now() + SETTLED_MS);
        return;
      }
      const local = out.result ? { error: firstError(out.result), parts: ranParts(out.result) } : null;
      const text = pressFileText(out.pressId, pressedAt, press, target.holds, local, target.when);
      out.isStarted = true;
      out.waitingSince = this.io.now();
      out.isUnsure = true;
      failed = await this.io.write(out.path, text);
    } catch (e) {
      failed = String(e);
    }
    if (!this.outs.includes(out))
      return;
    if (typeof failed === "string") {
      this.drop(out, failed);
      return;
    }
    out.isUnsure = failed !== null;
    out.isWritten = true;
    out.waitingSince = this.io.now();
    await this.io.wake(target.terminal, out.pressId);
  }
  newestLike(press) {
    return this.newest.get(againKeyOf(press));
  }
  endUnstarted({ sender, uiPressId, press, isTaken, newestBefore }) {
    const out = this.outOf(sender, uiPressId);
    if (out ? out.isStarted : isTaken)
      return "went-out";
    const isMadeAgain = ![newestBefore, endKey(sender, uiPressId)].includes(this.newestLike(press));
    const { lines } = this;
    const rowId = pressRowId(press);
    if (out)
      this.end(out, notSentLine(NEVER_STARTED), isMadeAgain);
    else
      this.endUntaken(sender, uiPressId, rowId, NEVER_STARTED, isMadeAgain);
    const line = neverStartedLine(press);
    if (isMadeAgain)
      this.rowLines.all = lines;
    else if (line.unsent)
      this.rowLines.all = { ...lines, [rowId]: besideUnsent(lines[rowId] ?? null, line) };
    return isMadeAgain ? "made-again" : "not-sent";
  }
  endUntaken(sender, uiPressId, rowId, error, isMadeAgain = false) {
    this.rowLines.set(rowId, notSentLine(error));
    this.pushEnded([{ sender, uiPressId, outcome: refusedOutcome(error, isMadeAgain) }]);
  }
  drop(out, why) {
    this.end(out, notAppliedText(why));
  }
  end(out, line, isMadeAgain = false) {
    if (!this.outs.includes(out))
      return false;
    const older = new Set(this.outs.slice(0, this.outs.indexOf(out)));
    this.keep(this.outs.filter((o) => o !== out));
    const isRowBusy = this.outs.some((o) => o.rowId === out.rowId && (o.isStarted || !older.has(o)));
    if (!isRowBusy)
      this.rowLines.set(out.rowId, line);
    const { source } = line;
    const error = source.is === "notSent" ? source.reason : source.is === "local" ? firstError(source.result) : line.text;
    const { sender, uiPressId } = out;
    this.pushEnded([{ sender, uiPressId, outcome: refusedOutcome(error, isMadeAgain) }]);
    return true;
  }
  fadesAt() {
    return this.rowLines.nextFadeAt();
  }
  tintStepAt() {
    return this.rowLines.nextTintStepAt(this.io.now());
  }
  fade() {
    this.rowLines.fade(this.io.now());
  }
  isAwaiting() {
    return this.outs.length > 0;
  }
  holdsPresses(sender = null) {
    return [...this.outs, ...this.ended].some((p) => sender === null || p.sender === sender);
  }
  holdsLivePress() {
    const now = this.io.now();
    return this.outs.some((o) => o.expiresAt > now) || this.ended.length > 0 && this.lastExpiresAt > now;
  }
  holdsEnded(sender) {
    return this.ended.some((e) => e.sender === sender);
  }
  takeEnded(sender) {
    const taken = this.ended.filter((e) => e.sender === sender);
    this.ended = this.ended.filter((e) => e.sender !== sender);
    return taken;
  }
  refusalOf(sender, uiPressId) {
    return this.ended.find((e) => e.sender === sender && e.uiPressId === uiPressId)?.outcome.error ?? null;
  }
  takeRefusalFor(sender, uiPressId) {
    const error = this.refusalOf(sender, uiPressId);
    if (error !== null)
      this.takeEndedFor(sender, uiPressId);
    return error;
  }
  forget(sender, uiPressId) {
    const isOut = this.outOf(sender, uiPressId) !== undefined;
    if (this.takeEndedFor(sender, uiPressId) === undefined && isOut)
      this.unread.add(endKey(sender, uiPressId));
  }
  outOf(sender, uiPressId) {
    return this.outs.find((o) => o.sender === sender && o.uiPressId === uiPressId);
  }
  pushEnded(ended) {
    for (const e of ended)
      if (!this.unread.delete(endKey(e.sender, e.uiPressId)))
        this.ended.push(e);
  }
  takeEndedFor(sender, uiPressId) {
    const idx = this.ended.findIndex((e) => e.sender === sender && e.uiPressId === uiPressId);
    if (idx === -1)
      return;
    return this.ended.splice(idx, 1)[0];
  }
  async settle(view, lastPress, agent, timer) {
    const running = this.settlingNow;
    const leaseLeft = running === null ? 0 : running.since + READ_LEASE_MS - this.io.now();
    const before = leaseLeft > 0 ? endsWithin(this.settling, leaseLeft, timer) : Promise.resolve();
    const run = before.then(() => this.runSettle(view, lastPress, agent));
    this.settling = run.catch(() => {
      return;
    });
    return run;
  }
  async runSettle(view, lastPress, agent) {
    const own = { since: this.io.now() };
    this.settlingNow = own;
    try {
      const isRunningHere = (o) => o.pending?.is === "local" && o.result === null && !o.isWritten && own.since - (o.waitingSince ?? 0) < GIVE_UP_MS;
      const checked = new Set(this.outs.filter((o) => !isRunningHere(o)));
      for (const out of checked) {
        if (!out.isWritten && !out.isUnsure)
          continue;
        const isGone = await this.io.isGone(out.path);
        if (this.settlingNow !== own)
          return;
        if (!this.outs.includes(out))
          continue;
        if (isGone === false)
          out.isWritten = true;
        if (isGone !== null)
          out.isTaken = isGone;
      }
      if (this.settlingNow !== own)
        return;
      for (const out of checked)
        if (!this.outs.includes(out))
          checked.delete(out);
      const now = this.io.now();
      const settled = settleOuts([...checked], view, lastPress, now);
      const keptIds = new Set([...settled.outs, ...settled.toClaim].map((o) => o.pressId));
      const remaining = this.outs.filter((o) => !checked.has(o) || keptIds.has(o.pressId));
      const remainingRows = new Set(remaining.map((o) => o.rowId));
      for (const { rowId } of checked)
        if (!remainingRows.has(rowId))
          this.rowLines.set(rowId, null);
      const remainingIds = new Set(remaining.map((o) => o.pressId));
      for (const out of remaining) {
        if (out.behind === null || remainingIds.has(out.behind))
          continue;
        out.behind = null;
        out.before = rowSignature(view, out.rowId);
      }
      this.keep(remaining);
      for (const [rowId, line] of Object.entries(settled.lines))
        this.rowLines.set(rowId, line);
      this.pushEnded(settled.ended);
      this.answered += settled.ended.length;
      for (const out of settled.toClaim) {
        if (this.settlingNow !== own)
          return;
        if (!this.outs.includes(out))
          continue;
        const isClaimed = await this.io.claim(out.path);
        if (!this.outs.includes(out))
          continue;
        if (isClaimed) {
          for (const o of this.outs) {
            if (o.behind !== out.pressId)
              continue;
            o.behind = null;
            o.before = rowSignature(view, o.rowId);
          }
          this.end(out, notAppliedLine(out, agent));
          continue;
        }
        if (this.settlingNow !== own)
          return;
        out.isTaken = true;
        out.waitingSince = this.io.now();
      }
    } finally {
      if (this.settlingNow === own)
        this.settlingNow = null;
    }
  }
  restartWaits() {
    const now = this.io.now();
    for (const out of this.outs)
      if (out.isWritten)
        out.waitingSince = now;
  }
  nextCheckAt() {
    return nextOutCheckAt(this.outs, this.io.now());
  }
}

// src/session-homes.ts
var knownHomeOf = ({ labelledHome, place }) => labelledHome ?? appHomeOf(place.appHome());

class SessionHomes {
  placeOn;
  hasPage;
  places = new Map;
  homes = new Map;
  constructor(placeOn, hasPage) {
    this.placeOn = placeOn;
    this.hasPage = hasPage;
  }
  of(key, machine, appHome) {
    const label = machine === null ? null : appHome;
    const homes = this.homes.get(key) ?? [];
    const home = label === null ? homes[0] : homes.find((h) => knownHomeOf(h) === label) ?? homes.find((h) => knownHomeOf(h) === null);
    const listed = home ?? this.newHome(key, machine, label);
    if (label !== null && listed.labelledHome === null) {
      listed.labelledHome = label;
      listed.place = this.placeFor(machine, label);
    }
    this.homes.set(key, [listed, ...homes.filter((h) => h !== listed)]);
    return listed;
  }
  newHome(key, machine, labelledHome) {
    const place = this.placeFor(machine, labelledHome);
    const homeKey = machine === null ? key : `${key} ${labelledHome ?? ""}`;
    return { homeKey, labelledHome, place, queue: new PressQueue(place.io) };
  }
  placeFor(machine, appHome) {
    const placeKey = `${machine ?? ""}\x00${appHome ?? ""}`;
    let place = this.places.get(placeKey);
    if (!place) {
      place = this.placeOn(machine, appHome);
      this.places.set(placeKey, place);
    }
    return place;
  }
  dropClosed(listed) {
    const places = new Set;
    for (const [key, homes] of this.homes) {
      const kept = homes.filter(({ homeKey, queue }) => listed.has(homeKey) || this.hasPage(homeKey) || queue.holdsLivePress());
      for (const home of kept)
        places.add(home.place);
      if (kept.length > 0)
        this.homes.set(key, kept);
      else
        this.homes.delete(key);
    }
    for (const [key, place] of this.places)
      if (!places.has(place))
        this.places.delete(key);
  }
}

// src/herdr-provider.ts
var MAX_CONCURRENT_READS = 4;
function oneTerminalPerSession(labeled, followed) {
  const rankOf = (t) => {
    if (t.program?.shell === true)
      return 0;
    if (t.address === followed)
      return 3;
    return isAgentRunning(t) ? 2 : 1;
  };
  const byKey = new Map;
  for (const t of labeled) {
    const key = sessionKeyOf2("herdr", hostOf(machineOf(t.address)), t.labels?.[SESSION_LABEL] ?? "");
    const kept = byKey.get(key);
    if (!kept || rankOf(t) > rankOf(kept))
      byKey.set(key, t);
  }
  return [...byKey.values()];
}
function targetOf2(entry, terms) {
  if (entry === undefined)
    return { refusal: "this session is no longer open." };
  if (entry.ended)
    return { refusal: "this session ended." };
  const { place, sessionId, machine, view } = entry;
  const { read } = entry.held;
  if (read?.is !== "read" || view === null)
    return { refusal: "this session can't be read now." };
  return { appHome: place.appHome(), sessionId, machine, view, ...readTarget(read), ...terms };
}

class HerdrProvider {
  store;
  sessions = new Map;
  terminals = [];
  homes;
  reads = new ReadGate;
  refreshing = null;
  pendingRefresh = null;
  constructor(placeOn, hasPage = () => false, store = new SessionStore) {
    this.store = store;
    this.homes = new SessionHomes(placeOn, hasPage);
  }
  get live() {
    return [...this.sessions.values()].filter((s) => s.summary.state !== "ended");
  }
  syncTerminals(rawTerminals, now, followed = null) {
    this.terminals = rawTerminals.map(liveTerminalOf);
    const labeled = oneTerminalPerSession(rawTerminals.filter((t) => {
      const sid = t.labels?.[SESSION_LABEL];
      return sid !== undefined && isSessionFile(`${sid}.json`);
    }), followed);
    const keyByAddress = new Map;
    const keysBySessionId = new Map;
    const coordinators = [];
    const tabSessionCounts = agentsPerTab(rawTerminals, (t) => t.program?.agent === true);
    for (const t of labeled.filter(isAgentRunning)) {
      const sid = t.labels[SESSION_LABEL];
      const machine = machineOf(t.address);
      const key = sessionKeyOf2("herdr", hostOf(machine), sid);
      keyByAddress.set(t.address, key);
      const list = keysBySessionId.get(sid);
      if (list)
        list.push(key);
      else
        keysBySessionId.set(sid, [key]);
      const { role, domain } = parentClaims(t);
      if (role === "coordinator" && domain !== null)
        coordinators.push({ key, machine: hostOf(machine), domain });
    }
    const domainCoordinator = domainCoordinatorFinder(coordinators);
    const knownKeys = new Set(keyByAddress.values());
    const resolveRef = (raw, defaultMachine, from, herdrParent) => {
      if (!raw)
        return null;
      if (raw.includes(":"))
        return knownKeys.has(raw) ? raw : null;
      const byAddress = (from === "label" ? addressesOf(raw, defaultMachine, herdrParent) : [raw]).map((a) => keyByAddress.get(a)).find((key) => key !== undefined);
      if (byAddress)
        return byAddress;
      const sameMachineSid = sessionKeyOf2("herdr", hostOf(defaultMachine), raw);
      const matches = keysBySessionId.get(raw) ?? [];
      if (matches.includes(sameMachineSid))
        return sameMachineSid;
      return matches.length === 1 ? matches[0] : null;
    };
    const activeKeys = new Set;
    const dirtyKeys = [];
    for (const t of labeled) {
      const sessionId = t.labels[SESSION_LABEL];
      const machine = machineOf(t.address);
      const appHome = appHomeOf(t.labels?.[HOME_LABEL]);
      const sessionKey = sessionKeyOf2("herdr", hostOf(machine), sessionId);
      const tabId = t.labels?.["herdr.tab"];
      const sharedTab = Boolean(tabId && (tabSessionCounts.get(tabId) ?? 0) > 1);
      const agent = agentNameOfApp(reportedApp(t)) ?? this.sessions.get(sessionKey)?.agent ?? "Agent";
      const name = herdrSessionTitle({
        explicitTitle: t.labels?.["inbox.title"],
        tabName: t.tabName,
        where: t.labels?.["where"],
        title: t.title,
        name: t.name,
        programName: t.program?.name,
        sharedTab,
        fallback: untitledSessionName(t.cwd, agent)
      });
      const claims = parentClaims(t);
      const role = claims.role;
      const parent = sessionParent(claims, (ref, from) => resolveRef(ref, machine, from, claims.herdr), (domain) => domainCoordinator(domain, hostOf(machine)), sessionKey);
      const explicitParentKey = parent !== null && parent.from !== "herdr" ? parent.key : null;
      const nativeParentKey = resolveRef(claims.herdr, machine, "herdr", null);
      const ended = t.program?.shell === true;
      const { homeKey, labelledHome, place, queue } = this.homes.of(sessionKey, machine, appHome);
      const fileKey = fileKeyOf(machine, labelledHome, sessionId);
      const listed = this.sessions.get(sessionKey);
      const prev = listed?.homeKey === homeKey ? listed : undefined;
      activeKeys.add(sessionKey);
      if (prev) {
        const metaChanged = prev.name !== name || prev.agent !== agent || prev.role !== role || prev.explicitParentKey !== explicitParentKey || prev.nativeParentKey !== nativeParentKey || prev.ended !== ended || prev.place !== place;
        prev.terminal = t.address;
        prev.machine = machine;
        prev.name = name;
        prev.agent = agent;
        prev.role = role;
        prev.explicitParentKey = explicitParentKey;
        prev.nativeParentKey = nativeParentKey;
        prev.ended = ended;
        if (prev.place !== place) {
          prev.stored = this.store.at(fileKey, machine, prev.stored);
          prev.heard = { ...prev.heard, heldChanges: 0 };
        }
        prev.place = place;
        prev.queue = queue;
        if (metaChanged) {
          summarize(prev, now);
          if (!ended)
            dirtyKeys.push(sessionKey);
        }
      } else {
        const facts = { sessionKey, sessionId, machine, name, agent, role, explicitParentKey, nativeParentKey, ended };
        const listedHere = { ...facts, terminal: t.address, homeKey, place, queue };
        this.sessions.set(sessionKey, new CachedSession(listedHere, this.store.at(fileKey, machine), now));
        if (!ended)
          dirtyKeys.push(sessionKey);
      }
    }
    for (const [key] of this.sessions)
      if (!activeKeys.has(key))
        this.sessions.delete(key);
    this.homes.dropClosed(new Set([...this.sessions.values()].map((s) => s.homeKey)));
    return dirtyKeys;
  }
  refresh(clock, isCheck = true, _now = Date.now(), hooks = {}) {
    const running = this.refreshing;
    const leaseLeft = running === null ? 0 : running.since + READ_LEASE_MS - Date.now();
    if (running !== null && leaseLeft > 0) {
      this.pendingRefresh = { isCheck: (this.pendingRefresh?.isCheck ?? true) && isCheck };
      return endsWithin(running.done, leaseLeft, clock.timer).then((hasEnded) => {
        if (!hasEnded)
          return this.refresh(clock, isCheck, Date.now(), hooks);
        return running.done.then((firstChanged) => {
          if (!this.pendingRefresh)
            return firstChanged;
          const next = this.pendingRefresh;
          this.pendingRefresh = null;
          return this.refresh(clock, next.isCheck, Date.now(), hooks).then((secondChanged) => firstChanged || secondChanged);
        });
      });
    }
    if (running !== null)
      this.pendingRefresh = null;
    const work = async () => {
      const targets = this.live;
      let hasChanged = false;
      let index = 0;
      const noted = {
        ...hooks,
        changed: () => {
          hasChanged = true;
          hooks.changed?.();
        }
      };
      const failed = {};
      const worker = async () => {
        while (index < targets.length) {
          const entry = targets[index++];
          if (!entry)
            break;
          try {
            await this.reads.runHere(entry.sessionKey, isCheck, (check, lease) => this.readUnder(lease, check, clock, noted));
          } catch (error) {
            failed.error ??= error;
          }
          if (this.refreshing?.done !== done)
            break;
        }
      };
      const workers = Array.from({ length: Math.min(MAX_CONCURRENT_READS, Math.max(1, targets.length)) }, () => worker());
      await Promise.all(workers);
      if ("error" in failed)
        throw failed.error;
      return hasChanged;
    };
    const done = work().finally(() => {
      if (this.refreshing?.done === done)
        this.refreshing = null;
    });
    this.refreshing = { done, since: Date.now() };
    return done;
  }
  read(key, isCheck, cx, hooksOf) {
    this.reads.run(key, isCheck, cx, (runCx, check, lease) => this.readUnder(lease, check, runCx, hooksOf(runCx)));
  }
  async readUnder(lease, isCheck, clock, hooks) {
    const entry = this.sessions.get(lease.key);
    const begunAt = Date.now();
    if (entry !== undefined)
      await this.readEntry(entry, lease, isCheck, clock, hooks).finally(() => hooks.ended?.(lease.key, begunAt));
  }
  async readEntry(entry, lease, isCheck, clock, hooks) {
    const { place, stored } = entry;
    const number = stored.startRead();
    const held = () => isCheck ? stored.held.read : null;
    const got = await place.read(entry.sessionId, clock, held, stored.tries);
    const isNewest = () => this.sessions.get(lease.key) === entry && entry.place === place && this.reads.holds(lease);
    if (!isNewest())
      return;
    await stored.endRead(number, got, clock, held, isNewest);
    if (isNewest())
      await hearStored(entry, clock, hooks, isNewest);
  }
  list(_now) {
    const summaries = [];
    const unread = [];
    const degradedBySource = new Map;
    const addDegraded = (d, key) => {
      const id = `${d.host}\x00${d.cause}`;
      const prev = degradedBySource.get(id);
      if (!prev)
        degradedBySource.set(id, { provider: "herdr", ...d, affectedSessionKeys: [key] });
      else {
        prev.since = Math.min(prev.since, d.since);
        prev.affectedSessionKeys.push(key);
      }
    };
    for (const entry of this.sessions.values()) {
      summaries.push(entry.summary);
      if (isUnread(entry))
        unread.push(entry.sessionKey);
      const host = entry.machine ?? "local";
      const { unreachable } = entry.held;
      const unreadable = unreadableOf(entry.held.read);
      if (unreachable)
        addDegraded({ host, cause: "unreachable", why: unreachable.why, since: unreachable.since }, entry.sessionKey);
      else if (unreadable !== null && !entry.ended)
        addDegraded({ host, ...unreadable, since: 0 }, entry.sessionKey);
    }
    return { summaries, degraded: [...degradedBySource.values()], unread, terminals: this.terminals };
  }
  entryOf(key) {
    return this.sessions.get(key);
  }
  sessionKeyForTerminal(address) {
    if (!address)
      return null;
    for (const entry of this.sessions.values())
      if (entry.terminal === address)
        return entry.sessionKey;
    return null;
  }
  send(entry, press, terms, options) {
    const found = this.sessions.get(entry.sessionKey);
    const listed = found?.homeKey === entry.homeKey ? found : undefined;
    return (listed ?? entry).queue.send(targetOf2(listed, terms), press, options);
  }
  summarizePressed() {
    const entry = [...this.sessions.values()].find((e) => e.isPressedSince && !e.tries.isCut);
    if (entry === undefined)
      return false;
    entry.tries.cutOff(entry.stored.revision, Date.now());
    summarize(entry, Date.now());
    entry.tries.finished();
    return true;
  }
  async apply(key, press, o) {
    const entry = this.sessions.get(key);
    if (!entry || entry.homeKey !== o.homeKey) {
      o.onTaken?.();
      return { is: "not-taken", reason: "Not sent: this session is no longer open." };
    }
    const { queue } = entry;
    const { uiPressId } = o;
    const isMark = press.action === "answer" || press.action === "done" || press.action === "dismiss";
    const terms = { holds: o.holds ?? NO_HOLDS, when: withRemoteExpiry(o.preconditions, o.now) };
    const sent = this.send(entry, press, terms, {
      effects: [],
      label: o.label,
      kind: isMark ? "mark" : "handoff",
      reply: press.action === "type" ? press.text : undefined,
      sender: "scoped",
      uiPressId,
      onTaken: o.onTaken
    });
    if (sent.is === "refused") {
      queue.takeRefusalFor("scoped", uiPressId);
      return { is: "not-taken", reason: queue.lines[pressRowId(press)]?.text ?? "Refused." };
    }
    const finished = sent.finish(async (_effects, pending) => pending, () => {
      return;
    });
    o.onSent?.();
    await finished;
    const refusal = queue.takeRefusalFor("scoped", uiPressId);
    if (refusal !== null)
      return { is: "not-taken", reason: refusal };
    if (!o.keepsOutcome)
      queue.forget("scoped", uiPressId);
    const out = queue.outOf("scoped", uiPressId);
    if (out === undefined)
      return { is: "taken", pressId: String(uiPressId) };
    const { pressId } = out;
    if (out.isUnsure)
      return { is: "unknown", pressId, reason: "Remote host did not confirm write." };
    if (out.isWritten)
      return { is: "taken", pressId };
    return { is: "unknown", pressId, reason: "Press state could not be confirmed." };
  }
}

// src/row-inputs.ts
function sessionInputs({ summaries, degraded, unread, terminals, tree, followedKey }, provider, settled) {
  const sessions = new Map;
  for (const { sessionKey } of summaries) {
    const entry = provider.entryOf(sessionKey);
    if (entry)
      sessions.set(sessionKey, entry);
  }
  return {
    listed: { summaries, degraded, unread, terminals },
    sessions,
    tree,
    followedKey,
    settled: settled.rowsBySession(sessions.values()),
    broughtBack: settled.broughtBack
  };
}
var replaced2 = { isSame: (kept, now) => kept === now };
var heard = { isSame: () => true };
var byText = { isSame: (kept, now) => JSON.stringify(kept) === JSON.stringify(now) };
var items = {
  isSame: (kept, now) => kept.length === now.length && kept.every((item, i) => item === now[i])
};
var setOf = {
  keep: (set) => new Set(set),
  isSame: (kept, now) => kept.size === now.size && [...kept].every((item) => now.has(item))
};
var kept = (rule, value) => rule.keep ? rule.keep(value) : value;
var mapOf = (rule) => ({
  keep: (map) => new Map([...map].map(([key, value]) => [key, kept(rule, value)])),
  isSame: (was, now) => was.size === now.size && [...was].every(([key, value]) => {
    const other = now.get(key);
    return other !== undefined && rule.isSame(value, other);
  })
});
var fieldsOf2 = (rules) => {
  const fields = Object.keys(rules);
  return {
    keep: (value) => {
      const copy = { ...value };
      for (const field of fields)
        copy[field] = kept(rules[field], value[field]);
      return copy;
    },
    isSame: (was, now) => fields.every((field) => rules[field].isSame(was[field], now[field]))
  };
};
var SESSION = {
  homeKey: replaced2,
  terminal: replaced2,
  machine: replaced2,
  ended: replaced2,
  held: heard,
  readable: heard,
  view: heard,
  summary: replaced2,
  summarized: replaced2,
  queue: fieldsOf2({ lines: replaced2, outs: replaced2 })
};
var INPUTS = {
  scope: byText,
  tab: replaced2,
  hasOwnRow: replaced2,
  listed: fieldsOf2({ summaries: items, degraded: byText, unread: items, terminals: byText }),
  tree: { isSame: () => true },
  sessions: mapOf(fieldsOf2(SESSION)),
  settled: mapOf(replaced2),
  broughtBack: replaced2,
  followedKey: replaced2,
  selectedKey: replaced2,
  typing: replaced2,
  collapsedRows: setOf,
  optionsShown: setOf,
  expandedFolds: setOf,
  shownOrder: items,
  isOpening: replaced2,
  pressErrors: mapOf(replaced2),
  localResults: mapOf(replaced2),
  drafts: mapOf(replaced2),
  resumeAll: { isSame: (was, now) => was.isIdle && now.isIdle },
  lastRowIds: { isSame: () => true }
};
var heldQueue = mapOf({
  isSame: (was, now) => was.homeKey === now.homeKey && SESSION.queue.isSame(was.queue, now.queue)
});
function withSessionsOf(was, now) {
  if (!INPUTS.scope.isSame(was.scope, now.scope) || !heldQueue.isSame(was.sessions, now.sessions))
    return now;
  const { listed, tree, sessions, settled } = was;
  return { ...now, listed, tree, sessions, settled };
}
var ROW_INPUTS = fieldsOf2(INPUTS);

// src/draw-all-cards.ts
function resumeLineOf(view, draw, clock) {
  const isResultDue = isResumeResultDue(draw, clock);
  const group = groupScopedAsks(view.asks, view.scope, isResultDue).find((g) => g.id === API_ERROR_STOPS.id);
  if (!group)
    return null;
  const heading = askGroupHeading(group, draw, clock);
  const isPressOut = heading.block.buttons.some((b) => b.isOut);
  return group.rows.length > 1 || isPressOut || isResultDue ? heading : null;
}
function alwaysShownRows({
  view,
  typing,
  pressErrors = new Map,
  broughtBack,
  lookup
}) {
  const isFailed = (row) => rowFeedbackOf(scopedAskId(row), row.ask.id, lookup(row.sessionKey), pressErrors, undefined, row.ask.feedback)?.tone === "error";
  return new Set([...view.asks.filter(isFailed).map(scopedAskId), ...broughtBack ?? [], ...typing ? [typing] : []]);
}
var cardsForm = (o) => {
  const { cards, quiet, order } = sessionsPage(o.view, o.shownOrder ?? [], alwaysShownRows(o), o.isOpening);
  return {
    stopIds: cardStopIds(cards),
    firstRowId: firstCardRowId(cards),
    quiet,
    order,
    draw: (rows) => {
      const resumeLine = resumeLineOf(o.view, o.resumeAll, o.clock);
      return {
        blocks: [...resumeLine ? [resumeLine.block] : [], ...sessionsPageBlocks(cards, rows)],
        resumeAll: resumeLine?.resumeAll
      };
    }
  };
};

// ../core/view/sessions-list.ts
var groupKey = (g) => `group ${g.id}`;
var urgentFirst = (groups) => [
  ...groups.filter((g) => g.urgent),
  ...groups.filter((g) => !g.urgent)
];
function withNow(groups, hasAgents) {
  const isMissing = hasAgents && !groups.some((g) => g.id === NEEDS_YOU_NOW.id);
  return isMissing ? urgentFirst([...groups, { ...NEEDS_YOU_NOW, urgent: true, rows: [] }]) : [...groups];
}
function sessionsList(view, order, isOpening = false, showsResumeResult = false) {
  const { orderWith, inShownOrder } = keepsShownOrder(order, view, isOpening);
  const inPlace = (nodes) => inShownOrder(nodes, (n) => n.sessionKey).map((n) => ({ ...n, children: inPlace(n.children) }));
  const nodes = new Map(view.status.nodes.flatMap(everyUnder).map((n) => [n.sessionKey, n]));
  const blockedAgents = inShownOrder(blockedAgentsOf(nodes, view.terminals), (a) => a.id);
  const grouped = groupScopedAsks([...view.asks, ...view.settled.asks], view.scope, showsResumeResult);
  const places = inShownOrder(withNow(grouped, blockedAgents.length > 0), groupKey);
  const groups = urgentFirst(places).map((g) => ({ ...g, rows: inShownOrder(g.rows, scopedAskId) }));
  const settledIn = new Set(view.settled.asks.map((r) => r.sessionKey));
  const hasSettled = (node) => everyUnder(node).some((n) => settledIn.has(n.sessionKey));
  const isFoldedAway = new Set(partitionStatusNodes(view.status.nodes).quiet.filter((n) => !hasSettled(n)));
  const active = inPlace(view.status.nodes.filter((n) => !isFoldedAway.has(n)));
  const quiet = inPlace([...isFoldedAway]);
  return {
    groups,
    blockedAgents,
    active,
    quiet,
    order: orderWith([
      ...groups.flatMap((g) => [groupKey(g), ...g.rows.map(scopedAskId)]),
      ...blockedAgents.map((a) => a.id),
      ...[...active, ...quiet].flatMap(everyUnder).map((n) => n.sessionKey)
    ])
  };
}

// src/draw-all-list.ts
var stopIdsOf = ({ groups, blockedAgents }) => groups.flatMap((g) => [
  ...g.rows.filter((r) => !r.settled).map(scopedAskId),
  ...g.id === NEEDS_YOU_NOW.id ? blockedAgents.map((a) => a.id) : []
]);
var activeHeading = (count) => ({
  kind: "heading",
  id: "all-active",
  text: "Active",
  count,
  mark: null,
  buttons: [],
  isLabel: true
});
var listForm = (o) => {
  const { view, resumeAll } = o;
  const isResultDue = isResumeResultDue(resumeAll, o.clock);
  const list = sessionsList(view, o.shownOrder ?? [], o.isOpening, isResultDue);
  const stops = list.groups.find((g) => g.id === API_ERROR_STOPS.id)?.rows ?? [];
  const hasSeveralStops = stops.length > 1;
  const { active, quiet, order } = list;
  const stopIds = stopIdsOf(list);
  return {
    stopIds,
    firstRowId: stopIds[0] ?? null,
    quiet,
    order,
    draw: (rows) => {
      const now = list.blockedAgents.map((a) => blockedAgentBlock(a, null, null, rows));
      const asks = askGroupBlocks(list.groups, rows, {
        now,
        ...hasSeveralStops || isResultDue ? { resumeAll } : {}
      });
      const sessions = active.length > 0 ? [activeHeading(active.length), ...drawScopedStatus(view, false, { ...rows, section: active })] : [];
      return { ...asks, blocks: [...asks.blocks, ...sessions] };
    }
  };
};

// src/draw-all.ts
function drawAllScreen(o) {
  const { view, selectedKey, expandedFolds, clock, lookup } = o;
  const followedKey = o.followedKey ?? null;
  const collapsedRows = o.collapsedRows ?? new Set;
  const optionsShown = o.optionsShown ?? new Set;
  const pressErrors = o.pressErrors ?? new Map;
  const typing = o.typing ?? null;
  const drafts = o.drafts;
  const actions = new Map;
  const replyTargets = new Map;
  const banners = [...degradedBanners(view), ...notTakingPressesBanners(view.status.nodes, lookup).map(onlyOfItsKind)];
  const showPrs = expandedFolds.has("all-prs");
  const showFinds = expandedFolds.has("all-finds");
  const showQuiet = expandedFolds.has(SCOPED_QUIET_FOLD_ID);
  const form = (ALL_FORM.shown === "cards" ? cardsForm : listForm)(o);
  const { stopIds, quiet } = form;
  const findings = showFinds ? [...view.findings, ...view.settled.findings] : view.findings;
  const shownFindingIds = showFinds ? groupScopedFindings(findings, view.scope).flatMap((g) => g.rows.filter((r) => !r.settled).map((r) => `scoped:${r.key}`)) : [];
  const firstRowId = form.firstRowId ?? shownFindingIds[0] ?? null;
  const isShown = selectedKey !== null && [...stopIds, ...shownFindingIds].includes(selectedKey);
  const effectiveSelected = isShown ? selectedKey : form.order.length > 0 ? firstRowId : null;
  const ui = { selectedKey: effectiveSelected, followedKey, collapsedRows, optionsShown, typing, drafts, pressErrors };
  const section = (tab) => drawScopedScreen({
    ...ui,
    view: { ...view, findings },
    tab,
    clock,
    lookup,
    section: { actions, replyTargets },
    localResults: o.localResults
  });
  const tree = (nodes) => drawScopedStatus(view, showQuiet, { ui, actions, lookup, clock, section: nodes });
  const drawn = form.draw({ ui, actions, replyTargets, lookup, clock });
  const isTopEmpty = drawn.blocks.length === 0;
  if (isTopEmpty && view.prs.length === 0 && findings.length === 0 && quiet.length === 0) {
    const empty = emptyTabBlock(view, "needsYou", clock.now());
    return { tabs: [], banners, actions, replyTargets, selectedKey: null, blocks: empty ? [empty] : [] };
  }
  const blocks = [...drawn.blocks];
  if (isTopEmpty && view.canSayNothingNeeded) {
    blocks.push({
      kind: "note",
      id: "all-clear",
      text: view.counts.sessions > 0 ? `Nothing waiting across ${view.counts.sessions} ${view.counts.sessions === 1 ? "session" : "sessions"}.` : "Nothing waiting.",
      tone: "muted",
      isHead: false,
      isAtEdge: true,
      isStrong: false,
      depth: 0
    });
  }
  if (view.prs.length > 0) {
    blocks.push({
      kind: "heading",
      id: "all-prs",
      text: "PRs",
      count: view.prs.length,
      mark: null,
      buttons: [
        button("all-prs-toggle", showPrs ? "Hide" : "Show", "quiet", {
          is: "view",
          change: { toggleFold: "all-prs" }
        })
      ],
      isLabel: true
    });
    if (showPrs) {
      blocks.push(...section("prs").blocks);
    }
  }
  if (findings.length > 0) {
    blocks.push({
      kind: "heading",
      id: "all-finds",
      text: "Finds",
      count: view.findings.length || null,
      mark: null,
      buttons: [
        button("all-finds-toggle", showFinds ? "Hide" : "Show", "quiet", {
          is: "view",
          change: { toggleFold: "all-finds" }
        })
      ],
      isLabel: true
    });
    if (showFinds)
      blocks.push(...section("findings").blocks);
  }
  if (quiet.length > 0) {
    blocks.push({
      kind: "heading",
      id: SCOPED_QUIET_FOLD_ID,
      text: "Quiet",
      count: quiet.length,
      mark: null,
      buttons: [
        button("scoped-quiet-toggle", showQuiet ? "Hide" : "Show", "quiet", {
          is: "view",
          change: { toggleFold: SCOPED_QUIET_FOLD_ID }
        })
      ],
      isLabel: true
    });
    if (showQuiet)
      blocks.push(...tree(quiet));
  }
  return {
    tabs: [],
    banners,
    blocks,
    actions,
    replyTargets,
    selectedKey: effectiveSelected,
    resumeAll: drawn.resumeAll,
    order: form.order
  };
}

// src/row-clock.ts
class RowClock {
  drawnAt;
  reads = [];
  isTimeTaken = false;
  constructor(drawnAt) {
    this.drawnAt = drawnAt;
  }
  of(read) {
    const shown = read(this.drawnAt);
    this.reads.push({ read, shown });
    return shown;
  }
  ageOf(at) {
    return at > 0 ? this.of((now) => shortAgo(Math.max(0, now - at))) : null;
  }
  now() {
    this.isTimeTaken = true;
    return this.drawnAt;
  }
  readsSameAt(now) {
    return !this.isTimeTaken && this.reads.every(({ read, shown }) => read(now) === shown);
  }
}

// src/scope-draw.ts
var NO_ROWS = {
  homes: new Map,
  selectedKey: null,
  typing: null,
  rowIds: [],
  foldIds: [],
  shownOrder: [],
  actions: new Map,
  replyTargets: new Map,
  resume: NO_RESUME
};
function rowsFor(last, inputs, now) {
  return last !== null && isBuiltFrom(last.read, inputs) && last.read.clock.readsSameAt(now) ? last : drawRows(ROW_INPUTS.keep(inputs), new RowClock(now));
}
function isBuiltFrom({ inputs: was, next, isCursorOnRow }, inputs) {
  const isSortedAgain = was.isOpening && inputs.isOpening;
  if (ROW_INPUTS.isSame({ ...next, isOpening: isSortedAgain }, inputs))
    return true;
  return ROW_INPUTS.isSame(was, inputs) && (isCursorOnRow || was.lastRowIds === inputs.lastRowIds);
}
function drawRows(inputs, clock) {
  const { listed, tree, scope, tab, hasOwnRow, sessions, settled, followedKey, resumeAll, lastRowIds } = inputs;
  const view = scopedViewOf({ ...listed, tree, followedKey }, scope, settled);
  const lookup = (key) => sessions.get(key);
  const isShown = (r) => r.state !== "done" || clock.of((now) => now - r.at < SETTLED_MS);
  const localResults = new Map([...inputs.localResults].filter(([, r]) => isShown(r)));
  const render = (selectedKey) => {
    const { collapsedRows, optionsShown, expandedFolds, shownOrder, isOpening, pressErrors, typing, drafts } = inputs;
    const { broughtBack } = inputs;
    const screen = {
      view,
      followedKey,
      resumeAll,
      selectedKey,
      collapsedRows,
      optionsShown,
      expandedFolds,
      shownOrder,
      isOpening,
      hasOwnRow,
      broughtBack,
      pressErrors,
      localResults,
      typing,
      drafts,
      clock,
      lookup
    };
    return scope.kind === "fleet" ? drawCoordinatorRows(screen, scope.rootKey, tab) : drawAllScreen(screen);
  };
  const rowIdsOf = (result) => result.under?.rowIdsByTab.flat() ?? result.blocks.filter(isKeyStop).map((b) => b.id);
  const nearRowIds = (result) => {
    const isWithCursor = (tab) => result.selectedKey !== null && tab.includes(result.selectedKey);
    return result.under?.rowIdsByTab.find(isWithCursor) ?? rowIdsOf(result);
  };
  const { selectedKey } = inputs;
  const first = render(selectedKey);
  const rowIds = rowIdsOf(first);
  const headerIds = new Set(first.blocks.filter((b) => b.kind === "card").map((b) => b.id));
  const isDrawn = selectedKey !== null && rowIds.includes(selectedKey);
  const goneKey = selectedKey !== null && !isDrawn && lastRowIds.includes(selectedKey) ? selectedKey : null;
  const keyAfter = (gone) => rowAfterClose(lastRowIds.map((id) => ({ id, isWaiting: rowIds.includes(id) && !headerIds.has(id) })), gone);
  const nextKey = goneKey === null ? selectedKey : keyAfter(goneKey);
  const result = goneKey === null ? first : render(nextKey);
  const { offered = null, isResultShown = false } = result.resumeAll ?? {};
  const { resume, wakeAt } = resumeAfter(resumeAll.press, offered, isResultShown, clock);
  const drawn = {
    homes: new Map([...inputs.sessions].map(([key, session]) => [key, session.homeKey])),
    selectedKey: result.selectedKey ?? (result.under ? null : nextKey),
    typing: inputs.typing !== null && result.replyTargets.has(inputs.typing) ? inputs.typing : null,
    rowIds: nearRowIds(result),
    foldIds: scopedFoldsIn(result.blocks),
    shownOrder: result.order ?? result.under?.order ?? inputs.shownOrder,
    actions: result.actions,
    replyTargets: result.replyTargets,
    resume
  };
  const isCursorOnRow = selectedKey === null || isDrawn;
  const { shownOrder, typing } = drawn;
  const next = { ...inputs, selectedKey: drawn.selectedKey, typing, shownOrder, isOpening: false };
  return { ...result, view, drawn, wakeAt, read: { inputs, next, isCursorOnRow, clock } };
}

// src/scoped-open-here.ts
function openHere(results, key, opens, ioOf, start) {
  const pending = pendingResult(opens, Date.now());
  const isStarted = start(async (runCx) => {
    const result = await runHere(opens, pending, ioOf(runCx)).catch((e) => ({
      ...pending,
      state: "failed",
      parts: pending.parts.slice(0, 1).map((p) => ({ ...p, error: String(e) }))
    }));
    if (results.get(key) !== pending)
      return;
    results.set(key, result);
    runCx.notify();
    try {
      await runCx.sleep(SETTLED_MS);
    } catch {
      return;
    }
    runCx.notify();
  });
  if (isStarted)
    results.set(key, pending);
  return isStarted;
}

// src/sent-replies.ts
class SentReplies {
  sent = new Map;
  returning = new Map;
  listUses = 0;
  draftOwners = new Map;
  rememberHome(blockId, sessionKey, homeKey) {
    this.draftOwners.set(blockId, { sessionKey, homeKey });
  }
  hasPending(blockId) {
    if (blockId === undefined)
      return this.sent.size > 0 || this.returning.size > 0;
    if (this.returning.has(blockId))
      return true;
    for (const reply of this.sent.values())
      if (reply.blockId === blockId)
        return true;
    return false;
  }
  dropStrayDrafts(list, provider) {
    for (const [blockId, { sessionKey, homeKey }] of this.draftOwners) {
      if (!list.drafts.has(blockId) && !this.hasPending(blockId)) {
        this.draftOwners.delete(blockId);
        continue;
      }
      const listed = provider.entryOf(sessionKey);
      if (listed === undefined || listed.homeKey === homeKey)
        continue;
      list.drafts.delete(blockId);
      this.forget(blockId);
      if (list.typing === blockId)
        list.typing = list.typingHint = null;
      this.draftOwners.delete(blockId);
    }
  }
  forget(blockId) {
    this.returning.delete(blockId);
    for (const [id, reply] of this.sent)
      if (reply.blockId === blockId)
        this.sent.delete(id);
  }
  clearWaiting(blockId, drafts, sessionOf) {
    const draft = drafts.get(blockId)?.trim();
    for (const [pressId, r] of this.sent) {
      if (r.blockId !== blockId || r.text !== draft)
        continue;
      const session = sessionOf(r.sessionKey);
      const out = session?.queue.outOf("scoped", pressId)?.isStarted === true;
      if (!opensWithoutSentText({ ...r, pressId }, session?.view, r.rowId, out))
        continue;
      r.isDraftCleared = true;
      drafts.delete(blockId);
    }
  }
  useList() {
    this.listUses += 1;
  }
  add(reply, view) {
    const atBefore = view?.lastActions[reply.rowId]?.at ?? null;
    this.sent.set(reply.uiPressId, {
      ...reply,
      atBefore,
      listUses: this.listUses,
      isSending: true,
      refusal: null,
      isConfirmed: false
    });
  }
  sendEnded(uiPressId, refusal) {
    const reply = this.sent.get(uiPressId);
    if (!reply)
      return;
    reply.isSending = false;
    reply.refusal = refusal;
  }
  stopWaiting(uiPressId) {
    if (this.sent.get(uiPressId)?.isSending)
      this.sendEnded(uiPressId, null);
  }
  settle(now, sessionOf) {
    const settled = { back: [], isChanged: false };
    if (!this.hasPending())
      return settled;
    const latest = new Map;
    for (const reply of this.sent.values())
      latest.set(reply.blockId, Math.max(latest.get(reply.blockId) ?? 0, reply.uiPressId));
    for (const [uiPressId, reply] of this.sent) {
      if (reply.isSending)
        continue;
      const session = sessionOf(reply.sessionKey);
      const isNewest = latest.get(reply.blockId) === uiPressId;
      const ended = reply.refusal !== null ? { error: reply.refusal, note: null, isUnconfirmed: false } : session?.queue.takeEndedFor("scoped", uiPressId)?.outcome;
      if (ended !== undefined && isNewest) {
        settled.isChanged = true;
        const message = ended.error ?? (ended.note === "stale" ? noteText() : null);
        if (message === null)
          now.pressErrors.delete(reply.blockId);
        else
          now.pressErrors.set(reply.blockId, message);
      }
      if (ended !== undefined) {
        if (ended.error !== null || ended.note !== null) {
          this.sent.delete(uiPressId);
          if (isNewest && reply.isDraftCleared)
            this.returning.set(reply.blockId, reply.text);
          const isBack = ended.error !== null || ended.note === "stale";
          const isQuiet = now.moves === reply.moves && this.listUses === reply.listUses;
          const hasNotMoved = now.typing === null && isQuiet && now.nextPressId === uiPressId + 1;
          if (isBack && hasNotMoved)
            settled.back.push({ blockId: reply.blockId, hint: reply.hint });
          continue;
        }
        reply.isConfirmed = isPressConfirmed(ended);
      }
      if (!session?.view || session.queue.outOf("scoped", uiPressId) !== undefined)
        continue;
      const last = session.view.lastActions[reply.rowId];
      reply.deliveryId = replyDeliveryId({ ...reply, pressId: uiPressId }, last);
      const sent = { ...reply, pressId: uiPressId };
      const fate = replyFate(sent, last, false);
      if (fate === "wait" || fate === "release" && now.typing === reply.blockId)
        continue;
      const isKept = fate === "keep" || fate === "unconfirmed";
      const isComingBack = isKept && isNewest && reply.isDraftCleared && isReplyUnsent(sent, last);
      if (isComingBack)
        this.returning.set(reply.blockId, reply.text);
      if (fate === "unconfirmed")
        continue;
      this.sent.delete(uiPressId);
      if (fate === "release" && this.returning.get(reply.blockId) === reply.text)
        this.returning.delete(reply.blockId);
      if (fate !== "release" || reply.isDraftCleared || !isNewest || now.drafts.get(reply.blockId)?.trim() !== reply.text)
        continue;
      now.drafts.delete(reply.blockId);
      settled.isChanged = true;
    }
    for (const [blockId, text] of this.returning) {
      if (now.typing === blockId)
        continue;
      this.returning.delete(blockId);
      if (now.drafts.get(blockId)?.trim())
        continue;
      now.drafts.set(blockId, text);
      const id = latest.get(blockId);
      const reply = id !== undefined ? this.sent.get(id) : undefined;
      if (reply?.text === text)
        reply.isDraftCleared = false;
      settled.isChanged = true;
    }
    return settled;
  }
}

// src/scoped-list.ts
var providerHomeMismatch = (provider, key, home) => provider.entryOf(key)?.homeKey !== home;

class ScopedList {
  host;
  selectedKey = null;
  expandedFolds = new Set;
  shownOrder = [];
  isOpening = true;
  collapsedRows = new Set;
  optionsShown = new Set;
  typing = null;
  typingHint = null;
  drafts = new Map;
  pressErrors = new Map;
  localResults = new Map;
  sentReplies = new SentReplies;
  settled = new SettledViews;
  resumeAll = new ResumeAll;
  drawn = NO_ROWS;
  lastRows = null;
  workedOutWith = { selectedKey: null, typing: null };
  moves = 0;
  constructor(host) {
    this.host = host;
  }
  leave() {
    this.lastRows = null;
    this.drawn = { ...NO_ROWS, rowIds: this.drawn.rowIds };
    this.typing = null;
    this.typingHint = null;
    this.moves += 1;
  }
  yieldCursor() {
    this.selectedKey = null;
    this.typing = null;
    this.typingHint = null;
    this.moves += 1;
  }
  rest() {
    this.lastRows = null;
  }
  useList() {
    this.sentReplies.useList();
    this.settled.use(Date.now());
  }
  moved(isPress = false) {
    this.moves += 1;
    this.settled.use(Date.now());
    this.host.onMoved(isPress);
  }
  clearTyping() {
    if (this.typing === null)
      return;
    this.typing = null;
    this.typingHint = null;
    this.host.onField(false);
  }
  openField(blockId, hint, cx) {
    const { provider } = this.host;
    this.sentReplies.clearWaiting(blockId, this.drafts, (key) => provider.entryOf(key));
    this.collapsedRows.delete(blockId);
    this.selectedKey = blockId;
    this.typing = blockId;
    this.typingHint = hint;
    this.moved();
    this.host.onField(true);
    cx.notify();
  }
  editDraft(blockId, text, cx) {
    const prev = this.drafts.get(blockId) ?? "";
    if (text === "")
      this.drafts.delete(blockId);
    else
      this.drafts.set(blockId, text);
    const key = this.drawn.replyTargets.get(blockId)?.sessionKey;
    const home = key && this.drawn.homes.get(key);
    if (key && home)
      this.sentReplies.rememberHome(blockId, key, home);
    if (prev.trim().length > 0 !== text.trim().length > 0)
      cx?.notify();
  }
  closeField(isDiscard, cx) {
    if (this.typing === null)
      return;
    if (isDiscard)
      this.drafts.delete(this.typing);
    this.clearTyping();
    this.moved();
    this.settleReplies();
    cx.notify();
  }
  homeOf(rows, key, row, cx) {
    const home = key && rows.homes.get(key);
    if (key && home && !providerHomeMismatch(this.host.provider, key, home))
      return home;
    this.refused(row, "Not sent: this session is no longer open.");
    cx.notify();
    return null;
  }
  sendDraft(blockId, cx, rows = this.drawn) {
    const trimmed = (this.drafts.get(blockId) ?? "").trim();
    if (trimmed.length === 0)
      return;
    const target = rows.replyTargets.get(blockId);
    const homeKey = this.homeOf(rows, target?.sessionKey, blockId, cx);
    if (!target || !homeKey) {
      this.clearTyping();
      return;
    }
    const { provider } = this.host;
    const uiPressId = this.host.presses.nextId++;
    const hint = this.typingHint;
    const press = { action: "type", id: target.rowId, text: trimmed };
    const apply = (runCx, onTaken) => provider.apply(target.sessionKey, press, {
      homeKey,
      preconditions: target.preconditions,
      label: target.label,
      uiPressId,
      now: Date.now(),
      onSent: () => runCx.notify(),
      onTaken,
      keepsOutcome: true
    });
    const settle = async (outcome, runCx) => {
      this.sentReplies.sendEnded(uiPressId, outcome.is === "not-taken" ? outcome.reason : null);
      if (outcome.is === "not-taken")
        this.host.onRefused(blockId, outcome.reason);
      if (outcome.is === "unknown")
        this.refused(blockId, outcome.reason);
      if (this.settleReplies())
        runCx.notify();
      await this.host.readAfterPress(runCx);
    };
    const sending = { sessionKey: target.sessionKey, press, uiPressId };
    const isStarted = this.startSending(blockId, cx, sending, { apply, settle }, (reason) => {
      this.sentReplies.sendEnded(uiPressId, reason);
      this.host.onRefused(blockId, reason);
      this.settleReplies();
    });
    if (!isStarted)
      return;
    this.typing = null;
    this.typingHint = null;
    this.moved(true);
    const { sessionKey, rowId } = target;
    const view = provider.entryOf(sessionKey)?.view;
    this.sentReplies.add({ blockId, sessionKey, rowId, uiPressId, text: trimmed, hint, moves: this.moves }, view);
    this.host.onField(false);
    cx.notify();
  }
  refused(blockId, reason) {
    this.pressErrors.set(blockId, reason);
    this.host.onRefused(blockId, reason);
  }
  startPress(errorKey, cx, body, refusedLater = (reason) => {
    this.localResults.delete(errorKey);
    this.refused(errorKey, reason);
  }) {
    this.pressErrors.delete(errorKey);
    this.localResults.delete(errorKey);
    let isStarted = true;
    cx.startTask(body, (why, later) => {
      const reason = notAppliedText(why).text;
      if (later)
        refusedLater(reason);
      else
        this.refused(errorKey, reason);
      isStarted = false;
      (later ?? cx).notify();
    });
    return isStarted;
  }
  startSending(errorKey, cx, sent, run, refusedLater = (reason) => this.refused(errorKey, reason)) {
    const { sessionKey, press, uiPressId } = sent;
    const queue = this.host.provider.entryOf(sessionKey)?.queue;
    const checked = (later, end) => {
      if (end !== "went-out")
        queue?.forget("scoped", uiPressId);
      if (end !== "not-sent")
        return this.sentReplies.stopWaiting(uiPressId);
      const { text, unsent } = neverStartedLine(press);
      const laterError = this.pressErrors.get(errorKey);
      refusedLater(text);
      const isInQueueLine = unsent !== undefined && queue !== undefined;
      if (isInQueueLine) {
        if (laterError === undefined)
          this.pressErrors.delete(errorKey);
        else
          this.pressErrors.set(errorKey, laterError);
      }
      later.notify();
    };
    const start = new PressStart({ queue, sender: "scoped", uiPressId, press }, cx, checked);
    const send = async (runCx) => {
      if (!start.isOver)
        await run.settle(await run.apply(runCx, start.taken), runCx);
    };
    const isStarted = this.startPress(errorKey, cx, send, (reason) => {
      start.taken();
      refusedLater(reason);
    });
    if (!isStarted)
      start.taken();
    return isStarted;
  }
  toggleFold(id, cx) {
    if (this.expandedFolds.has(id))
      this.expandedFolds.delete(id);
    else
      this.expandedFolds.add(id);
    this.moved();
    cx.notify();
  }
  toggleAllFolds(cx, isOpening = null) {
    scopedFoldAll(this.expandedFolds, this.drawn.foldIds, isOpening);
    this.moved();
    cx.notify();
  }
  toggleCollapse(blockId, cx) {
    if (isScopedFold(blockId)) {
      this.toggleFold(blockId, cx);
      return;
    }
    this.clearTyping();
    if (this.collapsedRows.has(blockId)) {
      this.collapsedRows.delete(blockId);
      this.selectedKey = blockId;
    } else if (this.selectedKey === blockId) {
      this.collapsedRows.add(blockId);
    } else {
      this.selectedKey = blockId;
    }
    this.moved();
    cx.notify();
  }
  selectRow(blockId, cx) {
    if (this.typing !== blockId)
      this.clearTyping();
    this.collapsedRows.delete(blockId);
    this.selectedKey = blockId;
    this.moved();
    cx.notify();
  }
  stepRow(ids, by, cx) {
    if (ids.length === 0)
      return;
    this.clearTyping();
    const idx = this.selectedKey ? ids.indexOf(this.selectedKey) : -1;
    const nextIdx = idx === -1 ? by === 1 ? 0 : ids.length - 1 : (idx + by + ids.length) % ids.length;
    this.selectedKey = ids[nextIdx] ?? null;
    this.moved();
    cx.notify();
  }
  apply(event, cx) {
    if (event.type === "close-field")
      this.closeField(event.isDiscard, cx);
    else if (event.type === "step")
      this.stepRow(event.ids, event.by, cx);
    else if (event.type === "collapse")
      this.toggleCollapse(event.id, cx);
    else if (event.type === "fold-all")
      this.toggleAllFolds(cx, event.isOpening);
  }
  handleButton(button, rows, cx, hostActions) {
    const { does } = button;
    if (does.is === "view" && "toggleFold" in does.change) {
      const id = does.change.toggleFold;
      if (hostActions?.isAll)
        this.toggleAllFolds(cx, !this.expandedFolds.has(id));
      else
        this.toggleFold(id, cx);
      return;
    }
    if (does.is === "view" && "showOptions" in does.change) {
      this.optionsShown.add(does.change.showOptions);
      this.moved();
      cx.notify();
      return;
    }
    if (button.id === RESUME_ALL_ID) {
      this.moved(true);
      const { provider, presses } = this.host;
      this.resumeAll.send(rows.resume.offered, rows.homes, provider, this.pressErrors, () => presses.nextId++, (runCx) => this.host.readAfterPress(runCx), cx);
      return;
    }
    if (does.is === "type") {
      const key = rows.replyTargets.get(does.rowId)?.sessionKey;
      if (this.homeOf(rows, key, does.rowId, cx))
        this.openField(does.rowId, does.hint, cx);
      return;
    }
    if (does.is === "send")
      return this.sendDraft(does.rowId, cx, rows);
    if (does.is === "leave")
      return this.closeField(does.isDiscard, cx);
    const target = rows.actions.get(button.id);
    if (target)
      this.pressTarget(target, rows, cx, hostActions);
  }
  pressTarget(target, rows, cx, hostActions) {
    const { provider, presses } = this.host;
    const { press } = target;
    const errorKey = press ? `scoped:${target.sessionKey}/${pressRowId(press)}` : target.id;
    const homeKey = this.homeOf(rows, target.sessionKey, errorKey, cx);
    if (!homeKey)
      return;
    this.moved(true);
    if (target.focusTerminal) {
      hostActions?.focusTerminal?.(target.focusTerminal);
      cx.notify();
      return;
    }
    if (!press)
      return;
    if (target.opens) {
      const entry = provider.entryOf(target.sessionKey);
      const { opens } = target;
      const hereIo = hostActions?.hereIo;
      if (!hereIo)
        return;
      const ioOf = (runCx) => hereIo(entry?.readable?.projectFolder ?? null, entry?.machine ?? null, runCx);
      const start = (body) => this.startPress(errorKey, cx, body);
      if (openHere(this.localResults, errorKey, opens, ioOf, start))
        cx.notify();
      return;
    }
    const uiPressId = presses.nextId++;
    const { sessionKey } = target;
    const apply = (runCx, onTaken) => provider.apply(sessionKey, press, {
      homeKey,
      preconditions: target.preconditions,
      label: target.label,
      uiPressId,
      now: Date.now(),
      holds: this.settled.holdsFor(press, Date.now()),
      onSent: () => {
        if (press.action === "undo" && !providerHomeMismatch(provider, sessionKey, homeKey)) {
          this.sentReplies.rememberHome(errorKey, sessionKey, homeKey);
          this.reopen(errorKey, target.heldReply);
        }
        runCx.notify();
      },
      onTaken
    });
    const settle = async (outcome, runCx) => {
      if (outcome.is === "not-taken" || outcome.is === "unknown")
        this.refused(errorKey, outcome.reason);
      await this.host.readAfterPress(runCx);
    };
    const sending = { sessionKey, press, uiPressId };
    const isStarted = this.startSending(errorKey, cx, sending, { apply, settle });
    if (isStarted)
      cx.notify();
  }
  reopen(blockId, heldReply) {
    this.settled.bringBack(blockId);
    if (heldReply && !this.drafts.get(blockId)?.trim())
      this.drafts.set(blockId, heldReply.text);
    if (this.typing !== null)
      return;
    this.collapsedRows.delete(blockId);
    this.selectedKey = blockId;
    if (!heldReply)
      return;
    this.typing = blockId;
    this.typingHint = heldReply.hint;
    this.host.onField(true);
  }
  settleReplies() {
    this.sentReplies.dropStrayDrafts(this, this.host.provider);
    const { drafts, pressErrors, typing, moves } = this;
    const { provider, presses } = this.host;
    const now = { drafts, pressErrors, typing, moves, nextPressId: presses.nextId };
    const { back, isChanged } = this.sentReplies.settle(now, (key) => provider.entryOf(key));
    for (const { blockId, hint } of back) {
      this.collapsedRows.delete(blockId);
      this.selectedKey = blockId;
      this.typing = blockId;
      this.typingHint = hint;
      this.host.onField(false);
    }
    return isChanged;
  }
  inputsFor(sessions, scope, at, isSortedAfresh = false) {
    const listed = sessionInputs(sessions, this.host.provider, this.settled);
    const { selectedKey, typing, collapsedRows, optionsShown, expandedFolds, shownOrder } = this;
    const { pressErrors, localResults, drafts } = this;
    return {
      scope,
      ...at,
      ...listed,
      selectedKey,
      typing,
      collapsedRows,
      optionsShown,
      expandedFolds,
      shownOrder,
      isOpening: this.isOpening || isSortedAfresh && typing === null,
      pressErrors,
      localResults,
      drafts,
      resumeAll: this.resumeAll.drawInput((key) => listed.sessions.get(key), pressErrors),
      lastRowIds: this.drawn.rowIds
    };
  }
  draw(sessions, scope, at, now, isAfterCut, isSortedAfresh = false) {
    this.sentReplies.dropStrayDrafts(this, this.host.provider);
    const inputs = this.inputsFor(sessions, scope, at, isSortedAfresh);
    const last = this.lastRows?.read.inputs;
    this.workedOutWith = { selectedKey: this.selectedKey, typing: this.typing };
    this.lastRows = rowsFor(this.lastRows, isAfterCut && last ? withSessionsOf(last, inputs) : inputs, now);
    return this.lastRows;
  }
  drew(rows) {
    const { drawn } = rows;
    const { selectedKey, typing } = this.workedOutWith;
    this.drawn = drawn;
    if (this.selectedKey === selectedKey)
      this.selectedKey = drawn.selectedKey;
    if (this.typing === typing)
      this.typing = drawn.typing;
    if (this.typing === null)
      this.typingHint = null;
    this.shownOrder = drawn.shownOrder;
    if (rows === this.lastRows)
      this.isOpening = false;
    this.resumeAll.drew(drawn.resume);
  }
}

// src/scope-controller.ts
var SCOPED_REFRESH_MS = 3000;
var EVERY_SESSION2 = "every-session";

class ScopeController {
  hooks;
  provider;
  presses = { nextId: 1 };
  all = new ScopedList(this);
  runs = new Map;
  pollStarted = false;
  refreshes = new ReadGate;
  constructor(placeOn, hooks = {}) {
    this.hooks = hooks;
    this.provider = new HerdrProvider(placeOn, hooks.hasPage, hooks.store);
  }
  init(isChecking, isVisible, cx) {
    if (isChecking || this.pollStarted)
      return;
    this.pollStarted = true;
    cx.timer.every(SCOPED_REFRESH_MS, (tickCx) => {
      if (isVisible())
        this.refresh(tickCx);
      else
        for (const list of this.lists)
          list.rest();
    });
  }
  runBy(rootKey) {
    const list = this.runs.get(rootKey) ?? new ScopedList(this);
    this.runs.set(rootKey, list);
    return list;
  }
  existingList(rootKey) {
    return this.runs.get(rootKey) ?? null;
  }
  dropClosed(pages) {
    for (const [key, list] of this.runs) {
      if (pages.has(key) || this.provider.entryOf(key))
        continue;
      const inUse = list.typing !== null || list.drafts.size > 0 || list.sentReplies.hasPending();
      if (!inUse) {
        list.settled.leave();
        this.runs.delete(key);
      }
    }
  }
  shownOn({ shown, under, sessions }) {
    return [shown, under].flatMap((rows) => {
      if (rows === null)
        return [];
      const { list, scope } = rows;
      const ownKey = scope.kind === "fleet" ? scope.rootKey : null;
      const keys = resolveScope(sessions.tree, scope).flatMap((s) => s.sessionKey === ownKey ? [] : [s.sessionKey]);
      return [{ list, entries: keys.flatMap((key) => this.provider.entryOf(key) ?? []) }];
    });
  }
  preparePart(pages, cx) {
    if (this.provider.summarizePressed())
      return true;
    const shown = this.shownOn(pages);
    for (const list of this.lists)
      if (!shown.some((s) => s.list === list))
        list.settled.leave();
    return shown.some(({ list, entries }) => list.settled.buildPart(entries, cx));
  }
  onField(isMove) {
    this.hooks.onField?.(isMove);
  }
  onMoved(isPress) {
    this.hooks.onMoved?.(isPress);
  }
  onRefused(blockId, reason) {
    this.hooks.onRefused?.(blockId, reason);
  }
  syncTerminals(rawTerminals, isChecking, cx, now = Date.now(), followed = null) {
    const dirty = this.provider.syncTerminals(rawTerminals, now, followed);
    if (dirty.length > 0 && !isChecking)
      this.refresh(cx);
  }
  refresh(cx) {
    this.refreshes.run(EVERY_SESSION2, true, cx, async (runCx) => {
      await this.readAll(runCx);
      if (this.settleReplies())
        runCx.notify();
    });
  }
  readAll(cx) {
    return this.provider.refresh(cx, true, Date.now(), this.hooks.readHooks?.(cx) ?? { changed: () => cx.notify() });
  }
  async readAfterPress(cx) {
    await this.readAll(cx);
    this.settleReplies();
    cx.notify();
  }
  get lists() {
    return [this.all, ...this.runs.values()];
  }
  settleReplies() {
    const changes = this.lists.map((list) => list.settleReplies());
    return changes.includes(true);
  }
}

// src/queue-io.ts
var claimedPath = (path) => `${path}.withdrawn`;

// src/io.ts
function runOn({ exec }, on) {
  return (args, opts) => exec(args[0] ?? "", args.slice(1), {
    ...on === null ? { cwd: opts.cwd } : { on },
    timeout: opts.timeoutMs
  }).catch((e) => ({ code: 127, stdout: "", stderr: String(e) }));
}
var REMOTE_CHECK_MS = 1e4;
var WRITE_REFUSED_CODES = new Set([1, 22]);
async function writeOn({ exec }, machine, path, text) {
  const [command = "", ...args] = REMOTE_WRITE;
  const r = await exec(command, [...args, path, text], { on: machine, timeout: REMOTE_CHECK_MS }).catch((e) => ({ code: null, stdout: "", stderr: String(e) }));
  if (r.code === 0)
    return null;
  const why = r.stderr.trim() || `could not write on ${machine}`;
  return r.code !== null && WRITE_REFUSED_CODES.has(r.code) ? why : { unsure: why };
}
function queueIoOn(calls, machine) {
  const { hc, writeTextFile } = calls;
  const hostRun = runOn(calls, machine);
  return {
    now: () => Date.now(),
    random: () => Math.random(),
    write: (path, text) => machine === null ? writeTextFile(path, text, null).then(() => null, (e) => String(e)) : writeOn(calls, machine, path, text),
    isGone: async (path) => {
      const r = await hostRun(["test", "-e", path], { cwd: "/", timeoutMs: REMOTE_CHECK_MS });
      return r.code === 0 ? false : r.code === 1 ? true : null;
    },
    async claim(path) {
      const moved = await hostRun(["mv", path, claimedPath(path)], { cwd: "/", timeoutMs: 5000 });
      if (moved.code !== 0)
        return false;
      await hostRun(["rm", "-f", claimedPath(path)], { cwd: "/", timeoutMs: 5000 });
      return true;
    },
    async wake(terminal, pressId) {
      try {
        await hc(["label", addressOn(machine, terminal), `${PRESS_LABEL}=${pressId}`]);
      } catch {
        return;
      }
    }
  };
}
function herdrIo(calls) {
  const herdrRun = runOn(calls, null);
  const queueIo = queueIoOn(calls, null);
  const isTrue = (args) => herdrRun(["test", ...args], { cwd: "/", timeoutMs: 5000 }).then((r) => r.code === 0);
  const probe = {
    async stat(path) {
      if (!await isTrue(["-e", path]))
        return null;
      const isFile = await isTrue(["-f", path]);
      return { isFile: () => isFile };
    },
    isExecutable: (path) => isTrue(["-x", path])
  };
  const hereIo = (projectFolder, machine, cx) => ({
    machine,
    run: herdrRun,
    probe,
    home: calls.home(),
    projectFolder,
    copy: (text) => cx.write_to_clipboard(text)
  });
  return { queueIo, hereIo, run: herdrRun, placeOn: placesOn(calls, queueIo, (m) => queueIoOn(calls, m)) };
}

// src/last-session.ts
class LastSession {
  last = null;
  get key() {
    return this.last?.key ?? null;
  }
  follow(at) {
    const terminal = at.is === "no-terminal" ? null : at.terminal;
    const isOtherAgent = at.is === "no-inbox" && at.isCodexOnSharedDaemon === true;
    if (at.is === "session")
      this.last = { terminal: at.terminal, key: sessionKeyOf2("herdr", hostOf(at.machine), at.sessionId) };
    else if (terminal !== this.last?.terminal || isOtherAgent)
      this.last = null;
  }
}

// src/look-reports.ts
var SHOWN_REPORT_MS = { prs: 30000, overview: HERDR_CHECK_MS / 2 };
function shownTarget(isPaneShown, { ui: { tab }, entry, read }) {
  if (!isPaneShown || tab !== "prs" && tab !== "overview" || entry === null || read?.is !== "read")
    return null;
  const { sessionId, place } = entry;
  return { host: { sessionId, place, terminal: read.envelope.terminal }, tab };
}

class ShownReport {
  last = null;
  check(target, now) {
    if (target === null) {
      this.last = null;
      return null;
    }
    const last = this.last;
    const isSame = last !== null && isSameHost(last.host, target.host) && last.tab === target.tab;
    if (isSame && now - last.at < SHOWN_REPORT_MS[target.tab])
      return null;
    this.last = { ...target, at: now };
    return target;
  }
}
function writeShown({ host, tab }, now) {
  const id = newPressId(now, host.place.io.random());
  const at = { at: now };
  return writeReport(host, { format: HERDR_FORMAT, id, ...tab === "prs" ? { prsShown: at } : { statusShown: at } });
}

class LookReports {
  status = new StatusLook;
  shown = new ShownReport;
  async check(isPaneShown, page, now, scrollY = 0) {
    const ended = this.status.check(isPaneShown, now, scrollY);
    const target = this.shown.check(shownTarget(isPaneShown, page), now);
    if (ended)
      await writeLook(ended);
    if (target)
      await writeShown(target, now);
  }
}

// src/files.ts
function isSessionChange(changed, appHome, sessionId) {
  const folder = publishedSessionsFolder(appHome);
  const file = publishedSessionPath(appHome, sessionId);
  return changed.some((p) => p === file || p === folder || p === joinPath(folder, ""));
}

// src/background.ts
var checkingOf = (app) => () => app.checking?.() ?? false;
var WATCH_SLICE_MS = READ_LEASE_MS / 4;
var WATCH = "sessions folder watch";
var LOOK_CHECK = "look check";
function startBackground(look, app, cx) {
  if (app.isChecking())
    return;
  const watch = sessionWatch(look, app);
  watch(cx);
  look.reducedMotion?.check(cx);
  let agesAt = Date.now();
  cx.timer.every(REREAD_MS, (cx) => {
    watch(cx);
    look.collapses?.retry(cx);
    const since = agesAt;
    agesAt = Date.now();
    if (hasRowAgeTurned(look.drawn.runTimes, since, agesAt))
      cx.notify();
    const { page } = look;
    if (page.entry === null)
      return;
    page.viewCache.turnAges(since, cx);
    if (page.entry.machine === null)
      page.load(cx, true);
  });
  cx.timer.every(REMOTE_REREAD_MS, (cx) => {
    const machine = look.page.entry?.machine ?? null;
    if (machine !== null && look.isOnScreen())
      look.page.load(cx, true);
  });
  cx.timer.every(AGE_TICK_MS, (cx) => {
    look.page.viewCache.prepare(cx, true);
    cx.notify();
  });
  const lookChecks = new ReadGate;
  cx.timer.every(LOOK_TICK_MS, (cx) => {
    look.checkTab(cx);
    look.reducedMotion?.check(cx);
    look.scroll?.watch(cx);
    const lease = lookChecks.ask(LOOK_CHECK, false, Date.now());
    if (lease === null)
      return;
    try {
      cx.spawn(() => look.checkLook().finally(() => lookChecks.release(lease)));
    } catch {
      lookChecks.release(lease);
    }
  });
}
function startWatch(app) {
  const call = app.watchFolder(publishedSessionsFolder(app.appHome()));
  let changed;
  let waiting = null;
  const finish = (files) => {
    changed = files;
    waiting?.();
  };
  call.then(finish, () => finish(null));
  return {
    cancel() {
      if (changed === undefined)
        call.cancel?.();
      finish(null);
    },
    next(timer) {
      if (changed !== undefined)
        return Promise.resolve(changed);
      return new Promise((resolve) => {
        const bound = timer.after(WATCH_SLICE_MS, () => {
          waiting = null;
          resolve(undefined);
        });
        waiting = () => {
          waiting = null;
          bound.cancel();
          resolve(changed);
        };
      });
    }
  };
}
function sessionWatch(look, app) {
  const loops = new ReadGate;
  let active = null;
  return (cx) => {
    const lease = loops.ask(WATCH, false, Date.now());
    if (lease === null)
      return;
    try {
      active?.cancel();
      active = null;
      cx.spawn(async (cx) => {
        let watching = null;
        try {
          while (loops.holds(lease)) {
            loops.renew(lease, Date.now());
            let changed;
            try {
              watching ??= startWatch(app);
              active = watching;
              const files = await watching.next(cx.timer);
              if (!loops.holds(lease))
                return;
              if (files === undefined)
                continue;
              changed = files;
              active = watching = null;
            } catch {
              if (active === watching)
                active = null;
              watching?.cancel();
              watching = null;
              changed = null;
            }
            if (!loops.holds(lease))
              return;
            if (changed === null) {
              await cx.sleep(REREAD_MS);
              continue;
            }
            const { entry } = look.page;
            const isShownChanged = entry !== null && isSessionChange(changed, app.appHome(), entry.sessionId);
            if (isShownChanged)
              look.page.load(cx, true);
          }
        } finally {
          if (active === watching)
            active = null;
          watching?.cancel();
          loops.release(lease);
        }
      });
    } catch {
      loops.release(lease);
    }
  };
}

// src/panel-requests.ts
var PANEL_REQUESTS_KEY = "inbox.panel-requests";
var APP_ID_KEY = "inbox.app-id";
var CLAIM_LABEL = "inbox.panel-claim";
var REQUEST_TICK_MS = 2000;
var CLAIM_HOLD_MS = 4000;
var RETRY_MS = 30000;
var MAX_TRIES = 3;
var SPLIT_WAIT_MS = 60000;
var FORGET_MS = 24 * 60 * 60 * 1000;
var REQUEST_ID = /^[a-z0-9]{1,32}$/;
var bareOf2 = (machine, pane) => machine !== null && pane.startsWith(`${machine}/`) ? pane.slice(machine.length + 1) : pane;
var labelledPane = (t) => {
  const pane = t.labels?.[PANEL_LABEL];
  return pane ? addressOn(machineOf(t.address), pane) : null;
};
function requestOf(t) {
  const id = t.labels?.[PANEL_REQUEST_LABEL];
  const canAsk = t.state === "live" && Boolean(t.labels?.["fleet.domain"]);
  return canAsk && id !== undefined && REQUEST_ID.test(id) ? id : null;
}
function panelRequestSteps(seen, acted, app, now) {
  const ready = new Set(seen.machines.flatMap((m) => m.layout === "ready" ? [m.name] : []));
  const named = new Set(seen.terminals.flatMap((t) => labelledPane(t) ?? []));
  const splitTabs = new Set(Object.values(acted).flatMap((a) => a.step === "split" && now - a.at < SPLIT_WAIT_MS ? [a.tab] : []));
  const kept = {};
  const steps = [];
  const due = (a) => now - a.at >= RETRY_MS && a.tries < MAX_TRIES;
  for (const t of seen.terminals) {
    const id = requestOf(t);
    if (id === null)
      continue;
    const key = `${t.address} ${id}`;
    const machine = machineOf(t.address);
    const last = acted[key];
    const own = seen.panes.find((p) => p.terminal === t.address);
    const claim = t.labels?.[CLAIM_LABEL];
    const isClaimedElsewhere = claim?.startsWith(`${id}:`) === true && claim !== `${id}:${app}`;
    const label = (...pairs) => steps.push({ step: "label", terminal: t.address, pairs });
    const answer = (panel, tries = 1) => {
      kept[key] = { step: "answered", at: now, tries, panel };
      const opened = `${PANEL_OPENED_LABEL}=${id}`;
      const unclaim = claim === `${id}:${app}` ? [`${CLAIM_LABEL}=`] : [];
      label(...panel === null ? [] : [`${PANEL_LABEL}=${panel}`], opened, ...unclaim);
    };
    const panelOpen = () => own && seen.panes.some((p) => p.pane === labelledPane(t) && p.tab === own.tab && p.mod === "inbox");
    const split = (held) => {
      if (!own || splitTabs.has(own.tab))
        return void (kept[key] = held);
      const before = seen.panes.flatMap((p) => p.tab === own.tab && p.mod === "inbox" ? [p.pane] : []);
      splitTabs.add(own.tab);
      kept[key] = { step: "split", at: now, tab: own.tab, before };
      steps.push({ step: "split", pane: own.pane, terminal: t.address });
    };
    const isPanelUnlabelled = last?.step === "answered" && last.panel !== null && t.labels?.[PANEL_LABEL] !== last.panel;
    if (t.labels?.[PANEL_OPENED_LABEL] === id && !isPanelUnlabelled)
      kept[key] = last?.step === "done" ? last : { step: "done", at: now };
    else if (!ready.has(machine)) {
      if (last)
        kept[key] = last;
    } else if (!last) {
      if (isClaimedElsewhere)
        kept[key] = { step: "lost", at: now };
      else if (panelOpen())
        answer(null);
      else if (own) {
        kept[key] = { step: "claim", at: now, tries: 1 };
        label(`${CLAIM_LABEL}=${id}:${app}`);
      }
    } else if (last.step === "claim") {
      const heldFrom = last.heldFrom ?? now;
      if (isClaimedElsewhere)
        kept[key] = { step: "lost", at: now };
      else if (claim !== `${id}:${app}`) {
        kept[key] = due(last) ? { step: "claim", at: now, tries: last.tries + 1 } : last;
        if (due(last))
          label(`${CLAIM_LABEL}=${id}:${app}`);
        else if (last.tries >= MAX_TRIES && now - last.at >= RETRY_MS)
          kept[key] = { step: "unanswered", at: now };
      } else if (panelOpen())
        answer(null);
      else if (now - heldFrom >= CLAIM_HOLD_MS)
        split({ ...last, heldFrom });
      else
        kept[key] = { ...last, heldFrom };
    } else if (last.step === "split") {
      const isNew = (p) => p.tab === last.tab && p.mod === "inbox" && !last.before.includes(p.pane) && !named.has(p.pane);
      const panel = seen.panes.find(isNew);
      if (panel)
        answer(bareOf2(machine, panel.pane));
      else
        kept[key] = now - last.at >= SPLIT_WAIT_MS ? { step: "unanswered", at: now } : last;
    } else if (last.step === "answered" && due(last))
      answer(last.panel, last.tries + 1);
    else
      kept[key] = last;
  }
  for (const [key, last] of Object.entries(acted)) {
    const address = key.slice(0, key.indexOf(" "));
    const isSeenWithout = ready.has(machineOf(address)) && seen.terminals.some((t) => t.address === address);
    if (!(key in kept) && !isSeenWithout && now - last.at < FORGET_MS)
      kept[key] = last;
  }
  return { acted: kept, steps };
}
var storedOf = (value) => value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
function appIdOf(shared, setShared) {
  const stored = shared(APP_ID_KEY);
  if (typeof stored === "string" && /^[a-z0-9]+$/.test(stored))
    return stored;
  const made = Math.random().toString(36).slice(2, 12) || "app";
  setShared(APP_ID_KEY, made);
  return made;
}
async function answerPanelRequests(calls, now) {
  const { machines, shared, setShared } = calls;
  if (!machines || !shared || !setShared)
    return;
  const app = appIdOf(shared, setShared);
  const stored = storedOf(shared(PANEL_REQUESTS_KEY));
  const terminals = calls.terminals().flatMap(({ address, state, labels }) => typeof address === "string" ? [{ address, state, labels }] : []);
  const seen = { terminals, panes: calls.panes(), machines: machines() };
  const { acted, steps } = panelRequestSteps(seen, stored, app, now);
  if (JSON.stringify(acted) !== JSON.stringify(stored))
    setShared(PANEL_REQUESTS_KEY, acted);
  for (const s of steps) {
    if (s.step === "split") {
      try {
        calls.run("pane.split", { direction: "right", pane: s.pane, mod: "inbox", props: { beside: s.terminal } });
      } catch {}
      continue;
    }
    for (const pair of s.pairs)
      await calls.hc(["label", s.terminal, pair]).catch(() => null);
  }
}
function startPanelRequests(calls, isChecking, cx) {
  if (isChecking())
    return;
  cx.timer.every(REQUEST_TICK_MS, (cx) => cx.spawn(() => answerPanelRequests(calls, Date.now())));
}

// src/own-panel-label.ts
function ownPanelLabel(placement, ownPane, tab, panes, terminals, followed) {
  const hasProps = placement.pane !== undefined || placement.beside !== undefined || placement.isOverlay;
  const tabPanes = panes.filter((p) => p.tab === tab);
  const tabTerminals = new Set(tabPanes.flatMap((p) => p.terminal ?? []));
  const isFollowedHere = followed !== null && tabTerminals.has(followed) && machineOf(followed) === null;
  if (hasProps || ownPane === undefined || !isFollowedHere)
    return null;
  const panels = new Set(tabPanes.flatMap((p) => p.mod === "inbox" ? [p.pane] : []));
  const isNamed = terminals.some((t) => {
    const pane = tabTerminals.has(t.address) ? t.labels?.[PANEL_LABEL] : undefined;
    return pane !== undefined && panels.has(addressOn(machineOf(t.address), pane));
  });
  return isNamed ? null : { terminal: followed, pair: `${PANEL_LABEL}=${ownPane}` };
}
function labelOwnPanel(calls, cx, ...args) {
  const label = ownPanelLabel(...args);
  if (label)
    cx.spawn(() => calls.hc(["label", label.terminal, label.pair]).catch(() => null));
}

// src/own-tab.ts
class OwnTab {
  herdr;
  drawnIn = null;
  constructor(herdr) {
    this.herdr = herdr;
  }
  drew() {
    this.drawnIn = this.herdr.focused()?.tab ?? this.drawnIn;
  }
  get isOverlay() {
    return placementOf(this.herdr.props()).isOverlay;
  }
  at(panes) {
    return tabOf(placementOf(this.herdr.props()), panes, this.herdr.focused()?.tab, this.drawnIn);
  }
  placeIn(panes, terminals) {
    const placement = placementOf(this.herdr.props());
    const tab = this.at(panes);
    const named = placement.pane ?? splitPaneOf(placement.beside, panes, terminals);
    const isNamedElsewhere = panes.some((p) => p.pane === named && p.tab !== tab);
    const isBeside = placement.beside !== undefined && !isNamedElsewhere;
    return { tab, placement, isBeside, ownPane: isNamedElsewhere ? undefined : named };
  }
}

// src/main.ts
var { queueIo, hereIo, run: herdrRun, placeOn } = herdrIo({ exec, hc, readTextFile, writeTextFile, home, appHome });
var isChecking = checkingOf(herdr);
var focusedTerminal = () => focused()?.terminal ?? null;

class Inbox extends View2 {
  static store = new SessionStore;
  tab = null;
  ownTab = new OwnTab(herdr);
  last = null;
  pane = undefined;
  atTerminal = { is: "no-terminal" };
  idleQueue = new PressQueue(queueIo);
  paneWidth = Infinity;
  width = new PaneWidth(herdr, () => this.pane, isChecking);
  input = null;
  focus = null;
  isFieldLost = false;
  sight = new PaneSight;
  isMoved = false;
  lastSession = new LastSession;
  replyDue = null;
  movedAt = 0;
  notice = new RefusalNotice;
  steps = new PaneSteps({
    prepare: (cx) => this.scopes.preparePart(this.shownNext, cx) || this.shownNext.page.prepareForStep(cx) || this.drawn.fetched.preparePart(Date.now()),
    workOut: (cx, isShort) => this.workOut(cx, isShort),
    facts: () => `${this.ownTab.at(panes())} ${drawnFacts(herdr, !!this.focus?.is_focused())}`,
    isPlaced: () => isChecking() || this.ownTab.at(panes()) !== null,
    focused: focusedTerminal,
    isChecking,
    sight: this.sight,
    hide: () => hide(this),
    cameBack: (cx) => cameBack2(this, cx)
  });
  keyMoves = new KeyMoves(this);
  look = new LookReports;
  codexDaemon = new CodexDaemonAnswers(herdrRun);
  collapses = new CollapseSaves;
  scroll = null;
  reducedMotion = new ReducedMotion(herdrRun, herdr);
  scopes = new ScopeController(placeOn, {
    onField: (isMove) => this.syncInput(isMove, true),
    onMoved: (isPress) => {
      this.moved(Date.now(), isPress);
      if (this.pages.dropOwnField())
        this.syncInput(true);
    },
    onRefused: (blockId, reason) => this.refused(blockId, reason),
    readHooks: (cx) => this.readHooks(cx),
    hasPage: (homeKey) => this.shownNext.kept.has(homeKey),
    store: Inbox.store
  });
  undrawn = firstMemory(new PanePages(this));
  get drawn() {
    return this.steps.onScreen?.memory ?? this.undrawn;
  }
  coming = null;
  turnedTo = this.pages;
  isPageChosen = false;
  isTypedOn = false;
  get pages() {
    return this.drawn.pages;
  }
  get shownNext() {
    return this.coming ?? this.pages;
  }
  nextPages() {
    const latest = this.steps.page?.memory.pages ?? this.pages;
    if (this.coming === null || this.coming === latest)
      this.coming = copied(latest);
    return this.coming;
  }
  get page() {
    return this.pages.page;
  }
  get followed() {
    return this.pages.followed;
  }
  init(_props, initCx) {
    const cx = this.steps.contextOf(initCx);
    this.focus = cx.focus_handle();
    this.scroll = new ListScroll(() => this.drawn, () => this.steps.acted());
    this.scopes.init(isChecking(), () => this.isOnScreen(), cx);
    startBackground(this, { isChecking, appHome, watchFolder }, cx);
    startPanelRequests(herdr, isChecking, cx);
    this.steps.init(initCx);
  }
  get blocks() {
    return this.drawn.blocks;
  }
  viewDrawn(page) {
    return this.page === page ? this.drawn.on.view : null;
  }
  isCurrent(page) {
    return page === this.page || page === this.coming?.page;
  }
  isDrawn(page) {
    return page === this.page && this.pages.isInboxShown;
  }
  moved(now, isPress) {
    this.movedAt = now;
    if (!isPress)
      this.steps.moved();
    this.isFieldLost = false;
    this.pages.moved();
    this.coming?.moved();
  }
  movePage(place, move, cx) {
    const next = this.nextPages();
    if (next.place !== place)
      return;
    move(next);
    this.isPageChosen = true;
    this.isTypedOn = false;
    this.replyDue = null;
    this.isMoved = false;
    this.movedAt = Date.now();
    this.steps.moved(true);
    this.isFieldLost = false;
    this.notice.forget();
    cx.notify();
  }
  turned(cx) {
    const { pages, turnedTo: left } = this;
    if (this.coming === pages)
      this.coming = null;
    const isLatest = this.coming === null;
    const isPageChosen = isLatest && this.isPageChosen;
    pages.turned(left);
    this.checkField();
    const at = focusedTerminal();
    const isInTerminal = at !== null && at !== this.input?.terminal;
    if (this.isMoved && isInTerminal && this.input?.owner !== this.pages.fieldOwner)
      this.releaseField();
    const isHelpMove = isPageChosen && left.isHelpShown !== pages.isHelpShown;
    const hasPaneKeys = this.focus?.is_focused() === true;
    const hadKeys = this.input?.hasKeys === true || hasPaneKeys && this.isTypedOn;
    const isCutOff = isPageChosen && this.isTypedOn && hadKeys && pages.typing === null;
    if (isLatest)
      this.isTypedOn = false;
    this.isFieldLost ||= isCutOff;
    if (isHelpMove || isCutOff || this.isFieldStale()) {
      cx.timer.after(0, (fieldCx) => {
        this.syncInput(false, isPageChosen && !isCutOff, hadKeys);
        const isHelpTurn = isHelpMove && (hadKeys || hasPaneKeys);
        if (isHelpTurn && this.pages.isHelpShown)
          this.focus?.focus();
        else if (isHelpTurn)
          this.input?.state.focus();
        fieldCx.notify();
      });
    }
    if (pages.isInboxShown && !left.isInboxShown)
      hearInSight(pages.page, cx);
    this.turnedTo = pages;
    this.keyMoves.turned(cx);
    if (!isLatest)
      return;
    this.isMoved = false;
    this.isPageChosen = false;
  }
  checkField() {
    const { pages, input } = this;
    const { typing } = pages;
    const isLost = typing !== null && typing === this.drawn.typing && !pages.isHelpShown && !hasField(this.blocks, typing);
    if (isLost)
      pages.closeField();
    if (input !== null)
      input.isShown = !pages.isHelpShown && !this.isFieldStale();
  }
  stay() {
    const { pages } = this;
    pages.stay(this.shownNext, this.drawn.lastDraw.tab);
    this.coming = copied(pages);
    this.isPageChosen = false;
  }
  refused(blockId, reason) {
    this.notice.note(blockId, reason, Date.now());
  }
  moving(page, now) {
    if (this.isDrawn(page) && this.movedAt <= this.drawn.tracks.drawnAt)
      this.drawn.fetched.note(this, page.readSession, page.ui, now);
  }
  tookRead(page, now) {
    if (this.isDrawn(page) && this.movedAt > this.drawn.tracks.drawnAt)
      this.drawn.fetched.note(this, page.readSession, page.ui, now);
  }
  applied(page, isPress, now) {
    if (!this.isCurrent(page))
      return;
    this.moved(now, isPress);
    if (page === this.page && hasOwnRow(page))
      this.pages.under?.list.yieldCursor();
    this.syncInput(true);
  }
  startOver({ homeKey }, tab) {
    if (homeKey !== null)
      this.scroll?.startTabOver(homeKey, tab);
  }
  startSessionOver(homeKey) {
    this.scroll?.startSessionOver(homeKey);
  }
  startHelpOver() {
    this.scroll?.startOver("help");
  }
  read(key, cx, isCheck) {
    this.scopes.provider.read(key, isCheck, cx, (runCx) => this.readHooks(runCx));
  }
  readHooks(cx) {
    return readHooksOf(this, cx);
  }
  entered(page, cx) {
    readAtRest(this, page, cx);
  }
  syncInput(isMove, isByPerson = isMove, takesKeys = isByPerson || this.input?.hasKeys === true) {
    const { page, fieldList: list, typing, isHelpShown } = this.pages;
    if (typing === null)
      this.replyDue = null;
    if (!this.isFieldStale())
      return;
    const hadField = this.input !== null;
    this.releaseField();
    if (typing === null) {
      if (!hadField || !takesKeys)
        return;
      this.isFieldLost = !isByPerson;
      return void this.focus?.focus();
    }
    if (this.steps.isInRow) {
      this.focus?.focus();
      if (isMove)
        this.replyDue = typing;
      return this.steps.hand((cx) => {
        this.syncInput(isMove, isByPerson, takesKeys);
        cx.notify();
      });
    }
    const hasKeys = !isHelpShown && (isMove || this.focus?.is_focused() === true);
    const onEdit = () => {
      this.isTypedOn = true;
      this.scroll?.showSelected();
    };
    const hint = this.drawn.hints[typing];
    const { steps } = this;
    this.input = openField2({ rowId: typing, page, list, hint, onEdit, steps }, hasKeys, focusedTerminal);
    this.replyDue = null;
    if (hasKeys)
      this.input.state.focus();
    if (isMove)
      this.scroll?.showSelected();
  }
  isFieldStale() {
    const { typing, fieldOwner } = this.pages;
    if (this.input === null)
      return typing !== null;
    return this.input.rowId !== typing || this.input.owner !== fieldOwner;
  }
  releaseField() {
    if (this.input)
      this.steps.releaseOnceDrawn(this.input.close());
    this.input = null;
  }
  isOnScreen() {
    const win = herdrWindow();
    return isPaneShown(this.pane, panes(), spaces(), win && { active: true }, this.tab);
  }
  isInFront() {
    return this.ownTab.isOverlay ? isTabInFront(this.pane, panes(), spaces(), this.tab) : this.isOnScreen();
  }
  checkTab(cx) {
    this.steps.startHanded(cx);
    lookAtPane(this, focused()?.tab ?? null, cx);
  }
  async checkLook(isClosing = false) {
    const { isInboxShown, page } = this.pages;
    const isShown = !isClosing && isInboxShown && isPaneShown(this.pane, panes(), spaces(), herdrWindow(), this.tab);
    const { homeKey } = page;
    const scrolledY = homeKey === null || !this.scroll ? 0 : this.scroll.scrolledY(this.scroll.placeOf(homeKey, "overview"));
    await this.look.check(isShown, page, Date.now(), scrolledY);
  }
  close() {
    this.width.close();
    this.steps.close();
    return this.checkLook(true);
  }
  track(cx) {
    if (!this.focus?.is_focused())
      this.isFieldLost = false;
    const paneList = panes();
    const terminalRecords = terminalRecordsOf(terminals(), spaces());
    const { tab, placement, ownPane, isBeside } = this.ownTab.placeIn(paneList, terminalRecords);
    this.tab = tab;
    if (tab === null) {
      this.scopes.syncTerminals(terminalRecords, isChecking(), cx);
      return this.nextPages().sync(this.lastSession.key, false, Date.now(), cx);
    }
    const where = { focused: focused(), panes: paneList, terminals: terminalRecords };
    this.atTerminal = follow2(where, tab, this.last, (cli) => this.codexDaemon.isOn(cli, Date.now(), cx));
    if (this.atTerminal.is !== "no-terminal") {
      const isOther = this.atTerminal.terminal !== this.last;
      this.isMoved ||= isOther && terminalRecords.some(({ address }) => address === this.last);
      this.last = this.atTerminal.terminal;
    }
    this.lastSession.follow(this.atTerminal);
    this.scopes.syncTerminals(terminalRecords, isChecking(), cx, Date.now(), this.last);
    this.pane = ownPaneId(ownPane, paneList, tab, terminalRecords, this.last, { isBeside, current: this.pane });
    this.width.tracked(cx);
    labelOwnPanel(herdr, cx, placement, this.pane, tab, paneList, terminalRecords, this.last);
    if (this.isMoved)
      this.isPageChosen = false;
    this.nextPages().sync(this.lastSession.key, this.isMoved, Date.now(), cx);
  }
  takeKeys(cx) {
    if (this.isFieldLost)
      cx.notify();
    this.isFieldLost = false;
    this.focus?.focus();
  }
  pressButton(on, button, by, cx) {
    const { page, view } = on;
    const from = listOf(on, button.id);
    const { does } = button;
    if (does.is === "type")
      this.stay();
    if (from) {
      const { list, rows } = from;
      list.handleButton(button, rows, cx, {
        focusTerminal: (terminal) => this.focusTerminal(terminal),
        hereIo,
        isAll: by.isAll
      });
      const { list: all, under } = this.pages;
      if (list !== all && list !== under?.list)
        list.leave();
      return;
    }
    if (does.is === "focusTerminal")
      return this.focusTerminal(page.entry?.terminal);
    if (does.is === "copy")
      return page.queue.copies.copy(does, cx);
    const reopened = does.is === "type" ? reopenEvents(this.blocks, page.ui, page.view, does.rowId) : [];
    page.apply([...reopened, ...buttonEvents(does, page.ui, by.isKey ? "key" : "click", by.isAll)], cx, {
      button,
      view
    });
  }
  onKey(drawn, pressed, cx) {
    const { page } = drawn;
    const { keystroke: key } = pressed;
    const isFieldClosing = this.input?.hasKeys === true && this.isFieldStale();
    if (isFieldClosing)
      return cx.stop_propagation();
    if (this.isFieldLost) {
      cx.stop_propagation();
      if (key !== "escape")
        return;
      this.isFieldLost = false;
      this.pages.dropField(page);
      return cx.notify();
    }
    const list = typingListOf(drawn)?.list ?? null;
    const typing = (list ? list.typing : this.pages.typingOn(page)) ?? drawn.typing;
    const isReplyDue = typing !== null && typing === this.replyDue;
    if (isReplyDue && typeAhead({ rowId: typing, page, list }, pressed, cx))
      return cx.stop_propagation();
    if (!this.keyMoves.run(drawn, key, typing, cx))
      this.isTypedOn ||= typing !== null;
  }
  focusTerminal(terminal) {
    const target = terminal ?? this.drawn.terminal;
    if (target)
      goToTerminal(herdr, target);
  }
  hereIo(projectFolder, machine, cx) {
    return hereIo(projectFolder, machine, cx);
  }
  *workOut(cx, isShort) {
    this.track(cx);
    return yield* workOutPage(this, paintEnvOf(theme(), settings()), cx, isShort);
  }
  render(cx) {
    this.ownTab.drew();
    return this.steps.render(cx);
  }
}
export {
  Inbox as default
};
