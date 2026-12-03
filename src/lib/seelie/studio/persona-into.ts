/** Where a cast save goes: into the named persona, or into a new one (with the reason when one was named). */
export type PersonaTarget<P> = { into: P; note: null } | { into: null; note: string | null };

/**
 * A save updates the named persona only when it exists. A persona id that doesn't exist
 * (the model guessing the new one's id) saves a new persona instead of failing.
 */
export function personaTarget<P>(requestedId: number | undefined, named: P | null): PersonaTarget<P> {
  if (requestedId === undefined) {
    return { into: null, note: null };
  }
  if (!named) {
    return { into: null, note: `There's no persona ${requestedId}, so this is a new persona.` };
  }
  return { into: named, note: null };
}
