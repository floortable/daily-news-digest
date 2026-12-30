import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { collectSingleArticleGateErrors } from '../scripts/title-body-guard';
import { collectAnchorContentErrors, collectCrossArticleAnchorErrors } from '../src/lib/anchor-validation';

const healthyArticle = () => JSON.parse(readFileSync('data/daily/2026-11-14.json', 'utf8')).articles[0];

describe('記事単体の内容充足ゲート', () => {
  it('実物の定型メタフレームを止め、一般的な注意表現は止めない', () => {
    const article = healthyArticle();
    article.summary[1] = 'この件に関する掲載内容を、見出しだけで広げずに整理した。'.padEnd(90, '具体的な対象と日付を確認する。');
    article.comment = `${article.comment} 今回の確認という一点から、実際に確認すべき対象と未公表事項を分ける。`;
    article.attentionAnalysis.whyNotable = '利用者が、対応条件を確認するという判断材料にある。';
    const errors = collectSingleArticleGateErrors(article, '2026-11-27');
    expect(errors.join('\n')).toContain('定型フレーム');

    const ordinary = healthyArticle();
    ordinary.comment = `${ordinary.comment} 対象範囲と未確定事項は区別して扱う必要がある。`;
    expect(collectSingleArticleGateErrors(ordinary, '2026-11-27')).toEqual([]);
  });

  it('見出しコピー1件と空の詳細欄を止め、具体的な構造を通す', () => {
    const thin = healthyArticle();
    thin.articleDetail.facts = [thin.title];
    thin.articleDetail.implications = [];
    thin.articleDetail.nextChecks = [];
    const errors = collectSingleArticleGateErrors(thin, '2026-11-27').join('\n');
    expect(errors).toContain('factsは出来事を表す2件以上');
    expect(errors).toContain('出典見出しそのもの');
    expect(errors).toContain('implicationsは影響を1件以上');
    expect(errors).toContain('nextChecksは判断を更新する確認点を1件以上');
    expect(collectSingleArticleGateErrors(healthyArticle(), '2026-11-27')).toEqual([]);
  });

  it('articleSchema の列挙外 assessment と categories をパス付きで止める', () => {
    const invalidAssessment = healthyArticle();
    invalidAssessment.attentionAnalysis.assessment = '注意を要する';
    expect(collectSingleArticleGateErrors(invalidAssessment, '2026-11-27').join('\n'))
      .toContain('attentionAnalysis.assessment');

    const invalidCategory = healthyArticle();
    invalidCategory.categories[0] = 'AI';
    expect(collectSingleArticleGateErrors(invalidCategory, '2026-11-27').join('\n'))
      .toContain('categories[0]');

    expect(collectSingleArticleGateErrors(healthyArticle(), '2026-11-27')).toEqual([]);
  });
});

describe('アンカー内容ゲート', () => {
  it('薄い実物形状を止め、追加キーを持つ具体的な一次資料素材を通す', () => {
    const article = healthyArticle();
    const thin = {
      sourceUrl: article.sourceUrl,
      facts: [article.title],
      mechanism: '公開ページの題名と要約から確認できる範囲に限定する。',
      impact: '対象の利用者に影響し得る。',
      unknowns: '詳細は追加発表待ち。',
    };
    expect(collectAnchorContentErrors(thin, article, '2026-11-27').join('\n')).toContain('手順文の定型句');

    const concrete = {
      sourceUrl: article.sourceUrl,
      sources: [article.sourceUrl],
      facts: [
        'CryptoBilisで2026年8月から9月に購入されたSafe 5が調査対象とされた。',
        'メーカーは確認済みインプラントの取得機能を止める更新を11月11日に公開した。',
      ],
      mechanism: '端末が取得した情報を暗号化し、携帯通信網経由で攻撃者側のサーバーへ送る設計だった。',
      impact: '対象購入者は購入記録を照合し、新しいシードのウォレットへ資金を移す案内の対象になる。',
      unknowns: '他の販売店やモデルに追加の確認例があるか、支援対象の最終範囲は今後の発表で確定する。',
    };
    expect(collectAnchorContentErrors(concrete, article, '2026-11-27')).toEqual([]);
  });
});

