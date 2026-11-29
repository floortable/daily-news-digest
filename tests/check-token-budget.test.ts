import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { aggregateRollouts, applyDeferral } from '../scripts/check-token-budget';

const temporaryDirectories: string[] = [];

async function fixtureDir(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'token-budget-'));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe('check-token-budget aggregateRollouts', () => {
  it('ロールアウトの per-event usage を合算し、壊れた行を読み飛ばす', async () => {
    const sessionsDir = await fixtureDir();
    const day = join(sessionsDir, '2026', '11', '29');
    await mkdir(day, { recursive: true });
    await writeFile(join(day, 'rollout-synthetic.jsonl'), [
      JSON.stringify({ payload: { usage: { input_tokens: 100, cached_input_tokens: 40, output_tokens: 10 } } }),
      '{ broken JSON',
      JSON.stringify({ payload: { type: 'message-without-usage' } }),
      JSON.stringify({ payload: { usage: { input_tokens: 50, cached_input_tokens: 5, output_tokens: 5 } } }),
    ].join('\n'));
    const result = aggregateRollouts(sessionsDir, '2026-11-29');
    expect(result.sessions).toBe(1);
    expect(result.usage).toEqual({ input: 150, cached: 45, output: 15 });
  });

  it('対象日のディレクトリがなければ 0 件を返す', async () => {
    const sessionsDir = await fixtureDir();
    const result = aggregateRollouts(sessionsDir, '2026-11-29');
    expect(result.sessions).toBe(0);
    expect(result.usage).toEqual({ input: 0, cached: 0, output: 0 });
  });
});

describe('check-token-budget applyDeferral', () => {
  it('未執筆・非Top5・一般枠だけを deferred 化する', async () => {
    const root = await fixtureDir();
    const date = '2026-11-30';
    await mkdir(join(root, 'generated', 'candidates'), { recursive: true });
    await mkdir(join(root, 'generated', 'articles', date), { recursive: true });
    const ledger = {
      candidates: [
        { articleId: 'general-unwritten', decision: 'included', frame: 'general', top5Rank: null },
        { articleId: 'general-top5', decision: 'included', frame: 'general', top5Rank: 1 },
        { articleId: 'work-unwritten', decision: 'included', frame: 'work', top5Rank: null },
        { articleId: 'general-written', decision: 'included', frame: 'general', top5Rank: null },
        { articleId: 'already-deferred', decision: 'deferred', frame: 'general', top5Rank: null },
      ],
    };
    await writeFile(join(root, 'generated', 'candidates', `${date}.final.json`), JSON.stringify(ledger, null, 2));
    await writeFile(join(root, 'generated', 'articles', date, 'general-written.json'), '{}');
    const result = applyDeferral(date, root);
    expect(result.deferred).toEqual(['general-unwritten']);
    expect(result.skippedWritten).toEqual(['general-written']);
    const updated = JSON.parse(readFileSync(join(root, 'generated', 'candidates', `${date}.final.json`), 'utf8'));
    const byId = Object.fromEntries(updated.candidates.map((entry: { articleId: string }) => [entry.articleId, entry]));
    expect(byId['general-unwritten'].decision).toBe('deferred');
    expect(byId['general-unwritten'].deferredReason).toContain('予算ガード');
    expect(byId['general-top5'].decision).toBe('included');
    expect(byId['work-unwritten'].decision).toBe('included');
    expect(byId['general-written'].decision).toBe('included');
    expect(existsSync(join(root, 'generated', 'candidates', `${date}.final.json`))).toBe(true);
  });
});
