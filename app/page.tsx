'use client'

import { useState } from 'react'

// --- Types ---
type OutputType = 'brief' | 'sns' | 'faq'
type AppState = 'idle' | 'loading' | 'clarification' | 'result' | 'evaluating' | 'evaluated'

interface MissingInfoResult {
  can_generate: false
  missing_fields: string[]
  follow_up_questions: Record<string, string>
}

interface ComplianceViolation {
  category: string
  severity: 'critical' | 'high' | 'medium'
  matched_text: string
  rewrite_suggestion?: string
}

interface ComplianceResult {
  passed: boolean
  is_critical: boolean
  violations: ComplianceViolation[]
  warnings: string[]
}

interface GenerateResult {
  output_type: OutputType
  parsed_output: Record<string, unknown> | null
  schema_valid: boolean
  is_fallback: boolean
  compliance: ComplianceResult
  master_context_used: string
  model: string
  temperature: number
  timestamp: string
  retry_count: number
}

interface EvaluationCriteria {
  schema_valid: boolean
  required_fields_valid: boolean
  kpi_present: boolean
  next_actions_present: boolean
  compliance_safe: boolean
}

interface RunResult {
  run_index: number
  criteria: EvaluationCriteria
  passed: boolean
  score: number
}

interface EvaluationReport {
  passed_runs: number
  overall_passed: boolean
  pass_rate: number
  runs: RunResult[]
  summary: Record<string, number>
  representative_output: GenerateResult | null
  representative_run_index?: number
}

// --- Static Context Definitions (for center panel display) ---
const CONTEXT_LAYERS = [
  { id: 'brand', label: 'ブランド', detail: 'ナチュラルケアラボ — トーン・NG表現・差別化', color: 'blue' },
  { id: 'product', label: '商品', detail: '薬用スカルプエッセンス — 有効成分・効能効果範囲', color: 'green' },
  { id: 'persona', label: 'ペルソナ', detail: '田中誠（42歳）— 購買心理・検索行動・不安', color: 'purple' },
  { id: 'kpi', label: 'KPI', detail: 'CPA 5800→4000円 / CVR 1.4→2.5%', color: 'orange' },
  { id: 'csv', label: 'CSVデータ', detail: 'レビュー10件・広告10件・KW15件 → 要約反映', color: 'teal' },
]

const SCHEMA_INFO: Record<OutputType, { fields: string[]; constraints: string[] }> = {
  brief: {
    fields: ['target', 'appeal_axis', 'kpi', 'measures', 'rationale', 'next_actions'],
    constraints: ['appeal_axis: 2〜5項目', 'measures: 2件以上', 'rationale: 40文字以上'],
  },
  sns: {
    fields: ['hook', 'body', 'cta', 'hashtags', 'avoided_expressions', 'compliance_check'],
    constraints: ['hook: 15〜120文字', 'body: 80〜600文字', 'hashtags: 3〜10個'],
  },
  faq: {
    fields: ['json_ld (@FAQPage)', 'faq_count', 'target_keywords', 'compliance_check'],
    constraints: ['mainEntity: 3件以上', 'FAQPage形式', '各回答: 30文字以上'],
  },
}

const COMPLIANCE_RULES = [
  { label: '断定表現', severity: 'critical', example: '「必ず生える」「治る」' },
  { label: '医薬品的効能示唆', severity: 'critical', example: '「AGA治療」「処方不要」' },
  { label: '効果保証', severity: 'high', example: '「効果を保証」「全員に効果」' },
  { label: '比較優良表現', severity: 'high', example: '「日本一」「No.1」「最強」' },
  { label: '過度な期待喚起', severity: 'medium', example: '「劇的に」「みるみる」「即効」' },
]

const PLACEHOLDER_EXAMPLES: Record<OutputType, string> = {
  brief: '例: 定期購入転換を高めるマーケティングブリーフを作ってください。ターゲットは40代男性・育毛剤初心者。CPA 4000円・CVR 2.5%を目指す。',
  sns: '例: 定期購入転換を高めたいInstagram投稿案を作ってください。ターゲットは40代男性・育毛剤初心者。CVR 2.5%を目指す。',
  faq: '例: 薬用スカルプエッセンスのよくある質問ページ用FAQを作ってください。ターゲットは40代男性・育毛剤初心者。SEO対策用JSON-LD形式で。',
}

