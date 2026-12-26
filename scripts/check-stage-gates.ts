// 機械ゲート前倒し（トークン対策・提案1、2026-12-06 本人決定で実装）
// 欠陥を assemble や公開前チェックまで持ち越さず、発生した工程の直後で機械的に止める。
//
// 使い方:
//   tsx scripts/check-stage-gates.ts eligibility --candidates <file.json> [--candidates <file2.json> ...] [--json]
//     Stage 0 の候補（bundle candidates.json と supplement 群）の publishedAt 確定状況を分類する。
//     未確定（missing / placeholder-suspect / invalid）の候補は included にできない（pool 専用）。
//   tsx scripts/check-stage-gates.ts post-selection --date YYYY-MM-DD [--final <path>] [--json]
//     B1 直後。確定台帳の included 行について、publishedAt の確定、一次資料 URL の存在、
//     Top 5 の plannedCategories 記録と VCF・VMware・競合カテゴリの混入、順位の整合を検査する。
//   tsx scripts/check-stage-gates.ts post-batch --date YYYY-MM-DD [--ids a,b,c] [--articles-dir <path>] [--no-fetch] [--json]
//     B2 バッチ直後。書けた記事について、VCF カテゴリの vcfReview 充足、ミーム記事の mediaTrend、
//     カテゴリと構造化フィールドの対応、publishedAt の仮置き（00:00:00）を検査する。
//     仮置き候補は一次資料ページの表示時刻と機械照合し（verify-published-at を再利用）、
//     mismatch は違反、match は合格、unverifiable は警告とする。--no-fetch では照合せず警告に留める。
// 終了コード: 0 = 違反なし（警告のみは可） / 2 = 違反あり / 1 = エラー

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fetchText, verifyPublishedAt } from './verify-published-at.ts';
import { hasEnoughTop5Categories } from './monitoring-validation.ts';
import { computeProjection, DEFAULT_RESERVE_NARRATION, DEFAULT_RESERVE_REMEDIATION, STAGE_CAPS, WEEKLY_TOTAL_BUDGET } from './check-token-budget.ts';

export type PublishedAtStatus = 'confirmed' | 'date-only' | 'placeholder-suspect' | 'missing' | 'invalid';

