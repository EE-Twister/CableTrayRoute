/**
 * Ranking for tool search. A page whose name starts with the words comes first, then a page that
 * lists exactly those words as a keyword, then other names and keywords. A clear match beats a
 * misspelling, so a clear word never brings up an unrelated page. Works on any entry with a
 * `label` and optional `keywords`, `formerly` (old names), `section` and `group`.
 */

/** Words that say "a tool" and do not tell one tool from another. */
const FILLER = /^(a|an|and|or|the|of|for|to|in|go|open|show|find|tools?|pages?|calc\w*|anal\w*|stud(y|ies)|check|how|what|which|where|is|are|big|do|does|can|i|my|me|need)$/;

/** Words of old names that say only what kind of tool it was: "Substation Layout Generator" makes no generator. */
const TOOL_KIND = /^(generator|builder|planner|calculator|configurator|reference|scenario|model|modeling)$/;

export const SCORES = Object.freeze({
  nameExact: 1000,
  keywordWhole: 950,
  nameStart: 900,
  oldNameExact: 870,
  keywordExact: 850,
  nameWords: 800,
  nameStems: 650,
  keywordStart: 600,
  oldNameWords: 560,
  keywordWords: 550,
  anyWords: 450,
  nameInside: 300,
  misspeltName: 200,
  misspeltWholeKeyword: 170,
  misspeltKeyword: 150,
  letters: 100
});

export function normalizeSearchText(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/(\d)\.(?=\d)/g, '$1\u0001')
    .replace(/[^a-z0-9\u0001]+/g, ' ')
    .replace(/\u0001/g, '.')
    .trim();
}

const compact = text => text.replace(/ /g, '');
const splitWords = text => (text ? text.split(' ') : []);
/** "sizing", "sizes" and "size" are the same word to someone looking for a tool. */
const stem = word => (word.length > 3 ? word.replace(/(ings|ing|es|e|s)$/, '') : word);

function toPhrase(text) {
  const normalized = normalizeSearchText(text);
  return { text: normalized, compact: compact(normalized), words: splitWords(normalized) };
}

const indexCache = new WeakMap();

function indexEntry(entry) {
  let index = indexCache.get(entry);
  if (!index) {
    const name = toPhrase(entry.label);
    const oldNames = (entry.formerly || []).map(toPhrase);
    const keywords = (entry.keywords || []).map(toPhrase);
    const place = toPhrase([entry.section, entry.group].filter(Boolean).join(' '));
    oldNames.forEach(phrase => { phrase.tellingWords = phrase.words.filter(word => !TOOL_KIND.test(word)); });
    index = { name, oldNames, keywords, allWords: [name, ...oldNames, ...keywords, place].flatMap(phrase => phrase.words) };
    indexCache.set(entry, index);
  }
  return index;
}

/** Words run together, such as "traysupport", when they begin where a word of the name begins. */
const startsInside = (phrase, text) => phrase.words.some((_, index) => phrase.words.slice(index).join('').startsWith(text));

const startsWord = (queryWord, word) => word.startsWith(queryWord);

function wordMatches(queryWord, word) {
  return startsWord(queryWord, word) || (queryWord.length > 3 && stem(word) === stem(queryWord));
}

/** Two-letter words such as CT or PF must be a whole keyword, or "ct" would find "ctr" and "cts". */
function keywordWordMatches(queryWord, word) {
  return queryWord.length < 3 ? word === queryWord : wordMatches(queryWord, word);
}

const everyWord = (queryWords, words, matches) => queryWords.every(queryWord => words.some(word => matches(queryWord, word)));

/** Edits (insert, delete, replace, swap neighbours) that turn one word into the other. */
function editDistance(a, b) {
  const rows = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j += 1) rows[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
      }
    }
  }
  return rows[a.length][b.length];
}

function isMisspelling(queryWord, word) {
  if (wordMatches(queryWord, word)) return true;
  if (queryWord.length < 4 || queryWord[0] !== word[0]) return false;
  // Four letters are one slip away from many words, so only a missing letter counts there.
  if (queryWord.length === 4) return word.length === 5 && editDistance(queryWord, word) === 1;
  if (editDistance(queryWord, word) <= (queryWord.length < 8 ? 1 : 2)) return true;
  return word.length > queryWord.length && editDistance(queryWord, word.slice(0, queryWord.length)) <= 1;
}

/** "cs" or "cabsch" for Cable Schedule: the letters are starts of the name's words, in order. */
function matchesWordStarts(letters, words) {
  if (!letters) return true;
  if (!words.length) return false;
  const [word, ...rest] = words;
  for (let length = Math.min(letters.length, word.length); length > 0; length -= 1) {
    if (word.startsWith(letters.slice(0, length)) && matchesWordStarts(letters.slice(length), rest)) return true;
  }
  return false;
}

function parseQuery(query) {
  const phrase = toPhrase(query);
  const useful = phrase.words.filter(word => !FILLER.test(word));
  const shortened = useful.length > 0 && useful.length < phrase.words.length;
  return { ...phrase, shortened, words: useful.length ? useful : phrase.words };
}

