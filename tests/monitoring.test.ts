import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { editionSchema, type Edition } from '../src/lib/schema';
import {
  frameEnforcementStartDate,
  monitoringRegistrySchema,
  summarizeFrames,
  validateMonitoringCoverage,
  type MonitoringRegistry,
} from '../scripts/monitoring-validation';

const registry = monitoringRegistrySchema.parse(JSON.parse(
  readFileSync(resolve('config/monitoring-sources.json'), 'utf8'),
));

function futureEdition(date = registry.enforcementStartDate): Edition {
  const raw = JSON.parse(readFileSync(resolve('data/daily/2026-10-29.json'), 'utf8'));
  raw.date = date;
  raw.generatedAt = `${date}T08:00:00+09:00`;
  for (const [index, article] of raw.articles.entries()) {
    article.id = `${date}-${String(index + 1).padStart(2, '0')}`;
    article.editionDate = date;
    article.relatedArticleIds = [];
    delete article.followUp;
    if (date >= '2026-11-01') {
      article.summary[2] += ` 検証用記事${index + 1}では、主体、対象、変更内容、数量、比較対象、適用範囲を一次資料に基づいて記録し、概要だけで中心事象を説明できる状態にする。`;
      article.comment += ` 検証用記事${index + 1}の独自解説では、通常の仕組み、今回変わった処理、利用者へ届く影響、従来方式との差、数値の意味、結論が変わる境界を一続きの因果として説明する。記事固有の入力と結果を示し、概要、注目理由、詳細欄に置いた文は再利用しない。監視予定や編集手順ではなく、読者が実装または判断へ使える具体的な理解を追加する。`;
    }
  }
  const top5Categories = ['国内・国際', '生活・文化', 'エンタメ', '科学・医療', 'その他'];
  for (const article of raw.articles.filter((item: { top5Rank: number | null }) => item.top5Rank !== null)) {
    article.categories = [top5Categories[article.top5Rank - 1]];
  }
  raw.monitoringReview = {
    policyVersion: registry.version,
    checkedAt: `${date}T07:30:00+09:00`,
    entries: registry.sources.filter((source) => source.requiredDaily).map((source, index) => ({
      sourceId: source.id,
      status: 'checked',
      checkedAt: `${date}T07:00:${String(index).padStart(2, '0')}+09:00`,
      note: `${source.label}を確認し、当日版の候補と重要な更新の有無を記録した。`,
      evidenceUrls: [source.urls[0]],
    })),
    findings: [],
  };
  return editionSchema.parse(raw);
}

function frameEdition(date: string): Edition {
  const edition = editionSchema.parse(JSON.parse(readFileSync(resolve('data/daily/2026-11-27.json'), 'utf8')));
  edition.date = date;
  return edition;
}

function registryWithStart(enforcementStartDate: string): MonitoringRegistry {
  return { ...registry, enforcementStartDate };
}

