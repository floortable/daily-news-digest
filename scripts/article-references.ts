/** 掲載済み記事と版内記事を集めた後に、両方の参照フィールドを検査する。 */
export function missingArticleReferences(
  article: { id: string; relatedArticleIds: string[]; followUp?: { previousArticleId: string } | null },
  ids: Set<string>,
): string[] {
  const references = [
    ...article.relatedArticleIds.map((id) => ({ field: 'relatedArticleIds', id })),
    ...(article.followUp ? [{ field: 'followUp.previousArticleId', id: article.followUp.previousArticleId }] : []),
  ];
  return references.filter(({ id }) => !ids.has(id))
    .map(({ field, id }) => `${article.id} の ${field} が存在しない記事 ${id} を参照しています`);
}
