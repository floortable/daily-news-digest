// 予算ガード（トークン対策・提案5＋予算再構成、2026-12-06 本人決定で改訂）
// 版の全 Codex セッション（B1 選定・B1補完・B2 執筆・B3 台本・差分／復旧。失敗した
// セッションも含む）を、ロールアウト記録の thread_token_usage 最終値で合算する。
// レビューで使ってきた計測口径と同一であり、従来の per-event 合算（B2 終了時点まで
// しか数えず総計を約5M 過小表示した）とはここで一本化する。
//
// 週次版の予算（2026-12-06 再構成）: 総量 18,000,000。工程別上限の目安は
// B1選定 1,600,000 / B2執筆 13,000,000 / B3台本 2,000,000 / 復旧 500,000。
// 工程別上限の超過は警告として出し、総量到達で終了コード2（ガード作動）とする。
//
// --project を付けると B2 途中の投影値も計算する: 現在の総計＋未執筆の included 件数
// × 直近の記事単価（執筆工程の実績。なければ 420,000/件）＋未開始工程の予約枠
// （台本 2,000,000 / 復旧 500,000）。投影値が総量予算に達する見込みでも終了コード2 とし、
// --apply-deferral を併用すればその時点で未執筆・非 Top 5・一般枠を deferred 化する。
//
// セッションの工程帰属は、run-codex.py が残すセッション登録（--session-log）があれば
// それを使い、なければロールアウト内のブリーフ見出しから分類する。
//
// 使い方:
//   tsx scripts/check-token-budget.ts --date YYYY-MM-DD [--threshold 18000000]
//     [--sessions-dir ~/.codex/sessions] [--session-log <codex-sessions.jsonl>]
//     [--project] [--edition-date YYYY-MM-DD] [--apply-deferral] [--json]
//     [--reserve-narration 2000000] [--reserve-remediation 500000]
//     [--cap-selection N] [--cap-writing N] [--cap-narration N] [--cap-remediation N]
//   --date は使用量の集計日、--edition-date は deferral／投影の対象版（省略時は --date と同じ）
// 終了コード: 0 = 予算未満 / 2 = 予算到達または到達見込み（deferral 適用の有無によらない） / 1 = エラー

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';

type Usage = { input: number; cached: number; output: number };

function emptyUsage(): Usage {
  return { input: 0, cached: 0, output: 0 };
}

export function aggregateRollouts(sessionsDir: string, date: string): { sessions: number; usage: Usage } {
  const [year, month, day] = date.split('-');
  const directory = join(sessionsDir, year, month, day);
  const usage = emptyUsage();
  if (!existsSync(directory)) return { sessions: 0, usage };
  const files = readdirSync(directory).filter((name) => /^rollout-.*\.jsonl$/.test(name)).sort();
  for (const file of files) {
    for (const line of readFileSync(join(directory, file), 'utf8').split(/\r?\n/)) {
      if (!line.trim()) continue;
      let event: Record<string, unknown>;
      try {
        event = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue;
      }
      const payload = event.payload as Record<string, unknown> | undefined;
      const eventUsage = payload?.usage as Record<string, unknown> | undefined;
      if (!eventUsage) continue;
      usage.input += typeof eventUsage.input_tokens === 'number' ? eventUsage.input_tokens : 0;
      usage.cached += typeof eventUsage.cached_input_tokens === 'number' ? eventUsage.cached_input_tokens : 0;
      usage.output += typeof eventUsage.output_tokens === 'number' ? eventUsage.output_tokens : 0;
    }
  }
  return { sessions: files.length, usage };
}

export type Stage = 'selection' | 'writing' | 'narration' | 'remediation' | 'other';

export const STAGE_LABELS: Record<Stage, string> = {
  selection: 'B1選定',
  writing: 'B2執筆',
  narration: 'B3台本',
  remediation: '復旧',
  other: 'その他',
};

export const WEEKLY_TOTAL_BUDGET = 18_000_000;

export const STAGE_CAPS: Record<Exclude<Stage, 'other'>, number> = {
  selection: 1_600_000,
  writing: 13_000_000,
  narration: 2_000_000,
  remediation: 500_000,
};

// 2026-12-18 版の B2 実測 13,818,839 ÷ 37 件（再実行・中断分を含む）。出典: reviews/2026-12-18.md。
export const DEFAULT_PER_ARTICLE_TOKENS = 373_482;
export const DEFAULT_RESERVE_NARRATION = 2_000_000;
export const DEFAULT_RESERVE_REMEDIATION = 500_000;

