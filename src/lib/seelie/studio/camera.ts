/**
 * The camera a look is shot on. GPT fills every optional field, so a look's camera is
 * sometimes a word like "catalogue" that names no lens; then the kind's own lens is used.
 */
export function cameraLine(asked: string | undefined, fallback: string | null): string | null {
  const words = asked?.trim();
  if (!words) {
    return fallback;
  }
  if (/lens|\d\s*mm\b|macro|f\/\d/i.test(words)) {
    return words;
  }
  return fallback;
}
