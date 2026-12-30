// 工程別入力パックの生成（トークン対策・提案2／3、2026-12-06 本人決定で実装）
// セッションが大きな正本ファイル（確定台帳 final.json、schema.ts）を探索・全読みする
// 浪費をなくすため、監督側が工程ごとの小さな入力パックを事前に決定的に生成する。
//
// 使い方:
//   tsx scripts/build-stage-packs.ts narration --date YYYY-MM-DD [--out <path>] [--articles-dir <path>]
//     B3 用コンパクト入力パック。Top 5 の台本化に必要なフィールドだけを
//     generated/articles/<date>/ の記事と anchors から抜き、1ファイルにまとめる。
//     既定の出力先は generated/candidates/<date>.narration-pack.json。
//   tsx scripts/build-stage-packs.ts batch --date YYYY-MM-DD [--spec <path>] [--out-dir <path>] [--final <path>]
//     B2 バッチ用パック。バッチごとの候補抽出（確定台帳の該当行だけ）と、
//     スキーマ骨格＋完成済み記事1件の実例をまとめた schema-pack.md を生成する。
//     --spec は {"batches": {"T": ["<articleId>", ...], "A": [...]}} 形式。
//     省略時は T=Top 5（順位順）、残りを台帳順に5件ずつ A, B, C... へ分ける。
//     既定の出力先は generated/candidates/<date>.packs/。

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

type JsonRecord = Record<string, unknown>;

function readJson(path: string): JsonRecord {
  return JSON.parse(readFileSync(path, 'utf8')) as JsonRecord;
}

const NARRATION_FIELDS = ['id', 'top5Rank', 'title', 'sourceName', 'sourceUrl', 'publishedAt', 'categories', 'summary', 'articleDetail', 'attentionAnalysis'] as const;

export function buildNarrationPack(date: string, articlesDir: string): { date: string; articles: JsonRecord[] } {
  const files = readdirSync(articlesDir).filter((name) => name.endsWith('.json') && name !== 'edition-meta.json').sort();
  const articles: JsonRecord[] = [];
  for (const file of files) {
    const article = readJson(join(articlesDir, file));
    if (typeof article.top5Rank !== 'number') continue;
    const pack: JsonRecord = {};
    for (const field of NARRATION_FIELDS) if (field in article) pack[field] = article[field];
    const anchorPath = join(articlesDir, 'anchors', file);
    pack.anchors = existsSync(anchorPath) ? readJson(anchorPath) : null;
    articles.push(pack);
  }
  articles.sort((a, b) => (a.top5Rank as number) - (b.top5Rank as number));
  return { date, articles };
}

type LedgerEntry = JsonRecord & { articleId?: string; decision?: string; top5Rank?: number | null };

export function defaultBatches(entries: LedgerEntry[]): Record<string, string[]> {
  const included = entries.filter((entry) => entry.decision === 'included' && typeof entry.articleId === 'string');
  const top5 = included.filter((entry) => typeof entry.top5Rank === 'number')
    .sort((a, b) => (a.top5Rank ?? 0) - (b.top5Rank ?? 0)).map((entry) => entry.articleId as string);
  const rest = included.filter((entry) => typeof entry.top5Rank !== 'number').map((entry) => entry.articleId as string);
  const batches: Record<string, string[]> = {};
  if (top5.length > 0) batches.T = top5;
  const names = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  for (let i = 0; i * 5 < rest.length; i += 1) batches[names[i]] = rest.slice(i * 5, i * 5 + 5);
  return batches;
}

