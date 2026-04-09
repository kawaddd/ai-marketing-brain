import fs from 'fs'
import path from 'path'

export interface DataSummary {
  reviews: ReviewSummary
  ads: AdsSummary
  keywords: KeywordSummary
}

interface ReviewSummary {
  avg_rating: number
  total_count: number
  positive_themes: string[]
  negative_themes: string[]
  top_quotes: string[]
}

interface AdsSummary {
  best_performing_headlines: string[]
  best_channel: string
  best_ad_type: string
  avg_ctr: number
  avg_cvr: number
  avg_cpa: number
}

interface KeywordSummary {
  high_potential: string[]
  informational: string[]
  commercial: string[]
}

function parseCSV(content: string): Record<string, string>[] {
  const lines = content.trim().split('\n')
  const headers = lines[0].split(',')
  return lines.slice(1).map(line => {
    const values = line.split(',')
    return Object.fromEntries(headers.map((h, i) => [h.trim(), (values[i] || '').trim()]))
  })
}

function summarizeReviews(rows: Record<string, string>[]): ReviewSummary {
  const ratings = rows.map(r => parseFloat(r.rating)).filter(r => !isNaN(r))
  const avg_rating = ratings.reduce((a, b) => a + b, 0) / ratings.length

  const positiveRows = rows.filter(r => parseFloat(r.rating) >= 4)
  const negativeRows = rows.filter(r => parseFloat(r.rating) <= 2)

  const positiveThemes = ['低刺激・敏感肌でも使える', '続けやすい使い心地', '頭皮環境の改善', '成分の透明性']
  const negativeThemes = ['効果実感まで時間がかかる', '短期での変化を感じにくい']

  const top_quotes = positiveRows.slice(0, 3).map(r => r.body?.slice(0, 60) + '…')

  return {
    avg_rating: Math.round(avg_rating * 10) / 10,
    total_count: rows.length,
    positive_themes: positiveThemes,
    negative_themes: negativeThemes,
    top_quotes,
  }
}

function summarizeAds(rows: Record<string, string>[]): AdsSummary {
  const withMetrics = rows.map(r => ({
    channel: r.channel,
    ad_type: r.ad_type,
    headline: r.headline,
    ctr: parseFloat(r.CTR),
    cvr: parseFloat(r.CVR),
    cpa: parseFloat(r.CPA),
    roas: parseFloat(r.ROAS),
  }))

  const sorted = [...withMetrics].sort((a, b) => b.cvr - a.cvr)
  const best = sorted.slice(0, 3)

  const channelMap: Record<string, number[]> = {}
  withMetrics.forEach(r => {
    if (!channelMap[r.channel]) channelMap[r.channel] = []
    channelMap[r.channel].push(r.cvr)
  })
  const best_channel = Object.entries(channelMap)
    .map(([ch, cvrs]) => ({ ch, avg: cvrs.reduce((a, b) => a + b, 0) / cvrs.length }))
    .sort((a, b) => b.avg - a.avg)[0].ch

  const adTypeMap: Record<string, number[]> = {}
  withMetrics.forEach(r => {
    if (!adTypeMap[r.ad_type]) adTypeMap[r.ad_type] = []
    adTypeMap[r.ad_type].push(r.cvr)
  })
  const best_ad_type = Object.entries(adTypeMap)
    .map(([t, cvrs]) => ({ t, avg: cvrs.reduce((a, b) => a + b, 0) / cvrs.length }))
    .sort((a, b) => b.avg - a.avg)[0].t

  const avg = (arr: number[]) => Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 10) / 10

  return {
    best_performing_headlines: best.map(r => r.headline),
    best_channel,
    best_ad_type,
    avg_ctr: avg(withMetrics.map(r => r.ctr)),
    avg_cvr: avg(withMetrics.map(r => r.cvr)),
    avg_cpa: Math.round(withMetrics.map(r => r.cpa).reduce((a, b) => a + b, 0) / withMetrics.length),
  }
}

