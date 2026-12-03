/** What a photoshoot plan needs to know about the shoot it was pointed at. */
export interface NamedShoot {
  id: number;
  title: string;
  chatId: string | null;
  garmentKey: string | null;
}

/** Where a plan goes: into the named shoot, or into a new one (with the reason when one was named). */
export type PlanTarget<S extends NamedShoot> = { into: S } | { into: null; note: string | null };

/**
 * A plan adds to the named shoot only when that shoot is this garment's and this chat's.
 * Anything else starts a new shoot, so the owner's earlier work is never rewritten and the
 * model is never stuck on a shoot number it can't use.
 */
export function planTarget<S extends NamedShoot>(
  requestedId: number | undefined,
  named: S | null,
  garmentKey: string,
  chatId: string,
): PlanTarget<S> {
  if (requestedId === undefined) {
    return { into: null, note: null };
  }
  if (!named) {
    return { into: null, note: `There's no shoot ${requestedId}, so this is a new shoot.` };
  }
  if (named.garmentKey && named.garmentKey !== garmentKey) {
    return { into: null, note: `Shoot ${named.id} "${named.title}" is of another garment, so it was left as it was and this is a new shoot.` };
  }
  if (named.chatId && named.chatId !== chatId) {
    return { into: null, note: `Shoot ${named.id} "${named.title}" belongs to another chat, so it was left as it was and this is a new shoot.` };
  }
  return { into: named };
}
