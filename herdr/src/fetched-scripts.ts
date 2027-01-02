// The commands that fetch a file from another machine into a folder on this computer. The files' bytes go from Herdr's
// command line to the disk, so none pass through the look, whose draws they would hold up.

import { COMPARISON_MARKER, MOST_COMPARISON_BYTES } from '../../core/domain/comparison'
import { BESIDE_ENDINGS } from '../../core/domain/page-files'

/** Prints the number on disk of the file or folder $1. */
const NUMBER_OF = `number_of() { ls -di "$1" | awk 'NR == 1 { print $1 }'; }`

const script = (text: string, args: (string | number)[]): string[] => ['sh', '-c', text, 'sh', ...args.map(String)]

const STALE_MINUTES = 24 * 60
/** The most the copies may take together, in kilobytes. */
const MOST_KB = 500 * 1024

/**
 * Makes the folder $1 for this user alone. Drops the copies in it that no press used for a day, then the ones used longest
 * ago until the rest take no more than $2 kilobytes. A press makes a folder in its copy's folder, which dates it.
 */
const TIDY = `umask 077; [ ! -L "$1" ] && mkdir -p "$1" && chmod 700 "$1" && cd "$1" || exit 1
find . -mindepth 1 -maxdepth 1 -type d -mmin +${STALE_MINUTES} -exec rm -rf {} +
total=0
for copy in $(ls -t); do
  size=$(du -sk "$copy" | cut -f 1); total=$((total + size))
  [ "$total" -le "$2" ] || [ "$total" -eq "$size" ] || rm -rf "./$copy"
done`

const LOCK_SECONDS = 20
/**
 * Runs the command after the folder $1 while no other command run this way holds that folder, and waits up to
 * `LOCK_SECONDS` for it. The lock ends with the command, however it ends.
 */
const ALONE = `use Fcntl ":flock"; $^F = 255;
open(my $held, "<", shift) or exit 1;
alarm ${LOCK_SECONDS}; flock($held, LOCK_EX) or exit 1; alarm 0;
exec @ARGV;`

/** The exit code when another press changed the copy since this press asked for its files. */
export const OVERTAKEN_CODE = 9

/** Makes a folder in the folder $1 whose date says when a press began to ask for a file, and prints its path. */
const ASKED = 'mktemp -d "$1/.asked.XXXXXX"'

/** Makes a folder in the folder $1 for the copy of what $2 names, then runs the script $4 on it under the lock $3. */
const START = `umask 077; name=$(printf %s "$2" | shasum -a 256 | cut -c 1-32); [ -n "$name" ] || exit 1
copy=$1/$name; mkdir -p "$copy/files" && exec /usr/bin/perl -e "$3" "$copy" sh -c "$4" sh "$copy"`

/**
 * Makes a folder in the copy's folder $1 for this fetch. Prints both paths, then the saved states of the copy's files,
 * then the files nothing has changed here since.
 */
const HELD = `umask 077; echo "$1" && mktemp -d "$1/new.XXXXXX" || exit 1
[ -f "$1/states.json" ] || exit 0
cat "$1/states.json" && echo && cd "$1/files" && find . -type f ! -newer ../states.json`

/** Adds what the Python $4 prints on the machine $1 to the file $3, within $2 seconds, and prints that file's size. */
const FETCH = `umask 077; machine=$1; seconds=$2; all=$3; shift 3
hc=$(command -v hc) || hc=$HOME/.local/bin/hc
"$hc" exec --on "$machine" --timeout "$seconds" python3 -c "$@" >> "$all" </dev/null || exit
wc -c < "$all"`

/** Cuts the file $1 into files under the folder $2, each given by its name, where it starts and its size. */
const SPLIT = `umask 077; all=$1; into=$2; shift 2
while [ $# -gt 0 ]; do
  mkdir -p "$(dirname "$into/$1")" || exit 1
  if [ "$3" -eq 0 ]; then : > "$into/$1"; else tail -c "+$2" "$all" | head -c "$3" > "$into/$1"; fi || exit 1
  [ "$(($(wc -c < "$into/$1")))" -eq "$3" ] || exit 1
  shift 3
done
rm -f "$all"`

