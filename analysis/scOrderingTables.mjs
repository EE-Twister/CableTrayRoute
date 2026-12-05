// Reads the ordering tables in S&C's specification bulletins: each catalog number sits in a row with its
// ampere rating and in a column whose header gives the speed and the time-current-characteristic (TCC)
// number. Text extraction alone loses that alignment, so this works from word positions.
//
// Input is a page's words as { text, x, y, width } (PDF units, y up). Output is one entry per catalog
// number: { catalogNumber, rating, tcc, speedLabel, notERated }.

const CATALOG = /^(\d{6}(?:R\d)?)([●•]*)$/;
const RATING = /^(\d{1,4}(?:E|K|H|DR)?)$/;
const TCC_NUMBER = /^\d+-\d+(?:-\d+)*$/;
const ROW_TOLERANCE = 2.5;
const HEADER_REACH = 14;

/** Splits a text run into words with an estimated x for each. */
export function splitWords(items) {
  const words = [];
  for (const item of items) {
    const text = String(item.str ?? item.text ?? '');
    if (!text.trim()) continue;
    const x = item.transform ? item.transform[4] : item.x;
    const y = item.transform ? item.transform[5] : item.y;
    const width = item.width ?? text.length * 4;
    const perChar = width / text.length;
    for (const match of text.replace(/‑/g, '-').matchAll(/\S+/g)) {
      words.push({ text: match[0], x: x + match.index * perChar, y, width: match[0].length * perChar });
    }
  }
  return words;
}

/** Groups words into rows of similar height, highest row first, each left to right. */
export function groupRows(words) {
  const rows = [];
  for (const word of [...words].sort((a, b) => b.y - a.y)) {
    const row = rows.find(candidate => Math.abs(candidate.y - word.y) <= ROW_TOLERANCE);
    if (row) row.words.push(word);
    else rows.push({ y: word.y, words: [word] });
  }
  rows.forEach(row => row.words.sort((a, b) => a.x - b.x));
  return rows;
}

const center = word => word.x + word.width / 2;

/** Nominal system voltages named in a banner row ("14.4 kV Nominal, 17.0 kV Max"), with where each starts.
 *  The decimal point is sometimes its own glyph or missing, so "14" "4" and "14." "4" both read 14.4. */
function bannerCells(row) {
  const banners = [];
  row.words.forEach((word, index) => {
    if (word.text !== 'kV' || !/^Nominal/.test(row.words[index + 1]?.text || '')) return;
    const last = row.words[index - 1];
    if (!last || !/^\d+$/.test(last.text)) return;
    const before = row.words[index - 2];
    const joined = before && /^\d+\.?$/.test(before.text) && last.x - (before.x + before.width) < 8;
    const text = joined ? `${before.text.replace(/\.$/, '')}.${last.text}` : last.text;
    banners.push({ nominalKv: Number(text), x: joined ? before.x : last.x });
  });
  return banners;
}

function headerCells(row, rows) {
  const cells = [];
  row.words.forEach((word, index) => {
    if (word.text !== 'TCC') return;
    let number = row.words[index + 1];
    if (!number || !TCC_NUMBER.test(number.text)) {
      // some editions put the number on the line under the word TCC
      number = rows
        .filter(other => other.y < row.y && row.y - other.y <= HEADER_REACH)
        .flatMap(other => other.words.filter(w => TCC_NUMBER.test(w.text) && Math.abs(w.x - word.x) <= 30))
        .sort((a, b) => Math.abs(a.x - word.x) - Math.abs(b.x - word.x))[0];
    }
    if (!number) return;
    const left = word.x;
    const right = Math.max(number.x + number.width, word.x + word.width);
    cells.push({ tcc: number.text, center: (left - 20 + right) / 2, halfWidth: Math.max(30, (right - left + 40) / 2) });
  });
  return cells;
}

/**
 * @param {{ text: string, x: number, y: number, width: number }[]} words
 * @returns {{ catalogNumber: string, nominalKv: number|null, rating: string|null, tcc: string|null, notERated: boolean }[]}
 */
export function readOrderingPage(words) {
  const rows = groupRows(words);
  const entries = [];
  rows.forEach((row, rowIndex) => {
    row.words.forEach(word => {
      const match = CATALOG.exec(word.text);
      if (!match) return;
      const rating = row.words.filter(other => other.x + other.width <= word.x + 1 && RATING.test(other.text)).pop();
      // the nearest header row above that has a cell over this column gives its curve
      let cell = null;
      for (let up = rowIndex - 1; up >= 0 && !cell; up -= 1) {
        const covering = headerCells(rows[up], rows)
          .map(candidate => ({ candidate, gap: Math.abs(candidate.center - center(word)) }))
          .filter(({ candidate, gap }) => gap <= candidate.halfWidth)
          .sort((a, b) => a.gap - b.gap)[0];
        if (covering) cell = covering.candidate;
      }
      let banner = null;
      for (let up = rowIndex - 1; up >= 0 && !banner; up -= 1) {
        const banners = bannerCells(rows[up]);
        if (banners.length) banner = banners.sort((a, b) => Math.abs(a.x - word.x) - Math.abs(b.x - word.x))[0];
      }
      entries.push({
        catalogNumber: match[1],
        nominalKv: banner ? banner.nominalKv : null,
        rating: rating ? rating.text : null,
        tcc: cell ? cell.tcc : null,
        
        notERated: Boolean(match[2])
      });
    });
  });
  return entries;
}
