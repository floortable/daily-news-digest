import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  applyPronunciations,
  assertDigitLetterPronunciations,
  assertKatakanaNumberPronunciations,
  assertNarrationPronunciations,
  assertLatinCompoundPronunciations,
  assertLatinNumberPronunciations,
  assertLatinPronunciations,
  assertPronunciationContinuity,
  assertSeparatedKatakanaPronunciations,
  findKatakanaNumberTerms,
  findUnpronouncedDigitLetterTerms,
  findUnpronouncedLatinNumberTerms,
  findUnpronouncedLatinCompoundTerms,
  findUnpronouncedLatinTerms,
  findSeparatedKatakanaPronunciationTerms,
} from '../scripts/media/pronunciation';
import { getMediaUrls, isMediaPublished } from '../src/lib/media';
import { readEdition } from '../scripts/media/edition';
import { readVoicevoxConfig } from '../scripts/media/config';
import { buildNarrationPlan } from '../scripts/media/narration';

describe('media publishing', () => {
  it('keeps the December 11 article readings and compounds whole', () => {
    const dictionary = JSON.parse(readFileSync('config/pronunciations.json', 'utf8'));
    const text = 'FTC、FRB、JAL、NIST、NSA、PowerShell、Gemini API、Azure Key Vault';
    expect(applyPronunciations(text, dictionary)).toBe(
      'エフティーシー、エフアールビー、ジャル、ニスト、エヌエスエー、パワーシェル、ジェミナイエイピーアイ、アジュールキーヴォルト',
    );
    expect(findUnpronouncedLatinTerms(text, dictionary)).toEqual([]);
    expect(findUnpronouncedLatinCompoundTerms(text, dictionary)).toEqual([]);
    assertPronunciationContinuity(dictionary);
  });

  it('keeps the December 25 audited names and compounds whole', () => {
    const dictionary = JSON.parse(readFileSync('config/pronunciations.json', 'utf8'));
    const readings = {
      'NEWS NNN': 'ニュースエヌエヌエヌ', NEWS: 'ニュース', NNN: 'エヌエヌエヌ',
      FrontierCode: 'フロンティアコード', Rawhide: 'ローハイド', Starlink: 'スターリンク', NASA: 'ナサ',
      'Sony Pictures Entertainment Inc': 'ソニーピクチャーズエンタテインメントインク',
      'Arad Productions': 'アラドプロダクションズ', 'Apple Silicon': 'アップルシリコン',
      Blackwell: 'ブラックウェル', PowerCMS: 'パワーシーエムエス', SQLite: 'エスキューライト',
      iPhone: 'アイフォーン', iPad: 'アイパッド', iPadOS: 'アイパッドオーエス',
      'Entra ID': 'エントラアイディー', 'Smart Data Platform': 'スマートデータプラットフォーム',
      SDPF: 'エスディーピーエフ', VLA: 'ブイエルエー', LOFAR: 'ローファー',
    };
    for (const [surface, reading] of Object.entries(readings)) {
      expect(applyPronunciations(surface, dictionary)).toBe(reading);
    }
    assertPronunciationContinuity(dictionary);
  });

  it('keeps the remaining December 25 audited names whole', () => {
    const dictionary = JSON.parse(readFileSync('config/pronunciations.json', 'utf8'));
    const readings = {
      Fairwind: 'フェアウィンド', CodeMender: 'コードメンダー',
      'Wiz Red Agent': 'ウィズレッドエージェント',
      'Quantum CatDV': 'クオンタムキャットディーブイ',
      'Quantum CatDV Server': 'クオンタムキャットディーブイサーバー',
      'xterm.js': 'エックスタームジェイエス',
    };
    for (const [surface, reading] of Object.entries(readings)) {
      expect(applyPronunciations(surface, dictionary)).toBe(reading);
      expect(findUnpronouncedLatinTerms(surface, dictionary)).toEqual([]);
      expect(findUnpronouncedLatinCompoundTerms(surface, dictionary)).toEqual([]);
    }
    assertPronunciationContinuity(dictionary);
  });

  it('keeps the December 18 audited names and compounds whole', () => {
    const dictionary = JSON.parse(readFileSync('config/pronunciations.json', 'utf8'));
    const readings = {
      TikTok: 'ティックトック', Togetter: 'トゥギャッター', 'livedoor News': 'ライブドアニュース',
      'Mistral 5': 'ミストラルファイブ', ClinePass: 'クラインパス', 'Cline Credits': 'クラインクレジッツ',
      'SAP NetWeaver': 'エスエイピーネットウィーバー',
      'Fortinet FortiAnalyzer': 'フォーティネットフォーティアナライザー',
      'Fortinet FortiWeb': 'フォーティネットフォーティウェブ', 'Barracuda ESG': 'バラクーダイーエスジー',
      'Claude Enterprise': 'クロードエンタープライズ', Fiori: 'フィオリ',
    };
    for (const [surface, reading] of Object.entries(readings)) {
      expect(applyPronunciations(surface, dictionary)).toBe(reading);
    }
    assertPronunciationContinuity(dictionary);
  });

  it('audits the December 25, December 18, December 11 and December 4 synthesis plans without residual Latin fragments', async () => {
    const dictionary = JSON.parse(readFileSync('config/pronunciations.json', 'utf8'));
    const config = await readVoicevoxConfig();
    for (const date of ['2026-12-25', '2026-12-18', '2026-12-11', '2026-12-04']) {
      const edition = await readEdition(date);
      const plan = buildNarrationPlan(edition, config.cast, config.credit, config.spokenCredit);
      const texts = plan.segments.map((segment) => segment.text);
      expect(() => assertNarrationPronunciations(texts, dictionary)).not.toThrow();
      expect(texts.flatMap((text) => findUnpronouncedLatinTerms(text, dictionary))).toEqual([]);
      expect(texts.map((text) => applyPronunciations(text, dictionary)).join(' ')).not.toMatch(/[A-Za-z]/);
    }
  });
  it('keeps audited product and company readings continuous and whole', () => {
    const dictionary = JSON.parse(readFileSync('config/pronunciations.json', 'utf8'));
    assertPronunciationContinuity(dictionary);
    expect(applyPronunciations('Google Chrome、Docker Hub、GitLab、Cloudflare', dictionary))
      .toBe('グーグルクロウム、ダーカーハブ、ギットラブ、クラウドフレア');
  });

  it('runs every synthesis pronunciation check during narration audit', () => {
    const dictionary = { Alpha: 'アルファ', Beta: 'ベータ', K: 'ケイ', 'Hacker News': 'ハッカーニューズ' };
    for (const [text, error] of [
      ['Unknown', /確認済みの読みがありません/],
      ['Alpha Beta', /連続した読みがありません/],
      ['Alpha 5', /番号付きの英字固有名詞/],
      ['8-K', /数字で始まる英数字/],
      ['アジア4か国', /カタカナで手書き/],
      ['ハッカー・ニューズ', /中黒で分けて/],
    ] as const) {
      expect(() => assertNarrationPronunciations([text], dictionary)).toThrow(error);
    }
  });

  it('applies longer pronunciation keys first', () => {
    expect(applyPronunciations('HTTP2Shell and HTTP', { HTTP: 'エイチティーティーピー', HTTP2Shell: 'シェル' }))
      .toBe('シェル and エイチティーティーピー');
  });

  it('does not apply another dictionary rule inside a generated reading', () => {
    expect(applyPronunciations('AIとA', { AI: 'エーエイ', A: 'ア' }))
      .toBe('エーエイとア');
  });

  it('keeps English names and initialisms connected without artificial pauses', () => {
    const dictionary = {
      'Hacker News': 'ハッカーニューズ',
      AP通信: 'エーピー通信',
      AP: 'エーピー',
      URL: 'ユーアールエル',
    };
    expect(applyPronunciations('Hacker News、AP通信、URL', dictionary))
      .toBe('ハッカーニューズ、エーピー通信、ユーアールエル');
    expect(() => assertPronunciationContinuity({ URL: 'ユー・アール・エル' }))
      .toThrow(/中黒/);
    expect(() => assertPronunciationContinuity({ AP: 'エー、ピー' }))
      .toThrow(/読点/);
    expect(() => assertPronunciationContinuity({ 注意書き: '前半、後半' }))
      .not.toThrow();
  });

  it('keeps English product names and generation numbers connected', () => {
    expect(applyPronunciations('Genie 4を発表した。', {
      'Genie 4': 'ジーニーフォー',
      Genie: 'ジーニー',
    })).toBe('ジーニーフォーを発表した。');
  });

  it('applies Microsoft 365 as one continuous reading', () => {
    expect(applyPronunciations('Microsoft 365で障害が発生した。', {
      'Microsoft 365': 'マイクロソフトスリーシックスファイブ',
      Microsoft: 'マイクロソフト',
    })).toBe('マイクロソフトスリーシックスファイブで障害が発生した。');
  });

  it('applies AWS Emulator as one continuous reading', () => {
    expect(applyPronunciations('AWS Emulatorを公開した。', {
      'AWS Emulator': 'エーダブリューエスエミュレーター',
      AWS: 'エーダブリューエス',
      Emulator: 'エミュレーター',
    })).toBe('エーダブリューエスエミュレーターを公開した。');
  });

  it('uses contextual readings for ambiguous counters', () => {
    expect(applyPronunciations('更新と再起動までを一組として扱います。', { 一組として: 'ひとくみとして' }))
      .toBe('更新と再起動までをひとくみとして扱います。');
  });

  it('uses the correct reading for weed-control compounds', () => {
    expect(applyPronunciations('防草シートと防草砂', {
      防草シート: 'ぼうそうシート',
      防草砂: 'ぼうそうずな',
    })).toBe('ぼうそうシートとぼうそうずな');
  });

  it('detects English product and library names without confirmed readings', () => {
    expect(findUnpronouncedLatinTerms('BrotliとUnknownSDK', { Brotli: 'ブロートリ' }))
      .toEqual(['UnknownSDK']);
    expect(() => assertLatinPronunciations(
      ['Node.jsとMysteryLib'],
      { 'Node.js': 'ノードジェイエス' },
    )).toThrow(/MysteryLib/);
  });

  it('rejects a residual Latin or katakana product name followed by a number', () => {
    expect(findUnpronouncedLatinNumberTerms('Microsoft 365とMysteryTool 7', {
      Microsoft: 'マイクロソフト',
    })).toEqual(['Microsoft 365', 'MysteryTool 7']);
    expect(() => assertLatinNumberPronunciations(['MysteryTool 7'], {}))
      .toThrow(/MysteryTool 7/);
  });

  it('rejects a space-separated Latin compound left as individual readings', () => {
    const individualWords = { AWS: 'エーダブリューエス', Emulator: 'エミュレーター' };
    expect(findUnpronouncedLatinCompoundTerms('AWS Emulatorを公開した。', individualWords))
      .toEqual(['AWS Emulator']);
    expect(() => assertLatinCompoundPronunciations(['AWS Emulatorを公開した。'], individualWords))
      .toThrow(/AWS Emulator/);
  });

  it('does not fragment an unknown term with short dictionary keys', () => {
    expect(findUnpronouncedLatinTerms('JetBrainsを更新した。', { e: 'イー', B: 'ビー' }))
      .toEqual(['JetBrains']);
  });

  it('allows terms covered by a registered compound reading', () => {
    expect(findUnpronouncedLatinTerms('JetBrains YouTrackを更新した。', {
      'JetBrains YouTrack': 'ジェットブレインズユートラック',
    })).toEqual([]);
  });

  it('allows registered Latin compounds, ordinary prose, and Latin-plus-number names', () => {
    const dictionary = {
      'AWS Emulator': 'エーダブリューエスエミュレーター',
      AWS: 'エーダブリューエス',
      Emulator: 'エミュレーター',
      Microsoft: 'マイクロソフト',
    };
    expect(() => assertLatinCompoundPronunciations([
      'AWS Emulatorを公開した。',
      'これは通常の日本語文です。',
      'Microsoft 365を使います。',
    ], dictionary)).not.toThrow();
    expect(findUnpronouncedLatinCompoundTerms('AWS Emulator 2を使います。', {
      AWS: 'エーダブリューエス',
      Emulator: 'エミュレーター',
    })).toEqual([]);
  });

  it('allows a numeric suffix covered by a longer registered compound', () => {
    expect(findUnpronouncedLatinNumberTerms('Trezor Safe 5を使います。', {
      'Trezor Safe 5': 'トレザーセーフファイブ',
    })).toEqual([]);
  });

  it('allows ordinary numeric expressions', () => {
    expect(() => assertLatinNumberPronunciations(['291ポイント、400億ドル、2027年に確認します。'], {}))
      .not.toThrow();
  });

  it('rejects digit-initial hyphenated terms without a registered reading', () => {
    expect(findUnpronouncedDigitLetterTerms('決算資料を8-Kで公表した。', {}))
      .toEqual(['8-K']);
    expect(() => assertDigitLetterPronunciations(['決算資料を8-Kで公表した。'], {}))
      .toThrow(/8-K/);
  });

  it('allows digit-initial terms with a registered reading or compound coverage', () => {
    expect(findUnpronouncedDigitLetterTerms('決算資料を8-Kで公表した。', {
      '8-K': 'エイトケー',
    })).toEqual([]);
    expect(findUnpronouncedDigitLetterTerms('決算資料をForm 8-Kに添付した。', {
      'Form 8-K': 'フォームエイトケー',
    })).toEqual([]);
  });

  it('allows dates, numeric ranges, and version numbers in digit-letter scans', () => {
    expect(findUnpronouncedDigitLetterTerms('2026-11-19に2-3日かけて1.30.7へ更新した。', {}))
      .toEqual([]);
    expect(findUnpronouncedDigitLetterTerms('CVE-2026-123633とGPT-6.1を公表した。', {}))
      .toEqual([]);
  });

  it('rejects katakana product names written directly next to a number', () => {
    expect(findKatakanaNumberTerms('トレザー・セーフ5の不正な改変です。'))
      .toEqual(['トレザー・セーフ5']);
    expect(() => assertKatakanaNumberPronunciations(['トレザー・セーフ5の不正な改変です。']))
      .toThrow(/トレザー・セーフ5/);
  });

  it('allows katakana quantities with a counter or currency suffix', () => {
    expect(findKatakanaNumberTerms('入力100万トークン8ドル、出力100万トークン40ドルです。')).toEqual([]);
  });

  it('rejects dictionary readings manually split with middle dots', () => {
    const dictionary = { 'Hacker News': 'ハッカーニューズ' };
    expect(findSeparatedKatakanaPronunciationTerms('ハッカー・ニューズで話題です。', dictionary))
      .toEqual(['ハッカー・ニューズ']);
    expect(() => assertSeparatedKatakanaPronunciations(['ハッカー・ニューズで話題です。'], dictionary))
      .toThrow(/ハッカー・ニューズ/);
  });

  it('allows middle-dot personal names that do not equal a dictionary reading', () => {
    expect(findSeparatedKatakanaPronunciationTerms('クルト・ゲーデルを紹介します。', {
      'Hacker News': 'ハッカーニューズ',
    })).toEqual([]);
  });

  it('builds project-page-safe URLs and hides unpublished media', () => {
    const published = getMediaUrls('/daily-news-digest/', '2026-10-25');
    expect(published.audio)
      .toBe('https://github.com/floortable/daily-news-digest/releases/download/media-2026-10-25/top5.m4a');
    expect(published).not.toHaveProperty('audioNoBgm');
    expect(isMediaPublished('2026-10-25')).toBe(true);
    const unpublished = getMediaUrls('/daily-news-digest/', '2026-10-24');
    expect(unpublished.audio)
      .toBe('/daily-news-digest/media/2026-10-24/top5.m4a');
    expect(unpublished).not.toHaveProperty('audioNoBgm');
    expect(isMediaPublished('2026-10-24')).toBe(false);
  });
});