const EVAL_CRITERIA_LABELS: Record<string, string> = {
  schema_valid: 'Schema準拠',
  required_fields_valid: '必須フィールド充足',
  kpi_present: 'KPI設定あり',
  next_actions_present: '実行アクションあり',
  compliance_safe: '薬機法安全',
}

// --- Helper Components ---
function Badge({ children, color }: { children: React.ReactNode; color: string }) {
  const colorMap: Record<string, string> = {
    blue: 'bg-blue-100 text-blue-800',
    green: 'bg-green-100 text-green-800',
    purple: 'bg-purple-100 text-purple-800',
    orange: 'bg-orange-100 text-orange-800',
    teal: 'bg-teal-100 text-teal-800',
    gray: 'bg-gray-100 text-gray-700',
  }
  return (
    <span className={`inline-block text-xs font-medium px-2 py-0.5 rounded ${colorMap[color] ?? colorMap.gray}`}>
      {children}
    </span>
  )
}

function SeverityBadge({ severity }: { severity: string }) {
  const map: Record<string, string> = {
    critical: 'bg-red-100 text-red-800',
    high: 'bg-orange-100 text-orange-800',
    medium: 'bg-yellow-100 text-yellow-800',
  }
  return <span className={`text-xs font-medium px-1.5 py-0.5 rounded ${map[severity] ?? ''}`}>{severity}</span>
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h3 className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">{children}</h3>
}

function Panel({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`bg-white border border-gray-200 rounded-lg p-4 ${className}`}>
      {children}
    </div>
  )
}