describe('単体ゲートの追加検査', () => {
  it('主URLの不一致を拒否し、補助資料の別URLは許容する', () => {
    const article = healthyArticle();
    const anchor = { sourceUrl: article.sourceUrl, sources: ['https://example.com/other'], facts: ['具体的な事実がここにあります。', '別の具体的な事実があります。'], mechanism: '仕組みについて具体的に説明する文章をここに記載します。', impact: '影響について具体的に説明する文章をここに記載します。', unknowns: '未確定事項について具体的に説明する文章をここに記載します。' };
    expect(collectSingleArticleGateErrors(article, '2026-11-27', anchor)).toEqual([]);
    anchor.sourceUrl = 'https://example.com/other';
    expect(collectSingleArticleGateErrors(article, '2026-11-27', anchor).join('\n')).toContain('sourceUrlが記事のsourceUrlと一致しません');
  });
  it('反応の常体を止め、引用中の常体と敬体を許す', () => {
    const article = healthyArticle();
    article.attentionAnalysis.currentReaction = '利用者からは慎重な反応が出ていると報じられている。';
    expect(collectSingleArticleGateErrors(article, '2026-11-27').join('\n')).toContain('currentReaction に敬体でない文末');
    article.attentionAnalysis.currentReaction = '利用者は「慎重に判断する」と述べています。';
    expect(collectSingleArticleGateErrors(article, '2026-11-27')).toEqual([]);
  });
  it('英語欄のひらがな・カタカナ・漢字を各欄で検出する', () => {
    const article = healthyArticle();
    article.englishVersion = { title: 'News あ', summary: ['English カ', 'English 漢'], comment: 'English '.repeat(20) };
    const errors = collectSingleArticleGateErrors(article, '2026-11-27').join('\n');
    expect(errors).toContain('englishVersion.title');
    expect(errors).toContain('englishVersion.summary[0]');
    expect(errors).toContain('englishVersion.summary[1]');
    article.englishVersion = { title: 'English news', summary: ['English text', 'More English'], comment: 'English '.repeat(20) };
    expect(collectSingleArticleGateErrors(article, '2026-11-27')).toEqual([]);
  });
});

it('他記事のアンカー文の混入のみを検出する', () => {
  const sentence = 'メーカーは確認済みインプラントの取得機能を止める更新を公開した。';
  const anchor = { sourceUrl: 'https://example.com', facts: [sentence, '別の事実'], mechanism: '仕組み', impact: '影響', unknowns: '不明' };
  const items = [{ article: { id: 'a', comment: sentence }, anchor }, { article: { id: 'b', comment: '別の文章です。' }, anchor: { ...anchor, facts: ['別の長い事実をここに記載して比較を行います。', '別の事実'] } }];
  expect(collectCrossArticleAnchorErrors(items)).toEqual([]);
  items[1].article.comment = `説明です。${sentence}`;
  expect(collectCrossArticleAnchorErrors(items).join('\n')).toContain('記事 b の comment に他記事 a');
});

describe('留保だけの文の検出（2026-12-29 本人指摘の回帰）', () => {
  const boj = () => JSON.parse(readFileSync('data/daily/2026-12-25.json', 'utf8')).articles
    .find((article: { id: string }) => article.id === '2026-12-25-boj-rate-1-5');

  it('日銀記事の留保列挙を2027-01-01版以降で止める', () => {
    const errors = collectSingleArticleGateErrors(boj(), '2027-01-01').join('\n');
    expect(errors).toContain('概要第3段落が「分からないこと」の列挙だけ');
    expect(errors).toContain('解説を留保や「読むべき」列挙で閉じられません');
    expect(errors).toContain('具体情報を増やさない留保文が記事内に');
    expect(errors).toContain('字数下限300字を留保文で満たせません');
    expect(errors).toContain('caveat-only filler');
    // 公開済みの2026-12-25版には遡及しない
    expect(collectSingleArticleGateErrors(boj(), '2026-12-25').join('\n')).not.toContain('留保');
  });

  it('発表済みの波及を具体値で書けば通る', () => {
    const article = boj();
    article.summary[2] = '三菱UFJ銀行とみずほ銀行は12月18日に短期プライムレートを2.625％から2.875％へ、円普通預金金利を0.50％から0.60％へ引き上げると発表し、いずれも2027年2月1日に改定する。三井住友銀行も12月24日に短期プライムレートの2.875％への引き上げを発表し、実施は2027年2月8日である。';
    article.comment = article.comment.replace(/一方、報道上の約31年ぶり[\s\S]*$/u,
      '反対した浅田委員はこれまでの利上げの累積的な影響の見極めを、佐藤委員は経済・物価の上下双方向の不確実性を理由に据え置きを求めた。植田総裁は引き続き利上げを続ける方向を示しつつ、タイミングとペースに予断はないとした。次回会合は2027年1月21日から22日で、展望レポートも公表される。変動金利の基準は短期プライムレートに連動するため、2月改定の0.25ポイント上昇が住宅ローン基準金利へ届く経路が今回の家計への波及の本体である。');
    article.articleDetail.caveats = ['2027年1月21日から22日の次回会合で追加利上げが決まるかは、展望レポートの物価見通し次第である。'];
    article.narration.script[1] = '三菱UFJ銀行とみずほ銀行は、短期プライムレートを2.875％へ、円普通預金金利を0.60％へ、2027年2月1日に引き上げると発表しました。三井住友銀行の短期プライムレート改定は2月8日です。';
    article.englishVersion.summary[2] = 'MUFG Bank and Mizuho Bank announced on December 18 that they will raise their short-term prime rate from 2.625% to 2.875% and their ordinary yen deposit rate from 0.50% to 0.60% on February 1, 2027. Sumitomo Mitsui Banking Corporation announced a prime-rate rise to 2.875% effective February 8.';
    const errors = collectSingleArticleGateErrors(article, '2027-01-01').join('\n');
    expect(errors).not.toContain('留保');
    expect(errors).not.toContain('caveat-only');
  });
});

