const UNIQUE_VIOLATION = '23505';

/** Name of the violated unique constraint, if the error (or its cause, in Drizzle) is a uniqueness violationade. */
export function uniqueViolationConstraint(error: unknown): string | undefined {
  const cause = error instanceof Error && 'cause' in error ? error.cause : error;
  if (typeof cause !== 'object' || cause === null) return undefined;
  if (!('code' in cause) || cause.code !== UNIQUE_VIOLATION) return undefined;
  return 'constraint' in cause && typeof cause.constraint === 'string' ? cause.constraint : '';
}
