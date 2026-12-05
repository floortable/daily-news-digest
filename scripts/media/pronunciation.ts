import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { z } from 'zod';

const dictionarySchema = z.record(z.string().min(1), z.string().min(1));

export async function readPronunciations() {
  const dictionary = dictionarySchema.parse(JSON.parse(await readFile(resolve('config/pronunciations.json'), 'utf8')));
  assertPronunciationContinuity(dictionary);
  return dictionary;
}

export function assertPronunciationContinuity(dictionary: Record<string, string>) {
  const interrupted = Object.entries(dictionary)
    .filter(([surface, reading]) => /[A-Za-z]/.test(surface) && /[・、]/.test(reading))
    .map(([surface]) => surface);
  if (interrupted.length) {
    throw new Error(
      `読みの途中にVOICEVOXが間を置く中黒または読点が含まれています: ${interrupted.join(', ')}。`
      + '一つの固有名詞や略語は「ユーアールエル」のようにつなげて登録してください。',
    );
  }
}

export function applyPronunciations(text: string, dictionary: Record<string, string>) {
  const keys = Object.keys(dictionary).sort((a, b) => b.length - a.length);
  if (!keys.length) return text;
  const pattern = new RegExp(keys.map(escapeRegExp).join('|'), 'g');
  return text.replace(pattern, (surface) => dictionary[surface]);
}