export function schemaPackMarkdown(example: { date: string; article: JsonRecord } | null): string {
  const lines: string[] = [
    '# スキーマパック（B2 執筆バッチ用）',
    '',
    '記事 JSON とアンカーのフィールド骨格である。これが正本であり、`src/lib/schema.ts` や',
    '`generated/candidates/<date>.final.json` 全体を探索・全読みする必要はない。',
    '対象記事の台帳行は同梱の `batch-<名>.candidates.json` だけを開くこと。',
    '保存前に記事単位で comment の文字数を数え、Top 5 は300文字以上、非 Top 5 は150文字以上を確認する。',
    '概要の合計240文字以上も確認し、未達なら一次資料の素材へ戻る。',
    'schema-pack の実例と必須・条件付きフィールドのキー構成を突き合わせ、',
    '`relatedArticleIds` と `followUp.previousArticleId` の各参照先IDが実際の記事に存在することを確認する。',
    '',
    '## アンカー（generated/articles/<date>/anchors/<article-id>.json）',
    '',
    '- `sourceUrl`: 一次資料の URL',
    '- `facts`: 出来事の具体文を2件以上（出典見出しの転記ではない）',
    '- `mechanism`: 仕組みそのものを自分の文で（20文字以上）',
    '- `impact`: 影響を受ける主体と条件を自分の文で（20文字以上）',
    '- `unknowns`: 未確定の事項そのものを自分の文で（20文字以上）',
    '',
    '## 記事 JSON の必須・主要フィールド',
    '',
    '- `id`（`<date>-<slug>`）、`title`（独自見出し、180文字以内）、`sourceUrl`、`sourceName`',
    '- `publishedAt`: 一次資料の表示時刻そのまま。仮置きの 00:00:00 は使わない（日付のみ表示の',
    '  一次資料で、台帳に `publishedAtPrecision: "date"` がある場合だけその日の 00:00:00 を使う）',
    '- `collectedAt`、`editionDate`、`categories`（次のいずれか1つ以上: 国内・国際／テクノロジー／',
    '  科学・医療／生活・文化／エンタメ／ネット文化・ミーム／VCF・VMware・競合／セキュリティ／その他）',
    '- `frame`: 台帳の frame をそのまま（general / work）',
    '- `channels`: hatena / hacker-news / togetter / reddit / 4chan / social-other / other から1つ以上',
    '- `top5Rank`: Top 5 は 1〜5、それ以外は null',
    '- `summary`: 3段落（合計240文字以上）。第3段落は適用範囲の具体事実を書く',
    '- `comment`: Top 5 は300文字以上、非 Top 5 は150文字以上、1000文字以下。末尾は具体的な結論にする',
    '- 未確定事項は原則1回にまとめ、詳細・英語版・台本で留保を重ねない。nextChecks は主体・期限・判断更新の条件を具体化する',
    '- `articleDetail`: { conclusion, facts[], background[], explanation[], implications[], caveats[], nextChecks[] }',
    '- `attentionAnalysis`: { whyNotable, currentReaction（実測値と確認時刻。なければ null）, assessment, assessmentComment }',
    '- `informationType`: 公式発表／報道／研究／意見／ミーム・ネット文化 のいずれか',
    '- `editorialReview`: { titleIsOriginal: true, quotation: { used: false } または使用時の詳細, mediaAssets: [] }',
    '- `metrics`: 反応の実測値（任意。測っていない値を書かない）',
    '- `lateInclusion` / `followUp` / `relatedArticleIds`: 対象期間より前の記事、既掲載事案の続報の場合だけ付ける',
    '',
    '## 条件付きフィールド（バッチ終了時の機械ゲートで検査される）',
    '',
    '- カテゴリに `VCF・VMware・競合` を含む記事は `vcfReview` が必須で、Top 5 には入れない。',
    '  vcfReview = { products[], versions[], affectedUsers, operationalImpact, knownConstraints[],',
    '  officialSources[], fieldSources[], evidenceClassification: { officialFacts[], fieldReports[], inference[] }, nextChecks[] }',
    '- 情報種別 `ミーム・ネット文化` またはカテゴリ `ネット文化・ミーム` の記事は `mediaTrend` が必須。',
    '  mediaTrend = { formats[], origin: { status, platform, creatorName, accountHandle, originalUrl, postedAt, explanation },',
    '  sourceMaterialAnalysis, sourceMaterials[], musicAnalysis, music[], spread[], reactionSummary, neutralAssessment, rightsAndSafety }',
    '- Top 5 の記事は `englishVersion` { title, summary[], comment } が必須。非 Top 5 には付けない。',
    '- `narration` は B2 では作らない（台本は B3 の担当）。',
    '',
  ];
  if (example) {
    lines.push(
      `## 完成済み記事の実例（${example.date} 版）`,
      '',
      '```json',
      JSON.stringify(example.article, null, 2),
      '```',
      '',
    );
  } else {
    lines.push('## 完成済み記事の実例', '', '（過去版の記事が見つからないため実例なし）', '');
  }
  return lines.join('\n');
}