/**
 * Moves the files named after $6 that the fetch's folder $1 holds into the copy's folder $2, for reading only, each in place
 * of a file or folder in its way. Drops the copy's files that are not named, and saves the states $3. With $4 set, macOS
 * treats each as a download, so it asks before anything in it runs. When another press saved other states after the
 * folder $5 was made, the Perl $6 adds them to $3 and both presses' files stay. Places nothing when the two have one file
 * in two states, or when a file this press did not fetch is gone from the copy.
 */
const PLACE = `${NUMBER_OF}
umask 077; from=$1; copy=$2; states=$3; download=$4; asked=$5; joined=$6; keep=; shift 6
if [ -n "$(find "$copy/states.json" -newer "$asked" 2>/dev/null)" ]; then
  if [ "$(cat "$copy/states.json")" = "$states" ]; then joined=
  else states=$(/usr/bin/perl -e "$joined" "$copy/states.json" "$states") || exit ${OVERTAKEN_CODE}; fi
else joined=; fi
for name in "$@"; do [ -e "$from/files/$name" ] || [ -e "$copy/files/$name" ] || exit ${OVERTAKEN_CODE}; done
for name in "$@"; do
  file=$from/files/$name; to=$copy/files/$name
  if [ -e "$file" ]; then
    above=$(dirname "$to")
    while [ "$above" != "$copy/files" ]; do [ -d "$above" ] || rm -f "$above"; above=$(dirname "$above"); done
    [ ! -d "$to" ] || rm -rf "$to"
    [ -z "$download" ] || xattr -w com.apple.quarantine "0081;$(printf %x "$(date +%s)");Inbox;" "$file" || exit 1
    chmod 400 "$file" && mkdir -p "$(dirname "$to")" && mv -f "$file" "$to" || exit 1
  fi
  number=$(number_of "$to"); [ -n "$number" ] || exit 1
  keep="$keep ! -inum $number"
done
[ -n "$joined" ] || find "$copy/files" -type f $keep -delete || exit 1
printf %s "$states" > "$from/states.json" && mv -f "$from/states.json" "$copy/states.json"`

/** Joins the states in the file $1 with the states $2, and fails when one file has two states or a folder's name. */
const JOINED = `use JSON::PP;
open(my $file, "<:raw", shift) or exit 1;
local $/; my $saved = decode_json(<$file>); my $states = decode_json(shift);
for my $name (keys %$states) {
  exit 1 if exists $saved->{$name} && $saved->{$name} ne $states->{$name};
  $saved->{$name} = $states->{$name};
}
for my $above (keys %$saved) {
  while ($above =~ s{/[^/]*\\z}{}) { exit 1 if exists $saved->{$above} }
}
print encode_json($saved);`

const LONGEST_NAME_BYTES = 900
/** The bytes of each character JavaScript counts as a space. */
const SPACE =
  '\\s|\\xc2\\xa0|\\xe1\\x9a\\x80|\\xe2\\x80[\\x80-\\x8a\\xa8\\xa9\\xaf]|\\xe2\\x81\\x9f|\\xe3\\x80\\x80|\\xef\\xbb\\xbf'
/**
 * Prints what the page or style file $1 writes before each file ending, from the byte $3 on, one a line: back to a quote
 * or bracket, and back to a space or sign. Stops after $4 endings, and last prints the byte to go on from, or 0 at the end.
 */
const NAMES = `my ($path, $endings, $at, $most) = @ARGV;
open(my $file, "<:raw", $path) or exit ${OVERTAKEN_CODE};
local $/; my $text = <$file>; $text =~ s/&amp;/&/g;
my %seen; my $found = 0; my $next = 0; pos($text) = $at;
while ($text =~ /\\.(?:$endings)(?=${SPACE}|["\\x27\\x60()<>,;?#\\\\]|\\z)/gi) {
  if ($found++ == $most) { $next = $at; last }
  my $end = $at = $+[0]; my $start = $end > ${LONGEST_NAME_BYTES} ? $end - ${LONGEST_NAME_BYTES} : 0;
  my $quoted = substr($text, $start, $end - $start);
  $quoted =~ s/.*["\\x27\\x60()<>\\n]//s; $quoted =~ s/^(?:${SPACE})+//;
  my $bare = $quoted; $bare =~ s/.*(?:${SPACE}|[=,;\\\\])//s;
  for my $name ($quoted, $bare) {
    next if $name =~ /^(?:[a-z][a-z0-9+.-]*:|\\/)/i || $seen{$name}++;
    print $name, "\\n";
  }
}
print $next, "\\n";`

