# 横断監視とVCF専門監視

この監視は、一般ニュースの多様な選定を置き換えるものではない。一般ニュース約30件が本体であり、社会、国際、経済、科学、暮らし、文化、娯楽、スポーツ、地域、人物、ネット文化を広く扱う。

AIと一般脆弱性の監視は、重要な候補を発見し損ねないための横断チェックである。監視したという理由だけで採用枠を予約せず、一般ニュースへ採用する場合は通常の話題性、重要性、多様性、重複除外、テクノロジー・セキュリティ40％上限を適用する。

VCF、vSphere、ESXi、vCenter、vSAN、NSX、HCX、VCF Operations、VCF Automation、Tanzu／VKS、vDefend、Security Services Platform、Avi Load Balancer、VCSPは仕事上の専門監視枠とする。一般ニュース件数、分野比率、Top 5へ混ぜず、重要な新情報だけを0〜5件掲載する。

## 週次版の巡回記録

本文作成より先に、Stage 0 で `scripts/collect-evidence-bundle.ts --date YYYY-MM-DD --window-days 7` を実行して対象期間（前7日分）の evidence bundle を作り、失敗したフィード、必須巡回先、前回版の続報候補を補完してから一般発見を行う。候補にはURL、公開日時、出来事、一次資料、話題性、重複先、暫定採否を残し、高重要度候補を未分類のまま本文作成へ進めない。一般発見は不足分を埋める一巡にとどめ、同じ検索の言い換えを繰り返さない。日々の先行確認は仕事・VCFウォッチ（毎日）が担い、その findings 台帳も bundle へ取り込む。

2026年10月30日版以降は、`config/monitoring-sources.json` の `requiredDaily: true` の全項目について、版JSONの `monitoringReview.entries` に次を記録する（項目名の `requiredDaily` は設定ファイル上の既存名称で、週次版でも各版で必須巡回という意味で使う）。

- `sourceId`: 設定ファイルのID
- `status`: `checked`、`restricted`、`failed`
- `checkedAt`: 実際の確認時刻
- `note`: 何を確認したか、または確認不能理由
- `evidenceUrls`: 実際に開いた一覧、記事、検索結果、公式文書のURL

ログイン要求、地域制限、robots制限、削除、障害は回避しない。`restricted` または `failed` とし、代替の公式資料や信頼できる公開情報を `evidenceUrls` と `note` に残す。確認不能を `checked` と記録してはいけない。

巡回で重要候補を発見した場合は `monitoringReview.findings` に記録し、`included`、`deferred`、`not-relevant` のいずれかと理由を付ける。重大または高重要度の脆弱性、悪用確認、パッチ撤回、データ損失、停止推奨、互換性喪失を、単に一般ニュースの件数上限を理由として `deferred` にしてはいけない。VCF関連なら専門枠で扱う。週次版では、脆弱性のうち重大でないもの（KEV掲載／悪用確認済み／CVSS Critical級／VMSA Critical／広く使われている製品で影響が大きいもの、のいずれにも当たらないもの）は、週次版の選定ルールとして落としてよいが、その場合も評価して落とした記録をここに残す。

一般ニュースが25件未満の場合は、`selectionShortfallReason` を書く前に候補台帳と `findings` を照合する。高重要度の未分類候補、一次資料を取得できる候補、見落とした候補が残っている状態は不足理由として認めない。

## 優先する専門情報

- VMSAとBroadcom Support PortalのVCF区分、Application Networking and Security区分
- Avi Controller、Service Engine、Avi Operations、WAF、GSLBの脆弱性、修正版、回避策、既知障害、サポート終了
- vDefend Firewall、NSX、Security Services Platformの検知欠落、フロー欠落、容量問題、センサー停止、ポリシー適用不具合、脆弱性、互換性
- VCF OperationsでVMSAや診断情報が欠落する問題
- vCenter、ESXi、vSAN、NSX、HCXのアップグレード停止推奨、back-in-time制限、パッチ撤回・再公開
- ライセンス、価格、VCSP、パートナー、サポート、EoA・EoS

「製品自体は非該当だが、WAFなどで背後の脆弱なサービスを緩和できる」という情報も、運用上の意味があれば候補へ残す。ただし製品が脆弱であるかのように表現してはいけない。

## 検証

`npm run validate:data` は、適用開始日以降の版で必須巡回先の欠落、未知ID、重複ID、確認不能理由の欠落を失敗させる。また一般ニュースとVCF専門枠を分離し、一般ニュース内のテクノロジー・セキュリティ上限とTop 5の媒体・分野バランスを検査する。