const MIDNIGHT = /T00:00:00(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?$/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

// publishedAt の確定状況を分類する。確定とは「一次資料で日時（または日付のみ表示であること）
// を確認済み」を指す。時刻が 00:00:00 の日時は、publishedAtPrecision: 'date' の明示がある
// 場合だけ日付精度の確定とみなし、それ以外は仮置きの疑いとして未確定に分類する。
export function classifyPublishedAt(value: unknown, precision?: unknown): PublishedAtStatus {
  if (value === null || value === undefined || value === '') return 'missing';
  if (typeof value !== 'string') return 'invalid';
  if (DATE_ONLY.test(value)) return 'date-only';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return 'invalid';
  if (MIDNIGHT.test(value)) return precision === 'date' ? 'date-only' : 'placeholder-suspect';
  return 'confirmed';
}

export function isEligible(status: PublishedAtStatus): boolean {
  return status === 'confirmed' || status === 'date-only';
}

type CandidateLike = {
  title?: unknown;
  url?: unknown;
  sourceUrl?: unknown;
  publishedAt?: unknown;
  publishedAtPrecision?: unknown;
  [key: string]: unknown;
};

export function readCandidatesFile(path: string): CandidateLike[] {
  const raw: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (Array.isArray(raw)) return raw as CandidateLike[];
  const record = raw as { candidates?: unknown };
  if (Array.isArray(record.candidates)) return record.candidates as CandidateLike[];
  throw new Error(`候補配列が見つかりません: ${path}`);
}

export type EligibilityRow = { title: string; url: string; status: PublishedAtStatus };

export function checkEligibility(candidates: CandidateLike[]): { rows: EligibilityRow[]; violations: EligibilityRow[] } {
  const rows = candidates.map((candidate) => ({
    title: typeof candidate.title === 'string' ? candidate.title : '(タイトルなし)',
    url: typeof candidate.url === 'string' ? candidate.url : (typeof candidate.sourceUrl === 'string' ? candidate.sourceUrl : ''),
    status: classifyPublishedAt(candidate.publishedAt, candidate.publishedAtPrecision),
  }));
  return { rows, violations: rows.filter((row) => !isEligible(row.status)) };
}

type LedgerEntry = CandidateLike & {
  articleId?: string;
  decision?: string;
  frame?: string;
  top5Rank?: number | null;
  plannedCategories?: unknown;
  media?: string;
};

const VCF_CATEGORY = 'VCF・VMware・競合';

export function checkFinalLedger(ledger: { candidates?: LedgerEntry[]; selectionNotes?: { top5?: unknown } } | LedgerEntry[]): { violations: string[]; warnings: string[] } {
  const entries: LedgerEntry[] = Array.isArray(ledger) ? ledger : ledger.candidates ?? [];
  const notes = Array.isArray(ledger) ? undefined : ledger.selectionNotes;
  const violations: string[] = [];
  const warnings: string[] = [];
  const included = entries.filter((entry) => entry.decision === 'included');
  for (const entry of included) {
    const label = entry.articleId ?? (typeof entry.title === 'string' ? entry.title : '(不明)');
    const status = classifyPublishedAt(entry.publishedAt, entry.publishedAtPrecision);
    if (!isEligible(status)) violations.push(`included の publishedAt が未確定です（${status}）: ${label}`);
    const url = typeof entry.url === 'string' ? entry.url : (typeof entry.sourceUrl === 'string' ? entry.sourceUrl : '');
    if (!url) violations.push(`included に一次資料 URL がありません: ${label}`);
    if (typeof entry.top5Rank === 'number') {
      if (!Array.isArray(entry.plannedCategories) || entry.plannedCategories.length === 0) {
        violations.push(`Top 5 の plannedCategories が未記録です: ${label}`);
      } else if (entry.plannedCategories.includes(VCF_CATEGORY)) {
        violations.push(`Top 5 に ${VCF_CATEGORY} カテゴリの記事が含まれています: ${label}`);
      }
    }
  }
  const top5Categories = included.filter((entry) => typeof entry.top5Rank === 'number')
    .flatMap((entry) => Array.isArray(entry.plannedCategories) ? entry.plannedCategories.filter((category): category is string => typeof category === 'string' && category.length > 0) : []);
  if (!hasEnoughTop5Categories(top5Categories)) violations.push('Top 5は4分野以上が必要です');
  const ranks = included.filter((entry) => typeof entry.top5Rank === 'number').map((entry) => entry.top5Rank).sort();
  if (JSON.stringify(ranks) !== JSON.stringify([1, 2, 3, 4, 5])) {
    violations.push(`Top 5 の順位は 1〜5 を重複なく全て持つ必要があります: ${JSON.stringify(ranks)}`);
  }
  if (Array.isArray(notes?.top5)) {
    const rankedIds = included.filter((entry) => typeof entry.top5Rank === 'number')
      .sort((a, b) => (a.top5Rank ?? 0) - (b.top5Rank ?? 0)).map((entry) => entry.articleId);
    if (JSON.stringify(notes.top5) !== JSON.stringify(rankedIds)) {
      violations.push(`selectionNotes.top5 と top5Rank の対応が一致しません: notes=${JSON.stringify(notes.top5)} ranks=${JSON.stringify(rankedIds)}`);
    }
  }
  // Selection is budgeted at its stage cap; this is a planning estimate, not actual usage.
  const estimate = computeProjection({
    total: STAGE_CAPS.selection,
    stages: { selection: 0, writing: 0, narration: 0, remediation: 0, other: 0 },
    remainingArticles: included.length, writtenArticles: 0,
    reserveNarration: DEFAULT_RESERVE_NARRATION, reserveRemediation: DEFAULT_RESERVE_REMEDIATION,
  });
  if (estimate.projection >= WEEKLY_TOTAL_BUDGET) {
    warnings.push(`選定時の予算概算が総量予算に到達します（${included.length}件、概算 ${estimate.projection} / 予算 ${WEEKLY_TOTAL_BUDGET}、選定工程は上限を予約）`);
  }
  const mediaCounts = new Map<string, number>();
  for (const entry of included) {
    if (typeof entry.media === 'string' && entry.media) mediaCounts.set(entry.media, (mediaCounts.get(entry.media) ?? 0) + 1);
  }
  for (const [media, count] of mediaCounts) {
    if (count > 4) warnings.push(`同一媒体が ${count} 件あります（原則4件以下）: ${media}`);
  }
  return { violations, warnings };
}

export const VCF_REVIEW_KEYS = [
  'products', 'versions', 'affectedUsers', 'operationalImpact', 'knownConstraints',
  'officialSources', 'fieldSources', 'evidenceClassification', 'nextChecks',
] as const;

// スキーマ（src/lib/schema.ts の vcfReviewSchema）で必須の項目。fieldSources は
// 既定値 [] を持つ任意項目のため、存在すれば配列であることだけを確認する。
export const VCF_REVIEW_REQUIRED_KEYS = [
  'products', 'versions', 'affectedUsers', 'operationalImpact', 'knownConstraints',
  'officialSources', 'evidenceClassification', 'nextChecks',
] as const;

type ArticleLike = {
  id?: string;
  categories?: unknown;
  informationType?: unknown;
  top5Rank?: number | null;
  publishedAt?: string;
  publishedAtPrecision?: unknown;
  sourceUrl?: string;
  vcfReview?: Record<string, unknown> | null;
  mediaTrend?: Record<string, unknown> | null;
  [key: string]: unknown;
};

function isNonEmpty(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'string') return value.length > 0;
  return value !== null && value !== undefined && typeof value === 'object';
}

