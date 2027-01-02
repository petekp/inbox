// Built by codex/build.mjs from codex/src and core/. Do not edit.

// src/companion-listener.ts
import { createHash as createHash2 } from "node:crypto";
import net from "node:net";
import { chmod, lstat as lstat2, mkdir as mkdir2, readFile, realpath as realpath2, rename as rename2, rm, unlink as unlink2 } from "node:fs/promises";
import { join as join2 } from "node:path";

// ../node-host/lock.ts
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { lstat, mkdir, readdir, readlink, realpath, rename, rmdir, symlink, unlink } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

// ../node-host/pid.ts
import { readlinkSync } from "node:fs";
import { hostname } from "node:os";
var PID_NAMESPACE = "/proc/self/ns/pid";
function pidNamespace() {
  try {
    return readlinkSync(PID_NAMESPACE);
  } catch {
    return "";
  }
}
var THIS_MACHINE = `${hostname()} ${pidNamespace()}`.trim();
function isPidRunning(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code !== "ESRCH";
  }
}

// ../node-host/lock.ts
var LOCK_WAIT_MS = 1e4;
var LOCK_CHILD = "held";
var sleep = (ms) => new Promise((resolve3) => setTimeout(resolve3, ms));
var LockBusyError = class extends Error {
};
var bootSession = null;
var ownIdentity = null;
function lockOwner(suffix) {
  const match = /^(\d+)-[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}(?:-([a-f\d]{32}))?$/.exec(suffix);
  const pid = Number(match?.[1]);
  return Number.isSafeInteger(pid) && pid > 0 ? { pid, identity: match?.[2] ?? null } : null;
}
function processIdentity(pid) {
  if (pid === process.pid && ownIdentity) return ownIdentity;
  try {
    const options = {
      encoding: "utf8",
      env: { ...process.env, LC_ALL: "C", TZ: "UTC" },
      stdio: "pipe",
      timeout: 1e3
    };
    const isLinux = process.platform === "linux";
    const boot = bootSession ?? (isLinux ? readFileSync("/proc/sys/kernel/random/boot_id", "utf8") : execFileSync("/usr/sbin/sysctl", ["-n", "kern.bootsessionuuid"], options)).trim();
    const started = isLinux ? linuxStartTime(pid) : execFileSync("/bin/ps", ["-p", String(pid), "-o", "lstart="], options).trim();
    if (!boot || !started) return null;
    bootSession = boot;
    const identity = createHash("sha256").update(boot).update("\0").update(started).digest("hex").slice(0, 32);
    if (pid === process.pid) ownIdentity = identity;
    return identity;
  } catch {
    return null;
  }
}
function linuxStartTime(pid) {
  const stat4 = readFileSync(`/proc/${pid}/stat`, "utf8");
  return stat4.slice(stat4.lastIndexOf(")") + 2).split(" ")[19] ?? "";
}
function isLive(owner, generation, observedLiveAt) {
  if (!isPidRunning(owner.pid)) return false;
  if (owner.identity === null) return true;
  const checkedAt = observedLiveAt.get(generation);
  if (checkedAt !== void 0 && Date.now() - checkedAt < 250) return true;
  const identity = processIdentity(owner.pid);
  if (identity !== null && identity !== owner.identity) return false;
  observedLiveAt.set(generation, Date.now());
  return true;
}
async function lockTarget(path) {
  return readlink(path).catch((err) => {
    if (err.code === "ENOENT" || err.code === "EINVAL") return null;
    throw err;
  });
}
async function removeOwnedLock(path, target, owner, source) {
  const identity = processIdentity(process.pid);
  const claimed = `${owner}.recover-${process.pid}-${randomUUID()}${identity ? `-${identity}` : ""}`;
  const isDirectory = await lstat(source).then(
    (s) => s.isDirectory(),
    (err) => {
      if (err.code === "ENOENT") return false;
      throw err;
    }
  );
  if (!isDirectory) return false;
  try {
    await rename(source, claimed);
  } catch (err) {
    if (err.code === "ENOENT") return false;
    throw err;
  }
  if (await lockTarget(path) === target) await unlink(path);
  await rmdir(claimed);
  return true;
}
async function recoverLock(path, observedLiveAt) {
  const target = await lockTarget(path);
  if (!target || !isAbsolute(target)) return false;
  const owner = basename(target) === LOCK_CHILD ? dirname(target) : target;
  if (target !== owner && target !== join(owner, LOCK_CHILD)) return false;
  const prefix = `${basename(path)}.owner-`;
  if (!basename(owner).startsWith(prefix)) return false;
  if (await realpath(dirname(owner)).catch(() => null) !== dirname(path)) return false;
  const holder = lockOwner(basename(owner).slice(prefix.length));
  if (!holder || isLive(holder, owner, observedLiveAt)) return false;
  if (await removeOwnedLock(path, target, owner, owner)) return true;
  const recoverPrefix = `${basename(owner)}.recover-`;
  const entries = await readdir(dirname(path));
  for (const entry of entries) {
    if (!entry.startsWith(recoverPrefix)) continue;
    const recovering = lockOwner(entry.slice(recoverPrefix.length));
    if (!recovering || isLive(recovering, entry, observedLiveAt)) continue;
    if (await removeOwnedLock(path, target, owner, join(dirname(path), entry))) return true;
  }
  return false;
}
async function withLock(path, fn, waitMs = LOCK_WAIT_MS) {
  path = resolve(path);
  await mkdir(dirname(path), { recursive: true });
  path = join(await realpath(dirname(path)), basename(path));
  const identity = processIdentity(process.pid);
  const owner = `${path}.owner-${process.pid}-${randomUUID()}${identity ? `-${identity}` : ""}`;
  const target = join(owner, LOCK_CHILD);
  await mkdir(owner);
  const until = Date.now() + waitMs;
  const observedLiveAt = /* @__PURE__ */ new Map();
  try {
    for (; ; ) {
      try {
        await symlink(target, path);
        break;
      } catch (err) {
        if (err.code !== "EEXIST") throw err;
        if (await recoverLock(path, observedLiveAt)) continue;
        if (Date.now() > until) throw new LockBusyError(`Timed out waiting for ${path}`);
        await sleep(15);
      }
    }
    return await fn();
  } finally {
    await removeOwnedLock(path, target, owner, owner);
  }
}
async function tryWithLock(path, fn, waitMs = 0) {
  let acquired = false;
  try {
    return {
      acquired: true,
      value: await withLock(
        path,
        () => {
          acquired = true;
          return fn();
        },
        waitMs
      )
    };
  } catch (err) {
    if (!acquired && err instanceof LockBusyError) return { acquired: false };
    throw err;
  }
}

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

