# アーキテクチャ詳細

## 全体構成

```
ユーザー入力
    ↓
情報不足検出（detectMissingInfo）
    ↓ 不足あり → 補足質問を返す
    ↓ 揃っている
Master Context アセンブル（assembleMasterContext）
    ↓
LLM生成 with リトライ（generate）
    ↓
JSON抽出 → Schema検証（AJV） → Compliance検出
    ↓ 違反あり → リトライ（最大2回）
出力返却
```

---

## Master Context 設計

`src/services/contextAssembler.ts` がリクエストごとに以下を結合してSystem Promptを構築します。

| レイヤー | ファイル | 役割 |
|---|---|---|
| System Prompt | `src/prompts/system_prompt.md` | 生成思想・承認語彙リスト・絶対ルール |
| ブランド情報 | `src/contexts/brand.md` | トーン・NG表現・差別化ポジション |
| 商品情報 | `src/contexts/product.md` | 有効成分・効能効果範囲・価格 |
| ペルソナ | `src/contexts/persona.md` | 田中誠（42歳）の購買心理・不安・行動 |
| KPI | `src/contexts/kpi.json` | 現状値・目標値（CPA/CVR/ROAS/定期転換率） |
| CSVデータ | `src/data/*.csv` | 口コミ要約・広告パフォーマンス・キーワードインサイト |

CSVは毎リクエスト時に読み込み・集計してContextに統合されます（月次差し替えで反映可能な構造）。

---

## 生成ロジック（generator.ts）

### temperature 設定

| タイミング | 値 | 理由 |
|---|---|---|
| brief / faq 初回 | 0.3 | 構造的出力の再現性を重視 |
| sns 初回 | 0.1 | 承認語彙への収束を最大化 |
| リトライ共通 | 0.1 | 違反修正の確実性を優先 |
| 評価ループ | 1.0 | バリエーション生成でロバスト性を測定 |

### リトライ優先順位

1. **JSON未取得** — コードブロック検出失敗 → JSON専用リトライプロンプト
2. **Schema違反** — AJVエラーを列挙してリトライ（最大2回）
3. **Compliance違反** — SNSのみ、critical または high×2以上でリトライ

SNSは全試行失敗時にフォールバック定型出力を使用（`is_fallback=true` でUI通知）。

---

## Schema制約（schemas/）

出力タイプごとにJSON Schemaを定義。AJVで機械検証し、違反フィールドをリトライプロンプトに直接渡します。

| スキーマ | 主要制約 |
|---|---|
| `brief.schema.json` | appeal_axis: 2件以上、rationale: 40文字以上 |
| `sns.schema.json` | platform: enum、hook: 15〜120文字、hashtags: 3〜10個 |
| `faq.schema.json` | FAQPage形式、mainEntity: 3件以上 |

SNS出力には後処理補完（`postProcessSNS`）を実装。platform正規化・hashtag補完・compliance_check補完をSchema検証前に実施することで、LLMの軽微なミスをエラーに至らせないようにしています。

---

## 薬機法チェック（complianceChecker.ts）

`src/rules/yakuji_ng_patterns.json` に定義したNGパターンをregexで検出します。

### severity分類

| severity | 内容 | UI表示 | 生成への影響 |
|---|---|---|---|
| `critical` | 断定表現・医薬品的効能示唆 | ✗ CRITICAL（赤） | SNSは即リトライ |
| `high` | 効果保証・比較優良 | ⚠ 警告あり（黄） | SNS: 2件以上でリトライ |
| `medium` | 過度な期待喚起・即効性 | ⚠ 警告あり（黄） | リトライなし（表示のみ） |

`passed=true` でも violations が存在する場合（medium/high 1件）はUIに全件表示します。

---

## 評価ループ（evaluator.ts）

```
同一リクエストを temperature=1.0 で5回実行
         ↓
各runを5項目で機械判定
  ① schema_valid       — LLM生成かつSchema準拠
  ② required_fields    — 必須フィールド全充足
  ③ kpi_present        — KPI文字列が非空
  ④ next_actions       — 実行アクション/CTAが存在
  ⑤ compliance_safe    — 薬機法違反なし（passed=true）
         ↓
5項目中4項目以上 true = 1run合格
5run中4run以上合格 = 総合合格（overall_passed=true）
```

representative_output はスコア最高のrunを選出します。同スコアの場合は先着順（run_index小）。

---

## API エンドポイント

### `POST /api/generate`

```json
Request:  { "user_request": "...", "output_type": "brief|sns|faq" }
Response: { "type": "success|clarification_needed", "data": GenerateResult | MissingInfoResult }
```

### `POST /api/evaluate`

```json
Request:  { "user_request": "...", "output_type": "brief|sns|faq" }
Response: { "type": "evaluation_complete", "data": EvaluationReport }
```

---

## UI 構成（page.tsx）

3カラムレイアウト。ロジック優先でUIはシンプルに保っています。

| カラム | 役割 |
|---|---|
| 左（入力） | 出力タイプ選択・リクエスト入力・情報不足補足・生成/評価ボタン |
| 中央（Context） | 使用中のMaster Context層・適用Schema・薬機法ルール・評価基準の静的表示 |
| 右（出力） | Schema検証結果・Compliance状態（3段階）・生成内容・評価ループ表（×5run） |
