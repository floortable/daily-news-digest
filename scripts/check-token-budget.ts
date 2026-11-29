// 予算ガード（トークン再設計・試験版）
// その日の Codex ロールアウト記録から累計トークンを集計し、閾値（既定 1,500万）への
// 到達を判定する。到達時は --apply-deferral で、未執筆の非 Top 5・一般枠の記事を
// 確定台帳で deferred 化する（理由付き。Top 5 と仕事枠は対象にしない）。
//
// 集計方式は scripts/aggregate-codex-usage.ts の aggregateUsage と同じ
// （ロールアウト JSONL の per-event usage を合算）。レビューで使ってきた
// thread_token_usage 最終値方式とは集計口径が異なるため、閾値の妥当性は
// 試験3版で両方式を併記して確認すること。
//
// 使い方:
//   tsx scripts/check-token-budget.ts --date YYYY-MM-DD [--threshold 15000000]
//     [--sessions-dir ~/.codex/sessions] [--apply-deferral] [--edition-date YYYY-MM-DD] [--json]
//   --date は使用量の集計日、--edition-date は deferral 対象の版の日付（省略時は --date と同じ）
// 終了コード: 0 = 閾値未満 / 2 = 閾値到達（deferral 適用の有無によらない） / 1 = エラー

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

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

type LedgerEntry = {
  articleId?: string;
  decision?: string;
  frame?: string;
  top5Rank?: number | null;
  deferredReason?: string;
  [key: string]: unknown;
};

// 未執筆の非 Top 5・一般枠だけを deferred 化する。執筆済み（記事ファイルあり）は触らない。
export function applyDeferral(date: string, root: string, threshold = 15_000_000): { deferred: string[]; skippedWritten: string[] } {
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

function parseArgs(argv: string[]): { date: string; editionDate: string; threshold: number; sessionsDir: string; apply: boolean; json: boolean } {
  const get = (name: string): string | null => {
    const index = argv.indexOf(name);
    return index >= 0 ? argv[index + 1] ?? null : null;
  };
  const date = get('--date') ?? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo' }).format(new Date());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('--date は YYYY-MM-DD 形式で指定してください');
  const editionDate = get('--edition-date') ?? date;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(editionDate)) throw new Error('--edition-date は YYYY-MM-DD 形式で指定してください');
  return {
    date, editionDate,
    threshold: Number(get('--threshold') ?? '15000000'),
    sessionsDir: get('--sessions-dir') ?? process.env.CODEX_SESSIONS_DIR ?? join(homedir(), '.codex', 'sessions'),
    apply: argv.includes('--apply-deferral'),
    json: argv.includes('--json'),
  };
}

function main(): void {
  const options = parseArgs(process.argv.slice(2));
  const { sessions, usage } = aggregateRollouts(options.sessionsDir, options.date);
  const total = usage.input + usage.output;
  const exceeded = total >= options.threshold;
  let deferral: { deferred: string[]; skippedWritten: string[] } | null = null;
  if (exceeded && options.apply) deferral = applyDeferral(options.editionDate, process.cwd(), options.threshold);
  const report = {
    date: options.date, sessions, total,
    input: usage.input, cached: usage.cached, output: usage.output,
    threshold: options.threshold, exceeded, deferral,
  };
  if (options.json) console.log(JSON.stringify(report));
  else {
    console.log(`日付: ${options.date} / セッション: ${sessions} / 累計: ${total.toLocaleString('en-US')}（input ${usage.input.toLocaleString('en-US')} + output ${usage.output.toLocaleString('en-US')}、cached ${usage.cached.toLocaleString('en-US')}）`);
    console.log(`閾値: ${options.threshold.toLocaleString('en-US')} / 判定: ${exceeded ? '到達（予算ガード作動）' : '未満'}`);
    if (deferral) console.log(`deferred 化: ${deferral.deferred.length}件 ${JSON.stringify(deferral.deferred)} / 執筆済みのため除外: ${deferral.skippedWritten.length}件`);
  }
  process.exit(exceeded ? 2 : 0);
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) main();
