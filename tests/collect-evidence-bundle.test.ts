import { describe, expect, it } from 'vitest';
import { findingsDates, parseFindings } from '../scripts/collect-evidence-bundle';

describe('collect-evidence-bundle parseFindings', () => {
  const markdown = [
    '# findings',
    '',
    '## 2026-11-28（夕）',
    '- 🔴 夕方の項目 — 詳細 https://example.com/evening',
    '- URLなしの項目',
    '',
    '## 2026-11-29（朝）',
    '- 朝の項目 — 詳細 https://example.com/morning',
    '',
    '## 2026-11-27（夕）',
    '- 対象外の日の項目 https://example.com/old',
  ].join('\n');

  it('指定した日付のセクションだけを slot 付きで取り込む', () => {
    const entries = parseFindings(markdown, ['2026-11-29', '2026-11-28']);
    expect(entries).toHaveLength(3);
    expect(entries[0]).toMatchObject({ slot: '夕', title: '夕方の項目', url: 'https://example.com/evening' });
    expect(entries[1]).toMatchObject({ slot: '夕', title: 'URLなしの項目', url: null });
    expect(entries[2]).toMatchObject({ slot: '朝', title: '朝の項目', url: 'https://example.com/morning' });
  });

  it('対象日がなければ空配列を返す', () => {
    expect(parseFindings(markdown, ['2026-11-30'])).toEqual([]);
  });
});

describe('collect-evidence-bundle findingsDates', () => {
  it('週次版は版の日付を末日とする7日分を返す', () => {
    expect(findingsDates('2026-12-11', 7)).toEqual([
      '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08',
      '2026-12-09', '2026-12-10', '2026-12-11',
    ]);
  });

  it('月をまたいでも日付が連続する', () => {
    expect(findingsDates('2027-01-01', 7)[0]).toBe('2026-12-26');
    expect(findingsDates('2027-01-01', 7)).toHaveLength(7);
  });

  it('1日分では版の日付だけを返す', () => {
    expect(findingsDates('2026-12-11', 1)).toEqual(['2026-12-11']);
  });
});
