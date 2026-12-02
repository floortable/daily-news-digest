import { z } from 'zod';
import { collectArticleQualityErrors, collectWritingLengthErrors } from './writing-validation';

export const categories = [
  '国内・国際', 'テクノロジー', '科学・医療', '生活・文化',
  'エンタメ', 'ネット文化・ミーム', 'VCF・VMware・競合', 'セキュリティ', 'その他',
] as const;

const isoDateTime = z.iso.datetime({ offset: true });

const isEditorialRestraintOnly = (text: string) => (
  /推測せず.+(?:扱います|区別します)[。]?$/u.test(text)
  || /断定せず.+(?:公開を待つ|発表を待つ)必要があります[。]?$/u.test(text)
);

const isFutureCheckOnly = (answer: string) => (
  /^(?:[^。]+(?:発表|報告|公開|手続き|投票|審査|変更|追試|測定|状況|範囲|条件)[^。]*)?を確認します[。]?$/u.test(answer)
);

const isImpactlessQualification = (text: string) => (
  /(?:推定|直接測定ではなく).*(?:違えば|によって).*(?:変わります|異なります)[。]?$/u.test(text)
  && !/(?:\d|％|倍|結論|分類|判断|影響|候補|比較|意味|規模|費用|用途|適用|リスク)/u.test(text)
);

const editorialFillerPatterns = [
  /この出来事を評価する際は/u,
  /入力から結果(?:へ至る|まで)の経路/u,
  /適用範囲と具体的な結果を確認/u,
  /何が変わったかを対象と結果から確認/u,
  /今回の時期と直前の変化を結ぶ背景/u,
  /読者にとっては、出来事の大きさ/u,
  /読者の判断へつながる影響/u,
];

const containsEditorialFiller = (text: string) => editorialFillerPatterns.some((pattern) => pattern.test(text));

const editorialSentences = (text: string) => text.match(/[^。！？!?]+[。！？!?]?/gu)?.map((item) => item.trim()).filter(Boolean) ?? [];
const normalizeEditorialSentence = (text: string) => text.replace(/[\s　。、，,.「」『』（）()]/gu, '');

const reactionMetricPattern = /(?:はてなブックマーク|Hacker News|Reddit|Togetter|4chan).{0,50}(?:\d|件|ポイント|コメント|反応)|(?:\d[\d,.万億]*)(?:件|ポイント|回)の(?:コメント|ブックマーク|閲覧|再生|いいね|シェア|反応)/iu;
const editorialProcessPattern = /(?:公開反響を混同せず|確認できた範囲として扱|抽象的な話題性ではなく|具体的な事実を当日確認できたことが選定理由)/u;
const previousEditionReferencePattern = /(?:前日|昨日|前回(?:掲載|版)|以前の記事)/u;

const lastEditorialSentence = (text: string) => editorialSentences(text).at(-1) ?? '';
const normalizedSuffix = (text: string, length = 24) => {
  const skeleton = text
    .replace(/[「『][^」』]+[」』]/gu, '<引用>')
    .replace(/[A-Za-z][A-Za-z0-9_.+:/-]*/gu, '<英字>')
    .replace(/\d+(?:[.,]\d+)?/gu, '<数値>')
    .replace(/[\s　]/gu, '');
  return skeleton.length >= length ? skeleton.slice(-length) : '';
};

const vcfReviewSchema = z.object({
  products: z.array(z.string().min(2).max(120)).min(1).max(12),
  versions: z.array(z.string().min(1).max(120)).min(1).max(12),
  affectedUsers: z.string().min(40).max(700),
  operationalImpact: z.string().min(60).max(900),
  knownConstraints: z.array(z.string().min(30).max(500)).min(1).max(6),
  officialSources: z.array(z.url()).min(1).max(8),
  fieldSources: z.array(z.url()).max(8).default([]),
  evidenceClassification: z.object({
    officialFacts: z.array(z.string().min(30).max(500)).min(1).max(8),
    fieldReports: z.array(z.string().min(30).max(500)).max(8),
    inference: z.array(z.string().min(30).max(500)).max(6),
  }).strict(),
  nextChecks: z.array(z.string().min(30).max(500)).min(1).max(6),
}).strict();

