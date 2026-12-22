// OSC / DCS strings, CSI sequences, two-character escapes, then remaining control characters.
const PATTERN = new RegExp(
  [
    "\\u001b[\\]PX^_][^\\u0007\\u001b]*(?:\\u0007|\\u001b\\\\)?",
    "\\u001b\\[[0-?]*[ -/]*[@-~]",
    "\\u001b[ -/]*[0-~]",
    "[\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f\\u007f]",
  ].join("|"),
  "g",
);

/** Plain text of terminal output, for searching and reports. */
export function stripAnsi(text: string): string {
  // ConPTY moves the cursor right instead of printing spaces.
  return text
    .replace(/\u001b\[(\d*)C/g, (_, count: string) => " ".repeat(Math.min(Number(count || 1), 500)))
    .replace(PATTERN, "")
    .replace(/\r\n/g, "\n")
    .replace(/[^\n]*\r(?!\n)/g, "");
}

/** Removes control characters from text that is typed into a terminal. */
export function sanitizeTyped(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, " ");
}
