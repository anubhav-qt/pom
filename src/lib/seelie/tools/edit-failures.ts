/** One photo's failed edit, as photo_edit collects it. */
export interface EditFailure {
  from: string;
  error?: string;
  notes?: string[];
}

/**
 * The error photo_edit throws when no photo came out: one plain line per photo,
 * instead of the raw JSON dad used to see in the tool card.
 */
export function editFailureText(failures: EditFailure[]): string {
  if (failures.length === 0) {
    return "The edit failed.";
  }
  if (failures.length === 1) {
    return failureLine(failures[0], false);
  }
  const lines = failures.map((failure) => failureLine(failure, true));
  return `Every edit failed.\n${lines.join("\n")}`;
}

function failureLine(failure: EditFailure, named: boolean): string {
  let line = failure.error ?? "The edit failed.";
  if (named) {
    line = `${failure.from}: ${line}`;
  }
  const notes = failure.notes ?? [];
  if (notes.length > 0) {
    line = `${line} (${notes.join("; ")})`;
  }
  return line;
}