// ブリーフの見出しから工程を分類する。差分（復旧）を最初に判定するのは、
// 差分ブリーフが本文中で執筆・台本にも言及するためである。
export function classifyStageHeading(heading: string): Stage {
  if (/差分|差し戻し|復旧/.test(heading)) return 'remediation';
  if (/台本/.test(heading)) return 'narration';
  if (/執筆/.test(heading)) return 'writing';
  if (/選定/.test(heading)) return 'selection';
  return 'other';
}

export type SessionRecord = { file: string; stage: Stage; usage: Usage; total: number };

function readRolloutSession(path: string): SessionRecord {
  let threadUsage: { input: number; cached: number; output: number; total: number } | null = null;
  const perEvent = emptyUsage();
  let heading = '';
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    let event: Record<string, unknown>;
    try {
      event = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    const payload = event.payload as Record<string, unknown> | undefined;
    if (!payload) continue;
    if (payload.type === 'token_count') {
      const info = payload.info as Record<string, unknown> | undefined;
      const total = info?.total_token_usage as Record<string, unknown> | undefined;
      if (total) {
        const input = typeof total.input_tokens === 'number' ? total.input_tokens : 0;
        const output = typeof total.output_tokens === 'number' ? total.output_tokens : 0;
        threadUsage = {
          input,
          cached: typeof total.cached_input_tokens === 'number' ? total.cached_input_tokens : 0,
          output,
          total: typeof total.total_tokens === 'number' ? total.total_tokens : input + output,
        };
      }
      continue;
    }
    const eventUsage = payload.usage as Record<string, unknown> | undefined;
    if (eventUsage) {
      perEvent.input += typeof eventUsage.input_tokens === 'number' ? eventUsage.input_tokens : 0;
      perEvent.cached += typeof eventUsage.cached_input_tokens === 'number' ? eventUsage.cached_input_tokens : 0;
      perEvent.output += typeof eventUsage.output_tokens === 'number' ? eventUsage.output_tokens : 0;
      continue;
    }
    if (!heading && event.type === 'response_item' && payload.type === 'message' && payload.role === 'user') {
      const content = payload.content as Array<Record<string, unknown>> | undefined;
      const text = (content ?? []).map((part) => (typeof part.text === 'string' ? part.text : '')).join('\n');
      if (text.startsWith('<environment_context>')) continue;
      const match = text.match(/^#[^\n]*/m);
      if (match) heading = match[0];
    }
  }
  const usage = threadUsage ? { input: threadUsage.input, cached: threadUsage.cached, output: threadUsage.output } : perEvent;
  const total = threadUsage ? threadUsage.total : perEvent.input + perEvent.output;
  return { file: basename(path), stage: classifyStageHeading(heading), usage, total };
}

export function aggregateSessions(sessionsDir: string, date: string): SessionRecord[] {
  const [year, month, day] = date.split('-');
  const directory = join(sessionsDir, year, month, day);
  if (!existsSync(directory)) return [];
  return readdirSync(directory)
    .filter((name) => /^rollout-.*\.jsonl$/.test(name))
    .sort()
    .map((name) => readRolloutSession(join(directory, name)));
}

// run-codex.py が produce ディレクトリに残すセッション登録（JSONL）を読み、
// 版に属するセッションだけを正確に合算する。
export function loadSessionLog(path: string): SessionRecord[] {
  const records: SessionRecord[] = [];
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    let entry: Record<string, unknown>;
    try {
      entry = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    const tokens = entry.tokens as Record<string, unknown> | undefined;
    if (!tokens) continue;
    const input = typeof tokens.input === 'number' ? tokens.input : 0;
    const output = typeof tokens.output === 'number' ? tokens.output : 0;
    const stage = (['selection', 'writing', 'narration', 'remediation'] as const).includes(entry.stage as never)
      ? (entry.stage as Stage)
      : 'other';
    records.push({
      file: typeof entry.rollout === 'string' ? basename(entry.rollout) : (typeof entry.brief === 'string' ? basename(entry.brief) : '(unknown)'),
      stage,
      usage: { input, cached: typeof tokens.cached === 'number' ? tokens.cached : 0, output },
      total: typeof tokens.total === 'number' ? tokens.total : input + output,
    });
  }
  return records;
}

export function summarizeSessions(records: SessionRecord[]): { total: number; stages: Record<Stage, number> } {
  const stages: Record<Stage, number> = { selection: 0, writing: 0, narration: 0, remediation: 0, other: 0 };
  let total = 0;
  for (const record of records) {
    stages[record.stage] += record.total;
    total += record.total;
  }
  return { total, stages };
}

export function computeProjection(args: {
  total: number;
  stages: Record<Stage, number>;
  remainingArticles: number;
  writtenArticles: number;
  reserveNarration: number;
  reserveRemediation: number;
}): { projection: number; perArticle: number; narrationReserve: number; remediationReserve: number } {
  const perArticle = args.writtenArticles > 0 && args.stages.writing > 0
    ? Math.round(args.stages.writing / args.writtenArticles)
    : DEFAULT_PER_ARTICLE_TOKENS;
  const narrationReserve = args.stages.narration > 0 ? 0 : args.reserveNarration;
  const remediationReserve = args.stages.remediation > 0 ? 0 : args.reserveRemediation;
  return {
    projection: args.total + args.remainingArticles * perArticle + narrationReserve + remediationReserve,
    perArticle,
    narrationReserve,
    remediationReserve,
  };
}

type LedgerEntry = {
  articleId?: string;
  decision?: string;
  frame?: string;
  top5Rank?: number | null;
  deferredReason?: string;
  [key: string]: unknown;
};

// 未執筆の非 Top 5・一般枠だけを deferred 化する。執筆済み（記事ファイルあり）は触らない。
export function applyDeferral(date: string, root: string, threshold = WEEKLY_TOTAL_BUDGET): { deferred: string[]; skippedWritten: string[] } {
  const ledgerPath = resolve(root, 'generated/candidates', `${date}.final.json`);
  const ledger = JSON.parse(readFileSync(ledgerPath, 'utf8')) as { candidates?: LedgerEntry[] } | LedgerEntry[];
  const entries: LedgerEntry[] = Array.isArray(ledger) ? ledger : ledger.candidates ?? [];
  const deferred: string[] = [];
  const skippedWritten: string[] = [];
  for (const entry of entries) {
    if (entry.decision !== 'included') continue;
    if (entry.frame !== 'general') continue;
    if (typeof entry.top5Rank === 'number') continue;
    if (!entry.articleId) continue;
    const articlePath = resolve(root, 'generated/articles', date, `${entry.articleId}.json`);
    if (existsSync(articlePath)) {
      skippedWritten.push(entry.articleId);
      continue;
    }
    entry.decision = 'deferred';
    entry.deferredReason = `予算ガード: 累計トークンが閾値（${threshold.toLocaleString('en-US')}）に到達したため次版へ繰り越し`;
    deferred.push(entry.articleId);
  }
  if (deferred.length > 0) writeFileSync(ledgerPath, `${JSON.stringify(ledger, null, 2)}\n`);
  return { deferred, skippedWritten };
}

function countEditionArticles(editionDate: string, root: string): { included: number; written: number; remaining: number } {
  const ledgerPath = resolve(root, 'generated/candidates', `${editionDate}.final.json`);
  const ledger = JSON.parse(readFileSync(ledgerPath, 'utf8')) as { candidates?: LedgerEntry[] } | LedgerEntry[];
  const entries: LedgerEntry[] = Array.isArray(ledger) ? ledger : ledger.candidates ?? [];
  let included = 0;
  let written = 0;
  for (const entry of entries) {
    if (entry.decision !== 'included' || !entry.articleId) continue;
    included += 1;
    if (existsSync(resolve(root, 'generated/articles', editionDate, `${entry.articleId}.json`))) written += 1;
  }
  return { included, written, remaining: included - written };
}

function parseArgs(argv: string[]): {
  date: string; editionDate: string; threshold: number; sessionsDir: string; sessionLog: string;
  apply: boolean; project: boolean; json: boolean;
  reserveNarration: number; reserveRemediation: number; caps: Record<Exclude<Stage, 'other'>, number>;
} {
  const get = (name: string): string | null => {
    const index = argv.indexOf(name);
    return index >= 0 ? argv[index + 1] ?? null : null;
  };
  const date = get('--date') ?? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo' }).format(new Date());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('--date は YYYY-MM-DD 形式で指定してください');
  const editionDate = get('--edition-date') ?? date;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(editionDate)) throw new Error('--edition-date は YYYY-MM-DD 形式で指定してください');
  const caps = { ...STAGE_CAPS };
  for (const stage of ['selection', 'writing', 'narration', 'remediation'] as const) {
    const value = get(`--cap-${stage}`);
    if (value !== null) caps[stage] = Number(value);
  }
  return {
    date, editionDate,
    threshold: Number(get('--threshold') ?? String(WEEKLY_TOTAL_BUDGET)),
    sessionsDir: get('--sessions-dir') ?? process.env.CODEX_SESSIONS_DIR ?? join(homedir(), '.codex', 'sessions'),
    sessionLog: get('--session-log') ?? '',
    apply: argv.includes('--apply-deferral'),
    project: argv.includes('--project'),
    json: argv.includes('--json'),
    reserveNarration: Number(get('--reserve-narration') ?? String(DEFAULT_RESERVE_NARRATION)),
    reserveRemediation: Number(get('--reserve-remediation') ?? String(DEFAULT_RESERVE_REMEDIATION)),
    caps,
  };
}