const monitoringReviewSchema = z.object({
  policyVersion: z.literal(1),
  checkedAt: isoDateTime,
  entries: z.array(z.object({
    sourceId: z.string().regex(/^[a-z0-9-]+$/),
    status: z.enum(['checked', 'restricted', 'failed']),
    checkedAt: isoDateTime,
    note: z.string().min(20).max(700),
    evidenceUrls: z.array(z.url()).min(1).max(15),
  }).strict()).min(1),
  findings: z.array(z.object({
    title: z.string().min(10).max(240),
    area: z.enum(['general', 'ai', 'security', 'vcf']),
    sourceId: z.string().regex(/^[a-z0-9-]+$/),
    url: z.url(),
    severity: z.enum(['critical', 'high', 'medium', 'low', 'informational']),
    disposition: z.enum(['included', 'deferred', 'not-relevant']),
    articleId: z.string().regex(/^\d{4}-\d{2}-\d{2}-[a-z0-9-]+$/).nullable(),
    reason: z.string().min(30).max(700),
  }).strict()).max(100),
}).strict();

const articleDetailSchema = z.object({
  conclusion: z.string().min(20).max(500),
  facts: z.array(z.string().min(20).max(700)).max(4),
  background: z.array(z.string().min(20).max(700)).max(3),
  explanation: z.array(z.string().min(20).max(900)).max(3),
  implications: z.array(z.string().min(20).max(700)).max(3),
  caveats: z.array(z.string().min(20).max(700)).max(3),
  nextChecks: z.array(z.string().min(20).max(500)).max(3),
}).strict();

const trendMaterialSchema = z.object({
  kind: z.enum(['動画', '画像', '音楽', '音声', '映画・番組', 'ゲーム', '投稿', 'その他']),
  title: z.string().min(1).max(240),
  creator: z.string().min(1).max(160).nullable(),
  sourceUrl: z.url().nullable(),
  identificationStatus: z.enum(['確認済み', '有力候補', '未特定']),
  rightsStatus: z.enum(['利用許諾確認済み', '公開ライセンス', '公式投稿へのリンクのみ', '権利条件不明']),
  note: z.string().min(30).max(500),
}).strict();

const mediaTrendSchema = z.object({
  formats: z.array(z.enum(['ミーム', '短尺動画', '長尺動画', '音源・楽曲', 'ダンス・チャレンジ', '画像・テンプレート', '言い回し', 'その他'])).min(1).max(4),
  origin: z.object({
    status: z.enum(['確認済み', '有力候補', '未特定', '起源に異説あり']),
    platform: z.string().min(1).max(80),
    creatorName: z.string().min(1).max(160).nullable(),
    accountHandle: z.string().min(1).max(160).nullable(),
    originalUrl: z.url().nullable(),
    postedAt: isoDateTime.nullable(),
    explanation: z.string().min(80).max(900),
  }).strict(),
  sourceMaterialAnalysis: z.string().min(80).max(900),
  sourceMaterials: z.array(trendMaterialSchema).max(8),
  musicAnalysis: z.string().min(60).max(700),
  music: z.array(trendMaterialSchema).max(5),
  spread: z.array(z.object({
    platform: z.string().min(1).max(80),
    observedAt: isoDateTime,
    evidence: z.string().min(40).max(600),
    exampleUrl: z.url().nullable(),
  }).strict()).min(1).max(8),
  reactionSummary: z.string().min(100).max(1000),
  neutralAssessment: z.string().min(100).max(1000),
  rightsAndSafety: z.string().min(100).max(1000),
}).strict().superRefine((trend, ctx) => {
  if (trend.origin.status === '確認済み' && (!trend.origin.creatorName || !trend.origin.originalUrl || !trend.origin.postedAt)) {
    ctx.addIssue({ code: 'custom', path: ['origin'], message: '起源を確認済みとする場合は投稿者、元URL、投稿日時が必要です' });
  }
  for (const [index, material] of trend.sourceMaterials.entries()) {
    if (material.identificationStatus === '確認済み' && !material.sourceUrl) {
      ctx.addIssue({ code: 'custom', path: ['sourceMaterials', index, 'sourceUrl'], message: '素材を確認済みとする場合は根拠URLが必要です' });
    }
  }
  for (const [index, material] of trend.music.entries()) {
    if (material.identificationStatus === '確認済み' && !material.sourceUrl) {
      ctx.addIssue({ code: 'custom', path: ['music', index, 'sourceUrl'], message: '音源を確認済みとする場合は根拠URLが必要です' });
    }
  }
});

