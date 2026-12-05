import { readdirSync, lstatSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

type Kind = 'evidence' | 'final' | 'articles' | 'media' | 'public';
type Entry = { path: string; kind: Kind; date: string | null; sizeBytes: number; fileCount: number; candidate: boolean };
const dayPattern = /^\d{4}-\d{2}-\d{2}$/;
const validDay = (day: string) => dayPattern.test(day) && !Number.isNaN(Date.parse(`${day}T00:00:00Z`)) && new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) === day;

function children(path: string) {
  try { return readdirSync(path, { withFileTypes: true }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
}

// Do not follow symlinks outside the inventory tree.
function measure(path: string): { sizeBytes: number; fileCount: number } {
  const stat = lstatSync(path);
  if (stat.isFile()) return { sizeBytes: stat.size, fileCount: 1 };
  if (!stat.isDirectory()) return { sizeBytes: 0, fileCount: 0 };
  return children(path).reduce((sum, child) => {
    const item = measure(join(path, child.name));
    return { sizeBytes: sum.sizeBytes + item.sizeBytes, fileCount: sum.fileCount + item.fileCount };
  }, { sizeBytes: 0, fileCount: 0 });
}

export function inventory(root: string, options: { olderThanDays?: number; keepLatest?: number; now?: Date } = {}) {
  const olderThanDays = options.olderThanDays ?? 30;
  const keepLatest = options.keepLatest ?? 7;
  if (![olderThanDays, keepLatest].every((n) => Number.isSafeInteger(n) && n >= 0)) throw new Error('Options must be non-negative integers');
  const published = children(join(root, 'data', 'daily')).filter((item) => item.isFile() && item.name.endsWith('.json') && validDay(item.name.slice(0, -5))).map((item) => item.name.slice(0, -5)).sort().reverse();
  const publishedSet = new Set(published);
  const protectedDays = new Set(published.slice(0, Math.max(1, keepLatest)));
  const now = options.now ?? new Date();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const entries: Entry[] = [];
  function add(path: string, kind: Kind, date: string | null) {
    const candidate = date !== null && publishedSet.has(date) && !protectedDays.has(date) && Date.parse(`${date}T00:00:00Z`) < today - olderThanDays * 86_400_000;
    entries.push({ path: relative(root, path).split(sep).join('/'), kind, date, ...measure(path), candidate });
  }
  for (const kind of ['candidates', 'articles', 'media'] as const) {
    const base = join(root, 'generated', kind);
    for (const item of children(base)) {
      if (kind === 'candidates') {
        const evidence = /^(\d{4}-\d{2}-\d{2})\.evidence$/.exec(item.name);
        const final = /^(\d{4}-\d{2}-\d{2})\.final\.json$/.exec(item.name);
        if (evidence && item.isDirectory() && validDay(evidence[1])) add(join(base, item.name), 'evidence', evidence[1]);
        if (final && item.isFile() && validDay(final[1])) add(join(base, item.name), 'final', final[1]);
      } else if (item.isDirectory() && validDay(item.name)) add(join(base, item.name), kind, item.name);
    }
  }
  const publicPath = join(root, 'generated', 'public');
  try { if (lstatSync(publicPath).isDirectory()) add(publicPath, 'public', null); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  entries.sort((a, b) => a.path.localeCompare(b.path));
  const candidates = entries.filter((entry) => entry.candidate);
  return { olderThanDays, keepLatest, entries, candidateCount: candidates.length, candidateSizeBytes: candidates.reduce((sum, entry) => sum + entry.sizeBytes, 0) };
}

export function formatHumanReport(report: ReturnType<typeof inventory>) {
  const rows = report.entries.map((entry) => [entry.path, entry.kind, entry.date ?? '-', String(entry.sizeBytes), String(entry.fileCount), entry.candidate ? 'yes' : 'no']);
  const headings = ['Path', 'Kind', 'Date (UTC)', 'Bytes', 'Files', 'Candidate'];
  const widths = headings.map((heading, i) => Math.max(heading.length, ...rows.map((row) => row[i].length)));
  const line = (row: string[]) => row.map((value, i) => value.padEnd(widths[i])).join('  ').trimEnd();
  return [line(headings), ...rows.map(line), `Entries: ${rows.length}; candidates: ${report.candidateCount}; reclaimable bytes: ${report.candidateSizeBytes}`].join('\n');
}

export function main(args: string[], root = process.cwd()) {
  let olderThanDays = 30, keepLatest = 7, json = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--json') json = true;
    else if (arg === '--older-than-days' || arg === '--keep-latest') {
      const value = args[++i];
      if (!value || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw new Error(`${arg} requires a non-negative integer`);
      if (arg === '--older-than-days') olderThanDays = Number(value); else keepLatest = Number(value);
    } else throw new Error(`Unknown option: ${arg}`);
  }
  const report = inventory(root, { olderThanDays, keepLatest });
  return json ? JSON.stringify(report, null, 2) : formatHumanReport(report);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log(main(process.argv.slice(2))); }
  catch (error) { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; }
}
