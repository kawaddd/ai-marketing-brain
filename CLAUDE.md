# プロジェクト目的 (Project Purpose)
このプロジェクトは、汎用AIではなく「事業専用AI」を構築できることを示すポートフォリオデモである。

This is NOT a fancy AI app.
This is a demonstration of business-specific AI tuning.

---

# 優先順位 (Priorities)
1. 出力品質 (Output Quality)
2. 再現性 (Reproducibility)
3. 制約設計 (Constraint Design)
4. シンプルなUI (Simple UI)

---

# 必須要件 (Must-have Features)
- Master Context Assembly
- Schema-constrained Output
- Compliance Check (薬機法)
- Data Feedback Loop (CSV ingestion)
- Multi-run Evaluation (5 runs, 4 pass rule)

---

# 非ゴール (Non-goals)
- GA4実接続
- Looker Studio実接続
- リッチなUI
- 複雑な認証

---

# ディレクトリ責務 (Folder Responsibilities)
- contexts: ブランド・商品・ペルソナ・KPI
- prompts: プロンプトテンプレート
- schemas: JSON Schema
- rules: 薬機法チェックルール
- services: 処理ロジック
- data: サンプルCSV

---

# 実装ルール (Implementation Rules)
- 変更前に必ず簡単な実装計画を提示すること
- 大きな変更は段階的に行うこと
- UIよりもロジックを優先すること

---

# 評価要件 (Evaluation Requirement)
- 同一入力で5回実行
- 4回以上が基準を満たすこと

評価基準:
- Business Alignment
- KPI Relevance
- Actionability
- Compliance Safety