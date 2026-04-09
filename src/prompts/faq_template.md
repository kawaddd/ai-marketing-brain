# FAQ Schema（JSON-LD）生成テンプレート

## 指示

以下のコンテキストをもとに、FAQ構造化データ（JSON-LD形式）を生成してください。
SEO効果を意識しつつ、薬機法の範囲内で正確な情報を提供すること。

---

## ユーザー入力
{{USER_REQUEST}}

---

## 使用コンテキスト
{{MASTER_CONTEXT}}

---

## FAQ作成ルール

### 質問の選定基準
- ペルソナが実際に検索しそうな疑問
- 購買障壁となっている不安・懸念
- 商品の差別化ポイントに関する疑問

### 回答の条件
- 薬機法の効能効果範囲内で正確に答える
- 断定・保証表現を使わない
- 具体的かつ簡潔（100〜200文字程度）

---

## 出力フォーマット

```json
{
  "output_type": "faq",
  "json_ld": {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    "mainEntity": [
      {
        "@type": "Question",
        "name": "質問文",
        "acceptedAnswer": {
          "@type": "Answer",
          "text": "回答文（薬機法準拠）"
        }
      }
    ]
  },
  "faq_count": 5,
  "target_keywords": ["対象キーワード1", "対象キーワード2"],
  "compliance_check": {
    "passed": true,
    "warnings": []
  },
  "rationale": "このFAQ選定の根拠"
}
```
