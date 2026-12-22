/** The exit status of `COPY_NO_REPLACE` when it could not create `$2` because a file is there. */
export const NOT_CREATED = 3

/** How many times `COPY_NO_REPLACE` tries to create `$2` while each failed try leaves no file there. */
const CREATE_TRIES = 3

/**
 * Copies `$1` to `$2` only when no file is at `$2`, for a filesystem without hard links: with `set -C` the shell creates
 * the file only when none is there. The input opens first, so a missing `$1` leaves no file at `$2`, and a copy that
 * fails partway removes the file it created. Each file is opened on a group rather than by `exec`, since a failed `exec`
 * redirection ends dash with status 2. A `$2` it could not create exits `NOT_CREATED` when a file is there. When none
 * is, another program may have moved the file away after the failed try, so it tries again. A full disk or a missing
 * folder fails every try and exits 1.
 */
export const COPY_NO_REPLACE = `umask 077 && set -C && { n=0; while :; do { cat <&3 >&4 || { rm -f -- "$2"; exit 1; }; } 4> "$2" && exit 0; { [ -e "$2" ] || [ -L "$2" ]; } && exit ${NOT_CREATED}; n=$((n + 1)); [ "$n" -lt ${CREATE_TRIES} ] || exit 1; done; } 3< "$1" || exit 1`
