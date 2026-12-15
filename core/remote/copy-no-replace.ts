/** The exit status of `COPY_NO_REPLACE` when it could not create `$2` because a file is there. */
export const NOT_CREATED = 3

/**
 * Copies `$1` to `$2` only when no file is at `$2`, for a filesystem without hard links: with `set -C` the shell creates
 * the file only when none is there. The input opens first, so a missing `$1` leaves no file at `$2`, and a copy that
 * fails partway removes the file it created. `$2` is opened on a group rather than by `exec`, since a failed `exec`
 * redirection ends the shell before it can exit with a status. A `$2` it could not create exits `NOT_CREATED` only when
 * a file is there, so a full disk or a missing folder exits 1.
 */
export const COPY_NO_REPLACE = `umask 077 && set -C && exec 3< "$1" || exit 1; { cat <&3 >&4 || { rm -f -- "$2"; exit 1; }; } 4> "$2" || { { [ -e "$2" ] || [ -L "$2" ]; } && exit ${NOT_CREATED}; exit 1; }`