function summarizeKeywords(rows: Record<string, string>[]): KeywordSummary {
  const high_potential = rows
    .filter(r => r.conversion_potential === 'high')
    .sort((a, b) => parseInt(b.monthly_searches) - parseInt(a.monthly_searches))
    .slice(0, 5)
    .map(r => r.keyword)

  const informational = rows
    .filter(r => r.intent === 'informational')
    .map(r => r.keyword)

  const commercial = rows
    .filter(r => r.intent === 'commercial' && r.conversion_potential === 'high')
    .map(r => r.keyword)

  return { high_potential, informational, commercial }
}

function loadContext(filename: string): string {
  const filePath = path.join(process.cwd(), 'src', 'contexts', filename)
  return fs.readFileSync(filePath, 'utf-8')
}

function loadCSVSummary(): DataSummary {
  const dataDir = path.join(process.cwd(), 'src', 'data')

  const reviewsRaw = fs.readFileSync(path.join(dataDir, 'reviews_sample.csv'), 'utf-8')
  const adsRaw = fs.readFileSync(path.join(dataDir, 'ads_sample.csv'), 'utf-8')
  const keywordsRaw = fs.readFileSync(path.join(dataDir, 'keywords_sample.csv'), 'utf-8')

  return {
    reviews: summarizeReviews(parseCSV(reviewsRaw)),
    ads: summarizeAds(parseCSV(adsRaw)),
    keywords: summarizeKeywords(parseCSV(keywordsRaw)),
  }
}

export function assembleMasterContext(): string {
  const brand = loadContext('brand.md')
  const product = loadContext('product.md')
  const persona = loadContext('persona.md')
  const kpiRaw = loadContext('kpi.json')
  const kpi = JSON.parse(kpiRaw)
  const data = loadCSVSummary()

  const systemPromptPath = path.join(process.cwd(), 'src', 'prompts', 'system_prompt.md')
  const systemPrompt = fs.readFileSync(systemPromptPath, 'utf-8')

  return `${systemPrompt}

---

## Master Context

### ブランド情報
${brand}

### 商品情報
${product}

### ペルソナ
${persona}

### KPI設定
現状CPA: ${kpi.primary_kpis.CPA.current}円 → 目標: ${kpi.primary_kpis.CPA.target}円
現状CVR: ${kpi.primary_kpis.CVR.current}% → 目標: ${kpi.primary_kpis.CVR.target}%
現状ROAS: ${kpi.primary_kpis.ROAS.current}% → 目標: ${kpi.primary_kpis.ROAS.target}%
現状定期転換率: ${kpi.primary_kpis.subscription_rate.current}% → 目標: ${kpi.primary_kpis.subscription_rate.target}%
フォーカス: ${kpi.focus_note}

---

## データフィードバック（最新CSV要約）

### 口コミ傾向（${data.reviews.total_count}件・平均${data.reviews.avg_rating}点）
**好評点（ポジティブテーマ）:**
${data.reviews.positive_themes.map(t => `- ${t}`).join('\n')}

**課題点（ネガティブテーマ）:**
${data.reviews.negative_themes.map(t => `- ${t}`).join('\n')}

**代表的な口コミ:**
${data.reviews.top_quotes.map(q => `> ${q}`).join('\n')}

### 広告パフォーマンス
- 最も効果的なチャネル: ${data.ads.best_channel}
- 最も効果的な広告タイプ: ${data.ads.best_ad_type}
- 高CVR見出し:
${data.ads.best_performing_headlines.map(h => `  - 「${h}」`).join('\n')}
- 平均CTR: ${data.ads.avg_ctr}% / 平均CVR: ${data.ads.avg_cvr}% / 平均CPA: ${data.ads.avg_cpa}円

### キーワードインサイト
- 高転換ポテンシャルキーワード:
${data.keywords.high_potential.map(k => `  - ${k}`).join('\n')}
- 情報収集系（コンテンツ活用）: ${data.keywords.informational.join(', ')}
`
}