export function findExampleArticle(articlesRoot: string, beforeDate: string): { date: string; article: JsonRecord } | null {
  if (!existsSync(articlesRoot)) return null;
  const dates = readdirSync(articlesRoot).filter((name) => /^\d{4}-\d{2}-\d{2}$/.test(name) && name < beforeDate).sort().reverse();
  let fallback: { date: string; article: JsonRecord; size: number } | null = null;
  for (const date of dates.slice(0, 7)) {
    const dir = join(articlesRoot, date);
    const files = readdirSync(dir).filter((name) => name.endsWith('.json') && name !== 'edition-meta.json');
    for (const file of files) {
      const path = join(dir, file);
      const article = readJson(path);
      if (!article.englishVersion) continue;
      const size = statSync(path).size;
      if (article.vcfReview) return { date, article };
      if (!fallback || size < fallback.size) fallback = { date, article, size };
    }
    if (fallback) break;
  }
  return fallback ? { date: fallback.date, article: fallback.article } : null;
}

function parseArgs(argv: string[]): { mode: string; date: string; out: string; outDir: string; spec: string; finalPath: string; articlesDir: string } {
  const get = (name: string): string | null => {
    const index = argv.indexOf(name);
    return index >= 0 ? argv[index + 1] ?? null : null;
  };
  const date = get('--date') ?? '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('--date は YYYY-MM-DD 形式で指定してください');
  return {
    mode: argv[0] ?? '',
    date,
    out: get('--out') ?? '',
    outDir: get('--out-dir') ?? '',
    spec: get('--spec') ?? '',
    finalPath: get('--final') ?? '',
    articlesDir: get('--articles-dir') ?? '',
  };
}

function main(): void {
  const options = parseArgs(process.argv.slice(2));
  if (options.mode === 'narration') {
    const articlesDir = options.articlesDir || resolve('generated/articles', options.date);
    const pack = buildNarrationPack(options.date, articlesDir);
    if (pack.articles.length === 0) throw new Error(`Top 5 の記事が見つかりません: ${articlesDir}`);
    const out = options.out || resolve('generated/candidates', `${options.date}.narration-pack.json`);
    writeFileSync(out, `${JSON.stringify(pack, null, 2)}\n`);
    console.log(`narration パック: ${pack.articles.length} 件 → ${out}（${statSync(out).size.toLocaleString('en-US')} バイト）`);
    return;
  }
  if (options.mode === 'batch') {
    const finalPath = options.finalPath || resolve('generated/candidates', `${options.date}.final.json`);
    const ledger = readJson(finalPath) as { candidates?: LedgerEntry[] };
    const entries = ledger.candidates ?? [];
    const batches = options.spec
      ? (readJson(options.spec) as { batches: Record<string, string[]> }).batches
      : defaultBatches(entries);
    const outDir = options.outDir || resolve('generated/candidates', `${options.date}.packs`);
    mkdirSync(outDir, { recursive: true });
    const byId = new Map(entries.map((entry) => [entry.articleId, entry]));
    for (const [name, ids] of Object.entries(batches)) {
      const rows = ids.map((id) => byId.get(id)).filter((entry): entry is LedgerEntry => entry !== undefined);
      const missing = ids.filter((id) => !byId.has(id));
      if (missing.length > 0) throw new Error(`台帳にない articleId がバッチ ${name} にあります: ${missing.join(', ')}`);
      writeFileSync(join(outDir, `batch-${name}.candidates.json`), `${JSON.stringify({ date: options.date, batch: name, candidates: rows }, null, 2)}\n`);
      console.log(`batch ${name}: ${rows.length} 件 → ${join(outDir, `batch-${name}.candidates.json`)}`);
    }
    const example = findExampleArticle(resolve('generated/articles'), options.date);
    writeFileSync(join(outDir, 'schema-pack.md'), schemaPackMarkdown(example));
    console.log(`schema-pack.md → ${join(outDir, 'schema-pack.md')}（実例: ${example ? `${example.date} 版` : 'なし'}）`);
    return;
  }
  throw new Error('使い方: build-stage-packs.ts <narration|batch> --date YYYY-MM-DD [options]');
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) main();
