# 予算ガード手順（トークン再設計・試験版）

目的：Codex の累計トークンが上限に当たって初めて気づく事態を防ぐ。バッチ間に累計を確認し、閾値到達時は残り記事を理由付きで deferred 化して完成工程へ進む。

## 実行タイミング

- 執筆バッチ（3〜5件）の終了ごとに監督側が実行する。台本セッションの前にも1回実行する。
- 集計は `scripts/check-token-budget.ts`（ロールアウト記録の per-event usage 合算。`scripts/aggregate-codex-usage.ts` と同じ方式）。

## 手順

1. 集計のみ：`npx tsx scripts/check-token-budget.ts --date YYYY-MM-DD`（版の日付＝実行日）。
   - 終了コード 0：閾値（既定 15,000,000）未満。次のバッチへ進む。
   - 終了コード 2：閾値到達。手順2へ。
2. deferral 適用：`npx tsx scripts/check-token-budget.ts --date YYYY-MM-DD --apply-deferral`
   - 対象は「未執筆（記事ファイルが存在しない）・非 Top 5・一般枠」の included 記事だけ。Top 5 と仕事枠、執筆済みの記事は触らない。
   - deferred 化された記事には理由（予算ガード到達のため次版へ繰り越し）が台帳に記録される。
3. deferral 後は残りの included（Top 5＋仕事枠＋執筆済み）で最終化へ進む。件数が下限を割る場合の扱いは selection.md の縮小ルール（15件以上で公開優先、理由を `selectionShortfallReason` へ）に従う。
4. reviews に「集計値（input／cached／output）・閾値・deferred 件数と記事ID」を記録する。あわせて従来方式（thread_token_usage 最終値）の値も併記し、試験3版で口径差を確認する。

## 注意

- 閾値は Plus の利用制限そのものではない。制限到達の「手前で止める」ための運用値であり、制限に当たった場合は本ガードとは別に復旧手順（新規セッションで missing だけを仕上げる）に従う。
- deferred 化は品質基準の引き下げではない。対象記事は次版の候補として残件台帳で再評価する。