/** Prints where the comparison data of the page $1 starts, in bytes, and the data. Prints nothing for any other page. */
const COMPARISON = `my ($path, $marker, $most) = @ARGV;
open(my $file, "<:raw", $path) or exit 1;
local $/; my $text = <$file>; my $at = rindex($text, $marker);
exit 0 if $at < 0;
$at += length($marker);
exit 1 if length($text) - $at > $most;
print $at, "\\n", substr($text, $at);`

/**
 * Writes the first $2 bytes of the page $1 and then the data in $3 to the page $4, for reading only. Drops what is beside
 * it, other than the folders after $7. Writes nothing when the states in the file $5 are no longer $6, when one of those
 * folders is gone, or when another press wrote the page after the folder $7 was made and shows a folder this one lacks.
 */
const REDRAW = `${NUMBER_OF}
umask 077; page=$4; beside=$(dirname "$4"); data=$3; head=$2; from=$1; began=$7; keep=
[ "$(cat "$5")" = "$6" ] || exit ${OVERTAKEN_CODE}
shift 7
for folder in "$@"; do
  number=$(number_of "$folder"); [ -n "$number" ] || exit ${OVERTAKEN_CODE}
  keep="$keep ! -inum $number"
done
if [ -n "$(find "$page" -newer "$began" 2>/dev/null)" ]; then
  [ -z "$(find "$beside" -mindepth 1 -maxdepth 1 -type d $keep)" ] || exit ${OVERTAKEN_CODE}
fi
mkdir -p "$beside" && { head -c "$head" "$from" && cat "$data"; } > "$data.html" && chmod 400 "$data.html" && mv -f "$data.html" "$page" || exit 1
number=$(number_of "$page"); [ -n "$number" ] || exit 1
find "$beside" -mindepth 1 -maxdepth 1 ! -inum "$number" $keep -exec rm -rf {} +`

export const tidyArgv = (store: string) => script(TIDY, [store, MOST_KB])
export const askedArgv = (store: string) => script(ASKED, [store])
export const startArgv = (store: string, from: string) => script(START, [store, from, ALONE, HELD])
export const fetchArgv = (machine: string, seconds: number, all: string, python: string, args: string[]) =>
  script(FETCH, [machine, seconds, all, python, ...args])
export const splitArgv = (all: string, into: string, files: readonly { name: string; start: number; size: number }[]) =>
  script(SPLIT, [all, into, ...files.flatMap(f => [f.name, f.start + 1, f.size])])
/** Places the files `names` that were fetched into the folder `fresh`, for the press that `asked` dates. */
export const placeArgv = (
  copy: { folder: string; fresh: string; asked: string },
  states: string,
  isDownload: boolean,
  names: readonly string[],
) =>
  alone(
    copy.folder,
    script(PLACE, [copy.fresh, copy.folder, states, isDownload ? 'yes' : '', copy.asked, JOINED, ...names]),
  )
export const namesArgv = (path: string, at: number, most: number) =>
  perl(NAMES, [path, BESIDE_ENDINGS.join('|'), at, most])
export const comparisonArgv = (path: string) => perl(COMPARISON, [path, COMPARISON_MARKER, 2 * MOST_COMPARISON_BYTES])
/** Redraws the page `page` of the copy in `folder`, whose files are in `states`, for a press that `asked` dates. */
export const redrawArgv = (
  { folder, states, page, asked }: { folder: string; states: string; page: string; asked: string },
  head: number,
  data: string,
  to: string,
  shown: readonly string[],
) => alone(folder, script(REDRAW, [page, head, data, to, `${folder}/states.json`, states, asked, ...shown]))
export const dropArgv = (folder: string) => ['rm', '-rf', folder]

function alone(folder: string, argv: readonly string[]): string[] {
  return perl(ALONE, [folder, ...argv])
}

function perl(text: string, args: (string | number)[]): string[] {
  return ['/usr/bin/perl', '-e', text, ...args.map(String)]
}