// ../core/domain/point-pictures.ts
var PICTURE_MAX_BYTES = 5 * 1024 * 1024;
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

// ../core/domain/reply-parse.ts
var CAPITALIZED_START = new RegExp("^\\p{Lu}[\\p{L}\\p{M}'\u2019-]*(?=[\\s,:;.!?]|$)", "u");

// ../core/domain/goal-result.ts
var GOAL_RESULT_ID = "goal-result";

// ../core/domain/choices.ts
var isChoiceId = (id) => id.startsWith("choice-") && /^choice-[0-9a-f]{1,14}$/.test(id);
var CHOICE_KEPT_MS = 24 * 60 * 6e4;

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
function listInputOf(raw) {
  if (typeof raw !== "object" || raw === null) return null;
  const { since, last, isOnNote } = raw;
  const isTime2 = (x) => typeof x === "number" && Number.isFinite(x);
  if (!isTime2(since) || !isTime2(last)) return null;
  return isOnNote === true ? { since, last, isOnNote } : { since, last };
}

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

// ../core/domain/point-answers.ts
var isRecord = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var isShare = (v) => typeof v === "number" && v >= 0 && v <= 1;
var isPointSpot = (s) => isRecord(s) && isShare(s.x) && isShare(s.y) && (s.isOnBefore === void 0 || s.isOnBefore === true) && (s.picture === void 0 || typeof s.picture === "string");
var isPointAnswer = (a) => isRecord(a) && (a.comment === null || typeof a.comment === "string") && isRecord(a.on) && typeof a.on.text === "string" && (a.on.preview === void 0 || typeof a.on.preview === "string") && (a.spot === void 0 || isPointSpot(a.spot));
var isDraftAnswer = (a) => isPointAnswer(a) && (!("replaced" in a) || a.replaced === void 0 || isPointAnswer(a.replaced));
var arePointAnswers = (answers) => isRecord(answers) && Object.values(answers).every(isDraftAnswer);

// ../core/domain/forge.ts
function cliName(forge) {
  return forge === "gitlab" ? "glab" : "gh";
}

// ../core/domain/gh.ts
var GH_TIMEOUT_MS = 2e4;
var UNSTARTABLE_CODE = -1;
var TIMED_OUT_CODE = -2;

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

// ../core/domain/preconditions.ts
var PRESS_LIFETIME_MS = 24 * 60 * 6e4;
var REMOTE_PRESS_EXPIRY_MS = 2 * 6e4;
var isRecord2 = (x) => typeof x === "object" && x !== null && !Array.isArray(x);
var isText = (x) => typeof x === "string" && x.length <= 1e3;
function isPrecondition(x) {
  if (!isRecord2(x)) return false;
  switch (x.kind) {
    case "row-version":
      return isText(x.row) && isText(x.version);
    case "pr-head-sha":
      return isText(x.ref) && isText(x.sha);
    case "held-press":
      return isText(x.row) && typeof x.at === "number" && Number.isFinite(x.at);
    case "expires-at":
      return typeof x.at === "number" && Number.isFinite(x.at);
    default:
      return false;
  }
}
function preconditionsOf(raw) {
  if (raw === void 0) return [];
  return Array.isArray(raw) && raw.length <= 16 && raw.every(isPrecondition) ? raw : null;
}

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

// ../core/view/pr-rows.ts
function prMarkId(ref) {
  return `pr:${ref}`;
}
var MERGE_ORDER_ID = "pr:merge-order";

// ../core/view/session-files.ts
var SESSION_FILE = /^[\w-]{1,100}\.json$/;
var isSessionFile = (name) => SESSION_FILE.test(name);