export const articleSchema = z.object({
  id: z.string().regex(/^\d{4}-\d{2}-\d{2}-[a-z0-9-]+$/),
  title: z.string().min(1).max(180).refine((title) => !title.startsWith('再確認：'), '更新内容を示さない「再確認：」タイトルは使用できません'),
  sourceUrl: z.url().refine((url) => /^https?:\/\//.test(url), 'HTTP(S) URLが必要です'),
  sourceName: z.string().min(1).max(80),
  publishedAt: isoDateTime,
  collectedAt: isoDateTime,
  editionDate: z.iso.date(),
  categories: z.array(z.enum(categories)).min(1),
  // 過去の公開版との互換性のため任意。必須化は monitoring-validation の期日ゲートで行う。
  frame: z.enum(['general', 'work']).optional(),
  channels: z.array(z.enum([
    'hatena', 'hacker-news', 'togetter', 'reddit', '4chan', 'social-other', 'other',
  ])).min(1),
  top5Rank: z.number().int().min(1).max(5).nullable(),
  narration: z.object({
    sourceCheckedAt: isoDateTime,
    // 2026-11-14以降はscriptを台本の唯一の本文として保存する。旧欄は公開済み版の再構築用に残す。
    script: z.array(z.string().min(20).max(700)).min(1).max(3).optional(),
    result: z.string().min(20).max(500).optional(),
    detail: z.array(z.string().min(20).max(500)).max(4).default([]),
    learning: z.array(z.string().min(20).max(500)).max(4).default([]),
    analysis: z.array(z.string().min(20).max(500)).max(3).default([]),
    anticipatedQuestions: z.array(z.object({
      question: z.string().min(10).max(160),
      answer: z.string().min(20).max(500).refine(
        (answer) => !/(?:総合的に|慎重に|複数の要素を|.+を合わせて)判断する必要があります[。]?$/u.test(answer),
        '先回り質問には、判断材料の列挙だけでなく、根拠付きの見通しまたは現時点の結論が必要です',
      ),
    }).strict()).max(3).default([]),
    questionResearch: z.array(z.object({
      question: z.string().min(10).max(160),
      findings: z.array(z.string().min(20).max(500)).min(1).max(3),
      references: z.array(z.url()).max(5).default([]),
    }).strict()).max(3).default([]),
    references: z.array(z.url()).max(5).default([]),
  }).strict().optional(),
  summary: z.array(z.string().min(1).max(500)).min(2).max(3)
    .refine((paragraphs) => paragraphs.join('').length >= 140, '独自要約は合計140文字以上必要です'),
  comment: z.string().min(20, '独自解説には概要にない具体的な理解を加えてください').max(1000),
  articleDetail: articleDetailSchema.optional(),
  // Top 5 の英語学習用バージョン（タイトル・要約・編集コメント）。2026-11-22以降の版では Top 5 に必須（版スキーマ側で期日ゲート）。
  englishVersion: z.object({
    title: z.string().min(1).max(220),
    summary: z.array(z.string().min(1).max(1500)).min(2).max(3),
    comment: z.string().min(100).max(3000),
  }).strict().optional(),
  vcfReview: vcfReviewSchema.optional(),
  mediaTrend: mediaTrendSchema.optional(),
  attentionAnalysis: z.object({
    whyNotable: z.string().min(20).max(240),
    currentReaction: z.string().min(20).max(240).nullable(),
    assessment: z.enum(['過熱気味', '妥当', '注目不足', '評価が分かれる', '判断には早い']),
    assessmentComment: z.string().min(20).max(240),
  }).strict(),
  informationType: z.enum(['公式発表', '報道', '研究', '意見', 'ミーム・ネット文化']),
  editorialReview: z.object({
    titleIsOriginal: z.literal(true),
    quotation: z.discriminatedUnion('used', [
      z.object({ used: z.literal(false) }).strict(),
      z.object({
        used: z.literal(true),
        text: z.string().min(1).max(300),
        sourceUrl: z.url(),
        attribution: z.string().min(1).max(200),
        purpose: z.string().min(30).max(300),
      }).strict(),
    ]),
    mediaAssets: z.array(z.object({
      url: z.url(),
      license: z.enum(['CC0-1.0', 'CC-BY-4.0', 'CC-BY-SA-4.0', 'public-domain', 'explicit-permission']),
      attribution: z.string().min(1).max(300),
      licenseUrl: z.url().nullable(),
    }).strict()).max(3),
  }).strict(),
  metrics: z.object({
    hatenaBookmarks: z.number().int().nonnegative().optional(),
    hnPoints: z.number().int().nonnegative().optional(),
    hnComments: z.number().int().nonnegative().optional(),
    togetterViews: z.number().int().nonnegative().optional(),
    redditScore: z.number().int().nonnegative().optional(),
    redditComments: z.number().int().nonnegative().optional(),
    fourChanReplies: z.number().int().nonnegative().optional(),
    socialMetricsCheckedAt: isoDateTime.optional(),
  }).optional(),
  relatedArticleIds: z.array(z.string()).default([]),
  followUp: z.discriminatedUnion('type', [
    z.object({
      type: z.literal('substantive-update'),
      previousArticleId: z.string().min(1),
      originalEditionDate: z.iso.date(),
      checkedAt: isoDateTime,
      developments: z.array(z.string().min(20).max(500)).min(1).max(5),
    }).strict(),
    z.object({
      type: z.literal('renewed-attention'),
      previousArticleId: z.string().min(1),
      originalEditionDate: z.iso.date(),
      checkedAt: isoDateTime,
      developments: z.array(z.string().min(20).max(500)).min(1).max(5),
      previousMetrics: z.string().min(10).max(300),
      currentMetrics: z.string().min(10).max(300),
      resurgenceContext: z.string().min(20).max(500),
    }).strict(),
  ]).optional(),
  lateInclusion: z.object({
    discoveredAt: isoDateTime,
    reason: z.string().min(30).max(500),
    currentNewsValue: z.string().min(30).max(500),
  }).strict().optional(),
  urlCheck: z.object({
    status: z.enum(['ok', 'restricted', 'failed']),
    checkedAt: isoDateTime,
    httpStatus: z.number().int().min(100).max(599).optional(),
    note: z.string().max(300).optional(),
  }).strict(),
}).strict();

export const editionSchema = z.object({
  date: z.iso.date(),
  generatedAt: isoDateTime,
  selectionShortfallReason: z.string().min(40).max(700).optional(),
  contentCompliance: z.object({
    policyVersion: z.union([z.literal(1), z.literal(2)]),
    summariesAreOriginal: z.literal(true),
    copiedBody: z.literal(false),
    copiedImages: z.literal(false),
    quotationsReviewed: z.literal(true),
    sourceTermsReviewed: z.literal(true),
    explanationsReviewed: z.literal(true),
  }).strict(),
  monitoringReview: monitoringReviewSchema.optional(),
  articles: z.array(articleSchema).min(1),
}).strict().superRefine((edition, ctx) => {
  if (edition.date >= '2026-10-26' && edition.contentCompliance.policyVersion !== 2) {
    ctx.addIssue({ code: 'custom', path: ['contentCompliance', 'policyVersion'], message: '2026-10-26以降は内容充実方針v2が必要です' });
  }
  if (edition.date >= '2026-11-22') {
    for (const [index, article] of edition.articles.entries()) {
      if (article.top5Rank !== null && !article.englishVersion) {
        ctx.addIssue({ code: 'custom', path: ['articles', index, 'englishVersion'], message: '2026-11-22以降のTop 5記事には英語版（englishVersion）が必要です' });
      }
    }
  }
  const ids = new Set<string>();
  const urls = new Set<string>();
  const ranks = new Set<number>();
  const repeatedSuffixes = new Map<string, Array<{ index: number; field: string }>>();
  const crossArticleSentenceSuffixes = new Map<string, Array<{ index: number; sentence: string }>>();
  for (const [index, article] of edition.articles.entries()) {
    if (article.top5Rank !== null && article.narration) {
      const unifiedNarration = edition.date >= '2026-11-14';
      if (unifiedNarration && !article.narration.script?.length) {
        ctx.addIssue({ code: 'custom', path: ['articles', index, 'narration', 'script'], message: '新方式のTop 5台本は、一括で書いたscript区間を保存してください' });
      }
      if (unifiedNarration) {
        article.narration.script?.forEach((text, scriptIndex) => {
          if (/\d{4}年\d{1,2}月\d{1,2}日\s?\d{1,2}時\d{1,2}分/u.test(text)) {
            ctx.addIssue({ code: 'custom', path: ['articles', index, 'narration', 'script', scriptIndex], message: '新方式の台本には年月日と分単位の詳細時刻を入れず、音声向けの簡潔な時点表現にしてください' });
          }
        });
      }
      if (!unifiedNarration && edition.date >= '2026-10-30' && (!article.narration.result || article.narration.result.length < 60)) {
        ctx.addIssue({ code: 'custom', path: ['articles', index, 'narration', 'result'], message: 'Top 5は、記事が扱う中心事象について、主体、対象、起きたこと、具体的な結果を含む自己完結した概要が必要です' });
      }
      if (!unifiedNarration) article.narration.analysis.forEach((text, analysisIndex) => {
        if (isEditorialRestraintOnly(text)) {
          ctx.addIssue({ code: 'custom', path: ['articles', index, 'narration', 'analysis', analysisIndex], message: '編集上の自制だけを読み上げず、具体的な事実、比較、仕組み、見通しのいずれかを示してください' });
        }
        if (isImpactlessQualification(text)) {
          ctx.addIssue({ code: 'custom', path: ['articles', index, 'narration', 'analysis', analysisIndex], message: '推定条件や不確実性だけを補足せず、その幅が結論、分類、比較、実用上の判断をどう変えるかまで示してください' });
        }
      });
      if (!unifiedNarration && edition.date >= '2026-11-04') {
        for (const [detailIndex, text] of article.narration.detail.entries()) {
          if (editorialProcessPattern.test(text)) {
            ctx.addIssue({ code: 'custom', path: ['articles', index, 'narration', 'detail', detailIndex], message: '音声台本のdetailには編集手順や確認姿勢ではなく、記事固有の事実または仕組みを書いてください' });
          }
        }
      }
      if (!unifiedNarration) article.narration.anticipatedQuestions.forEach((item, questionIndex) => {
        if (item.question === 'このニュースで結論を変える次の確認点は何ですか。') {
          ctx.addIssue({ code: 'custom', path: ['articles', index, 'narration', 'anticipatedQuestions', questionIndex, 'question'], message: '汎用的な確認予定を作るための定型質問は使用できません' });
        }
        if (isFutureCheckOnly(item.answer)) {
          ctx.addIssue({ code: 'custom', path: ['articles', index, 'narration', 'anticipatedQuestions', questionIndex, 'answer'], message: '確認予定の列挙だけで終えず、現時点で分かる答えを示すか、この先回り解説を省いてください' });
        }
      });
    }
    if (edition.date >= '2026-11-06') {
      const crossArticleFields = [
        ...article.summary,
        article.comment,
        ...(article.articleDetail ? [
          ...article.articleDetail.facts,
          ...article.articleDetail.background,
          ...article.articleDetail.explanation,
          ...article.articleDetail.implications,
          ...article.articleDetail.caveats,
        ] : []),
        article.attentionAnalysis.whyNotable,
      ];
      for (const sentence of crossArticleFields.flatMap(editorialSentences)) {
        const suffix = normalizedSuffix(sentence, 32);
        if (!suffix) continue;
        crossArticleSentenceSuffixes.set(suffix, [
          ...(crossArticleSentenceSuffixes.get(suffix) ?? []), { index, sentence },
        ]);
      }
    }
    if (article.editionDate !== edition.date) ctx.addIssue({ code: 'custom', path: ['articles', index, 'editionDate'], message: '版の日付と一致しません' });
    if (ids.has(article.id)) ctx.addIssue({ code: 'custom', path: ['articles', index, 'id'], message: '記事IDが重複しています' });
    ids.add(article.id);
    const normalized = normalizeUrl(article.sourceUrl);
    if (urls.has(normalized)) ctx.addIssue({ code: 'custom', path: ['articles', index, 'sourceUrl'], message: '正規化後のURLが重複しています' });
    urls.add(normalized);
    if (article.top5Rank !== null) {
      if (ranks.has(article.top5Rank)) ctx.addIssue({ code: 'custom', path: ['articles', index, 'top5Rank'], message: 'Top 5順位が重複しています' });
      ranks.add(article.top5Rank);
    }
    if (edition.contentCompliance.policyVersion === 2) {
      for (const error of collectWritingLengthErrors(article, edition.date)) {
        ctx.addIssue({ code: 'custom', path: ['articles', index, error.field], message: error.message });
      }
      for (const error of collectArticleQualityErrors(article, edition.date)) {
        ctx.addIssue({ code: 'custom', path: ['articles', index, ...error.field.split('.')], message: error.message });
      }
      if (edition.date < '2026-11-27' && !article.articleDetail) {
        ctx.addIssue({ code: 'custom', path: ['articles', index, 'articleDetail'], message: '方針v2では構造化した詳しい解説が必要です' });
      }
      const prose = [
        ...article.summary,
        article.comment,
        ...(article.articleDetail ? [
          article.articleDetail.conclusion,
          ...article.articleDetail.facts,
          ...article.articleDetail.background,
          ...article.articleDetail.explanation,
          ...article.articleDetail.implications,
          ...article.articleDetail.caveats,
          ...article.articleDetail.nextChecks,
        ] : []),
      ].join(' ');
      for (const boilerplate of forbiddenEditorialBoilerplate) {
        if (prose.includes(boilerplate)) ctx.addIssue({ code: 'custom', path: ['articles', index], message: `定型的な埋め草を使用できません: ${boilerplate}` });
      }
      if (containsEditorialFiller(prose)) {
        ctx.addIssue({ code: 'custom', path: ['articles', index], message: '具体的な情報を増やさない抽象的な埋め草を使用できません' });
      }
      if (article.articleDetail && article.articleDetail.implications.includes(article.attentionAnalysis.whyNotable)) {
        ctx.addIssue({ code: 'custom', path: ['articles', index, 'attentionAnalysis', 'whyNotable'], message: '注目理由は影響欄の再掲ではなく、この時点で注目する固有の理由を示してください' });
      }
      if (edition.date >= '2026-11-04' && article.articleDetail) {
        for (const [factIndex, fact] of article.articleDetail.facts.entries()) {
          if (reactionMetricPattern.test(fact)) {
            ctx.addIssue({ code: 'custom', path: ['articles', index, 'articleDetail', 'facts', factIndex], message: 'factsには出来事そのものの事実を書き、反響数はattentionAnalysisまたはmetricsへ分離してください' });
          }
        }
        for (const caveat of article.articleDetail.caveats) {
          const normalizedCaveat = normalizeEditorialSentence(caveat);
          if (normalizedCaveat.length >= 25 && normalizeEditorialSentence(article.comment).includes(normalizedCaveat)) {
            ctx.addIssue({ code: 'custom', path: ['articles', index, 'comment'], message: '独自解説の末尾へcaveatsを転記せず、新しい理解を増やす記事固有の結論で閉じてください' });
          }
        }
        if (editorialProcessPattern.test(article.attentionAnalysis.whyNotable)) {
          ctx.addIssue({ code: 'custom', path: ['articles', index, 'attentionAnalysis', 'whyNotable'], message: '注目理由には編集手順ではなく、その記事を今取り上げる固有の理由を書いてください' });
        }
      }
      if (edition.date >= '2026-10-30') {
        const repeatedSentences = new Set<string>();
        const seenSentences = new Set<string>();
        const repetitionFields = [
          ...article.summary,
          article.comment,
          ...(article.articleDetail ? [
            ...article.articleDetail.facts,
            ...article.articleDetail.background,
            ...article.articleDetail.explanation,
            ...article.articleDetail.implications,
            ...article.articleDetail.caveats,
          ] : []),
          article.attentionAnalysis.whyNotable,
        ];
        for (const sentence of repetitionFields.flatMap(editorialSentences)) {
          const normalizedSentence = normalizeEditorialSentence(sentence);
          if (normalizedSentence.length < 25) continue;
          if (seenSentences.has(normalizedSentence)) repeatedSentences.add(sentence);
          seenSentences.add(normalizedSentence);
        }
        if (repeatedSentences.size) {
          ctx.addIssue({ code: 'custom', path: ['articles', index], message: `概要・解説・注目理由で同じ文を再掲できません: ${[...repeatedSentences][0]}` });
        }
      }
      if (edition.date >= '2026-11-04') {
        const candidates = [
          { field: 'comment末尾', text: lastEditorialSentence(article.comment) },
          { field: 'whyNotable', text: article.attentionAnalysis.whyNotable },
          ...(article.narration?.detail ?? []).map((text) => ({ field: 'narration.detail', text })),
        ];
        for (const candidate of candidates) {
          const suffix = normalizedSuffix(candidate.text);
          if (!suffix) continue;
          const key = `${candidate.field}\u0000${suffix}`;
          repeatedSuffixes.set(key, [...(repeatedSuffixes.get(key) ?? []), { index, field: candidate.field }]);
        }
      }
    }
    if (edition.date >= '2026-11-04') {
      // 対象期間は日次版（〜2026-12-02版）が前日07:00〜当日07:00、
      // 週次版（2026-12-04版以降・毎週金曜発行）が前7日分（7日前07:00〜当日07:00）。
      const windowDays = edition.date >= '2026-12-04' ? 7 : 1;
      const windowStart = new Date(`${edition.date}T07:00:00+09:00`);
      windowStart.setUTCDate(windowStart.getUTCDate() - windowDays);
      if (new Date(article.publishedAt) < windowStart && !article.lateInclusion) {
        ctx.addIssue({ code: 'custom', path: ['articles', index, 'lateInclusion'], message: '対象期間より前の記事を遅れて採用する場合は、発見時刻、遅れた理由、現在のニュース価値を記録してください' });
      }
      if (previousEditionReferencePattern.test([...article.summary, article.comment].join(' ')) && article.relatedArticleIds.length === 0) {
        ctx.addIssue({ code: 'custom', path: ['articles', index, 'relatedArticleIds'], message: '前日・前回の記事へ言及する場合はrelatedArticleIdsで関係を明示してください' });
      }
    }
    const isMediaTrend = article.informationType === 'ミーム・ネット文化' || article.categories.includes('ネット文化・ミーム');
    if (isMediaTrend && !article.mediaTrend) {
      ctx.addIssue({ code: 'custom', path: ['articles', index, 'mediaTrend'], message: 'ミーム・流行動画には発祥・素材・拡散・反響・権利の検証記録が必要です' });
    }
    if (!isMediaTrend && article.mediaTrend) {
      ctx.addIssue({ code: 'custom', path: ['articles', index, 'mediaTrend'], message: 'mediaTrendを使う記事は情報種別またはカテゴリをネット文化・ミームにしてください' });
    }
    const isVcf = article.categories.includes('VCF・VMware・競合');
    if (edition.date >= '2026-10-30' && isVcf && !article.vcfReview) {
      ctx.addIssue({ code: 'custom', path: ['articles', index, 'vcfReview'], message: 'VCF専門記事には製品・版・影響・公式根拠の構造化記録が必要です' });
    }
    if (!isVcf && article.vcfReview) {
      ctx.addIssue({ code: 'custom', path: ['articles', index, 'vcfReview'], message: 'vcfReviewを使う記事はVCF・VMware・競合カテゴリにしてください' });
    }
    if (edition.date >= '2026-10-30' && isVcf && article.top5Rank !== null) {
      ctx.addIssue({ code: 'custom', path: ['articles', index, 'top5Rank'], message: 'VCF専門枠は一般Top 5へ含めません' });
    }
  }
  if (edition.date >= '2026-11-04') {
    for (const [key, occurrences] of repeatedSuffixes) {
      if (new Set(occurrences.map((item) => item.index)).size < 3) continue;
      const [field, suffix] = key.split('\u0000');
      ctx.addIssue({ code: 'custom', path: ['articles'], message: `${field}で3記事以上に共通する定型的な文末骨格を使用できません: ${suffix}` });
    }
  }
  if (edition.date >= '2026-11-06') {
    for (const [suffix, occurrences] of crossArticleSentenceSuffixes) {
      if (new Set(occurrences.map((item) => item.index)).size < 3) continue;
      ctx.addIssue({ code: 'custom', path: ['articles'], message: `3記事以上で同じ定型的な説明骨格を使用できません: ${suffix}` });
    }
  }
  if ([1, 2, 3, 4, 5].some((rank) => !ranks.has(rank))) ctx.addIssue({ code: 'custom', path: ['articles'], message: 'Top 5の順位1〜5が必要です' });
});

const forbiddenEditorialBoilerplate = [
  '原文の更新、反対意見、対象範囲を継続して確認し',
  '確認済みの事実と発表者の評価を分け、実生活や業務への影響',
  '単一の数値や印象だけで結論を固定しないことが重要',
];

export type Article = z.infer<typeof articleSchema>;
export type Edition = z.infer<typeof editionSchema>;

export function normalizeUrl(value: string): string {
  const url = new URL(value);
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) if (/^(utm_|fbclid|gclid)/i.test(key)) url.searchParams.delete(key);
  url.hostname = url.hostname.toLowerCase();
  if (url.pathname !== '/') url.pathname = url.pathname.replace(/\/$/, '');
  url.searchParams.sort();
  return url.toString();
}
