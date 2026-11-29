import { describe, expect, it } from 'vitest';
import { parseFindings } from '../scripts/collect-evidence-bundle';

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
