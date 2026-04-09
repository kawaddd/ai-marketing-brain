# AI Marketing Brain

**「汎用AI」ではなく「事業専用AI」を構築できることを示すポートフォリオデモ**

医薬部外品D2C企業のマーケティング業務を題材に、Claude APIを事業コンテキストへチューニングし、
再現性・制約設計・品質評価まで一貫して実装したデモアプリケーションです。

---

## このデモで再現していること

| 設計要素 | 内容 |
|---|---|
| **Master Context設計** | ブランド・商品・ペルソナ・KPI・CSVデータをアセンブルしてSystem Promptに統合 |
| **Schema制約出力** | JSON Schema（AJV）でLLM出力を機械検証、違反時は自動リトライ |
| **薬機法コンプライアンス** | 断定表現・効果保証・比較優良などをルールベースで検出、3段階で分類 |
| **情報不足検出** | 商品・ターゲット・KPIが揃わない場合は生成を止め補足質問を返す |
| **データフィードバックループ** | 口コミ・広告・キーワードCSVを要約してContextに自動反映 |
| **Multi-run評価** | 同一入力を5回実行し4回以上合格で品質保証（5項目の機械判定） |

---

## 出力タイプ

- **マーケティングブリーフ** — ターゲット・訴求軸・KPI・施策・Next Actions
- **SNS投稿案** — フック・本文・CTA・ハッシュタグ（承認済み語彙のみ）
- **FAQ Schema（JSON-LD）** — 構造化データ形式、SEO・検索流入向け

---

## セットアップ

```bash
npm install
```

`.env.local` を作成:

```
ANTHROPIC_API_KEY=your_api_key_here
```

開発サーバー起動:

```bash
npm run dev
```

[http://localhost:3000](http://localhost:3000) を開く。

---

## ディレクトリ構成

```
src/
  contexts/     # ブランド・商品・ペルソナ・KPI定義
  prompts/      # System Prompt・出力タイプ別テンプレート
  schemas/      # JSON Schema（brief / sns / faq）
  rules/        # 薬機法NGパターン定義
  services/     # コアロジック（生成・評価・コンプライアンス・Context組立）
  data/         # サンプルCSV（口コミ・広告・キーワード）
app/
  page.tsx      # UI（3カラム: 入力 / Context表示 / 出力）
  api/
    generate/   # 単発生成API
    evaluate/   # 5回評価ループAPI
```

---

## 技術スタック

- **Next.js 16** (App Router)
- **Claude API** (`claude-sonnet-4-6`)
- **AJV** — JSON Schema検証
- **TypeScript**

---

## 非ゴール（意図的に省いているもの）

- GA4 / Looker Studio の実接続
- 認証機能
- リッチUI / アニメーション
- 本番レベルのインフラ

> このデモの本質は「アプリ開発」ではなく **「AI運用設計の再現」** です。
> UIより出力品質・再現性・制約設計を優先しています。

---

## アーキテクチャ詳細

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) を参照。