export function findUnpronouncedLatinTerms(text: string, dictionary: Record<string, string>) {
  const latinTerm = /[A-Za-z][A-Za-z0-9]*(?:[.+#/_-][A-Za-z0-9]+)*/g;
  const registeredRanges = findRegisteredLatinRanges(text, dictionary);
  return [...new Set(
    [...text.matchAll(latinTerm)]
      .filter((match) => !dictionary[match[0]])
      .filter((match) => !isCoveredByRange(match.index!, match.index! + match[0].length, registeredRanges))
      .map((match) => match[0]),
  )];
}

export function assertLatinPronunciations(texts: string[], dictionary: Record<string, string>) {
  const terms = [...new Set(texts.flatMap((text) => findUnpronouncedLatinTerms(text, dictionary)))];
  if (terms.length) {
    throw new Error(
      `英語の製品名・ライブラリ名などに確認済みの読みがありません: ${terms.join(', ')}。`
      + '公式サイト、公式の日本語表記、開発元の発音案内などで読みを確認し、config/pronunciations.jsonへ追加してください。',
    );
  }
}

export function findUnpronouncedLatinCompoundTerms(text: string, dictionary: Record<string, string>) {
  const latinWord = '[A-Za-z]+(?:[.+#/_-][A-Za-z]+)*';
  const registeredCompounds = Object.keys(dictionary).filter((surface) => /[A-Za-z].* [A-Za-z]/.test(surface));
  const registeredRanges = registeredCompounds.flatMap((surface) => [...findLiteralRanges(text, surface)]);
  const terms = [...text.matchAll(new RegExp(`(?<![A-Za-z0-9])${latinWord}(?: +${latinWord})+`, 'g'))]
    .filter((match) => {
      const [surface] = match;
      const start = match.index!;
      const end = start + surface.length;
      return surface.split(/ +/).every((word) => dictionary[word])
        && !dictionary[surface]
        && !text.slice(end).match(/^ +\d/)
        && !registeredRanges.some((range) => range.start < end && start < range.end);
    })
    .map((match) => match[0]);
  return [...new Set(terms)];
}

export function assertLatinCompoundPronunciations(texts: string[], dictionary: Record<string, string>) {
  const terms = [...new Set(texts.flatMap((text) => findUnpronouncedLatinCompoundTerms(text, dictionary)))];
  if (terms.length) {
    throw new Error(
      `スペースで続く英字固有名詞に確認済みの連続した読みがありません: ${terms.join(', ')}。`
      + '全体の複合形をconfig/pronunciations.jsonへ一語として登録してください。',
    );
  }
}

export function findUnpronouncedLatinNumberTerms(text: string, dictionary: Record<string, string>) {
  const latinTerm = '[A-Za-z][A-Za-z0-9]*(?:[.+#/_-][A-Za-z0-9]+)*';
  const number = '\\d+(?:[.,]\\d+)*';
  const registeredRanges = findRegisteredLatinRanges(text, dictionary);
  const latinTerms = [...text.matchAll(new RegExp(`(?<![A-Za-z0-9])${latinTerm} +${number}`, 'g'))]
    .filter((match) => !dictionary[match[0]])
    .filter((match) => !isCoveredByRange(match.index!, match.index! + match[0].length, registeredRanges))
    .map((match) => match[0]);
  const readings = [...new Set(Object.entries(dictionary)
    .filter(([surface, reading]) => /[A-Za-z]/.test(surface) && /^[ァ-ヶー]+$/.test(reading))
    .map(([, reading]) => reading))]
    .sort((a, b) => b.length - a.length);
  const katakanaTerms = readings.length
    ? [...text.matchAll(new RegExp(`(?<![ァ-ヶー])(?:${readings.map(escapeRegExp).join('|')}) +${number}`, 'g'))]
      .map((match) => match[0])
    : [];
  return [...new Set([...latinTerms, ...katakanaTerms])];
}

export function assertLatinNumberPronunciations(texts: string[], dictionary: Record<string, string>) {
  const terms = [...new Set(texts.flatMap((text) => findUnpronouncedLatinNumberTerms(text, dictionary)))];
  if (terms.length) {
    throw new Error(
      `番号付きの英字固有名詞に確認済みの連続した読みがありません: ${terms.join(', ')}。`
      + '数字まで含む複合形をconfig/pronunciations.jsonへ登録してください。',
    );
  }
}

export function findUnpronouncedDigitLetterTerms(text: string, dictionary: Record<string, string>) {
  // SEC form names such as "8-K" start with a digit, so the Latin-term scans,
  // which require a leading letter, never see them. Read as-is, VOICEVOX reads
  // the digit, pauses at the hyphen, and spells the letter, so every
  // digit-initial hyphenated alphanumeric term needs a registered reading.
  // Plain dates and ranges (digits joined only by hyphens and digits) and
  // decimal or version numbers do not match: a letter must follow a hyphen.
  const digitTerm = /(?<![A-Za-z0-9])\d+(?:-\d+)*-[A-Za-z][A-Za-z0-9]*(?:[.+#/_-][A-Za-z0-9]+)*/g;
  const registeredRanges = findRegisteredLatinRanges(text, dictionary);
  return [...new Set(
    [...text.matchAll(digitTerm)]
      .filter((match) => !dictionary[match[0]])
      .filter((match) => !isCoveredByRange(match.index!, match.index! + match[0].length, registeredRanges))
      .map((match) => match[0]),
  )];
}

export function assertDigitLetterPronunciations(texts: string[], dictionary: Record<string, string>) {
  const terms = [...new Set(texts.flatMap((text) => findUnpronouncedDigitLetterTerms(text, dictionary)))];
  if (terms.length) {
    throw new Error(
      `数字で始まる英数字の固有名詞に確認済みの読みがありません: ${terms.join(', ')}。`
      + '数字と英字を含む複合形をconfig/pronunciations.jsonへ登録してください。',
    );
  }
}

export function findKatakanaNumberTerms(text: string) {
  // Exclude common counter and currency suffixes so, for example, 「トークン8ドル」
  // remains ordinary prose rather than a product-name false positive.
  const katakanaNumber = /(?<![ァ-ヶー])(?:[ァ-ヶー]+・)*[ァ-ヶー]+\d+(?![\d年月日時分秒回個台本枚件人円ドル%％])/g;
  return [...new Set([...text.matchAll(katakanaNumber)].map((match) => match[0]))];
}

export function assertKatakanaNumberPronunciations(texts: string[]) {
  const terms = [...new Set(texts.flatMap((text) => findKatakanaNumberTerms(text)))];
  if (terms.length) {
    throw new Error(
      `カタカナで手書きされた番号付き固有名詞があります: ${terms.join(', ')}。`
      + '台本では固有名詞と数字を原表記のまま書き、config/pronunciations.jsonの読みを使ってください。',
    );
  }
}

export function findSeparatedKatakanaPronunciationTerms(text: string, dictionary: Record<string, string>) {
  const registeredReadings = new Set(
    Object.values(dictionary).filter((reading) => /^[ァ-ヶー]+$/.test(reading)),
  );
  const separatedKatakana = /(?<![ァ-ヶー])(?:[ァ-ヶー]+・)+[ァ-ヶー]+(?![ァ-ヶー])/g;
  return [...new Set(
    [...text.matchAll(separatedKatakana)]
      .map((match) => match[0])
      .filter((term) => registeredReadings.has(term.replaceAll('・', ''))),
  )];
}

export function assertSeparatedKatakanaPronunciations(texts: string[], dictionary: Record<string, string>) {
  const terms = [...new Set(texts.flatMap((text) => findSeparatedKatakanaPronunciationTerms(text, dictionary)))];
  if (terms.length) {
    throw new Error(
      `辞書の読みを中黒で分けて手書きした固有名詞があります: ${terms.join(', ')}。`
      + '台本では固有名詞を原表記のまま書き、config/pronunciations.jsonの読みを使ってください。',
    );
  }
}

/** Apply the same pre-synthesis checks to every narration entry point. */
export function assertNarrationPronunciations(texts: string[], dictionary: Record<string, string>) {
  assertLatinPronunciations(texts, dictionary);
  assertLatinCompoundPronunciations(texts, dictionary);
  assertLatinNumberPronunciations(texts, dictionary);
  assertDigitLetterPronunciations(texts, dictionary);
  assertKatakanaNumberPronunciations(texts);
  assertSeparatedKatakanaPronunciations(texts, dictionary);
}

function* findLiteralRanges(text: string, value: string) {
  let start = text.indexOf(value);
  while (start !== -1) {
    yield { start, end: start + value.length };
    start = text.indexOf(value, start + value.length);
  }
}

function findRegisteredLatinRanges(text: string, dictionary: Record<string, string>) {
  return Object.keys(dictionary)
    .filter((surface) => /[A-Za-z]/.test(surface))
    .flatMap((surface) => [...findLiteralRanges(text, surface)]);
}

function isCoveredByRange(start: number, end: number, ranges: Array<{ start: number; end: number }>) {
  return ranges.some((range) => range.start <= start && end <= range.end);
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
