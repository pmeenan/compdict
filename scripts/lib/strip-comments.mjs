/**
 * Blank out comments while preserving line numbering.
 *
 * The guard scripts scan for banned imports and globals, and this codebase
 * documents those bans at length in prose — so without this every explanatory
 * comment trips the rule it explains. Replacing comment bodies with spaces
 * rather than deleting them keeps reported line numbers correct.
 *
 * Deliberately a lexer rather than a regex: string literals containing `//`
 * (every URL in the codebase) and comments containing quotes both break the
 * regex approach, in opposite directions.
 */

/**
 * @param {string} source
 * @returns {string} same length and line structure, comment bodies blanked
 */
export function stripComments(source) {
  const out = source.split('');
  const n = source.length;
  let i = 0;

  const blank = (from, to) => {
    for (let k = from; k < to && k < n; k += 1) {
      if (out[k] !== '\n') out[k] = ' ';
    }
  };

  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];

    if (ch === '/' && next === '/') {
      let end = source.indexOf('\n', i);
      if (end === -1) end = n;
      blank(i, end);
      i = end;
      continue;
    }

    if (ch === '/' && next === '*') {
      let end = source.indexOf('*/', i + 2);
      end = end === -1 ? n : end + 2;
      blank(i, end);
      i = end;
      continue;
    }

    if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch;
      i += 1;
      while (i < n) {
        if (source[i] === '\\') {
          i += 2;
          continue;
        }
        if (source[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    i += 1;
  }

  return out.join('');
}