// ../core/remote/remote-press.ts
var REMOTE_PR_ACTIONS = [
  "thread-address",
  "thread-draft",
  "thread-discuss",
  "pr-conflicts",
  "pr-ask-review",
  "pr-address-all",
  "pr-merge",
  "pr-fix-all",
  "pr-merge-order",
  "pr-merge-first",
  "pr-dismiss",
  "pr-undo",
  "check-fix",
  "check-rerun",
  "pr-rank-again",
  "pr-refresh",
  "pr-clear-finished"
];
var GITHUB_REF = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+#[1-9][0-9]{0,15}$/;
var GITLAB_PART = String.raw`(?!-)(?!\.\.?(?:[/:!]|$))[A-Za-z0-9_.-]+`;
var GITLAB_REF = new RegExp(`^${GITLAB_PART}(?::[0-9]{1,5})?(?:/${GITLAB_PART}){2,}![1-9][0-9]{0,15}$`);
function isRemotePrPress(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const p = value;
  if (typeof p.action !== "string" || !REMOTE_PR_ACTIONS.includes(p.action)) return false;
  const tab = ["pr-rank-again", "pr-refresh", "pr-clear-finished"].includes(p.action);
  const thread = p.action.startsWith("thread-");
  const check = p.action.startsWith("check-");
  const fields = tab ? ["action"] : thread ? ["action", "ref", "thread"] : check ? ["action", "ref", "check"] : ["action", "ref"];
  if (Object.keys(p).length !== fields.length || !Object.keys(p).every((key) => fields.includes(key))) return false;
  if (tab) return true;
  if (!isRemoteRef(p.ref)) return false;
  const target = thread ? p.thread : check ? p.check : null;
  return target === null || typeof target === "string" && target.length > 0 && target.length <= 1024 && !/[\u0000-\u001f]/.test(target);
}
var isRemoteRef = (ref) => typeof ref === "string" && ref.length <= 256 && (GITHUB_REF.test(ref) || GITLAB_REF.test(ref));
var isPrAskId = (id) => id === MERGE_ORDER_ID || id.startsWith(prMarkId("")) && isRemoteRef(id.slice(prMarkId("").length));
var isPrAskDismissal = ({ action, id }) => typeof id === "string" && isPrAskId(id) && (action === "dismiss" || action === "undo");
var hasOnly = (value, fields) => Object.keys(value).every((k) => fields.includes(k));
var MAX_ANSWERS = 2 * MAX_POINTS;
function isRemoteAnswers(press) {
  const { id, answers } = press;
  const isRow = typeof id === "string" && /^i\d{1,16}$/.test(id);
  if (!isRow || !hasOnly(press, ["action", "id", "answers"]) || !arePointAnswers(answers)) return false;
  const given = Object.values(answers);
  return given.length > 0 && given.length <= MAX_ANSWERS && given.every((a) => hasOnly(a, ["comment", "on"]) && hasOnly(a.on, ["text", "preview"]));
}
function isRemoteCommandPress(value) {
  if (isRemotePrPress(value)) return true;
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const p = value;
  const actions = [
    "type",
    "answer",
    "step",
    "done",
    "address",
    "undo",
    "dismiss",
    "discuss",
    "explain",
    "compare",
    "issue",
    "discard",
    "remove-goal",
    "restore-goal",
    "start-goal",
    "resume",
    "open-result"
  ];
  if (p.action === "answer-points") return isRemoteAnswers(p);
  if (typeof p.action !== "string" || !actions.includes(p.action) || typeof p.id !== "string") return false;
  const goal = p.id === "goal" && ["type", "remove-goal", "restore-goal", "start-goal", "undo"].includes(p.action);
  const resume = p.id === "session" && p.action === "resume";
  if (p.action === "resume" && !resume) return false;
  const isResult = p.id === GOAL_RESULT_ID && p.action === "open-result";
  if (isResult) return hasOnly(p, ["action", "id"]);
  const choice = isChoiceId(p.id) && (p.action === "type" || p.action === "undo");
  const prAsk = isPrAskDismissal({ action: p.action, id: p.id });
  if (!goal && !resume && !choice && !prAsk && !/^[if]\d{1,16}$/.test(p.id)) return false;
  const hasText = p.action === "type" || p.action === "start-goal";
  const isGoalEdit = p.id === "goal" && p.action === "type" && "from" in p;
  const fields = isGoalEdit ? ["action", "id", "text", "from"] : hasText ? ["action", "id", "text"] : p.action === "answer" ? ["action", "id", "option"] : p.action === "step" ? ["action", "id", "step", "label"] : ["action", "id"];
  if (Object.keys(p).length !== fields.length || !Object.keys(p).every((key) => fields.includes(key))) return false;
  if (hasText || p.action === "answer") {
    const texts = [hasText ? p.text : p.option, ...isGoalEdit ? [p.from] : []];
    return texts.every((text) => typeof text === "string" && text.trim() !== "" && text.length <= 8e3);
  }
  return p.action !== "step" || typeof p.step === "number" && Number.isInteger(p.step) && p.step >= 0 && p.step < 256 && typeof p.label === "string" && p.label.trim() !== "" && p.label.length <= 256;
}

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
function herdrTarget(env) {
  const pane = env.HERDR_PANE_ID;
  if (pane) return { kind: "pane", pane };
  const terminal = env.HC_TERMINAL_ID;
  if (!terminal) return null;
  const home = homeFolder(env);
  const appHome = herdrAppHome(env);
  const installed = (name) => home ? [name, joinPath(home, ".local", "bin", name)] : [name];
  return { kind: "terminal", terminal, appHome, hc: installed("hc"), herdrApp: installed("herdr-app") };
}
var HERDR_FORMAT = 1;

