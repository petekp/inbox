/** A run that found the session could reach more than the stand-in inbox. The whole run stops, with no retry. */
export class IsolationError extends Error {}