// 記事ファイルのフィールド充足を検査する（ネットワーク照合は含まない純粋関数）。
export function checkArticle(article: ArticleLike): { violations: string[]; warnings: string[]; placeholderSuspect: boolean } {
  const violations: string[] = [];
  const warnings: string[] = [];
  const label = article.id ?? '(IDなし)';
  const categories = Array.isArray(article.categories) ? article.categories.filter((c): c is string => typeof c === 'string') : [];
  const isVcf = categories.includes(VCF_CATEGORY);
  const isMeme = article.informationType === 'ミーム・ネット文化' || categories.includes('ネット文化・ミーム');
  if (isVcf && typeof article.top5Rank === 'number') {
    violations.push(`VCF専門枠は一般 Top 5 へ含めません: ${label}（top5Rank=${article.top5Rank}）`);
  }
  if (isVcf) {
    if (!article.vcfReview) {
      violations.push(`VCF専門記事に vcfReview がありません: ${label}`);
    } else {
      const missing = VCF_REVIEW_REQUIRED_KEYS.filter((key) => !isNonEmpty(article.vcfReview?.[key]));
      if (missing.length > 0) violations.push(`vcfReview の項目が不足しています（${missing.join(', ')}）: ${label}`);
      if ('fieldSources' in article.vcfReview && !Array.isArray(article.vcfReview.fieldSources)) {
        violations.push(`vcfReview.fieldSources は配列でなければなりません: ${label}`);
      }
    }
  } else if (article.vcfReview) {
    violations.push(`vcfReview を使う記事は ${VCF_CATEGORY} カテゴリにしてください: ${label}`);
  }
  if (isMeme) {
    if (!article.mediaTrend) violations.push(`ミーム・ネット文化の記事に mediaTrend がありません: ${label}`);
  } else if (article.mediaTrend) {
    violations.push(`mediaTrend を使う記事は情報種別またはカテゴリをネット文化・ミームにしてください: ${label}`);
  }
  const status = classifyPublishedAt(article.publishedAt, article.publishedAtPrecision);
  let placeholderSuspect = false;
  if (status === 'placeholder-suspect' || status === 'date-only') placeholderSuspect = true;
  else if (status === 'missing' || status === 'invalid') violations.push(`publishedAt が未確定です（${status}）: ${label}`);
  return { violations, warnings, placeholderSuspect };
}