/** Score of a clear match, or 0. Earlier keywords and shorter names win ties. */
function clearScore(query, entry) {
  const { name, oldNames, keywords, allWords } = indexEntry(entry);
  const usefulText = query.words.join(' ');
  const usefulCompact = query.words.join('');
  const stems = words => words.map(stem).sort().join(' ');
  const usefulStems = stems(query.words);
  const same = phrase => phrase.compact === query.compact || phrase.compact === usefulCompact;
  const sameWords = phrase => same(phrase) || stems(phrase.words) === usefulStems;
  const starts = phrase => phrase.text.startsWith(query.text) || phrase.text.startsWith(usefulText)
    || (usefulCompact.length > 2 && phrase.compact.startsWith(usefulCompact));
  const brevity = -name.compact.length / 100;

  if (same(name)) return SCORES.nameExact;
  // An abbreviation, or words that say more than what is left of them ("load calculation" is not
  // about any page that starts with "load"), belongs to the page that lists it.
  const whole = keywords.findIndex(phrase => (usefulCompact.length < 4 && phrase.compact === usefulCompact)
    || (query.shortened && phrase.text.startsWith(query.text)));
  if (whole >= 0) return SCORES.keywordWhole - whole / 10;
  if (starts(name)) return SCORES.nameStart + brevity;
  if (oldNames.some(same)) return SCORES.oldNameExact;
  const exact = keywords.findIndex(sameWords);
  if (exact >= 0) return SCORES.keywordExact - exact / 10;
  if (everyWord(query.words, name.words, startsWord)) return SCORES.nameWords + brevity;
  if (everyWord(query.words, name.words, wordMatches)) return SCORES.nameStems + brevity;
  if (usefulCompact.length > 2) {
    const start = keywords.findIndex(starts);
    if (start >= 0) return SCORES.keywordStart - start / 10;
  }
  if (oldNames.some(phrase => everyWord(query.words, phrase.tellingWords, keywordWordMatches))) return SCORES.oldNameWords;
  const words = keywords.findIndex(phrase => everyWord(query.words, phrase.words, keywordWordMatches));
  if (words >= 0) return SCORES.keywordWords - words / 10;
  if (everyWord(query.words, allWords, keywordWordMatches)) return SCORES.anyWords;
  if (usefulCompact.length > 2 && startsInside(name, usefulCompact)) return SCORES.nameInside;
  return 0;
}

/** Score of a guess at what a misspelt or abbreviated query meant, or 0. */
function looseScore(query, entry) {
  const { name, keywords, allWords } = indexEntry(entry);
  if (everyWord(query.words, name.words, isMisspelling) || isMisspelling(query.words.join(''), name.compact)) return SCORES.misspeltName;
  if (keywords.some(phrase => phrase.words.length === query.words.length && everyWord(query.words, phrase.words, isMisspelling))) return SCORES.misspeltWholeKeyword;
  if (everyWord(query.words, allWords, isMisspelling)) return SCORES.misspeltKeyword;
  const letters = query.words.join('');
  return letters.length > 1 && matchesWordStarts(letters, name.words) ? SCORES.letters : 0;
}

function rank(entries, score) {
  return entries
    .map((entry, order) => ({ entry, order, score: score(entry) }))
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score || a.order - b.order);
}

/**
 * Entries that match the query, best first. Guesses are used only when nothing matches clearly.
 * @template T
 * @param {string} query
 * @param {T[]} entries
 * @returns {T[]}
 */
export function searchTools(query, entries) {
  const parsed = parseQuery(query);
  if (!parsed.text) return String(query ?? '').trim() ? [] : [...entries];
  const clear = rank(entries, entry => clearScore(parsed, entry));
  return (clear.length ? clear : rank(entries, entry => looseScore(parsed, entry))).map(item => item.entry);
}

function wordSimilarity(queryWord, word) {
  if (keywordWordMatches(queryWord, word)) return 1;
  const longest = Math.max(queryWord.length, word.length);
  const similarity = longest < 4 ? 0 : 1 - editDistance(queryWord, word) / longest;
  return similarity >= 0.6 ? similarity : 0;
}

/**
 * The nearest entries for a query that found nothing. Empty when nothing is near.
 * @template T
 * @param {string} query
 * @param {T[]} entries
 * @returns {T[]}
 */
export function closestTools(query, entries, limit = 3) {
  const parsed = parseQuery(query);
  if (!parsed.text) return [];
  return rank(entries, entry => {
    const { name, allWords } = indexEntry(entry);
    const nearest = (queryWord, words) => Math.max(0, ...words.map(word => wordSimilarity(queryWord, word)));
    // A word of the name says more about the page than one of its keywords.
    const total = parsed.words.reduce((sum, queryWord) => sum + Math.max(1.5 * nearest(queryWord, name.words), nearest(queryWord, allWords)), 0);
    const share = total / parsed.words.length;
    return share >= 0.3 ? share : 0;
  }).slice(0, limit).map(item => item.entry);
}
