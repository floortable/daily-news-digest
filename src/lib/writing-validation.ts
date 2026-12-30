/** 版と単体記事の両方で使う、執筆工程の字数規則。 */
export interface WritingLengthArticle {
  id: string;
  summary: string[];
  comment: string;
  top5Rank: number | null;
}

export interface WritingLengthError {
  field: 'summary' | 'comment';
  message: string;
}

/** 生成時の実物から抽出した、記事そのものについて語る定型フレーム。 */
export const forbiddenArticleMetaFrames = [
  '見出しだけで広げず',
  'に関する掲載内容を',
  '掲載内容を読む際の中心的な観点',
  'を読む価値は',
  'という判断材料にある',
  'という一点から、実際に確認すべき対象と',
] as const;

export interface ArticleQualityArticle extends WritingLengthArticle {
  title: string;
  attentionAnalysis?: { whyNotable: string };
  articleDetail?: {
    facts: string[];
    background?: string[];
    conclusion?: string;
    explanation: string[];
    implications: string[];
    caveats?: string[];
    nextChecks: string[];
  };
  englishVersion?: { summary: string[]; comment: string };
  narration?: { script?: string[]; result?: string; detail?: string[]; learning?: string[]; analysis?: string[];
    anticipatedQuestions?: Array<{ question: string; answer: string }>;
    questionResearch?: Array<{ question: string; findings: string[] }> } | null;
}

export interface ArticleQualityError {
  field: string;
  message: string;
}

const normalizeTitleComparison = (value: string) => value
  .normalize('NFKC')
  .replace(/[\s　「」『』【】（）()、。,:：・]/gu, '')
  .toLowerCase();

export function isSourceTitleOnlyFact(fact: string, title: string): boolean {
  const normalizedFact = normalizeTitleComparison(fact);
  const normalizedTitle = normalizeTitleComparison(title);
  if (normalizedFact === normalizedTitle) return true;
  // 「見出し：<title>」のようにラベルだけを足したコピーも、出来事の事実にはならない。
  const remainder = normalizedFact.replace(normalizedTitle, '');
  return /^(?:記事)?(?:見出し|タイトル|出典)(?:は)?$/u.test(remainder);
}


/**
 * 「分からないこと」だけを並べた留保文の検出（2026-12-29 本人指摘）。
 * 具体値・日付・幅を伴う留保は情報になるため対象外とし、
 * 「条件により異なる」「時期・回数・幅は未確定」「読むべきなのは〜である」
 * のように、消しても結論・比較・行動・数量感が変わらない文だけを数える。
 */
