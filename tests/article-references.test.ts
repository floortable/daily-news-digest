import { describe, expect, it } from 'vitest';
import { missingArticleReferences } from '../scripts/article-references';

describe('記事参照の実在確認', () => {
  it('両フィールドの存在しないIDを検出し、存在するIDは許可する', () => {
    const ids = new Set(['existing']);
    expect(missingArticleReferences({ id: 'new', relatedArticleIds: ['existing'], followUp: { previousArticleId: 'existing' } }, ids)).toEqual([]);
    const errors = missingArticleReferences({ id: 'new', relatedArticleIds: ['missing'], followUp: { previousArticleId: 'other' } }, ids);
    expect(errors).toHaveLength(2);
    expect(errors[0]).toContain('relatedArticleIds');
    expect(errors[1]).toContain('followUp.previousArticleId');
  });
});
