/**
 * The refs video_assets info looks up: `refs`, or the single `ref` GPT often sends
 * instead ({"action":"info","ref":"song:12"}).
 */
export function infoRefs(refs: string[] | undefined, ref: string | undefined): string[] {
  if (refs && refs.length > 0) {
    return refs;
  }
  if (ref && ref.trim()) {
    return [ref];
  }
  return [];
}