describe('監視証跡の検証', () => {
  it('reviews入力を停止ゲートにせず、意味監査はStage Cが担い内蔵レビューは置かない', () => {
    const prompt = [
      'automation/daily-news-digest.prompt.md',
      'automation/rules/selection.md',
      'automation/rules/writing.md',
      'automation/rules/narration.md',
      'automation/rules/review-publish.md',
    ].map((file) => readFileSync(resolve(file), 'utf8')).join('\n');
    expect(prompt).toContain('reviews/README.md');
    expect(prompt).toContain('レビューの入力はVM生成の`reviews/`だけ');
    expect(prompt).not.toContain('is:issue is:open in:title "[Museレビュー]"');
    expect(prompt).toContain('指摘を鵜呑みにせず');
    expect(prompt).toContain('レビューの文章、数値、評価をニュースの事実や記事材料として転記してはいけません');
    expect(prompt).toContain('外部レビューを取得できないことだけを理由に生成を停止しない');
    // トークン再設計（2026-11-29試験版）：内蔵の記事単位監査・版全体レビューは廃止し、意味監査はStage Cへ一本化
    expect(prompt).toContain('記事単位の独立監査と版全体の独立編集レビューは行わない');
    expect(prompt).toContain('意味面の監査は公開前チェック（Stage C）が担い');
    expect(prompt).toContain('主担当がこれらのためにサブエージェントを起動することはしない');
    expect(prompt).not.toContain('gpt-6-sol');
    expect(prompt).not.toContain('fork_turns');
    expect(prompt).toContain('evidence bundle');
    expect(prompt).toContain('npm run media:script -- --date YYYY-MM-DD --audit-only');
    expect(prompt.indexOf('npm run media:script -- --date YYYY-MM-DD --audit-only')).toBeLessThan(prompt.indexOf('機械検査と差分確認を終えたら'));
    expect(prompt.indexOf('機械検査と差分確認を終えたら')).toBeLessThan(prompt.indexOf('npm run media:voicevox -- --date YYYY-MM-DD'));
    expect(prompt.indexOf('npm run media:voicevox -- --date YYYY-MM-DD')).toBeLessThan(prompt.indexOf('commit、push、CI、Pages公開'));
    expect(prompt).toContain('VOICEVOXが停止中ならローカルアプリを一度起動');
    expect(prompt).toContain('model: "gpt-5.6-terra"');
    expect(prompt).toContain('reasoning_effort: "medium"');
    expect(prompt).toContain('候補台帳を先に完成させる');
    expect(prompt).toContain('廃止済みのGitHub Issue確認やMac生成は行わない');
  });

  it('施行日前の既存版には監視証跡を要求しない', () => {
    const edition = editionSchema.parse(JSON.parse(
      readFileSync(resolve('data/daily/2026-10-29.json'), 'utf8'),
    ));
    expect(validateMonitoringCoverage(edition, registry)).toEqual([]);
  });

  it('必須監視元をすべて記録した版を受理する', () => {
    expect(validateMonitoringCoverage(futureEdition(), registry)).toEqual([]);
  });

  it('重要候補の発見漏れを減らす専用フィードを次回版から要求する', () => {
    const requiredIds = registry.sources
      .filter((source) => source.requiredDaily && source.requiredFrom === '2026-11-06')
      .map((source) => source.id);
    expect(requiredIds).toEqual(expect.arrayContaining([
      'ai-industry-operations',
      'vuln-machine-readable-feeds',
      'vuln-public-research-feeds',
      'vuln-project-vendor-advisories',
    ]));

    const nextEdition = futureEdition();
    nextEdition.date = '2026-11-06';
    nextEdition.monitoringReview!.entries = nextEdition.monitoringReview!.entries
      .filter((entry) => entry.sourceId !== 'vuln-machine-readable-feeds');
    expect(validateMonitoringCoverage(nextEdition, registry).some((error) =>
      error.includes('vuln-machine-readable-feeds'))).toBe(true);
  });

  it('必須監視元の欠落を検出する', () => {
    const edition = futureEdition();
    edition.monitoringReview!.entries.pop();
    expect(validateMonitoringCoverage(edition, registry).some((error) => error.includes('記録がありません'))).toBe(true);
  });

  it('アクセス不能理由の不足を検出する', () => {
    const edition = futureEdition();
    edition.monitoringReview!.entries[0].status = 'restricted';
    edition.monitoringReview!.entries[0].note = '取得不能';
    expect(validateMonitoringCoverage(edition, registry).some((error) => error.includes('確認不能理由'))).toBe(true);
  });

  it('確認不能の必須監視元にはsourceId付きfindingを要求する', () => {
    const restricted = futureEdition();
    restricted.date = '2026-11-10';
    const entry = restricted.monitoringReview!.entries[0];
    entry.status = 'restricted';
    entry.note = 'HTTP 403で応答は受信したが、認証要求により当日の内容を確認できなかったため取得制限として記録する。';
    expect(validateMonitoringCoverage(restricted, registry).some((error) => error.includes(entry.sourceId) && error.includes('finding'))).toBe(true);

    restricted.monitoringReview!.findings.push({
      title: '取得制限により監視元の当日内容を未確認', area: 'general', sourceId: entry.sourceId,
      url: entry.evidenceUrls[0], severity: 'informational', disposition: 'not-relevant', articleId: null,
      reason: 'HTTP 403の取得制限で内容を確認できなかったため、別経路での確認または後続確認が必要な未確認事項として記録する。',
    });
    expect(validateMonitoringCoverage(restricted, registry)).toEqual([]);

    const checked = futureEdition();
    checked.date = '2026-11-10';
    expect(validateMonitoringCoverage(checked, registry)).toEqual([]);
  });

  it('監視注記と確認時刻の一括コピーを検出する', () => {
    const repeatedNotes = futureEdition('2026-11-01');
    for (const entry of repeatedNotes.monitoringReview!.entries) {
      entry.note = 'すべての監視元について新着、重大性、重複、一般枠との分離を確認しました。';
    }
    expect(validateMonitoringCoverage(repeatedNotes, registry).some((error) => error.includes('使い回して'))).toBe(true);

    const repeatedTimes = futureEdition('2026-11-01');
    for (const entry of repeatedTimes.monitoringReview!.entries) {
      entry.checkedAt = '2026-11-01T07:00:00+09:00';
    }
    expect(validateMonitoringCoverage(repeatedTimes, registry).some((error) => error.includes('同一確認時刻'))).toBe(true);
  });

  it('同一確認時刻は3件まで許容し4件で拒否する', () => {
    // 2026-10-29版の治具は2026-11-22以降のTop 5英語版必須と、2026-11-04以降の定型骨格検査に合わないため、2026-11-03で検証する（同一時刻検査は2026-11-01以降で有効）。
    const edition = futureEdition('2026-11-03');
    const entries = edition.monitoringReview!.entries;
    for (let i = 0; i < 3; i++) entries[i].checkedAt = entries[0].checkedAt;
    expect(validateMonitoringCoverage(edition, registry).some((error) => error.includes('同一確認時刻'))).toBe(false);
    entries[3].checkedAt = entries[0].checkedAt;
    expect(validateMonitoringCoverage(edition, registry).some((error) => error.includes('4件の監視元が同一確認時刻'))).toBe(true);
  });

  it('25件未満では具体的な不足理由を要求する', () => {
    const edition = futureEdition('2026-11-01');
    edition.articles = edition.articles.filter((article) =>
      article.top5Rank !== null || article.categories.includes('VCF・VMware・競合'));
    delete edition.selectionShortfallReason;
    expect(validateMonitoringCoverage(edition, registry).some((error) => error.includes('selectionShortfallReason'))).toBe(true);
  });

  it('2026-11-12以前の一般ニュースの技術・セキュリティ偏重を検出する', () => {
    const edition = futureEdition();
    edition.date = '2026-11-12';
    for (const article of edition.articles) article.categories = ['テクノロジー'];
    expect(validateMonitoringCoverage(edition, registry).some((error) => error.includes('40％'))).toBe(true);
  });

  it('2026-11-13以降は一般ニュースの技術・セキュリティ比率超過をエラーにしない', () => {
    const edition = futureEdition();
    edition.date = '2026-11-13';
    for (const article of edition.articles) article.categories = ['テクノロジー'];
    expect(validateMonitoringCoverage(edition, registry).some((error) => error.includes('比率'))).toBe(false);
  });

  it('短縮版では技術・セキュリティ4件を7件中まで許し、5件中4件は拒否する', () => {
    const seven = futureEdition();
    seven.articles = seven.articles.slice(0, 7);
    for (const [index, article] of seven.articles.entries()) {
      article.categories = [index < 4 ? 'テクノロジー' : '生活・文化'];
    }
    expect(validateMonitoringCoverage(seven, registry).some((error) => error.includes('比率'))).toBe(false);

    const five = structuredClone(seven);
    five.articles = five.articles.slice(0, 5);
    five.articles[4].categories = ['生活・文化'];
    expect(validateMonitoringCoverage(five, registry).some((error) => error.includes('60％'))).toBe(true);
  });

  it('施行日を過ぎたVCF記事に専用レビューを要求し、Top 5入りを拒否する', () => {
    const raw = futureEdition() as unknown as Record<string, any>;
    const vcf = structuredClone(raw.articles[5]);
    vcf.id = `${registry.enforcementStartDate}-vcf-01`;
    vcf.sourceUrl = 'https://example.com/vcf-advisory';
    vcf.categories = ['VCF・VMware・競合'];
    vcf.top5Rank = null;
    raw.articles.push(vcf);
    expect(() => editionSchema.parse(raw)).toThrow(/vcfReview/);

    vcf.vcfReview = {
      products: ['VMware Cloud Foundation'],
      versions: ['9.1.1'],
      affectedUsers: 'VMware Cloud Foundation 9.1.1を本番環境または検証環境で運用し、該当機能を利用する管理者と利用者。',
      operationalImpact: '更新や回避策の適用前に、影響するコンポーネント、サービス停止の要否、既存構成との互換性、ロールバック手順を公式情報で確認し、変更計画と監視項目へ反映する必要がある。',
      knownConstraints: ['現時点で公開されている公式文書の記載範囲のみを確定情報とし、未検証環境へ一般化しない。'],
      officialSources: ['https://example.com/vcf-advisory'],
      fieldSources: [],
      evidenceClassification: {
        officialFacts: ['公式アドバイザリ本文で対象製品、バージョン、影響範囲として明示されている事実。'],
        fieldReports: [],
        inference: [],
      },
      nextChecks: ['修正版の公開、関連Knowledge Baseの追記、回避策や既知制約の変更を継続して確認する。'],
    };
    expect(() => editionSchema.parse(raw)).not.toThrow();
    vcf.top5Rank = 5;
    expect(() => editionSchema.parse(raw)).toThrow(/Top 5/);
  });

  it('枠別の件数、一般枠の技術・セキュリティ比率、仕事枠Top 5を集計する', () => {
    const edition = frameEdition(frameEnforcementStartDate);
    for (const article of edition.articles) {
      article.frame = 'general';
      article.categories = ['生活・文化'];
    }
    edition.articles[0].categories = ['テクノロジー'];
    edition.articles[1].categories = ['セキュリティ'];
    edition.articles[2].frame = 'work';
    edition.articles[2].top5Rank = 1;

    expect(summarizeFrames(edition)).toMatchObject({
      generalCount: edition.articles.length - 1,
      workCount: 1,
      generalTechSecurityCount: 2,
      generalTechSecurityRatio: 2 / (edition.articles.length - 1),
      top5WorkCount: 1,
      legacy: false,
    });
  });

  it('施行日前はVCFカテゴリから枠を派生する', () => {
    const edition = frameEdition('2026-11-27');
    for (const article of edition.articles) article.categories = ['生活・文化'];
    edition.articles[0].categories = ['VCF・VMware・競合'];
    edition.articles[0].frame = 'general';

    expect(summarizeFrames(edition)).toMatchObject({
      generalCount: edition.articles.length - 1,
      workCount: 1,
      legacy: true,
    });
  });

  it('施行日以降はframeを要求し、VCFカテゴリを仕事枠へ置く', () => {
    const missingFrame = frameEdition(frameEnforcementStartDate);
    expect(validateMonitoringCoverage(missingFrame, registry).some((error) => error.includes('frame がありません'))).toBe(true);

    const vcfInGeneral = frameEdition(frameEnforcementStartDate);
    for (const article of vcfInGeneral.articles) article.frame = 'general';
    vcfInGeneral.articles[0].categories = ['VCF・VMware・競合'];
    expect(validateMonitoringCoverage(vcfInGeneral, registry).some((error) => error.includes('frame を work'))).toBe(true);
  });

  it('仕事枠を含むTop 5は版全体で媒体と分野の多様性を数える', () => {
    const edition = frameEdition(frameEnforcementStartDate);
    const top5 = edition.articles.slice(0, 5);
    const categories = ['テクノロジー', 'セキュリティ', '国内・国際', '生活・文化', '科学・医療'] as const;
    const sources = ['仕事媒体', '仕事媒体', '一般媒体A', '一般媒体B', '一般媒体C'];
    for (const article of edition.articles) {
      article.frame = 'general';
      article.top5Rank = null;
    }
    for (const [index, article] of top5.entries()) {
      article.top5Rank = index + 1;
      article.categories = [categories[index]];
      article.sourceName = sources[index];
    }
    top5[0].frame = 'work';
    top5[1].frame = 'work';

    expect(validateMonitoringCoverage(edition, registry).filter((error) => error.includes('Top 5'))).toEqual([]);
  });

  it('媒体3・分野3にとどまるTop 5を拒否する', () => {
    const edition = frameEdition(frameEnforcementStartDate);
    const top5 = edition.articles.slice(0, 5);
    const categories = ['テクノロジー', 'セキュリティ', '生活・文化', 'テクノロジー', 'セキュリティ'] as const;
    const sources = ['媒体A', '媒体B', '媒体C', '媒体A', '媒体B'];
    for (const article of edition.articles) {
      article.frame = 'general';
      article.top5Rank = null;
    }
    for (const [index, article] of top5.entries()) {
      article.top5Rank = index + 1;
      article.categories = [categories[index]];
      article.sourceName = sources[index];
    }
    top5[0].frame = 'work';
    top5[1].frame = 'work';

    const errors = validateMonitoringCoverage(edition, registry);
    expect(errors).toContain(`${edition.date}: Top 5は4媒体以上が必要です`);
    expect(errors).toContain(`${edition.date}: Top 5は4分野以上が必要です`);
  });

  it('施行日以降の仕事枠VCF記事は6件でも上限を設けず、施行日前は従来どおり検出する', () => {
    const current = frameEdition(frameEnforcementStartDate);
    for (const article of current.articles) article.frame = 'general';
    for (const article of current.articles.filter((article) => article.top5Rank === null).slice(0, 6)) {
      article.categories = ['VCF・VMware・競合'];
      article.frame = 'work';
    }
    expect(validateMonitoringCoverage(current, registry).filter((error) => error.includes('VCF専門枠')).length).toBe(0);

    const legacy = frameEdition('2026-11-27');
    for (const article of legacy.articles.filter((article) => article.top5Rank === null).slice(0, 6)) {
      article.categories = ['VCF・VMware・競合'];
    }
    expect(validateMonitoringCoverage(legacy, registry).some((error) => error.includes('VCF専門枠は5件以下'))).toBe(true);
  });

  it('設定ファイルの監視元ID重複を拒否する', () => {
    const bad = structuredClone(registry);
    bad.sources.push(structuredClone(bad.sources[0]));
    expect(() => monitoringRegistrySchema.parse(bad)).toThrow(/重複/);
  });

  it('施行日設定を切り替えて検証境界を固定できる', () => {
    const edition = futureEdition();
    delete (edition as Partial<Edition>).monitoringReview;
    expect(validateMonitoringCoverage(edition, registryWithStart('2026-10-31'))).toEqual([]);
    expect(validateMonitoringCoverage(edition, registry).some((error) => error.includes('monitoringReview'))).toBe(true);
  });
});