// ../core/remote/herdr-press-file.ts
var isRanPart = (x) => isRecord3(x) && (x.kind === "open" || x.kind === "copy") && typeof x.name === "string" && typeof x.isCommand === "boolean" && (x.lacks === void 0 || x.lacks === "some" || x.lacks === "maybe");
var PRESS_TARGETS = {
  resume: "id",
  answer: "id",
  "answer-points": "id",
  type: "id",
  explain: "id",
  "show-explanation": "id",
  compare: "id",
  done: "id",
  dismiss: "id",
  address: "id",
  issue: "id",
  discuss: "id",
  undo: "id",
  discard: "id",
  step: "id",
  previews: "id",
  "open-point": "id",
  "open-result": "id",
  "start-result": "id",
  "remove-goal": "id",
  "restore-goal": "id",
  "start-goal": "id",
  "thread-address": "ref",
  "thread-draft": "ref",
  "thread-discuss": "ref",
  "thread-open": "ref",
  "pr-conflicts": "ref",
  "pr-ask-review": "ref",
  "pr-address-all": "ref",
  "pr-merge": "ref",
  "pr-fix-all": "ref",
  "pr-merge-order": "ref",
  "pr-merge-first": "ref",
  "pr-open": "ref",
  "pr-dismiss": "ref",
  "pr-undo": "ref",
  "check-fix": "ref",
  "check-rerun": "ref",
  log: "ref",
  "pr-rank-again": null,
  "pr-refresh": null,
  "pr-clear-finished": null
};
var isRecord3 = (x) => typeof x === "object" && x !== null && !Array.isArray(x);
var isTimes = (x) => isRecord3(x) && Object.values(x).every((at2) => typeof at2 === "number");
function pressProblem(press) {
  if (!isRecord3(press) || typeof press.action !== "string") return "press has no action";
  if (!Object.hasOwn(PRESS_TARGETS, press.action)) return `unknown action ${press.action}`;
  const target = PRESS_TARGETS[press.action];
  if (press.action === "answer-points" && !arePointAnswers(press.answers))
    return "answer-points has no readable answers";
  if (press.action === "open-point" && typeof press.name !== "string") return "open-point has no name";
  return target === null || typeof press[target] === "string" ? null : `${press.action} has no ${target}`;
}
function holdsProblem(holds) {
  if (!isRecord3(holds)) return "no holds";
  if (!isTimes(holds.replies) || !isTimes(holds.discarded)) return "holds without replies or discarded times";
  return holds.shownSince === null || typeof holds.shownSince === "number" ? null : "holds without shownSince";
}
function resultProblem(result) {
  if (result === void 0) return null;
  if (!isRecord3(result) || result.error !== null && typeof result.error !== "string") return "result without error";
  const { parts } = result;
  return parts === void 0 || Array.isArray(parts) && parts.every(isRanPart) ? null : "result with unreadable parts";
}
var isTime = (x) => typeof x === "number" && Number.isFinite(x);
function lookProblem(look) {
  if (!isRecord3(look) || !isTime(look.startedAt) || !isTime(look.endedAt)) return "look without its times";
  if (look.endedAt < look.startedAt) return "look ends before it starts";
  if (!isTime(look.drawnWrittenAt)) return "look without when its Status was written";
  return isTimes(look.shown) ? null : "look without shown rows";
}
function pressFile(text) {
  let file;
  try {
    file = JSON.parse(text);
  } catch {
    return { ok: false, reason: "not JSON" };
  }
  if (!isRecord3(file)) return { ok: false, reason: "not an object" };
  if (file.format === 2 && file.kind === "viewer") {
    const ids = (value) => Array.isArray(value) && value.length <= 256 && value.every((id) => typeof id === "string" && /^[\w-]{1,100}$/.test(id));
    const integer = (value) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
    const valid = typeof file.id === "string" && /^[\w-]{16,100}$/.test(file.id) && typeof file.session === "string" && /^[\w-]{1,100}$/.test(file.session) && isTime(file.issuedAt) && integer(file.generation) && integer(file.sequence) && typeof file.active === "boolean" && typeof file.listActive === "boolean" && (file.seenAt === void 0 || isTime(file.seenAt)) && (file.visibleForMs === void 0 || isTime(file.visibleForMs) && file.visibleForMs >= 0) && ["overview", "needsYou", "findings", "prs"].includes(String(file.tab)) && ids(file.replies) && (file.drafted === void 0 || ids(file.drafted)) && ids(file.shownRows);
    return valid ? { ok: true, file } : { ok: false, reason: "invalid remote viewer" };
  }
  if (file.format === 2 && file.kind === "command") {
    const valid = typeof file.id === "string" && /^[a-z0-9]{1,12}-[a-zA-Z0-9_-]{16,100}$/.test(file.id) && typeof file.session === "string" && /^[\w-]{1,100}$/.test(file.session) && isTime(file.issuedAt) && Number.isSafeInteger(file.issuedAt) && file.issuedAt >= 0 && (file.expiresAt === void 0 || isTime(file.expiresAt) && Number.isSafeInteger(file.expiresAt) && file.expiresAt >= 0) && typeof file.expected === "string" && file.expected.length <= 16e3 && isRemoteCommandPress(file.press) && preconditionsOf(file.when) !== null;
    return valid ? { ok: true, file } : { ok: false, reason: "invalid remote command" };
  }
  if (file.format !== HERDR_FORMAT) return { ok: false, reason: `unknown format ${String(file.format)}` };
  if (typeof file.id !== "string" || file.id === "") return { ok: false, reason: "no id" };
  if ("look" in file) {
    const reason2 = lookProblem(file.look);
    if (reason2) return { ok: false, reason: reason2 };
    const read2 = file;
    const { listInput: rawInput, ...look } = read2.look;
    const listInput = listInputOf(rawInput);
    return { ok: true, file: { ...read2, look: { ...look, ...listInput && { listInput } } } };
  }
  if ("prsShown" in file) {
    return isRecord3(file.prsShown) && isTime(file.prsShown.at) ? { ok: true, file } : { ok: false, reason: "prsShown without a time" };
  }
  if ("statusShown" in file) {
    return isRecord3(file.statusShown) && isTime(file.statusShown.at) ? { ok: true, file } : { ok: false, reason: "statusShown without a time" };
  }
  if ("collapse" in file) {
    const c = file.collapse;
    const isCollapse = isRecord3(c) && typeof c.row === "string" && typeof c.isCollapsed === "boolean" && isTime(c.at);
    return isCollapse ? { ok: true, file } : { ok: false, reason: "collapse without row or time" };
  }
  if (typeof file.pressedAt !== "number" || !Number.isFinite(file.pressedAt))
    return { ok: false, reason: "no pressedAt" };
  const reason = pressProblem(file.press) ?? holdsProblem(file.holds) ?? resultProblem(file.result) ?? (preconditionsOf(file.when) === null ? "when is not a list of known checks" : null);
  if (reason) return { ok: false, reason };
  const read = file;
  return { ok: true, file: { ...read, holds: { ...read.holds, listInput: listInputOf(read.holds.listInput) } } };
}