const readerInstructionPattern = /(?:読むべき|確認すべき|見るべき|注目すべき)なのは/u;
const genericCaveatPatterns = [
  /(?:により|によって|次第で|ごとに|各社判断で|契約条件で)[^。]{0,24}(?:異なる|異なります|変わる|変わります|決まる|決まります)/u,
  /(?:時期|回数|幅|時期・回数)[^。]{0,24}(?:未確定|確定していない)/u,
  /(?:同じ幅|一律|直ちに)[^。]{0,32}(?:わけではない|決定ではない|動くものではない)/u,
  /(?:波及|影響)(?:し得る|を受け得る|する可能性がある)/u,
  /(?:今後の動向を注視|現時点では明らかになっていない|詳細は今後明らかになる|各社の対応が焦点|先行きは不透明|影響の範囲は見通せない)/u,
  /(?:動向|推移|対応)を(?:注視|見守る)(?:する)?必要/u,
  /(?:詳細|影響|先行き|見通し|対応|範囲)[^。]{0,20}(?:不透明|見通せない|明らかになっていない|未公表)/u,
  /remains? (?:undisclosed|undetermined|unclear|uncertain|unknown|to be seen)/iu,
  /(?:it is (?:not yet clear|unclear|unknown)|details? (?:have|has) not (?:yet )?been (?:announced|disclosed)|the (?:outlook|impact|extent) is uncertain|(?:future|further) developments? (?:will|must|need to) be (?:watched|monitored)|companies' responses? (?:will|may) be (?:the )?focus)/iu,
  /does not automatically/iu,
  /(?:pass-through|timing|extent) depends on/iu,
];
// 数字を添えるだけでは免除しない。確定した変化や、条件と帰結を持つ文を残す。
const concreteFactPattern = /(?:\d+(?:[.,]\d+)?\s*(?:％|%|円|ドル|日|月|年|倍|件|人|ポイント)[^。]{0,45}(?:引き上げ|引き下げ|改定|発表|実施|増加|減少|成立|適用|公表)|(?:announced|raised|lowered|increased|reduced|effective)\b[^.!?]{0,80}\d|\d[^.!?]{0,60}(?:%|percent)[^.!?]{0,50}\b(?:increased|decreased|rose|fell))/iu;
const conditionalConclusionPattern = /(?:なら|場合は|場合には|ときは)[^。]{1,35}(?:増える|減る|上がる|下がる|適用される|必要になる|となる|できる|変わる)|\bif\b[^.!?]{1,80}\b(?:will|would|can)\b/iu;

export function isGenericCaveatSentence(sentence: string): boolean {
  const text = sentence.trim();
  if (!text) return false;
  if (readerInstructionPattern.test(text)) return true;
  if (!genericCaveatPatterns.some((pattern) => pattern.test(text))) return false;
  return !concreteFactPattern.test(text) && !conditionalConclusionPattern.test(text);
}

const splitSentences = (text: string) => (text.match(/(?:\d+\.\d+|[^。！？!?.]|\.(?=\d))+[。！？!?.]?/gu) ?? []).map((item) => item.trim()).filter(Boolean);

/** 2027-01-01版以降、留保文の重ね置きと留保による字数充足を止める。公開済み版には遡及しない。 */
export const GENERIC_CAVEAT_ENFORCEMENT_DATE = '2027-01-01';

function collectGenericCaveatErrors(article: ArticleQualityArticle, editionDate: string): ArticleQualityError[] {
  if (editionDate < GENERIC_CAVEAT_ENFORCEMENT_DATE) return [];
  const errors: ArticleQualityError[] = [];
  const detail = article.articleDetail;
  const narration = article.narration;
  const fields: Array<[string, string]> = [
    ...article.summary.map((text, index) => [`summary.${index}`, text] as [string, string]),
    ['comment', article.comment],
    ...(['facts', 'background', 'explanation', 'implications', 'caveats', 'nextChecks'] as const).flatMap((key) =>
      (detail?.[key] ?? []).map((text, index) => [`articleDetail.${key}.${index}`, text] as [string, string])),
    ['articleDetail.conclusion', detail?.conclusion ?? ''],
    ...(['script', 'detail', 'learning', 'analysis'] as const).flatMap((key) =>
      (narration?.[key] ?? []).map((text, index) => [`narration.${key}.${index}`, text] as [string, string])),
    ['narration.result', narration?.result ?? ''],
    ...(narration?.anticipatedQuestions ?? []).flatMap((item, index) => [
      [`narration.anticipatedQuestions.${index}.question`, item.question] as [string, string],
      [`narration.anticipatedQuestions.${index}.answer`, item.answer] as [string, string],
    ]),
    ...(narration?.questionResearch ?? []).flatMap((item, index) => [
      [`narration.questionResearch.${index}.question`, item.question] as [string, string],
      ...item.findings.map((text, i) => [`narration.questionResearch.${index}.findings.${i}`, text] as [string, string]),
    ]),
  ];
  const englishFields: Array<[string, string]> = [
    ...(article.englishVersion?.summary ?? []).map((text, index) => [`englishVersion.summary.${index}`, text] as [string, string]),
    ['englishVersion.comment', article.englishVersion?.comment ?? ''],
  ];
  // 翻訳を日本語本文と合算せず、各言語で一回までを許容する。
  for (const group of [fields, englishFields]) {
    const flagged = group.flatMap(([field, text]) => splitSentences(text)
      .filter(isGenericCaveatSentence).map((sentence) => ({ field, sentence })));
    if (flagged.length >= 2) {
      errors.push({ field: flagged[0].field, message: `具体情報を増やさない留保文が記事内に${flagged.length}文あります（${flagged.map((item) => item.field).join('、')}）。未確定事項は原則1回にまとめ、残りは具体事実か条件付き結論に置き換えるか削除してください` });
    }
  }
  article.summary.forEach((paragraph, index) => {
    const sentences = splitSentences(paragraph);
    if (sentences.length && sentences.every(isGenericCaveatSentence)) {
      errors.push({ field: `summary.${index}`, message: index === 2 ? '概要第3段落が「分からないこと」の列挙だけです。適用範囲の具体事実に置き換えてください' : '概要段落が留保だけです。具体事実に置き換えてください' });
    }
  });
  const commentSentences = splitSentences(article.comment);
  const lastComment = commentSentences.at(-1);
  if (lastComment && isGenericCaveatSentence(lastComment)) {
    errors.push({ field: 'comment', message: `解説を留保や「読むべき」列挙で閉じられません: ${lastComment}` });
  }
  const effectiveCommentLength = commentSentences.filter((sentence) => !isGenericCaveatSentence(sentence)).join('').length;
  const minimumCommentLength = article.top5Rank !== null ? 300 : 150;
  if (effectiveCommentLength < minimumCommentLength) {
    errors.push({ field: 'comment', message: `解説の字数下限${minimumCommentLength}字を留保文で満たせません（留保を除くと${effectiveCommentLength}字）。固有素材を増やしてください` });
  }
  article.englishVersion?.summary.forEach((paragraph, index) => {
    const sentences = splitSentences(paragraph);
    if (sentences.length && sentences.every(isGenericCaveatSentence)) {
      errors.push({ field: `englishVersion.summary.${index}`, message: 'English summary paragraph is caveat-only filler; replace it with concrete facts' });
    }
  });
  const englishComment = splitSentences(article.englishVersion?.comment ?? '');
  if (englishComment.length && isGenericCaveatSentence(englishComment[englishComment.length - 1])) {
    errors.push({ field: 'englishVersion.comment', message: 'English comment cannot end with a generic caveat' });
  }
  return errors;
}

/**
 * 記事単体で確認できる、方針v2の内容充足規則。
 * 版スキーマと単体ゲートが同じ条件を使うことで、結合前に薄い下書きを止める。
 */
export function collectArticleQualityErrors(article: ArticleQualityArticle, editionDate: string): ArticleQualityError[] {
  // 公開済みの2026-11-01〜26版を再検証で壊さず、失敗が判明した日から新規生成へ適用する。
  if (editionDate < '2026-11-27') return [];

  const errors: ArticleQualityError[] = [];
  const frameFields: Array<[string, string]> = [
    ...article.summary.map((text, index) => [`summary.${index}`, text] as [string, string]),
    ['comment', article.comment],
    ['attentionAnalysis.whyNotable', article.attentionAnalysis?.whyNotable ?? ''],
  ];
  for (const [field, text] of frameFields) {
    const matched = forbiddenArticleMetaFrames.find((frame) => text.includes(frame));
    if (matched) errors.push({ field, message: `記事自体を説明する定型フレームを使用できません: ${matched}` });
  }
  if (!article.attentionAnalysis) errors.push({ field: 'attentionAnalysis', message: '注目理由が必要です' });

  if (!article.articleDetail) {
    errors.push({ field: 'articleDetail', message: '方針v2では構造化した詳しい解説が必要です' });
    return errors;
  }
  const detail = article.articleDetail;
  if (detail.facts.length < 2) errors.push({ field: 'articleDetail.facts', message: 'factsは出来事を表す2件以上の具体的事実が必要です' });
  detail.facts.forEach((fact, index) => {
    if (isSourceTitleOnlyFact(fact, article.title)) {
      errors.push({ field: `articleDetail.facts.${index}`, message: 'factsに出典見出しそのものを置けません。資料中の出来事または数値を書いてください' });
    }
  });
  if (detail.explanation.length < 1) errors.push({ field: 'articleDetail.explanation', message: 'explanationは仕組みまたは因果を1件以上必要です' });
  if (detail.implications.length < 1) errors.push({ field: 'articleDetail.implications', message: 'implicationsは影響を1件以上必要です' });
  if (detail.nextChecks.length < 1) errors.push({ field: 'articleDetail.nextChecks', message: 'nextChecksは判断を更新する確認点を1件以上必要です' });
  errors.push(...collectGenericCaveatErrors(article, editionDate));
  return errors;
}

/**
 * 記事自身のフィールドだけで判定できる版レベルの字数規則。
 * 順位は確定台帳から記事へ保存された top5Rank を使うため、単体ゲートでも同じ基準を適用できる。
 */
export function collectWritingLengthErrors(article: WritingLengthArticle, editionDate: string): WritingLengthError[] {
  if (editionDate < '2026-11-01') return [];

  const errors: WritingLengthError[] = [];
  if (article.summary.length !== 3) {
    errors.push({ field: 'summary', message: '方針v2の概要は結論・主要事実・範囲の3段落が必要です' });
  }
  if (article.summary.join('').length < 240) {
    errors.push({ field: 'summary', message: '2026-11-01以降の概要は、埋め草や重複を使わず合計240文字以上が必要です' });
  }

  const minimumCommentLength = editionDate >= '2026-11-12'
    ? (article.top5Rank !== null ? 300 : 150)
    : 300;
  if (article.comment.length < minimumCommentLength) {
    const message = editionDate >= '2026-11-12'
      ? article.top5Rank !== null
        ? '2026-11-12以降のTop 5の独自解説は、概要の再掲を使わず300文字以上が必要です'
        : '2026-11-12以降の非Top 5の中立的な分析と補足は、概要の再掲を使わず150文字以上が必要です'
      : '2026-11-01以降の独自解説は、概要の再掲を使わず300文字以上が必要です';
    errors.push({ field: 'comment', message });
  }
  return errors;
}
