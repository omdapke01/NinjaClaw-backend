const hunkPattern = /^<{7} SEARCH\n([\s\S]*?)^={7}\n([\s\S]*?)^>{7} REPLACE[ \t]*$/gm;

export function extractDiffHunks(text = "") {
  const normalized = text.replace(/\r\n?/g, "\n");
  const hunks = [...normalized.matchAll(hunkPattern)].map(([raw, search, replace]) => ({
    search: search.replace(/\n$/, ""),
    replace: replace.replace(/\n$/, ""),
    raw
  }));
  const markers = normalized.match(/^(?:<{7} SEARCH|>{7} REPLACE)[ \t]*$/gm) ?? [];
  const valid = markers.length === hunks.length * 2 && !/^FILE\s*:/im.test(normalized);
  return { hasDiff: valid && hunks.length > 0, hunks: valid ? hunks : [] };
}

export function applyDiffHunks(originalContent, hunks) {
  const newline = originalContent.includes("\r\n") ? "\r\n" : "\n";
  let current = `\n${originalContent.replace(/\r\n?/g, "\n")}\n`;
  let added = 0;
  let removed = 0;
  for (const [index, { search, replace }] of hunks.entries()) {
    const expected = `\n${search}\n`;
    const match = search ? current.indexOf(expected) : -1;
    if (match === -1) return { ok: false, error: `SEARCH block #${index + 1} does not match the file.` };
    if (current.indexOf(expected, match + 1) !== -1) {
      return { ok: false, error: `SEARCH block #${index + 1} matches more than once.` };
    }
    const replacement = replace ? `\n${replace}\n` : "\n";
    current = current.slice(0, match) + replacement + current.slice(match + expected.length);
    added += replace ? replace.split("\n").length : 0;
    removed += search.split("\n").length;
  }
  return { ok: true, patchedContent: current.slice(1, -1).replace(/\n/g, newline), stats: { added, removed } };
}
