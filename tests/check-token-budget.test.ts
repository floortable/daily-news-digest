import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { aggregateRollouts, aggregateSessions, applyDeferral, classifyStageHeading, computeProjection, loadSessionLog, summarizeSessions } from '../scripts/check-token-budget';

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

describe('check-token-budget applyDeferral', () => {  it('未執筆・非Top5・一般枠だけを deferred 化する', async () => {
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

describe('check-token-budget classifyStageHeading', () => {
  it('ブリーフ見出しから工程を分類する（差分を最優先）', () => {
    expect(classifyStageHeading('# B1 選定セッション — 2026-12-04版')).toBe('selection');
    expect(classifyStageHeading('# B1補完 選定の再評価セッション')).toBe('selection');
    expect(classifyStageHeading('# 2026-12-04 版 執筆バッチ T（Top 5・5件）')).toBe('writing');
    expect(classifyStageHeading('# 2026-12-04 版 台本セッション B3（Top 5・5件）')).toBe('narration');
    expect(classifyStageHeading('# 2026-12-04 版 差分セッション（台本の不足分）')).toBe('remediation');
    expect(classifyStageHeading('# 無関係な見出し')).toBe('other');
  });
});

describe('check-token-budget aggregateSessions', () => {
  it('thread_token_usage 最終値で全工程を合算し、見出しで工程に帰属させる', async () => {
    const sessionsDir = await fixtureDir();
    const day = join(sessionsDir, '2026', '12', '04');
    await mkdir(day, { recursive: true });
    const rollout = (heading: string, total: number) => [
      JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>ctx</environment_context>' }] } }),
      JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: `${heading}\n本文` }] } }),
      JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: total - 10, cached_input_tokens: total - 100, output_tokens: 10, total_tokens: total } } } }),
    ].join('\n');
    await writeFile(join(day, 'rollout-2026-12-04T07-00-00-a.jsonl'), rollout('# B1 選定セッション', 1000));
    await writeFile(join(day, 'rollout-2026-12-04T08-00-00-b.jsonl'), rollout('# 執筆バッチ A', 2000));
    await writeFile(join(day, 'rollout-2026-12-04T09-00-00-c.jsonl'), rollout('# 台本セッション B3', 3000));
    await writeFile(join(day, 'rollout-2026-12-04T10-00-00-d.jsonl'), rollout('# 差分セッション', 4000));
    const records = aggregateSessions(sessionsDir, '2026-12-04');
    expect(records).toHaveLength(4);
    const { total, stages } = summarizeSessions(records);
    expect(total).toBe(10000);
    expect(stages).toEqual({ selection: 1000, writing: 2000, narration: 3000, remediation: 4000, other: 0 });
  });

  it('token_count がないロールアウトは per-event 合算へフォールバックする', async () => {
    const sessionsDir = await fixtureDir();
    const day = join(sessionsDir, '2026', '12', '04');
    await mkdir(day, { recursive: true });
    await writeFile(join(day, 'rollout-legacy.jsonl'), [
      JSON.stringify({ payload: { usage: { input_tokens: 100, cached_input_tokens: 40, output_tokens: 10 } } }),
      JSON.stringify({ payload: { usage: { input_tokens: 50, cached_input_tokens: 5, output_tokens: 5 } } }),
    ].join('\n'));
    const records = aggregateSessions(sessionsDir, '2026-12-04');
    expect(records).toHaveLength(1);
    expect(records[0].total).toBe(165);
    expect(records[0].stage).toBe('other');
  });
});

describe('check-token-budget loadSessionLog', () => {
  it('run-codex.py のセッション登録を工程別に読み込む', async () => {
    const dir = await fixtureDir();
    const path = join(dir, 'codex-sessions.jsonl');
    await writeFile(path, [
      JSON.stringify({ brief: 'brief-selection.md', stage: 'selection', rollout: 'rollout-a.jsonl', tokens: { input: 900, cached: 100, output: 100, total: 1000 } }),
      JSON.stringify({ brief: 'brief-narration.md', stage: 'narration', rollout: 'rollout-b.jsonl', tokens: { input: 1900, cached: 200, output: 100, total: 2000 } }),
      '{ broken',
    ].join('\n'));
    const records = loadSessionLog(path);
    expect(records).toHaveLength(2);
    const { total, stages } = summarizeSessions(records);
    expect(total).toBe(3000);
    expect(stages.selection).toBe(1000);
    expect(stages.narration).toBe(2000);
  });
});

describe('check-token-budget computeProjection', () => {
  it('未執筆件数×記事単価＋未開始工程の予約枠で投影する', () => {
    const stages = { selection: 1_000_000, writing: 4_000_000, narration: 0, remediation: 0, other: 0 };
    const result = computeProjection({ total: 5_000_000, stages, remainingArticles: 10, writtenArticles: 10, reserveNarration: 2_000_000, reserveRemediation: 500_000 });
    expect(result.perArticle).toBe(400_000);
    expect(result.projection).toBe(5_000_000 + 4_000_000 + 2_000_000 + 500_000);
  });

  it('執筆前は実測に基づく既定単価で投影する', () => {
    const stages = { selection: 1_600_000, writing: 0, narration: 0, remediation: 0, other: 0 };
    const result = computeProjection({ total: 1_600_000, stages, remainingArticles: 37, writtenArticles: 0, reserveNarration: 2_000_000, reserveRemediation: 500_000 });
    expect(result.perArticle).toBe(373_482);
    expect(result.projection).toBe(17_918_834);
  });

  it('台本・復旧が開始済みなら予約枠を加えない', () => {
    const stages = { selection: 0, writing: 0, narration: 100, remediation: 100, other: 0 };
    const result = computeProjection({ total: 200, stages, remainingArticles: 0, writtenArticles: 0, reserveNarration: 2_000_000, reserveRemediation: 500_000 });
    expect(result.narrationReserve).toBe(0);
    expect(result.remediationReserve).toBe(0);
    expect(result.projection).toBe(200);
  });
});