function parseArgs(argv: string[]): { mode: string; date: string; files: string[]; finalPath: string; articlesDir: string; ids: string[] | null; fetch: boolean; json: boolean } {
  const get = (name: string): string | null => {
    const index = argv.indexOf(name);
    return index >= 0 ? argv[index + 1] ?? null : null;
  };
  const files: string[] = [];
  argv.forEach((arg, index) => { if (arg === '--candidates') files.push(argv[index + 1]); });
  const date = get('--date') ?? '';
  return {
    mode: argv[0] ?? '',
    date,
    files,
    finalPath: get('--final') ?? '',
    articlesDir: get('--articles-dir') ?? '',
    ids: get('--ids') ? (get('--ids') as string).split(',').map((s) => s.trim()).filter(Boolean) : null,
    fetch: !argv.includes('--no-fetch'),
    json: argv.includes('--json'),
  };
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options.mode === 'eligibility') {
    if (options.files.length === 0) throw new Error('--candidates <file.json> を1つ以上指定してください');
    const all: CandidateLike[] = [];
    for (const file of options.files) all.push(...readCandidatesFile(file));
    const { rows, violations } = checkEligibility(all);
    if (options.json) console.log(JSON.stringify({ mode: 'eligibility', total: rows.length, rows, violations }, null, 2));
    else {
      console.log(`候補 ${rows.length} 件: 確定 ${rows.length - violations.length} 件 / 未確定 ${violations.length} 件`);
      for (const row of violations) console.log(`  未確定（${row.status}）: ${row.title} ${row.url}`);
    }
    process.exit(violations.length > 0 ? 2 : 0);
  }
  if (options.mode === 'post-selection') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(options.date)) throw new Error('--date は YYYY-MM-DD 形式で指定してください');
    const finalPath = options.finalPath || resolve('generated/candidates', `${options.date}.final.json`);
    const ledger = JSON.parse(readFileSync(finalPath, 'utf8')) as { candidates?: LedgerEntry[]; selectionNotes?: { top5?: unknown } };
    const { violations, warnings } = checkFinalLedger(ledger);
    if (options.json) console.log(JSON.stringify({ mode: 'post-selection', date: options.date, violations, warnings }, null, 2));
    else {
      console.log(`post-selection ゲート（${options.date}）: 違反 ${violations.length} 件 / 警告 ${warnings.length} 件`);
      for (const v of violations) console.log(`  違反: ${v}`);
      for (const w of warnings) console.log(`  警告: ${w}`);
    }
    process.exit(violations.length > 0 ? 2 : 0);
  }
  if (options.mode === 'post-batch') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(options.date)) throw new Error('--date は YYYY-MM-DD 形式で指定してください');
    const dir = options.articlesDir || resolve('generated/articles', options.date);
    if (!existsSync(dir)) throw new Error(`記事ディレクトリがありません: ${dir}`);
    const files = readdirSync(dir).filter((name) => name.endsWith('.json') && name !== 'edition-meta.json').sort();
    const violations: string[] = [];
    const warnings: string[] = [];
    const suspects: ArticleLike[] = [];
    const publishedAtResults: Array<{ id: string; publishedAt: string; extractedAt: string | null; verdict: string; note?: string }> = [];
    let checked = 0;
    for (const file of files) {
      const article = JSON.parse(readFileSync(join(dir, file), 'utf8')) as ArticleLike;
      if (options.ids && (!article.id || !options.ids.includes(article.id))) continue;
      checked += 1;
      const result = checkArticle(article);
      violations.push(...result.violations);
      warnings.push(...result.warnings);
      if (result.placeholderSuspect) suspects.push(article);
    }
    for (const article of suspects) {
      const label = article.id ?? '(IDなし)';
      if (!options.fetch) {
        warnings.push(`publishedAt が 00:00:00 の仮置きの疑いです（--no-fetch のため照合せず）: ${label}`);
        continue;
      }
      const [result] = await verifyPublishedAt(
        [{ id: article.id ?? label, sourceUrl: article.sourceUrl ?? '', publishedAt: article.publishedAt ?? '' }],
        fetchText,
      );
      publishedAtResults.push(result);
      if (result.verdict === 'mismatch') violations.push(`publishedAt が一次資料の表示時刻と一致しません（記事: ${article.publishedAt} / 抽出: ${result.extractedAt}）: ${label}`);
      else if (result.verdict === 'unverifiable') warnings.push(`publishedAt が 00:00:00 の仮置きの疑いで、一次資料から照合できませんでした: ${label}`);
    }
    if (options.json) console.log(JSON.stringify({ mode: 'post-batch', date: options.date, checked, violations, warnings, publishedAtResults }, null, 2));
    else {
      console.log(`post-batch ゲート（${options.date}、${checked} 件）: 違反 ${violations.length} 件 / 警告 ${warnings.length} 件`);
      for (const v of violations) console.log(`  違反: ${v}`);
      for (const w of warnings) console.log(`  警告: ${w}`);
      for (const result of publishedAtResults) console.log(`  日時照合: ${result.id} ${result.verdict}（抽出: ${result.extractedAt ?? "なし"}）`);
    }
    process.exit(violations.length > 0 ? 2 : 0);
  }
  throw new Error('使い方: check-stage-gates.ts <eligibility|post-selection|post-batch> [options]');
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
}