// --- Main Page ---
export default function Home() {
  const [userRequest, setUserRequest] = useState('')
  const [outputType, setOutputType] = useState<OutputType>('brief')
  const [appState, setAppState] = useState<AppState>('idle')
  const [missingInfo, setMissingInfo] = useState<MissingInfoResult | null>(null)
  const [result, setResult] = useState<GenerateResult | null>(null)
  const [evalReport, setEvalReport] = useState<EvaluationReport | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function handleGenerate() {
    if (!userRequest.trim()) return
    setAppState('loading')
    setError(null)
    setMissingInfo(null)
    setResult(null)
    setEvalReport(null)

    try {
      const res = await fetch('/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_request: userRequest, output_type: outputType }),
      })
      const json = await res.json()

      if (json.type === 'clarification_needed') {
        setMissingInfo(json.data)
        setAppState('clarification')
      } else if (json.type === 'success') {
        setResult(json.data)
        setAppState('result')
      } else {
        setError(json.error ?? '不明なエラー')
        setAppState('idle')
      }
    } catch {
      setError('通信エラーが発生しました')
      setAppState('idle')
    }
  }

  async function handleEvaluate() {
    if (!userRequest.trim()) return
    setAppState('evaluating')
    setError(null)
    setEvalReport(null)

    try {
      const res = await fetch('/api/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_request: userRequest, output_type: outputType }),
      })
      const json = await res.json()

      if (json.type === 'evaluation_complete') {
        const report = json.data as EvaluationReport
        // representative_output に対応する run_index を特定して付与
        const repRun = report.runs.reduce((best, r) => r.score > best.score ? r : best, report.runs[0])
        report.representative_run_index = repRun?.run_index
        setEvalReport(report)
        setResult(report.representative_output)
        setAppState('evaluated')
      } else {
        setError(json.error ?? '評価エラー')
        setAppState('idle')
      }
    } catch {
      setError('通信エラーが発生しました')
      setAppState('idle')
    }
  }

  const isLoading = appState === 'loading' || appState === 'evaluating'

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col">
      {/* Header */}
      <header className="bg-white border-b border-gray-200 px-6 py-3 flex items-center justify-between">
        <div>
          <h1 className="text-sm font-bold text-gray-900">AI Marketing Brain</h1>
          <p className="text-xs text-gray-400">ナチュラルケアラボ / 薬用スカルプエッセンス — AI運用設計デモ</p>
        </div>
        <div className="flex items-center gap-2 text-xs text-gray-500 flex-shrink-0">
          <span className="w-2 h-2 rounded-full bg-green-400 inline-block"></span>
          claude-sonnet-4-6
        </div>
      </header>

      {/* 3-Column Layout */}
      <div className="flex flex-col md:flex-row md:flex-1 md:overflow-hidden md:h-[calc(100vh-57px)]">

        {/* ===== LEFT: Input ===== */}
        <aside className="w-full md:w-72 md:flex-shrink-0 border-b md:border-b-0 md:border-r border-gray-200 bg-white flex flex-col md:overflow-y-auto">
          <div className="p-4 flex flex-col gap-4 flex-1">
            <div>
              <SectionTitle>出力タイプ</SectionTitle>
              <div className="flex flex-col gap-1">
                {(['brief', 'sns', 'faq'] as OutputType[]).map(type => (
                  <label key={type} className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="output_type"
                      value={type}
                      checked={outputType === type}
                      onChange={() => setOutputType(type)}
                      className="accent-indigo-600"
                    />
                    <span className="text-sm text-gray-700">
                      {type === 'brief' ? 'マーケティングブリーフ' : type === 'sns' ? 'SNS投稿案' : 'FAQ Schema（JSON-LD）'}
                    </span>
                  </label>
                ))}
              </div>
            </div>

            <div className="flex-1 flex flex-col">
              <SectionTitle>リクエスト入力</SectionTitle>
              <textarea
                className="flex-1 min-h-40 w-full border border-gray-300 rounded-md p-3 text-sm text-gray-800 resize-none focus:outline-none focus:ring-2 focus:ring-indigo-500"
                placeholder={PLACEHOLDER_EXAMPLES[outputType]}
                value={userRequest}
                onChange={e => setUserRequest(e.target.value)}
                disabled={isLoading}
              />
            </div>

            {/* Clarification Box */}
            {appState === 'clarification' && missingInfo && (
              <div className="bg-yellow-50 border border-yellow-200 rounded-md p-3">
                <p className="text-xs font-bold text-yellow-800 mb-2">情報不足 — 以下を補足してください</p>
                <ul className="space-y-1">
                  {missingInfo.missing_fields.map(field => (
                    <li key={field} className="text-xs text-yellow-900">
                      <span className="font-medium">[{field}]</span>{' '}
                      {missingInfo.follow_up_questions[field]}
                    </li>
                  ))}
                </ul>
                <p className="text-xs text-yellow-600 mt-2">↑ 上記を入力欄に追記して再送してください</p>
              </div>
            )}

            {error && (
              <div className="bg-red-50 border border-red-200 rounded-md p-3 text-xs text-red-700">{error}</div>
            )}

            <div className="flex flex-col gap-2">
              <button
                onClick={handleGenerate}
                disabled={isLoading || !userRequest.trim()}
                className="w-full bg-indigo-600 text-white text-sm font-medium py-2 rounded-md hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                {appState === 'loading' ? '生成中…' : '生成する'}
              </button>
              <button
                onClick={handleEvaluate}
                disabled={isLoading || !userRequest.trim()}
                className="w-full bg-gray-800 text-white text-sm font-medium py-2 rounded-md hover:bg-gray-900 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                {appState === 'evaluating' ? '評価中（5回実行）…' : '評価ループ実行（×5）'}
              </button>
            </div>
          </div>
        </aside>

        {/* ===== CENTER: Context & Constraints ===== */}
        <div className="w-full md:w-80 md:flex-shrink-0 border-b md:border-b-0 md:border-r border-gray-200 bg-gray-50 md:overflow-y-auto">
          <div className="p-4 flex flex-col gap-4">
            <div>
              <SectionTitle>使用 Master Context</SectionTitle>
              <div className="flex flex-col gap-2">
                {CONTEXT_LAYERS.map(ctx => (
                  <div key={ctx.id} className="flex items-start gap-2">
                    <Badge color={ctx.color}>{ctx.label}</Badge>
                    <span className="text-xs text-gray-600 leading-tight">{ctx.detail}</span>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <SectionTitle>適用 Schema — {outputType}</SectionTitle>
              <Panel className="bg-white">
                <p className="text-xs font-medium text-gray-700 mb-1">必須フィールド</p>
                <div className="flex flex-wrap gap-1 mb-2">
                  {SCHEMA_INFO[outputType].fields.map(f => (
                    <code key={f} className="text-xs bg-gray-100 text-gray-700 px-1.5 py-0.5 rounded">{f}</code>
                  ))}
                </div>
                <p className="text-xs font-medium text-gray-700 mb-1">制約</p>
                <ul className="text-xs text-gray-600 space-y-0.5">
                  {SCHEMA_INFO[outputType].constraints.map(c => (
                    <li key={c} className="before:content-['·'] before:mr-1">{c}</li>
                  ))}
                </ul>
              </Panel>
            </div>

            <div>
              <SectionTitle>薬機法チェックルール</SectionTitle>
              <div className="flex flex-col gap-1.5">
                {COMPLIANCE_RULES.map(rule => (
                  <div key={rule.label} className="flex items-start gap-2">
                    <SeverityBadge severity={rule.severity} />
                    <div>
                      <p className="text-xs font-medium text-gray-800">{rule.label}</p>
                      <p className="text-xs text-gray-500">{rule.example}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <SectionTitle>評価基準（5回実行 / 4合格ルール）</SectionTitle>
              <div className="flex flex-col gap-1">
                {Object.entries(EVAL_CRITERIA_LABELS).map(([key, label]) => (
                  <div key={key} className="flex items-center gap-2 text-xs text-gray-600">
                    <span className="w-2 h-2 rounded-full bg-gray-300 inline-block flex-shrink-0"></span>
                    {label}
                  </div>
                ))}
              </div>
              <p className="text-xs text-gray-400 mt-2">5項目中 4項目以上 true = 1回合格<br/>5回中 4回以上合格 = 総合合格</p>
            </div>
          </div>
        </div>

        {/* ===== RIGHT: Output ===== */}
        <main className="w-full md:flex-1 overflow-y-auto">
          <div className="p-4 flex flex-col gap-4 max-w-3xl">

            {/* Idle state */}
            {appState === 'idle' && (
              <div className="flex items-center justify-center h-64 text-gray-400 text-sm">
                左の入力欄にリクエストを入力して「生成する」を押してください
              </div>
            )}

            {/* Loading */}
            {(appState === 'loading' || appState === 'evaluating') && (
              <div className="flex items-center justify-center h-64">
                <div className="text-center">
                  <div className="w-8 h-8 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto mb-3"></div>
                  <p className="text-sm text-gray-600">
                    {appState === 'evaluating' ? '5回実行中… しばらくお待ちください' : '生成中…'}
                  </p>
                </div>
              </div>
            )}

            {/* Evaluation Report */}
            {appState === 'evaluated' && evalReport && (
              <>
                <Panel>
                  <div className="flex items-center justify-between mb-3">
                    <h2 className="text-sm font-bold text-gray-900">評価ループ結果</h2>
                    <span className={`text-sm font-bold px-3 py-1 rounded-full ${evalReport.overall_passed ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'}`}>
                      {evalReport.overall_passed ? '✓ 合格' : '✗ 不合格'} {evalReport.passed_runs}/5
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs border-collapse">
                      <thead>
                        <tr className="bg-gray-50">
                          <th className="text-left p-2 border border-gray-200 font-medium text-gray-600">Run</th>
                          {Object.values(EVAL_CRITERIA_LABELS).map(label => (
                            <th key={label} className="text-center p-2 border border-gray-200 font-medium text-gray-600 whitespace-nowrap">{label}</th>
                          ))}
                          <th className="text-center p-2 border border-gray-200 font-medium text-gray-600">スコア</th>
                          <th className="text-center p-2 border border-gray-200 font-medium text-gray-600">合否</th>
                        </tr>
                      </thead>
                      <tbody>
                        {evalReport.runs.map(run => (
                          <tr key={run.run_index} className={run.passed ? 'bg-green-50' : 'bg-red-50'}>
                            <td className="p-2 border border-gray-200 font-medium">#{run.run_index}</td>
                            {Object.keys(EVAL_CRITERIA_LABELS).map(key => (
                              <td key={key} className="text-center p-2 border border-gray-200">
                                {run.criteria[key as keyof EvaluationCriteria] ? '✓' : '✗'}
                              </td>
                            ))}
                            <td className="text-center p-2 border border-gray-200 font-bold">{run.score}/5</td>
                            <td className="text-center p-2 border border-gray-200">
                              <span className={`font-bold ${run.passed ? 'text-green-700' : 'text-red-600'}`}>
                                {run.passed ? '合格' : '不合格'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className="bg-gray-100 font-medium">
                          <td className="p-2 border border-gray-200 text-gray-600">合計</td>
                          {Object.keys(EVAL_CRITERIA_LABELS).map(key => (
                            <td key={key} className="text-center p-2 border border-gray-200 text-gray-700">
                              {evalReport.summary[`${key}_count`]}/5
                            </td>
                          ))}
                          <td className="text-center p-2 border border-gray-200"></td>
                          <td className="text-center p-2 border border-gray-200 text-gray-700">{evalReport.pass_rate}%</td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </Panel>
              </>
            )}

            {/* Result Output */}
            {result && (appState === 'result' || appState === 'evaluated') && (
              <>
                {/* 検証サマリー（Schema + Compliance を分離表示） */}
                <Panel>
                  <div className="flex items-center justify-between mb-3">
                    <SectionTitle>
                      出力検証
                      {appState === 'evaluated' && evalReport?.representative_run_index != null && (
                        <span className="ml-2 text-gray-400 font-normal normal-case">
                          — Run #{evalReport.representative_run_index} の代表出力
                        </span>
                      )}
                    </SectionTitle>
                    <div className="flex items-center gap-1.5 text-xs text-gray-500">
                      <span>temp: {result.temperature}</span>
                      {result.retry_count > 0 && (
                        <span className="text-orange-500 font-medium bg-orange-50 px-1.5 py-0.5 rounded">
                          リトライ {result.retry_count}回
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Schema / Compliance 2列バッジ */}
                  {(() => {
                    const c = result.compliance
                    const hasViolations = c.violations.length > 0
                    // critical: critical違反あり / warning: passed=true だが violations あり / safe: violations なし
                    const complianceState = c.is_critical ? 'critical' : hasViolations ? 'warning' : 'safe'
                    return (
                      <>
                        <div className="grid grid-cols-2 gap-2 mb-3">
                          <div className={`rounded-md p-2 text-center text-xs font-bold ${result.schema_valid ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-700'}`}>
                            {result.schema_valid ? '✓ Schema 準拠' : '✗ Schema 違反'}
                          </div>
                          <div className={`rounded-md p-2 text-center text-xs font-bold ${
                            complianceState === 'safe'     ? 'bg-green-100 text-green-800' :
                            complianceState === 'warning'  ? 'bg-yellow-100 text-yellow-800' :
                                                             'bg-red-100 text-red-700'
                          }`}>
                            {complianceState === 'safe'    ? '✓ Compliance 安全' :
                             complianceState === 'warning' ? '⚠ Compliance 警告あり' :
                                                             '✗ Compliance CRITICAL'}
                          </div>
                        </div>

                        {/* 失敗理由の詳細 */}
                        {!result.schema_valid && (
                          <div className="mb-2 p-2 bg-red-50 border border-red-200 rounded text-xs text-red-700">
                            <span className="font-bold">Schema違反: </span>
                            JSONが指定の構造に一致していません。リトライで自動修正を試みました。
                          </div>
                        )}
                        {result.is_fallback && (
                          <div className="mb-2 p-2 bg-gray-100 border border-gray-300 rounded text-xs text-gray-600">
                            <span className="font-bold">Fallback使用: </span>
                            全試行でJSON生成に失敗したため、安全な定型出力を使用しています。
                          </div>
                        )}
                        {hasViolations && (
                          <div className={`mb-2 p-2 rounded border ${c.is_critical ? 'bg-red-50 border-red-200' : 'bg-yellow-50 border-yellow-200'}`}>
                            <p className={`text-xs font-bold mb-1 ${c.is_critical ? 'text-red-800' : 'text-yellow-800'}`}>
                              薬機法チェック — 検出 {c.violations.length}件:
                            </p>
                            <ul className="space-y-1">
                              {c.violations.map((v, i) => (
                                <li key={i} className="text-xs">
                                  <SeverityBadge severity={v.severity} />
                                  <span className="ml-1 text-gray-800">{v.category}: 「{v.matched_text}」</span>
                                  {v.rewrite_suggestion && (
                                    <span className="text-blue-600 ml-1">→ 「{v.rewrite_suggestion}」</span>
                                  )}
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {complianceState === 'safe' && (
                          <p className="text-xs text-green-700 mb-2">薬機法違反なし</p>
                        )}
                      </>
                    )
                  })()}
                </Panel>

                {/* 出力内容 */}
                <Panel>
                  <SectionTitle>生成出力</SectionTitle>
                  {result.parsed_output ? (
                    <OutputRenderer outputType={result.output_type} data={result.parsed_output} />
                  ) : (
                    <p className="text-xs text-red-600">JSON抽出失敗 — Schemaに準拠していない可能性があります</p>
                  )}
                </Panel>
              </>
            )}

          </div>
        </main>
      </div>
    </div>
  )
}

// --- Output Renderer: Schemaごとに構造化表示 ---
function OutputRenderer({ outputType, data }: { outputType: OutputType; data: Record<string, unknown> }) {
  if (outputType === 'brief') return <BriefOutput data={data} />
  if (outputType === 'sns') return <SNSOutput data={data} />
  if (outputType === 'faq') return <FAQOutput data={data} />
  return null
}

// BriefOutput: flat schema対応（target/kpi=string、measures/appeal_axis/next_actions=string[]）
function BriefOutput({ data }: { data: Record<string, unknown> }) {
  const appealAxis = data.appeal_axis as string[] | undefined
  const measures = data.measures as string[] | undefined
  const nextActions = data.next_actions as string[] | undefined

  return (
    <div className="space-y-3 text-sm">
      <FieldBlock label="ターゲット">
        <p className="text-gray-800 text-xs leading-relaxed">{String(data.target ?? '')}</p>
      </FieldBlock>
      <FieldBlock label="訴求軸">
        <div className="flex flex-wrap gap-1">
          {appealAxis?.map((a, i) => <Badge key={i} color="blue">{a}</Badge>)}
        </div>
      </FieldBlock>
      <FieldBlock label="KPI">
        <p className="text-xs text-indigo-700 font-medium">{String(data.kpi ?? '')}</p>
      </FieldBlock>
      <FieldBlock label="施策">
        <ul className="text-xs space-y-1.5">
          {measures?.map((m, i) => (
            <li key={i} className="border border-gray-200 rounded p-2 text-gray-700 leading-relaxed">
              <span className="font-bold text-gray-400 mr-1">{i + 1}.</span>{m}
            </li>
          ))}
        </ul>
      </FieldBlock>
      <FieldBlock label="根拠">
        <p className="text-xs text-gray-700 leading-relaxed">{String(data.rationale ?? '')}</p>
      </FieldBlock>
      <FieldBlock label="Next Actions">
        <ul className="text-xs space-y-1">
          {nextActions?.map((a, i) => (
            <li key={i} className="flex gap-2">
              <span className="text-indigo-500 font-bold flex-shrink-0">{i + 1}.</span>
              <span>{a}</span>
            </li>
          ))}
        </ul>
      </FieldBlock>
    </div>
  )
}

function SNSOutput({ data }: { data: Record<string, unknown> }) {
  const hashtags = data.hashtags as string[] | undefined
  const avoided = data.avoided_expressions as string[] | undefined
  const compliance = data.compliance_check as Record<string, unknown> | undefined

  return (
    <div className="space-y-3 text-sm">
      <FieldBlock label={`プラットフォーム: ${data.platform}`}>
        <div className="bg-gray-50 border border-gray-200 rounded-md p-3 space-y-2">
          <div>
            <p className="text-xs text-gray-500 font-medium mb-0.5">フック</p>
            <p className="text-gray-900 font-medium">{String(data.hook ?? '')}</p>
          </div>
          <div>
            <p className="text-xs text-gray-500 font-medium mb-0.5">本文</p>
            <p className="text-gray-800 text-sm leading-relaxed whitespace-pre-line">{String(data.body ?? '')}</p>
          </div>
          <div>
            <p className="text-xs text-gray-500 font-medium mb-0.5">CTA</p>
            <p className="text-indigo-700 font-medium">{String(data.cta ?? '')}</p>
          </div>
          <div className="flex flex-wrap gap-1">
            {hashtags?.map((tag, i) => (
              <span key={i} className="text-xs text-blue-600">{tag}</span>
            ))}
          </div>
        </div>
      </FieldBlock>
      <FieldBlock label="回避したNG表現">
        <div className="flex flex-wrap gap-1">
          {avoided && avoided.length > 0
            ? avoided.map((e, i) => <Badge key={i} color="gray">「{e}」</Badge>)
            : <span className="text-xs text-gray-500">なし</span>}
        </div>
      </FieldBlock>
      {compliance && (
        <FieldBlock label="投稿内薬機法チェック">
          <span className={`text-xs font-bold ${compliance.passed ? 'text-green-700' : 'text-red-600'}`}>
            {compliance.passed ? '✓ OK' : '⚠ 要確認'}
          </span>
        </FieldBlock>
      )}
      <FieldBlock label="コピー戦略の根拠">
        <p className="text-xs text-gray-700 leading-relaxed">{String(data.rationale ?? '')}</p>
      </FieldBlock>
    </div>
  )
}

function FAQOutput({ data }: { data: Record<string, unknown> }) {
  const jsonLd = data.json_ld as Record<string, unknown> | undefined
  const entities = jsonLd?.mainEntity as Record<string, unknown>[] | undefined
  const keywords = data.target_keywords as string[] | undefined

  return (
    <div className="space-y-3 text-sm">
      <FieldBlock label={`FAQ ${data.faq_count}件 — JSON-LD`}>
        <div className="space-y-2">
          {entities?.map((q, i) => {
            const answer = q.acceptedAnswer as Record<string, string> | undefined
            return (
              <div key={i} className="border border-gray-200 rounded-md p-2 text-xs">
                <p className="font-medium text-gray-900 mb-1">Q. {String(q.name ?? '')}</p>
                <p className="text-gray-700 leading-relaxed">A. {answer?.text}</p>
              </div>
            )
          })}
        </div>
      </FieldBlock>
      <FieldBlock label="対象キーワード">
        <div className="flex flex-wrap gap-1">
          {keywords?.map((kw, i) => <Badge key={i} color="gray">{kw}</Badge>)}
        </div>
      </FieldBlock>
      <FieldBlock label="選定根拠">
        <p className="text-xs text-gray-700 leading-relaxed">{String(data.rationale ?? '')}</p>
      </FieldBlock>
      <FieldBlock label="JSON-LD（コピー用）">
        <pre className="text-xs bg-gray-900 text-green-400 p-3 rounded overflow-x-auto">
          {JSON.stringify(jsonLd, null, 2)}
        </pre>
      </FieldBlock>
    </div>
  )
}

function FieldBlock({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="text-xs font-bold text-gray-500 uppercase tracking-wide mb-1">{label}</p>
      {children}
    </div>
  )
}
