import { describe, expect, it } from 'vitest';
import { checkArticle, checkEligibility, checkFinalLedger, classifyPublishedAt } from '../scripts/check-stage-gates';

describe('classifyPublishedAt', () => {
  it('日時が確定した値を confirmed とする', () => {
    expect(classifyPublishedAt('2026-12-03T17:50:29Z')).toBe('confirmed');
    expect(classifyPublishedAt('2026-12-03T20:55:02+09:00')).toBe('confirmed');
  });

  it('日付のみの値は date-only とする', () => {
    expect(classifyPublishedAt('2026-12-02')).toBe('date-only');
  });

  it('00:00:00 の日時は精度の明示がなければ placeholder-suspect とする', () => {
    expect(classifyPublishedAt('2026-12-03T00:00:00.000Z')).toBe('placeholder-suspect');
    expect(classifyPublishedAt('2026-12-03T00:00:00+09:00')).toBe('placeholder-suspect');
    expect(classifyPublishedAt('2026-12-03T00:00:00.000Z', 'date')).toBe('date-only');
  });

  it('欠落と解釈不能を区別する', () => {
    expect(classifyPublishedAt(null)).toBe('missing');
    expect(classifyPublishedAt(undefined)).toBe('missing');
    expect(classifyPublishedAt('not-a-date')).toBe('invalid');
  });
});

describe('checkEligibility', () => {
  it('未確定の候補だけを違反として返す', () => {
    const { rows, violations } = checkEligibility([
      { title: '確定済み', url: 'https://example.com/a', publishedAt: '2026-12-03T10:00:00Z' },
      { title: '未確定', url: 'https://example.com/b', publishedAt: null },
      { title: '日付のみ', url: 'https://example.com/c', publishedAt: '2026-12-02' },
    ]);
    expect(rows).toHaveLength(3);
    expect(violations.map((row) => row.title)).toEqual(['未確定']);
  });
});

describe('checkFinalLedger', () => {
  const base = (overrides: Record<string, unknown>) => ({
    articleId: '2026-12-04-sample',
    decision: 'included',
    frame: 'general',
    url: 'https://example.com/article',
    publishedAt: '2026-12-03T10:00:00Z',
    top5Rank: null,
    ...overrides,
  });

  it('publishedAt 未確定の included を違反とする', () => {
    const { violations } = checkFinalLedger({
      candidates: [base({ publishedAt: null }), ...[1, 2, 3, 4, 5].map((rank) => base({ articleId: `2026-12-04-top${rank}`, top5Rank: rank, plannedCategories: ['その他'] }))],
      selectionNotes: { top5: [1, 2, 3, 4, 5].map((rank) => `2026-12-04-top${rank}`) },
    });
    expect(violations.some((v) => v.includes('publishedAt が未確定'))).toBe(true);
  });

  it('Top 5 に VCF・VMware・競合カテゴリがあれば違反とする', () => {
    const candidates = [1, 2, 3, 4, 5].map((rank) => base({
      articleId: `2026-12-04-top${rank}`,
      top5Rank: rank,
      plannedCategories: rank === 5 ? ['VCF・VMware・競合'] : ['その他'],
    }));
    const { violations } = checkFinalLedger({ candidates, selectionNotes: { top5: candidates.map((c) => c.articleId) } });
    expect(violations).toContainEqual(expect.stringContaining('Top 5 に VCF・VMware・競合 カテゴリ'));
  });

  it('Top 5 の採用記事のカテゴリを重複なく数え、4分野未満を拒否する', () => {
    const candidates = [1, 2, 3, 4, 5].map((rank) => base({
      top5Rank: rank, plannedCategories: [['政治', '経済'], ['経済'], ['科学'], ['政治'], ['科学']][rank - 1],
    }));
    expect(checkFinalLedger({ candidates }).violations).toContain('Top 5は4分野以上が必要です');
    (candidates[4] as unknown as { plannedCategories: string[] }).plannedCategories.push('文化');
    expect(checkFinalLedger({ candidates }).violations).not.toContain('Top 5は4分野以上が必要です');
  });

  it('Top 5 の plannedCategories 未記録を違反とする', () => {
    const candidates = [1, 2, 3, 4, 5].map((rank) => base({ articleId: `2026-12-04-top${rank}`, top5Rank: rank }));
    const { violations } = checkFinalLedger({ candidates });
    expect(violations.filter((v) => v.includes('plannedCategories が未記録'))).toHaveLength(5);
  });

  it('採用件数と工程予約の予算概算が上限に達すると警告する', () => {
    const candidates = Array.from({ length: 37 }, (_, i) => base({ articleId: `article-${i}` }));
    expect(checkFinalLedger({ candidates }).warnings.some((w) => w.includes('予算概算'))).toBe(false);
    candidates.push(base({ articleId: 'article-37' }));
    expect(checkFinalLedger({ candidates }).warnings.some((w) => w.includes('予算概算'))).toBe(true);
    candidates.push(base({ decision: 'deferred' }));
    expect(checkFinalLedger({ candidates: candidates.slice(0, 37).concat(candidates.at(-1)!) }).warnings.some((w) => w.includes('予算概算'))).toBe(false);
  });

  it('順位の重複・欠落を違反とする', () => {
    const candidates = [1, 2, 3, 5, 5].map((rank, index) => base({
      articleId: `2026-12-04-top${index}`,
      top5Rank: rank,
      plannedCategories: ['その他'],
    }));
    const { violations } = checkFinalLedger({ candidates });
    expect(violations.some((v) => v.includes('順位は 1〜5'))).toBe(true);
  });
});