// src/companion-listener.ts
async function scope(dir2) {
  const path = join2(dir2, "companion.json");
  const info = await lstat2(path);
  if (!info.isFile() || info.isSymbolicLink() || info.size > 16384 || info.uid !== process.getuid?.() || (info.mode & 63) !== 0)
    throw new Error("The companion configuration must be a private file owned by this user.");
  const value = JSON.parse(await readFile(path, "utf8"));
  if (!value || typeof value !== "object" || !("enabled" in value) || value.enabled !== true || !("sessions" in value) || !Array.isArray(value.sessions) || value.sessions.length > 64)
    throw new Error("The companion connection is not enabled.");
  const sessions = [];
  for (const row of value.sessions) {
    if (!row || typeof row.id !== "string" || !isSessionFile(`${row.id}.json`) || typeof row.name !== "string" || row.name.length > 160)
      throw new Error("The companion session configuration is invalid.");
    sessions.push({ id: row.id, name: row.name });
  }
  return sessions;
}
function parse(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid companion request.");
  const v = value;
  if (v.version !== 1) throw new Error("Unsupported companion protocol.");
  const keys = Object.keys(v).sort().join(",");
  if (v.operation === "list" && keys === "operation,version") return { version: 1, operation: "list" };
  if (typeof v.session !== "string" || !isSessionFile(`${v.session}.json`))
    throw new Error("Invalid companion session.");
  if (v.operation === "view" && keys === "opened,operation,session,version" && typeof v.opened === "boolean")
    return { version: 1, operation: "view", session: v.session, opened: v.opened };
  if (v.operation === "apply" && keys === "file,operation,session,version") {
    const file = pressFile(JSON.stringify(v.file));
    if (file.ok && file.file.format === 2 && file.file.session === v.session)
      return { version: 1, operation: "apply", session: v.session, file: file.file };
  }
  throw new Error("Invalid companion operation.");
}
var HOLDER_CHECK_MS = 2e3;
var socketAt = (path) => lstat2(path).catch((error) => {
  if (error.code === "ENOENT") return null;
  throw error;
});
async function isUnanswered(path) {
  const existing = await socketAt(path);
  if (!existing) return true;
  if (!existing.isSocket() || existing.uid !== process.getuid?.()) return false;
  return new Promise((resolve3) => {
    const client = net.createConnection(path);
    const finish = (isDead) => {
      client.destroy();
      resolve3(isDead);
    };
    client.once("connect", () => finish(false));
    client.once(
      "error",
      (error) => finish(["ECONNREFUSED", "ENOENT"].includes(error.code ?? ""))
    );
    client.setTimeout(500, () => finish(false));
  });
}
async function listenAt(path, folder, answer, log2) {
  const clients = /* @__PURE__ */ new Set();
  const maxRequest = 65536;
  let active = 0;
  const server = net.createServer((client) => {
    if (clients.size >= 8) {
      client.destroy();
      return;
    }
    clients.add(client);
    const deadline = setTimeout(() => client.destroy(), 9e4);
    deadline.unref();
    client.once("close", () => {
      clearTimeout(deadline);
      clients.delete(client);
    });
    client.on("error", () => {
    });
    client.setTimeout(9e4, () => client.destroy());
    let pending = null;
    let length = 0;
    let started = false;
    client.on("data", (chunk) => {
      if (started) {
        client.destroy();
        return;
      }
      const bytes = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
      if (length + bytes.length > maxRequest) {
        client.destroy();
        return;
      }
      const newline = bytes.indexOf(10);
      if (newline < 0 || pending) {
        pending ??= Buffer.allocUnsafe(maxRequest);
        bytes.copy(pending, length);
      }
      const end = length + newline;
      length += bytes.length;
      if (newline < 0) return;
      const input = pending ? pending.subarray(0, length) : bytes;
      pending = null;
      started = true;
      if (active >= 8) {
        client.destroy();
        return;
      }
      active++;
      void answer(input, end).then((response) => client.end(response + "\n")).finally(() => {
        active--;
      });
    });
  });
  const bound = join2(folder, `${process.pid}.s`);
  await rm(bound, { force: true });
  await new Promise((resolve3, reject) => {
    server.once("error", reject);
    server.listen(bound, () => {
      server.off("error", reject);
      resolve3();
    });
  });
  server.on("error", (error) => log2(error.message));
  const stop = async () => {
    for (const client of clients) client.destroy();
    await new Promise((resolve3) => server.close(() => resolve3()));
  };
  try {
    await chmod(bound, 384);
    const { ino } = await lstat2(bound);
    await rename2(bound, path);
    const isHeld = async () => (await socketAt(path))?.ino === ino;
    return {
      isHeld,
      close: async () => {
        await stop();
        if (await isHeld()) await unlink2(path);
      }
    };
  } catch (error) {
    await stop();
    throw error;
  }
}
async function startCompanion(dir2, handler, log2) {
  try {
    await scope(dir2);
  } catch (error) {
    if (error.code !== "ENOENT")
      log2(error instanceof Error ? error.message : "Companion configuration failed.");
    return async () => {
    };
  }
  const profile = createHash2("sha256").update(await realpath2(dir2)).digest("hex");
  const folder = join2(dir2, "companion");
  await mkdir2(folder, { mode: 448 }).catch((error) => {
    if (error.code !== "EEXIST") throw error;
  });
  const folderInfo = await lstat2(folder);
  if (!folderInfo.isDirectory() || folderInfo.isSymbolicLink() || folderInfo.uid !== process.getuid?.() || (folderInfo.mode & 63) !== 0)
    throw new Error("The companion socket folder must be private.");
  const path = join2(folder, "bridge.sock");
  if (Buffer.byteLength(path) > 103) throw new Error("The companion socket path is too long.");
  const answer = async (input, end) => {
    try {
      if (input.subarray(end + 1).toString().trim() !== "")
        throw new Error("Use one request per connection.");
      const request = parse(JSON.parse(input.subarray(0, end).toString("utf8")));
      const sessions = await scope(dir2);
      if ("session" in request && !sessions.some((s) => s.id === request.session))
        throw new Error("This chat is not shared with the companion.");
      const result = await (await handler())(request, sessions);
      const response = JSON.stringify({ ok: true, profile, result });
      if (Buffer.byteLength(response) > 4 * 1024 * 1024) throw new Error("The companion response is too large.");
      return response;
    } catch (error) {
      return JSON.stringify({ ok: false, error: error instanceof Error ? error.message : "Companion request failed." });
    }
  };
  let isStopped = false;
  let endPause = () => {
  };
  const pause = () => new Promise((resolve3) => {
    if (isStopped) return resolve3();
    const timer = setTimeout(resolve3, HOLDER_CHECK_MS);
    timer.unref();
    endPause = () => {
      clearTimeout(timer);
      resolve3();
    };
  });
  return new Promise((started) => {
    let lastFailure = "";
    const hold = async () => {
      if (isStopped || !await isUnanswered(path)) return;
      const bridge = await listenAt(path, folder, answer, log2);
      lastFailure = "";
      started(stop);
      try {
        while (!isStopped && await bridge.isHeld()) await pause();
      } finally {
        await bridge.close();
      }
    };
    const follow = async () => {
      while (!isStopped) {
        try {
          if (await isUnanswered(path)) await tryWithLock(join2(folder, "holder"), hold);
        } catch (error) {
          const failure = error instanceof Error ? error.message : "Companion could not start.";
          if (failure !== lastFailure) log2(failure);
          lastFailure = failure;
        }
        started(stop);
        await pause();
      }
    };
    const following = follow();
    const stop = async () => {
      isStopped = true;
      endPause();
      await following;
    };
  });
}