describe('留保ゲートの迂回対策', () => {
  it('言い換えと無関係な数字を検出し、具体的な事実と条件付き結論を通す', async () => {
    const { isGenericCaveatSentence } = await import('../src/lib/writing-validation');
    for (const sentence of [
      '今後の動向を注視する必要がある。', '現時点では明らかになっていない。',
      '詳細は今後明らかになる見通し。', '各社の対応が焦点となる。',
      '先行きは不透明だ。', '影響の範囲は見通せない。',
      '2027年の先行きは不透明だ。', '対象は3社で、影響の範囲は見通せない。',
      'The outlook remains uncertain.', 'It is not yet clear.', 'Details have not yet been announced.',
    ]) expect(isGenericCaveatSentence(sentence), sentence).toBe(true);
    for (const sentence of [
      '日銀は金利を0.25ポイント引き上げたが、先行きは不透明だ。',
      '金利が上がる場合は住宅ローンの返済額が増えるため、影響の範囲は見通せない。',
      'The bank announced a 0.25% increase, although the outlook remains uncertain.',
    ]) expect(isGenericCaveatSentence(sentence), sentence).toBe(false);
  });

  it('詳細欄と台本の別欄に分けた留保を数え、1回の留保は許容する', async () => {
    const { collectArticleQualityErrors } = await import('../src/lib/writing-validation');
    const article = healthyArticle();
    article.articleDetail.nextChecks = ['今後の動向を注視する必要がある。'];
    article.articleDetail.implications = ['影響の範囲は見通せない。'];
    expect(collectArticleQualityErrors(article, '2027-01-01').some(e => e.message.includes('留保文が記事内に'))).toBe(true);
    article.articleDetail.implications = ['影響を受ける利用者は契約を変更できる。'];
    article.narration = { analysis: ['先行きは不透明だ。'] };
    expect(collectArticleQualityErrors(article, '2027-01-01').some(e => e.message.includes('留保文が記事内に'))).toBe(true);
    article.narration = undefined;
    expect(collectArticleQualityErrors(article, '2027-01-01').some(e => e.message.includes('留保文が記事内に'))).toBe(false);
  });

  it('概要の任意段落と英語の複数文、解説末尾を検査する', async () => {
    const { collectArticleQualityErrors } = await import('../src/lib/writing-validation');
    const article = healthyArticle();
    article.summary[0] = '先行きは不透明だ。';
    article.englishVersion = { summary: ['It is not yet clear. The outlook remains uncertain.', 'A concrete fact.', 'A further fact.'], comment: 'The bank announced the decision. Details have not yet been announced.' };
    const errors = collectArticleQualityErrors(article, '2027-01-01');
    expect(errors.some(e => e.field === 'summary.0' && e.message.includes('留保だけ'))).toBe(true);
    expect(errors.some(e => e.field === 'englishVersion.summary.0' && e.message.includes('caveat-only'))).toBe(true);
    expect(errors.some(e => e.field === 'englishVersion.comment' && e.message.includes('cannot end'))).toBe(true);
    expect(errors.some(e => e.message.includes('3文あります'))).toBe(true);
  });

  it('版ガードと版スキーマにも版日付に応じて伝播する', async () => {
    const { collectEditionGateErrors } = await import('../scripts/title-body-guard');
    const { editionSchema } = await import('../src/lib/schema');
    const edition = JSON.parse(readFileSync('data/daily/2026-12-25.json', 'utf8'));
    const article = edition.articles.find((item: { id: string }) => item.id === '2026-12-25-boj-rate-1-5');
    expect(collectEditionGateErrors({ date: '2027-01-01', articles: [article] }).join('\n')).toContain('留保文が記事内に');
    expect(collectEditionGateErrors({ date: '2026-12-31', articles: [article] }).join('\n')).not.toContain('留保文が記事内に');
    edition.date = '2027-01-01';
    const result = editionSchema.safeParse(edition);
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues.some(issue => issue.message.includes('留保文が記事内に'))).toBe(true);
  });
});
