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