// src/server-main.ts
import { readdir as readdir2, stat as stat3 } from "node:fs/promises";
import { dirname as dirname3, join as join5 } from "node:path";
import { fileURLToPath } from "node:url";

// src/data-dir.ts
import { readFile as readFile2 } from "node:fs/promises";
import { homedir } from "node:os";
import { join as join3 } from "node:path";
function dataDir(env, pluginRoot2) {
  const fromEnv = env.INBOX_DATA || env.PLUGIN_DATA;
  if (fromEnv) return fromEnv;
  const m = pluginRoot2.match(/^(.*)\/plugins\/cache\/([^/]+)\/([^/]+)\/[^/]+$/);
  if (m) return `${m[1]}/plugins/data/${m[3]}-${m[2]}`;
  return join3(homedir(), ".codex", "inbox-dev");
}
async function devBuild(dir2) {
  try {
    const d = JSON.parse(await readFile2(join3(dir2, "dev.json"), "utf8"));
    if (typeof d.pid !== "number") return null;
    process.kill(d.pid, 0);
    return d;
  } catch {
    return null;
  }
}

// ../node-host/detached-update.ts
import { spawn } from "node:child_process";
import { dirname as dirname2, resolve as resolve2 } from "node:path";

// ../node-host/herdr-log.ts
import { appendFile, stat, writeFile as writeFile2 } from "node:fs/promises";
import { join as join4 } from "node:path";

