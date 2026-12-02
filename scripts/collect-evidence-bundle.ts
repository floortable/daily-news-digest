// Stage 0 収集スクリプト（トークン再設計・試験版）
// 監視定義の巡回、候補ドラフト、一次資料の抜粋、仕事ウォッチ findings の取り込みを行い、
// evidence bundle を出力する。判断（採否・frame 確定）は行わない。収集と記録だけを行う。
// 依存は Node 標準ライブラリのみ。候補フィードのパースは collect-candidate-ledger.ts と
// 同じ方式（hn-algolia / cisa-kev / rss / discourse）だが、本スクリプト単体で実行できる
// よう自己完結させている。恒常化の際に共通化する場合はそちらへ寄せること。
//
// 使い方:
//   tsx scripts/collect-evidence-bundle.ts --date YYYY-MM-DD \
//     [--monitoring config/monitoring-sources.json] \
//     [--feeds config/candidate-feeds.json] \
//     [--findings <findings.md へのパス>] \
//     [--out generated/candidates] [--excerpt-chars 8000] [--max-candidates 40] \
//     [--window-days 7]
//   対象期間は版の当日07:00（JST）までの --window-days 日分（週次版は7日が既定）。
//   findings は版の日付を末日とする window-days 日分の日付セクションを取り込む。
//
// 出力（<out>/<date>.evidence/ 配下）:
//   summary.json     巡回サマリ（経路別 status / 実測 checkedAt / 新規件数、restricted 一覧、枠別候補件数）
//   monitoring.json  監視経路ごとの詳細（URL 別 HTTP ステータス、ページタイトル、本文ハッシュ）
//   candidates.json  候補ドラフト（最大40件、必要列のみ）
//   excerpts/*.txt   候補ごとの一次資料テキスト抜粋（上限は --excerpt-chars）
//   findings.json    仕事・VCFウォッチ findings 台帳からの取り込み分（--findings 指定時）

import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

type Options = {
  date: string;
  monitoringPath: string;
  feedsPath: string;
  findingsPath: string | null;
  outDir: string;
  excerptChars: number;
  maxCandidates: number;
  windowDays: number;
};

type MonitoringSource = { id: string; area: string; label: string; requiredDaily?: boolean; urls: string[] };
type FeedConfig = { id: string; label: string; adapter: string; url: string; maxCandidates: number; minimumEngagementScore?: number };

type Candidate = {
  sourceId: string;
  sourceLabel: string;
  title: string;
  url: string;
  discoveryUrl: string | null;
  publishedAt: string | null;
  observedMetric: string | null;
  sourceSummary: string | null;
  engagementScore?: number;
  excerptPath: string | null;
  excerptChars: number;
  excerptStatus: string;
};

// フィード→分野の参考対応（frame の確定は選定工程。ここでは枠別候補件数の参考値に使う）
const FEED_AREA: Record<string, string> = {
  'hacker-news-newest': 'general',
  'cisa-kev': 'security',
  jvn: 'security',
  bleepingcomputer: 'security',
  sekoia: 'security',
  'techcrunch-ai': 'ai',
  'rails-security': 'security',
};

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
const clip = (value: string, max: number): string => (value.length > max ? value.slice(0, max) : value);

