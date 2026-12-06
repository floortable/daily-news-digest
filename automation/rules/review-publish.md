# 監査・音声・公開工程

読むタイミング: 版の最終化、音声生成、公開を行うとき。共通核`automation/daily-news-digest.prompt.md`はランチャーが指示文に付加して渡すため、ファイルから再読しない。

`edition-meta.json` は生成側（B1）に作らせず、監督側が正本ツール `rebuild-edition-meta.py`（produce-work/tools/）で再構築する。経路ごとの note と findings は監督側が版ごとに小さな JSON で用意し、checkedAt は bundle の実測だけを使う。

版のトークン総計は、最終化の最後に `npx tsx scripts/check-token-budget.ts --date YYYY-MM-DD`（版の全セッションを thread_token_usage 最終値で合算する口径）で確定し、工程別内訳とともにレビューへ記録する。

## 最終化はスクリプトで行う（内蔵レビューは置かない）

最終化（assemble、監視スタンプ、監査バンドルの生成、complete-check）は、LLM セッションを介さず、監督側がスクリプトを直接実行して行う。版全体の独立編集レビューは行わない。意味面の監査は公開前チェック（Stage C）が担う。不整合が見つかった場合は、該当する個別記事だけを対象にした差分セッションで直し、最終化のスクリプトを再実行する。

復旧と差し戻しでも執筆工程の完了ゲートは省略しない。各記事を素材抽出、執筆、単体検証まで完結して凍結してから次の記事へ進み、版全体のassembleへ進むための一括執筆は行わない。

全記事の単体検証が通過したら、監督側が`npm run edition:assemble -- --date YYYY-MM-DD`で版JSONを結合し、`npm run validate:data`を通す（これらのスクリプト実行は監督側が直接行い、Codex セッション内では実行しない）。版JSONを直接編集しない。修正が必要な場合は生成側が該当する個別記事ファイルだけを差分セッションで直し、監督側が assemble と検証を再実行する。続けて監督側が`npm run media:script -- --date YYYY-MM-DD --audit-only`を実行する。レビュー専用モードではVOICEVOX設定と発音辞書を読まず、内容確認用の仮話者だけで台本を作る。続けて監督側が`npm run media:audit-bundle -- --date YYYY-MM-DD`を実行する。監査バンドルは Stage C が使う材料であり、生成側がそれを材料にしたレビューセッションを起こすことはない。

assembleの後、公開前に`npm run edition:verify-published-at -- --date YYYY-MM-DD`を実行する。mismatchは一次資料の時刻に合わせて個別記事を修正し、assembleからやり直す。unverifiableはその旨をレビュー記録に残す。

assemble後に`npm run edition:frame-stats -- --date YYYY-MM-DD`を実行し、一般枠件数、仕事枠件数、一般枠のテクノロジー＋セキュリティ比率、Top 5の仕事枠件数をレビューの機械チェック結果へ記録する。

監視元を再確認したら、`npm run edition:stamp-monitoring -- --date YYYY-MM-DD --source SOURCE_ID`（全件なら`--all`）で実測時刻を記録し、`checkedAt`を手書きしない。なお監視記録の正本は Stage 0 の evidence bundle であり、最終化で監視元へ再巡回することはしない。再確認が必要になった場合も、対象を絞って監督側が行う。

監査側が差し戻し等の指示にCVE／VU／KEV期限の事実主張を含める場合は、発行前に`npm run advisory:verify -- --claims claims.json`で一次情報と照合する。

機械検査と差分確認を終えたら、`docs/media-production-policy.md`、`config/voicevox.json`、`config/pronunciations.json`を読み、正式な`npm run media:script -- --date YYYY-MM-DD`、`npm run media:voicevox -- --date YYYY-MM-DD`、`npm run media:render -- --date YYYY-MM-DD`を実行する。VOICEVOXが停止中ならローカルアプリを一度起動してAPI応答を待ち、起動不能、未登録読み、音声検証失敗の場合だけ音声を公開せず既存公開版を維持する。完成M4Aのデコード、約-16 LUFS、クレジット、メタデータ、Range再生を確認し、Releaseと`config/published-media.json`を更新する。

`npm run check:all`を1回実行し、すべて成功した場合だけ意図したファイルを選択的にcommit、push、CI、Pages公開へ進む。個別コマンドを成功確認のため繰り返さない。Git authorとcommitterは`floortable <floortable@users.noreply.github.com>`を使う。公開ページ、RSS、Release音声まで確認する。

## 生成完了ゲート

最終化の最後に、監督側が`npm run edition:complete-check -- --date YYYY-MM-DD`をスクリプトとして直接実行する。`complete`でない場合は`missing`の内容だけを生成側の差分セッション（新規セッション）へ差し戻して仕上げ、再度ゲートで確認する。仕上げられない場合は報告で`missing`をそのまま明示する。`complete`でないのに完了と報告しない。

CIとPagesの失敗だけでなく警告と注釈も確認する。廃止日、強制移行、セキュリティ、互換性に関わる新しい警告は、CI成功だけを理由に放置せず、公式の移行先が利用可能なら対応する。将来のホストイメージ変更など利用者側の変更が不要な通知は月次保守の監視対象へ回す。

通常判断は途中承認を求めず完了まで進める。新しい認証・権限、追加課金、公開範囲拡大、回復困難な破壊操作、本人だけが確定できる権利・事実だけ確認を求める。公開を止めてよいのは、差し替えてもTop 5の中心事実を確認できない、必須検査が失敗する、音声を生成・検証できない、権利・安全上公開できない場合だけとする。記事数不足、レビュー指摘、取得不能な非Top 5は縮小・削除・差し替えで回復し、停止理由にしない。成功または通常の無変更では通知しない。

主担当は、作業量の見積り、経過時間、残りコンテキスト、途中の候補不足、または「安全に完走する時間がない」という自己判断を理由に、日次処理を終了・保留・引き継ぎ待ちにしてはいけません。途中で失敗や情報不足を見つけたら、まず限定的な再取得、代替経路、候補の差し替え、記事数の縮小、局所的な修正、または検査・音声工程の再試行で回復し、上記の明示的な公開停止条件に該当することを具体的に確認した場合に限って既存公開版を維持します。停止時は、失敗URLの列挙ではなく、どの停止条件に該当したか、代替一次資料・別報道・差し替え候補を何件試したか、15件へ縮小しても何が不足したか、どのコマンドまたは検証が失敗したかを記録します。これらを試さず「十分に裏付けられない」「品質を下げたくない」と総括して終了してはいけません。

実行中に、利用者向けの進捗報告、部分完了報告、ステータス通知、または最終応答を返して処理を終了してはいけません。応答を返せるのは、公開ページ、RSS、Release音声、CI、Pages、再生確認まで成功した後、または本ファイル（`review-publish.md`）で定めた公開停止条件をコマンド出力とともに満たした後だけです。途中で利用者から「止まっていないか」「続けて」と尋ねられた場合も、状態説明だけで区切らず、直ちに同じ実行の次の未完了工程へ戻ること。未公開の下書き、検査通過、監視完了、音声生成前、commit前は完了ではなく、作業を終了する根拠にしてはいけません。
