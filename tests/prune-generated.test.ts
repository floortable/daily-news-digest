import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { formatHumanReport, inventory, main } from '../scripts/prune-generated';

const roots: string[] = [];
function fixture() { const root = mkdtempSync(join(tmpdir(), 'generated-report-')); roots.push(root); return root; }
function file(root: string, path: string, content: string) { const target = join(root, path); mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, content); }
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

describe('generated inventory', () => {
  it('counts nested files and selects only published dates outside both boundaries', () => {
    const root = fixture();
    for (const day of ['2026-01-01', '2026-01-02', '2026-01-03', '2026-01-04']) file(root, `data/daily/${day}.json`, '{}');
    file(root, 'generated/candidates/2026-01-01.evidence/nested/source.json', 'abc');
    file(root, 'generated/candidates/2026-01-01.final.json', 'four');
    file(root, 'generated/articles/2026-01-01/anchors/a.json', '12');
    file(root, 'generated/media/2026-01-02/audio.wav', '12345');
    file(root, 'generated/media/2026-01-03/audio.wav', '1');
    file(root, 'generated/media/2026-01-04/audio.wav', '1');
    file(root, 'generated/media/2025-12-01/audio.wav', '1');
    file(root, 'generated/public/index.html', 'hello');
    const report = inventory(root, { now: new Date('2026-01-05T12:00:00Z'), olderThanDays: 3, keepLatest: 2 });
    expect(report.entries).toHaveLength(8);
    expect(report.entries.find((entry) => entry.kind === 'evidence')).toMatchObject({ sizeBytes: 3, fileCount: 1, candidate: true });
    expect(report.entries.find((entry) => entry.kind === 'public')).toMatchObject({ sizeBytes: 5, fileCount: 1, candidate: false });
    expect(report.candidateCount).toBe(3);
    expect(report.candidateSizeBytes).toBe(9);
    expect(report.entries.find((entry) => entry.date === '2026-01-02')?.candidate).toBe(false); // exactly three days old
    expect(report.entries.find((entry) => entry.date === '2025-12-01')?.candidate).toBe(false);
    const keepBoundary = inventory(root, { now: new Date('2026-02-01Z'), olderThanDays: 0, keepLatest: 2 });
    expect(keepBoundary.entries.find((entry) => entry.date === '2026-01-02')?.candidate).toBe(true);
    expect(keepBoundary.entries.find((entry) => entry.date === '2026-01-03')?.candidate).toBe(false);
    expect(inventory(root, { now: new Date('2026-02-01Z'), olderThanDays: 0, keepLatest: 0 }).entries.find((entry) => entry.date === '2026-01-04')?.candidate).toBe(false);
    expect(formatHumanReport(report)).toContain('candidates: 3; reclaimable bytes: 9');
  });
  it('returns JSON and handles missing or empty trees', () => {
    const root = fixture();
    expect(JSON.parse(main(['--json'], root))).toMatchObject({ entries: [], candidateCount: 0, candidateSizeBytes: 0 });
    mkdirSync(join(root, 'generated', 'media'), { recursive: true });
    expect(inventory(root).entries).toEqual([]);
    expect(main([], root)).toContain('Entries: 0');
    expect(() => main(['--prune'], root)).toThrow('Unknown option');
    expect(() => main(['--keep-latest', '-1'], root)).toThrow();
  });
});