describe('checkArticle', () => {
  const vcfReview = {
    products: ['VMware Cloud Foundation'],
    versions: ['9.1.2'],
    affectedUsers: 'VCF 9.1.2 を運用する管理者全員が対象で、アップグレード計画に影響する。',
    operationalImpact: '管理パックの自動生成により運用手順が変わるため、検証環境での事前確認が必要になる。',
    knownConstraints: ['対象は VCF 9.1.2 のみで、それ以前の版では利用できない。'],
    officialSources: ['https://blogs.vmware.com/example'],
    fieldSources: [],
    evidenceClassification: { officialFacts: ['公式ブログで提供開始が発表された。'], fieldReports: [], inference: [] },
    nextChecks: ['実機検証の報告が公開されるかを確認する。'],
  };

  it('VCF カテゴリで vcfReview がなければ違反とする', () => {
    const result = checkArticle({ id: '2026-12-04-vcf', categories: ['VCF・VMware・競合'], top5Rank: null, publishedAt: '2026-12-03T10:00:00Z' });
    expect(result.violations.some((v) => v.includes('vcfReview がありません'))).toBe(true);
  });

  it('VCF カテゴリの Top 5 入りを違反とする', () => {
    const result = checkArticle({ id: '2026-12-04-vcf', categories: ['VCF・VMware・競合'], top5Rank: 5, publishedAt: '2026-12-03T10:00:00Z', vcfReview });
    expect(result.violations.some((v) => v.includes('一般 Top 5 へ含めません'))).toBe(true);
  });

  it('vcfReview が充足していれば通過する（fieldSources の空配列は可）', () => {
    const result = checkArticle({ id: '2026-12-04-vcf', categories: ['VCF・VMware・競合'], top5Rank: null, publishedAt: '2026-12-03T10:00:00Z', vcfReview });
    expect(result.violations).toEqual([]);
  });

  it('ミーム記事で mediaTrend がなければ違反とする', () => {
    const result = checkArticle({ id: '2026-12-04-meme', categories: ['ネット文化・ミーム'], informationType: 'ミーム・ネット文化', top5Rank: null, publishedAt: '2026-12-03T10:00:00Z' });
    expect(result.violations.some((v) => v.includes('mediaTrend がありません'))).toBe(true);
  });

  it('00:00:00 の publishedAt は照合対象として返す', () => {
    const result = checkArticle({ id: '2026-12-04-x', categories: ['その他'], top5Rank: null, publishedAt: '2026-12-03T00:00:00.000Z' });
    expect(result.placeholderSuspect).toBe(true);
    expect(result.violations).toEqual([]);
  });
  it('日付精度の明示があっても一次資料との照合対象とする', () => {
    const result = checkArticle({ id: 'date-only', publishedAt: '2026-12-03T00:00:00+09:00', publishedAtPrecision: 'date' });
    expect(result.placeholderSuspect).toBe(true);
  });

});