// ../node-host/atomic-write.ts
import { mkdir as mkdir3, rename as rename3, rm as rm2, unlink as unlink3, writeFile } from "node:fs/promises";
async function ensurePrivateDir(dir2) {
  await mkdir3(dir2, { recursive: true, mode: 448 });
}

// ../node-host/herdr-log.ts
var HERDR_LOG_BYTES = 64 * 1024;
function herdrLog(dir2) {
  const path = join4(dir2, "herdr.log");
  return (text) => void (async () => {
    const size = await stat(path).then(
      (s) => s.size,
      () => 0
    );
    const line = `${(/* @__PURE__ */ new Date()).toISOString()} ${text}
`;
    await ensurePrivateDir(dir2);
    await (size > HERDR_LOG_BYTES ? writeFile2(path, line, { mode: 384 }) : appendFile(path, line, { mode: 384 }));
  })().catch(() => void 0);
}

// ../node-host/detached-update.ts
function detachedUpdate(dir2, env, script) {
  const path = resolve2(script);
  return (sessionId, mode) => {
    const child = spawn(process.execPath, [path, sessionId, ...mode ? [mode] : []], {
      cwd: dirname2(path),
      detached: true,
      stdio: "ignore",
      env: { ...env, INBOX_DATA: dir2 }
    });
    child.once("error", (error) => herdrLog(dir2)(`Could not start the inbox update: ${error.message}`));
    child.unref();
  };
}

// ../node-host/handler-loader.ts
import { stat as stat2 } from "node:fs/promises";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
var message = (err) => err instanceof Error ? err.message : String(err);
function load(url) {
  return import(url);
}
function handlerLoader({
  bundle,
  missing,
  create,
  isIdle = () => true,
  stop
}) {
  let running = null;
  let failed = null;
  let loadError = null;
  let isBundleGone = false;
  let loading = null;
  const active = () => running?.handler ?? null;
  async function newest() {
    const path = await bundle();
    isBundleGone = path === null;
    if (path === null) {
      if (running) return running.handler;
      throw new Error(missing);
    }
    const { mtimeMs } = await stat2(path).catch(() => ({ mtimeMs: -1 }));
    const key = `${pathToFileURL(path).href}?v=${mtimeMs}`;
    if (running?.key === key) {
      loadError = null;
      return running.handler;
    }
    if (failed?.key !== key) {
      try {
        const module = await load(key);
        if (running && !isIdle(running.handler)) return running.handler;
        const handler = create(module, running?.handler ?? null);
        if (running) stop?.(running.handler);
        running = { key, handler };
        loadError = null;
        return handler;
      } catch (error) {
        failed = { key, error };
        loadError = `${path}: ${message(error)}`;
        process.stderr.write(`inbox: could not load ${loadError}
`);
      }
    }
    if (running) return running.handler;
    throw failed?.error;
  }
  return {
    /** The handler for the next message, from the newest build that may run. Calls resolve in the order they came. */
    current() {
      return loading ??= newest().finally(() => {
        loading = null;
      });
    },
    /** The handler that runs once the calls to `current` so far ended. It loads none. */
    running: () => loading ? loading.then(active, active) : Promise.resolve(active()),
    loadError: () => loadError,
    isBundleGone: () => isBundleGone
  };
}
function serveLines(current) {
  const reply = (r) => void process.stdout.write(`${JSON.stringify(r)}
`);
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
  input.on("line", (line) => {
    let request;
    try {
      request = JSON.parse(line);
    } catch {
      return;
    }
    if (typeof request !== "object" || request === null) return;
    const refuse = (why) => {
      if (request.id !== void 0) reply({ jsonrpc: "2.0", id: request.id, error: { code: -32603, message: why } });
    };
    void current().then(
      (handle) => handle(request).then(
        (r) => void (r && reply(r)),
        (err) => refuse(message(err))
      ),
      (err) => refuse(`The inbox server could not load: ${message(err)}`)
    );
  });
  return input;
}

