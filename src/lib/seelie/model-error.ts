/**
 * A model's error as one plain line for the owner, for the failures seen in live chats:
 * the Codex usage limit (with when it opens again, in India time), the Google account
 * Google disabled, and a reply that took too long. Anything else is kept as it came.
 */

const IST_TIME = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

/** A whole-number field from the error's JSON, quoted plainly or escaped inside a string. */
function numberField(message: string, field: string): number | null {
  const found = new RegExp(`\\\\?"${field}\\\\?"\\s*:\\s*(\\d+)`).exec(message);
  if (!found) {
    return null;
  }
  return Number(found[1]);
}

/** When the usage limit opens again: resets_at (a Unix time), else now plus the seconds left. */
export function limitReset(message: string, now: Date): Date | null {
  const resetsAt = numberField(message, "resets_at");
  if (resetsAt !== null && resetsAt * 1000 > now.getTime()) {
    return new Date(resetsAt * 1000);
  }
  const secondsLeft = numberField(message, "resets_in_seconds") ?? numberField(message, "reset_seconds");
  if (secondsLeft !== null && secondsLeft > 0) {
    return new Date(now.getTime() + secondsLeft * 1000);
  }
  return null;
}

/** "Fri, 5 Dec, 4:29 pm" in India time. */
export function istMoment(date: Date): string {
  return IST_TIME.format(date);
}

function isUsageLimit(message: string): boolean {
  return message.includes("usage_limit_reached") || message.includes("model_cooldown");
}

function isDisabledGoogleAccount(message: string): boolean {
  return message.includes("TOS_VIOLATION") || message.includes("violation of Terms of Service");
}

function isTimeout(message: string): boolean {
  return message.includes("Request timed out") || message.includes("timed out waiting for response headers");
}

export function plainModelError(message: string, now: Date): string {
  if (isUsageLimit(message)) {
    const reset = limitReset(message, now);
    if (reset) {
      return `The Codex account has used up its limit. It opens again on ${istMoment(reset)} (India time).`;
    }
    return "The Codex account has used up its limit. Try again later.";
  }
  if (isDisabledGoogleAccount(message)) {
    return "Google has disabled the Google account Seelie uses. Connect another account in Settings.";
  }
  if (isTimeout(message)) {
    return "The model took too long to answer. Please try again.";
  }
  return message;
}
