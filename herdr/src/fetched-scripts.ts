// The commands that fetch a file from another machine into a folder on this computer. The files' bytes go from Herdr's
// command line to the disk, so none pass through the look, whose draws they would hold up.

import { COMPARISON_MARKER, MOST_COMPARISON_BYTES } from '../../core/domain/comparison'
import { BESIDE_ENDINGS, MOST_NAMES } from '../../core/domain/page-files'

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

/**
 * Makes a folder in the folder $1 for the copy of what $2 names, and one in it for this fetch. Prints both paths, then the
 * saved states of the copy's files, then the files nothing has changed here since.
 */
const START = `umask 077; name=$(printf %s "$2" | shasum -a 256 | cut -c 1-32); [ -n "$name" ] || exit 1
copy=$1/$name; mkdir -p "$copy/files" && echo "$copy" && mktemp -d "$copy/new.XXXXXX" || exit 1
[ -f "$copy/states.json" ] || exit 0
cat "$copy/states.json" && echo && cd "$copy/files" && find . -type f ! -newer ../states.json`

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
 * Moves the files named after $4 that the fetch's folder $1 holds into the copy's folder $2, for reading only, each in place
 * of a file or folder in its way. Drops the copy's files that are not named, and saves the states $3. With $4 set, macOS
 * treats each as a download, so it asks before anything in it runs.
 */
const PLACE = `${NUMBER_OF}
umask 077; from=$1; copy=$2; states=$3; download=$4; keep=; shift 4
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
find "$copy/files" -type f $keep -delete || exit 1
printf %s "$states" > "$from/states.json" && mv -f "$from/states.json" "$copy/states.json"`

/** Prints each text in the page or style file $1 that ends as a file's name does, back to a quote or bracket. */
const NAMES = `my ($path, $endings, $most) = @ARGV;
open(my $file, "<:raw", $path) or exit 1;
local $/; my $text = <$file>; my $found = 0;
while ($text =~ /\\.(?:$endings)(?=[\\s"\\x27\\x60()<>,;?#\\\\]|\\z)/gi) {
  last if ++$found > $most;
  my $end = $+[0]; my $start = $end > 900 ? $end - 900 : 0;
  my $name = substr($text, $start, $end - $start);
  $name =~ s/.*["\\x27\\x60()<>\\n]//s;
  print $name, "\\n";
}`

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
 * it, other than the folders after $4.
 */
const REDRAW = `${NUMBER_OF}
umask 077; page=$4; beside=$(dirname "$4"); keep=
mkdir -p "$beside" && { head -c "$2" "$1" && cat "$3"; } > "$3.html" && chmod 400 "$3.html" && mv -f "$3.html" "$page" || exit 1
shift 4
for name in "$page" "$@"; do
  number=$(number_of "$name"); [ -n "$number" ] || exit 1
  keep="$keep ! -inum $number"
done
find "$beside" -mindepth 1 -maxdepth 1 $keep -exec rm -rf {} +`

export const tidyArgv = (store: string) => script(TIDY, [store, MOST_KB])
export const startArgv = (store: string, from: string) => script(START, [store, from])
export const fetchArgv = (machine: string, seconds: number, all: string, python: string, args: string[]) =>
  script(FETCH, [machine, seconds, all, python, ...args])
export const splitArgv = (all: string, into: string, files: readonly { name: string; start: number; size: number }[]) =>
  script(SPLIT, [all, into, ...files.flatMap(f => [f.name, f.start + 1, f.size])])
export const placeArgv = (from: string, copy: string, states: string, isDownload: boolean, names: readonly string[]) =>
  script(PLACE, [from, copy, states, isDownload ? 'yes' : '', ...names])
export const namesArgv = (path: string) => perl(NAMES, [path, BESIDE_ENDINGS.join('|'), MOST_NAMES])
export const comparisonArgv = (path: string) => perl(COMPARISON, [path, COMPARISON_MARKER, 2 * MOST_COMPARISON_BYTES])
export const redrawArgv = (page: string, head: number, data: string, to: string, shown: readonly string[]) =>
  script(REDRAW, [page, head, data, to, ...shown])
export const dropArgv = (folder: string) => ['rm', '-rf', folder]

function perl(text: string, args: (string | number)[]): string[] {
  return ['/usr/bin/perl', '-e', text, ...args.map(String)]
}