// ../node-host/run.ts
import { execFile } from "node:child_process";
var run = (args, { cwd, timeoutMs, env, input, signal }) => new Promise((resolve3) => {
  const [file = "", ...rest] = args;
  try {
    const child = execFile(
      file,
      rest,
      {
        cwd,
        env: { ...process.env, ...env },
        timeout: timeoutMs,
        maxBuffer: 32 * 1024 * 1024,
        encoding: "utf8",
        signal
      },
      (err, stdout, stderr) => {
        const signal2 = err?.killed ? void 0 : err?.signal ?? void 0;
        const errorCode = typeof err?.code === "string" ? err.code : void 0;
        const error = errorCode && !stderr ? err.message : String(stderr);
        resolve3({
          code: exitCodeOf(err),
          stdout: String(stdout),
          stderr: error,
          ...signal2 ? { signal: signal2 } : {},
          ...errorCode ? { errorCode } : {}
        });
      }
    );
    child.stdin?.on("error", () => {
    });
    child.stdin?.end(input);
  } catch (err) {
    const errorCode = err.code;
    resolve3({
      code: UNSTARTABLE_CODE,
      stdout: "",
      stderr: err instanceof Error ? err.message : String(err),
      ...typeof errorCode === "string" ? { errorCode } : {}
    });
  }
});
function exitCodeOf(err) {
  if (!err) return 0;
  if (err.killed) return TIMED_OUT_CODE;
  return typeof err.code === "number" ? err.code : UNSTARTABLE_CODE;
}

// ../core/remote/codex-daemon.ts
var isSharedDaemon = (command) => /(^|\/)codex\s.*\bapp-server\b/.test(command) && /--managed-daemon\b|--listen[ =]unix:\/\//.test(command);

// src/ancestor-commands.ts
var PS_TIMEOUT_MS = 5e3;
var INIT_PID = 1;
var MAX_ANCESTORS = 6;
async function* commandsAbove(run2, pid) {
  let current = pid;
  for (let level = 0; level < MAX_ANCESTORS && current > INIT_PID; level++) {
    const r = await run2(["ps", "-ww", "-o", "ppid=,command=", "-p", String(current)], {
      cwd: "/",
      timeoutMs: PS_TIMEOUT_MS
    });
    const [, parent, command = ""] = r.code === 0 && /^\s*(\d+)\s+(.*)$/.exec(r.stdout.trim()) || [];
    if (parent === void 0) return;
    yield command;
    current = Number(parent);
  }
}

// src/shared-daemon.ts
async function isUnderSharedDaemon(pid, run2) {
  for await (const command of commandsAbove(run2, pid)) if (isSharedDaemon(command)) return true;
  return false;
}
async function withoutSharedTerminal(env, run2, pid, log2) {
  const where = env.HERDR_PANE_ID ?? env.HC_TERMINAL_ID;
  if (!where && !env.INBOX_PARENT && !env.INBOX_ROLE) return false;
  if (!await isUnderSharedDaemon(pid, run2).catch(() => false)) return false;
  if (where)
    log2(
      `Herdr ${where} ignored: Codex runs this thread in a daemon shared by every Codex CLI, so ${where} is where the daemon started, not necessarily where this thread runs. The inbox reports to no terminal.`
    );
  delete env.HERDR_PANE_ID;
  delete env.HC_TERMINAL_ID;
  delete env.INBOX_PARENT;
  delete env.INBOX_ROLE;
  return true;
}

// src/server-main.ts
var here = dirname3(fileURLToPath(import.meta.url));
var pluginRoot = dirname3(here);
var dir = dataDir(process.env, pluginRoot);
var log = herdrLog(dir);
var BUNDLE = join5("dist", "server-handler.mjs");
await withoutSharedTerminal(process.env, run, process.ppid, log);
var exists = (path) => stat3(path).then(
  () => true,
  () => false
);
var versionParts = (version) => version.split(".").map((n) => Number.parseInt(n, 10) || 0);
function compareVersions(a, b) {
  const [pa, pb] = [versionParts(a), versionParts(b)];
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}
async function installedBundle() {
  const own = join5(pluginRoot, BUNDLE);
  if (await exists(own)) return own;
  const versions = (await readdir2(dirname3(pluginRoot)).catch(() => [])).filter((name) => /^\d/.test(name));
  for (const version of versions.sort(compareVersions).reverse()) {
    const bundle = join5(dirname3(pluginRoot), version, BUNDLE);
    if (await exists(bundle)) return bundle;
  }
  return null;
}
function startUpdate(sessionId, mode) {
  void installedBundle().then((path) => {
    if (!path) throw new Error("The installed Inbox plugin is missing.");
    detachedUpdate(dir, process.env, join5(dirname3(path), "update.mjs"))(sessionId, mode);
  }).catch((error) => log(`Could not start the inbox update: ${String(error)}`));
}
async function handlerPath() {
  const server = (await devBuild(dir))?.server;
  if (server && await exists(server)) return server;
  return installedBundle();
}
var loader = handlerLoader({
  bundle: handlerPath,
  missing: `no ${BUNDLE} in ${dirname3(pluginRoot)}`,
  create: (module) => module.createHandler(dir, loader.loadError, loader.isBundleGone, startUpdate)
});
var companion = herdrTarget(process.env) ? Promise.resolve(async () => {
}) : startCompanion(dir, async () => (await loader.current()).companion, log).catch((error) => {
  log(error instanceof Error ? error.message : "Companion could not start.");
  return async () => {
  };
});
process.stdin.once("end", () => {
  void companion.then((stop) => stop()).catch((error) => log(String(error)));
});
serveLines(loader.current);