function normalizeDate(value: unknown): string | null {
  const raw = text(value);
  if (!raw) return null;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function stripHtml(body: string): string {
  return body
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

const decodeXml = (value: string): string =>
  stripHtml(
    value
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'"),
  );

function parseFeed(adapter: string, body: string, sourceId: string, sourceLabel: string): Candidate[] {
  const base = { excerptPath: null, excerptChars: 0, excerptStatus: 'pending' };
  if (adapter === 'hn-algolia') {
    const data = JSON.parse(body) as { hits?: Array<Record<string, unknown>> };
    return (data.hits ?? []).flatMap((hit) => {
      const title = text(hit.title);
      const url = text(hit.url) || (hit.objectID ? `https://news.ycombinator.com/item?id=${hit.objectID}` : '');
      if (!title || !url) return [];
      const points = typeof hit.points === 'number' ? hit.points : null;
      const comments = typeof hit.num_comments === 'number' ? hit.num_comments : null;
      return [{
        ...base, sourceId, sourceLabel, title, url,
        discoveryUrl: hit.objectID ? `https://news.ycombinator.com/item?id=${hit.objectID}` : null,
        publishedAt: normalizeDate(hit.created_at),
        observedMetric: points === null && comments === null ? null : `${points ?? 0} points / ${comments ?? 0} comments`,
        sourceSummary: text(hit.story_text) ? clip(text(hit.story_text), 1000) : null,
        engagementScore: (points ?? 0) + (comments ?? 0) * 2,
      }];
    });
  }
  if (adapter === 'cisa-kev') {
    const data = JSON.parse(body) as { vulnerabilities?: Array<Record<string, unknown>> };
    return (data.vulnerabilities ?? []).flatMap((item) => {
      const title = [text(item.cveID), text(item.vulnerabilityName)].filter(Boolean).join(' ');
      if (!title) return [];
      return [{
        ...base, sourceId, sourceLabel, title,
        url: 'https://www.cisa.gov/known-exploited-vulnerabilities-catalog', discoveryUrl: null,
        publishedAt: normalizeDate(item.dateAdded),
        observedMetric: text(item.dueDate) ? `due ${text(item.dueDate)}` : null,
        sourceSummary: text(item.shortDescription) ? clip(text(item.shortDescription), 1000) : null,
      }];
    });
  }
  if (adapter === 'discourse') {
    const data = JSON.parse(body) as { topic_list?: { topics?: Array<Record<string, unknown>> } };
    return (data.topic_list?.topics ?? []).flatMap((topic) => {
      const title = text(topic.title);
      const slug = text(topic.slug);
      const id = typeof topic.id === 'number' ? topic.id : null;
      if (!title || !slug || id === null) return [];
      return [{
        ...base, sourceId, sourceLabel, title,
        url: `https://discuss.rubyonrails.org/t/${slug}/${id}`, discoveryUrl: null,
        publishedAt: normalizeDate(topic.created_at),
        observedMetric: typeof topic.posts_count === 'number' ? `${topic.posts_count} posts` : null,
        sourceSummary: text(topic.excerpt) ? clip(text(topic.excerpt), 1000) : null,
      }];
    });
  }
  const blocks = [...body.matchAll(/<(?:item|entry)\b[\s\S]*?<\/(?:item|entry)>/gi)].map((match) => match[0]);
  return blocks.flatMap((block) => {
    const title = decodeXml(block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '');
    const link = decodeXml(
      block.match(/<link\b[^>]*href=["']([^"']+)["'][^>]*\/?\s*>/i)?.[1]
        ?? block.match(/<link\b[^>]*>([\s\S]*?)<\/link>/i)?.[1] ?? '',
    );
    const published = block.match(/<(?:pubDate|published|updated|dc:date)\b[^>]*>([\s\S]*?)<\/(?:pubDate|published|updated|dc:date)>/i)?.[1];
    const summary = decodeXml(block.match(/<(?:description|summary|content:encoded)\b[^>]*>([\s\S]*?)<\/(?:description|summary|content:encoded)>/i)?.[1] ?? '');
    return title && link
      ? [{ ...base, sourceId, sourceLabel, title, url: link, discoveryUrl: null,
          publishedAt: normalizeDate(decodeXml(published ?? '')), observedMetric: null,
          sourceSummary: summary ? clip(summary, 1000) : null }]
      : [];
  });
}

async function fetchText(url: string, timeoutMs: number): Promise<{ status: number; body: string; contentType: string }> {
  const response = await fetch(url, {
    headers: { 'user-agent': 'floortable-daily-news-digest/1.0 (stage0-collect)' },
    signal: AbortSignal.timeout(timeoutMs),
    redirect: 'follow',
  });
  return { status: response.status, body: await response.text(), contentType: response.headers.get('content-type') ?? '' };
}

function slugify(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'item';
}

function parseArgs(argv: string[]): Options {
  const get = (name: string): string | null => {
    const index = argv.indexOf(name);
    return index >= 0 ? argv[index + 1] ?? null : null;
  };
  const date = get('--date') ?? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo' }).format(new Date());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('--date は YYYY-MM-DD 形式で指定してください');
  return {
    date,
    monitoringPath: get('--monitoring') ?? 'config/monitoring-sources.json',
    feedsPath: get('--feeds') ?? 'config/candidate-feeds.json',
    findingsPath: get('--findings'),
    outDir: get('--out') ?? 'generated/candidates',
    excerptChars: Number(get('--excerpt-chars') ?? '8000'),
    maxCandidates: Number(get('--max-candidates') ?? '40'),
    windowDays: Number(get('--window-days') ?? '7'),
  };
}

// 版の日付（JST）を末日として、windowDays 日分の日付（昇順）を返す。
// 週次版（windowDays=7）では「前回版の翌日〜木曜＋金曜朝」に対応する7日分になる。
export function findingsDates(date: string, windowDays: number): string[] {
  const [year, month, day] = date.split('-').map(Number);
  const dates: string[] = [];
  for (let offset = windowDays - 1; offset >= 0; offset -= 1) {
    dates.push(new Date(Date.UTC(year, month - 1, day - offset)).toISOString().slice(0, 10));
  }
  return dates;
}

// 仕事・VCFウォッチ findings 台帳（## YYYY-MM-DD（朝|夕）見出し＋箇条書き）から、
// 指定した日付のセクションを取り込む。
export function parseFindings(markdown: string, dates: string[]): Array<{ section: string; slot: string; title: string; url: string | null }> {
  const entries: Array<{ section: string; slot: string; title: string; url: string | null }> = [];
  let current: string | null = null;
  let slot = '不明';
  for (const line of markdown.split(/\r?\n/)) {
    const heading = /^##\s+(\d{4}-\d{2}-\d{2})/.exec(line);
    if (heading) {
      current = dates.includes(heading[1]) ? line.replace(/^##\s+/, '').trim() : null;
      slot = current?.includes('夕') ? '夕' : current?.includes('朝') ? '朝' : '不明';
      continue;
    }
    if (!current || !line.startsWith('- ')) continue;
    const body = line.slice(2).trim();
    const url = /https?:\/\/[^\s)]+/.exec(body)?.[0] ?? null;
    const title = body.split(' — ')[0].replace(/🔴/g, '').trim();
    if (title) entries.push({ section: current, slot, title: clip(title, 300), url });
  }
  return entries;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (!Number.isInteger(options.windowDays) || options.windowDays < 1 || options.windowDays > 31) {
    throw new Error('--window-days は 1〜31 の整数で指定してください');
  }
  const end = new Date(`${options.date}T07:00:00+09:00`);
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - options.windowDays);
  const bundleDir = resolve(options.outDir, `${options.date}.evidence`);
  const excerptsDir = resolve(bundleDir, 'excerpts');
  await mkdir(excerptsDir, { recursive: true });

  // --- 監視経路の巡回（実測 checkedAt を経路ごとに記録） ---
  const monitoringRaw = JSON.parse(await readFile(resolve(options.monitoringPath), 'utf8')) as
    | MonitoringSource[]
    | { sources: MonitoringSource[] };
  const sources: MonitoringSource[] = Array.isArray(monitoringRaw) ? monitoringRaw : monitoringRaw.sources;
  const monitoring: Array<Record<string, unknown>> = [];
  for (const source of sources) {
    const urlResults: Array<Record<string, unknown>> = [];
    let status = 'failed';
    for (const url of source.urls) {
      try {
        const result = await fetchText(url, 12_000);
        const pageTitle = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(result.body)?.[1]?.replace(/\s+/g, ' ').trim() ?? null;
        const entryStatus = result.status >= 200 && result.status < 400
          ? 'checked'
          : [401, 403, 429].includes(result.status) ? 'restricted' : 'failed';
        urlResults.push({
          url, httpStatus: result.status, status: entryStatus,
          pageTitle: pageTitle ? clip(pageTitle, 200) : null,
          bodySha256: createHash('sha256').update(result.body).digest('hex'),
        });
        if (entryStatus === 'checked') status = 'checked';
        else if (entryStatus === 'restricted' && status !== 'checked') status = 'restricted';
      } catch (error) {
        urlResults.push({ url, httpStatus: null, status: 'failed', error: error instanceof Error ? error.message : String(error) });
      }
    }
    monitoring.push({
      sourceId: source.id, area: source.area, label: source.label,
      requiredDaily: source.requiredDaily ?? false,
      status, checkedAt: new Date().toISOString(),
      // ページ型経路は新規件数を機械的には確定できない。フィード対応経路は feeds 側で件数を持つ。
      // 件数の確定（0件＝新規なし の宣言を含む）は bundle を確認する監督側が行う。
      newItemCount: null, newItemCountNote: 'フィード対応経路は feeds の candidateCount を参照。ページ型経路は監督側が確認して記録する。',
      urls: urlResults,
    });
  }

  // --- 候補フィードの収集 ---
  const feedsRaw = JSON.parse(await readFile(resolve(options.feedsPath), 'utf8')) as
    | { feeds: FeedConfig[]; maxCandidates?: number }
    | FeedConfig[];
  const feeds: FeedConfig[] = Array.isArray(feedsRaw) ? feedsRaw : feedsRaw.feeds;
  const feedResults: Array<Record<string, unknown>> = [];
  const collected: Candidate[] = [];
  for (const feed of feeds) {
    try {
      const requestUrl = new URL(feed.url);
      if (feed.adapter === 'hn-algolia') {
        requestUrl.searchParams.set('numericFilters', `created_at_i>=${Math.floor(start.getTime() / 1000)},created_at_i<${Math.floor(end.getTime() / 1000)}`);
        requestUrl.searchParams.set('hitsPerPage', '500');
      }
      const result = await fetchText(requestUrl.toString(), 15_000);
      if (result.status < 200 || result.status >= 300) throw new Error(`HTTP ${result.status}`);
      const items = parseFeed(feed.adapter, result.body, feed.id, feed.label)
        .filter((item) => !item.publishedAt || (new Date(item.publishedAt) >= start && new Date(item.publishedAt) < end))
        .filter((item) => feed.minimumEngagementScore === undefined || (item.engagementScore ?? 0) >= feed.minimumEngagementScore)
        .sort((a, b) => (b.engagementScore ?? 0) - (a.engagementScore ?? 0) || (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''))
        .slice(0, feed.maxCandidates);
      feedResults.push({ feedId: feed.id, label: feed.label, area: FEED_AREA[feed.id] ?? 'unknown', status: 'checked', checkedAt: new Date().toISOString(), candidateCount: items.length, newItemsNote: items.length === 0 ? '新規なし' : null });
      collected.push(...items);
    } catch (error) {
      feedResults.push({ feedId: feed.id, label: feed.label, area: FEED_AREA[feed.id] ?? 'unknown', status: 'failed', checkedAt: new Date().toISOString(), candidateCount: 0, error: error instanceof Error ? error.message : String(error) });
    }
  }
  const seen = new Set<string>();
  const candidates = collected.filter((item) => {
    const key = `${item.title.toLowerCase().replace(/\s+/g, ' ')}\u0000${item.url}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, options.maxCandidates);

  // --- 一次資料の抜粋 ---
  for (const [index, candidate] of candidates.entries()) {
    try {
      const result = await fetchText(candidate.url, 12_000);
      if (result.status < 200 || result.status >= 300) {
        candidate.excerptStatus = `http-${result.status}`;
        continue;
      }
      if (!/text\/html|application\/xhtml|text\/plain/.test(result.contentType)) {
        candidate.excerptStatus = `skipped-content-type:${result.contentType.split(';')[0]}`;
        continue;
      }
      const excerpt = clip(stripHtml(result.body), options.excerptChars);
      const fileName = `${String(index + 1).padStart(2, '0')}-${slugify(candidate.title)}.txt`;
      await writeFile(resolve(excerptsDir, fileName), `${excerpt}\n`);
      candidate.excerptPath = `excerpts/${fileName}`;
      candidate.excerptChars = excerpt.length;
      candidate.excerptStatus = 'ok';
    } catch (error) {
      candidate.excerptStatus = `failed:${error instanceof Error ? error.message : String(error)}`;
    }
  }

  // --- 仕事ウォッチ findings の取り込み ---
  let findings: Array<{ section: string; slot: string; title: string; url: string | null }> = [];
  if (options.findingsPath) {
    const markdown = await readFile(resolve(options.findingsPath), 'utf8');
    const dates = findingsDates(options.date, options.windowDays);
    findings = parseFindings(markdown, dates);
    await writeFile(resolve(bundleDir, 'findings.json'), `${JSON.stringify({
      source: 'work-watch-findings', importedAt: new Date().toISOString(),
      coverageDates: dates,
      coverageNote: `対象期間（${dates[0]}〜${dates[dates.length - 1]}）の仕事・VCFウォッチ findings を取り込んだ。生成当日の朝ウォッチ分など取り込み時点で台帳にない差分は monitoring/feeds の巡回結果が担う。既公開版と重なる項目は選定工程で重複排除する。`,
      entries: findings,
    }, null, 2)}\n`);
  }

  // --- 出力 ---
  const areaCounts: Record<string, number> = {};
  for (const candidate of candidates) {
    const feed = feedResults.find((item) => item.feedId === candidate.sourceId);
    const area = typeof feed?.area === 'string' ? feed.area : 'unknown';
    areaCounts[area] = (areaCounts[area] ?? 0) + 1;
  }
  const summary = {
    version: 1,
    date: options.date,
    window: { start: start.toISOString(), end: end.toISOString() },
    generatedAt: new Date().toISOString(),
    monitoring: {
      total: monitoring.length,
      checked: monitoring.filter((item) => item.status === 'checked').length,
      restricted: monitoring.filter((item) => item.status === 'restricted').map((item) => item.sourceId),
      failed: monitoring.filter((item) => item.status === 'failed').map((item) => item.sourceId),
    },
    feeds: feedResults,
    candidates: { total: candidates.length, byArea: areaCounts },
    workWatchFindings: { imported: options.findingsPath !== null, entries: findings.length },
    notes: [
      'checkedAt は各経路の取得完了時刻（実測）。',
      'ページ型経路の新規件数は機械確定できないため null。0件（新規なし）の宣言はフィード経路と監督側の確認で行う。',
      'frame の確定と採否は選定工程の判断であり、本 bundle は材料と記録のみを提供する。',
    ],
  };
  await writeFile(resolve(bundleDir, 'monitoring.json'), `${JSON.stringify(monitoring, null, 2)}\n`);
  await writeFile(resolve(bundleDir, 'candidates.json'), `${JSON.stringify({ date: options.date, candidates }, null, 2)}\n`);
  await writeFile(resolve(bundleDir, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify({
    date: options.date, bundleDir,
    monitoringChecked: summary.monitoring.checked, monitoringTotal: summary.monitoring.total,
    restricted: summary.monitoring.restricted, candidates: candidates.length,
    byArea: areaCounts, findings: findings.length,
  }));
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  await main();
}