function main(): void {
  const options = parseArgs(process.argv.slice(2));
  const records = options.sessionLog && existsSync(options.sessionLog)
    ? loadSessionLog(options.sessionLog)
    : aggregateSessions(options.sessionsDir, options.date);
  const { total, stages } = summarizeSessions(records);
  const usage = records.reduce<Usage>((acc, record) => ({
    input: acc.input + record.usage.input,
    cached: acc.cached + record.usage.cached,
    output: acc.output + record.usage.output,
  }), emptyUsage());
  const stageOverruns = (Object.keys(options.caps) as Array<Exclude<Stage, 'other'>>)
    .filter((stage) => stages[stage] > options.caps[stage])
    .map((stage) => ({ stage, label: STAGE_LABELS[stage], total: stages[stage], cap: options.caps[stage] }));
  const exceeded = total >= options.threshold;
  let projection: ReturnType<typeof computeProjection> | null = null;
  let counts: ReturnType<typeof countEditionArticles> | null = null;
  if (options.project) {
    counts = countEditionArticles(options.editionDate, process.cwd());
    projection = computeProjection({
      total, stages,
      remainingArticles: counts.remaining, writtenArticles: counts.written,
      reserveNarration: options.reserveNarration, reserveRemediation: options.reserveRemediation,
    });
  }
  const projectedExceeded = projection !== null && projection.projection >= options.threshold;
  let deferral: { deferred: string[]; skippedWritten: string[] } | null = null;
  if ((exceeded || projectedExceeded) && options.apply) deferral = applyDeferral(options.editionDate, process.cwd(), options.threshold);
  const report = {
    date: options.date, editionDate: options.editionDate,
    sessions: records.length,
    sessionDetail: records.map((record) => ({ file: record.file, stage: record.stage, total: record.total })),
    total, input: usage.input, cached: usage.cached, output: usage.output,
    stages, caps: options.caps, stageOverruns,
    threshold: options.threshold, exceeded,
    projection: projection ? { ...projection, counts, projectedExceeded } : null,
    deferral,
  };
  if (options.json) console.log(JSON.stringify(report, null, 2));
  else {
    const fmt = (value: number) => value.toLocaleString('en-US');
    console.log(`日付: ${options.date} / セッション: ${records.length}（全工程・失敗分を含む）/ 累計: ${fmt(total)}（input ${fmt(usage.input)} + output ${fmt(usage.output)}、cached ${fmt(usage.cached)}）`);
    for (const stage of ['selection', 'writing', 'narration', 'remediation', 'other'] as Stage[]) {
      if (stages[stage] === 0 && stage === 'other') continue;
      const cap = stage === 'other' ? '' : ` / 工程別上限 ${fmt(options.caps[stage])}${stages[stage] > options.caps[stage] ? '（超過・警告）' : ''}`;
      console.log(`  ${STAGE_LABELS[stage]}: ${fmt(stages[stage])}${cap}`);
    }
    console.log(`総量予算: ${fmt(options.threshold)} / 判定: ${exceeded ? '到達（予算ガード作動）' : '未満'}`);
    if (projection && counts) {
      console.log(`投影値: ${fmt(projection.projection)}（未執筆 ${counts.remaining} 件 × 記事単価 ${fmt(projection.perArticle)} + 台本予約 ${fmt(projection.narrationReserve)} + 復旧予約 ${fmt(projection.remediationReserve)}）/ 判定: ${projectedExceeded ? '到達見込み（早期ガード作動）' : '未満'}`);
    }
    if (deferral) console.log(`deferred 化: ${deferral.deferred.length}件 ${JSON.stringify(deferral.deferred)} / 執筆済みのため除外: ${deferral.skippedWritten.length}件`);
  }
  process.exit(exceeded || projectedExceeded ? 2 : 0);
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) main();
