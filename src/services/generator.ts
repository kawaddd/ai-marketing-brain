import Anthropic from '@anthropic-ai/sdk'
import fs from 'fs'
import path from 'path'
import Ajv, { ErrorObject } from 'ajv'
import { assembleMasterContext } from './contextAssembler'
import { checkCompliance, ComplianceResult } from './complianceChecker'

export type OutputType = 'brief' | 'sns' | 'faq'

export interface GenerateRequest {
  user_request: string
  output_type: OutputType
  temperature?: number
}

export interface GenerateResult {
  output_type: OutputType
  raw_output: string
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

// --- Missing Info Detection ---

type MissingField = 'product' | 'target' | 'objective' | 'kpi'

export interface MissingInfoResult {
  can_generate: false
  missing_fields: MissingField[]
  follow_up_questions: Record<MissingField, string>
}

interface FieldRule {
  positive_patterns: RegExp[]
  negative_patterns: RegExp[]
  question: string
}

const FIELD_RULES: Record<MissingField, FieldRule> = {
  product: {
    positive_patterns: [
      /薬用スカルプ|スカルプエッセンス|育毛|商品|製品|アイテム|エッセンス/i,
    ],
    negative_patterns: [
      /商品.*わからない|商品.*未定|何の商品|product.*unknown/i,
    ],
    question: '対象商品を教えてください。（例：薬用スカルプエッセンス）',
  },
  target: {
    positive_patterns: [
      /\d+代|男性|女性|ターゲット|ペルソナ|ユーザー|顧客|層|初心者|敏感肌/i,
    ],
    negative_patterns: [
      /ターゲット.*不明|ターゲット.*なし|誰でも|target.*unknown/i,
    ],
    question: 'ターゲット層を教えてください。（例：30〜40代・抜け毛が気になり始めた男性）',
  },
  objective: {
    positive_patterns: [
      /新規|獲得|認知|転換|定期|リテンション|CVR|CPA|ROAS|投稿|ブリーフ|FAQ|目的|目標|施策/i,
    ],
    negative_patterns: [
      /目的.*不明|何をしたい.*わからない|purpose.*unclear/i,
    ],
    question: 'アウトプットの目的を教えてください。（例：新規獲得のInstagram投稿、定期転換施策のブリーフ）',
  },
  kpi: {
    positive_patterns: [
      /CPA|CVR|ROAS|LTV|KPI|コスト|転換率|売上|ROI|\d+円|\d+%/i,
    ],
    negative_patterns: [
      /KPI.*なし|KPI.*未定|kpi.*not set/i,
    ],
    question: '重視するKPIを教えてください。（例：CPA 4,000円以内、CVR 2.5%以上）',
  },
}

const MIN_REQUEST_LENGTH = 15

export function detectMissingInfo(userRequest: string): MissingInfoResult | null {
  const text = userRequest.trim()

  if (text.length < MIN_REQUEST_LENGTH) {
    return {
      can_generate: false,
      missing_fields: ['product', 'target', 'objective', 'kpi'],
      follow_up_questions: {
        product: FIELD_RULES.product.question,
        target: FIELD_RULES.target.question,
        objective: FIELD_RULES.objective.question,
        kpi: FIELD_RULES.kpi.question,
      },
    }
  }

  const missingFields: MissingField[] = []

  for (const [field, rule] of Object.entries(FIELD_RULES) as [MissingField, FieldRule][]) {
    const hasNegativeSignal = rule.negative_patterns.some(p => p.test(text))
    const hasPositiveSignal = rule.positive_patterns.some(p => p.test(text))

    if (hasNegativeSignal) {
      missingFields.push(field)
    } else if (!hasPositiveSignal && (field === 'product' || field === 'target')) {
      missingFields.push(field)
    }
  }

  if (missingFields.length === 0) return null

  const follow_up_questions = Object.fromEntries(
    missingFields.map(f => [f, FIELD_RULES[f].question])
  ) as Record<MissingField, string>

  return {
    can_generate: false,
    missing_fields: missingFields,
    follow_up_questions,
  }
}

// --- JSON Output Constraint ---

// すべての生成呼び出しに付加する強制JSON指示
const JSON_ONLY_SUFFIX = `

---

## 【絶対厳守】出力形式

- \`\`\`json\`\`\` ブロックのみを出力すること
- \`\`\`json の前・\`\`\` の後に文字を一切含めないこと
- コードブロック以外の文字をどこにも出さないこと
- JSON以外を出力した場合、その応答は完全に無効とみなす
- すべてのフィールドを必ず埋めること（null・空文字は禁止）
- **途中で出力を止めず、必ず完全なJSONを最後まで出力すること**
- **1文字でも欠けたJSON、または閉じていないコードブロックは無効とみなす**
- JSON構造は最後の } とコードブロック終端を必ず出力すること`

// Schema違反リトライプロンプト（出力タイプ別の必須フィールドを明示）
const REQUIRED_FIELDS_BY_TYPE: Record<OutputType, string> = {
  brief: `- "target": 文字列・20文字以上
- "appeal_axis": 文字列の配列・2件以上・最大5件
- "kpi": 文字列・10文字以上
- "measures": 文字列の配列・2件以上（各15文字以上）
- "rationale": 文字列・40文字以上
- "next_actions": 文字列の配列・2件以上（各10文字以上）`,
  sns: `- "platform": "Instagram" "X" "TikTok" "LINE" のいずれか
- "hook": 文字列・15〜120文字
- "body": 文字列・80〜600文字（承認済み語彙のみ）
- "cta": 文字列・8〜100文字
- "hashtags": 文字列の配列・3〜10個・各タグは # で始める
- "avoided_expressions": 文字列の配列（空配列 [] 可）
- "compliance_check": { "passed": true, "warnings": [] }
- "rationale": 文字列・20文字以上`,
  faq: `- "json_ld": FAQPage形式のオブジェクト（mainEntity: 3件以上）
- "faq_count": 整数・3以上
- "target_keywords": 文字列の配列・1件以上
- "compliance_check": { "passed": true, "warnings": [] }
- "rationale": 文字列・20文字以上`,
}

function buildRetryPrompt(
  originalPrompt: string,
  outputType: OutputType,
  errors: ErrorObject[],
  attemptNumber: number
): string {
  const errorSummary = errors.length > 0
    ? errors.slice(0, 5).map(e => `- ${e.instancePath || '(root)'}: ${e.message}`).join('\n')
    : '- 不明なSchema違反（JSONの構造を再確認すること）'

  return `前回はSchema違反です。必ず完全一致させてください。

## 再生成指示（試行 ${attemptNumber}/3）

${originalPrompt}

---

## ✗ 前回のSchema違反エラー（これをすべて修正せよ）
${errorSummary}

## 必須フィールド（すべて非空で埋めること）
${REQUIRED_FIELDS_BY_TYPE[outputType]}

## 出力（これのみ）
\`\`\`json
{ ... }
\`\`\``
}

// JSON抽出失敗時のリトライプロンプト
function buildNoJSONRetryPrompt(originalPrompt: string, attemptNumber: number): string {
  return `JSONが抽出できませんでした。必ず完全なJSONを最後まで出力してください。

## 再生成指示（試行 ${attemptNumber}/3）

${originalPrompt}

---

## ✗ 前回の失敗理由
JSONコードブロックが検出できませんでした。
原因: 出力が途中で切れた / コードブロックが閉じていない / JSON以外のテキストが含まれている

## 必ず守ること
1. \`\`\`json から始めること
2. JSONを最後まで出力してから \`\`\` で閉じること
3. JSON構造の途中で止まらないこと
4. \`\`\`json と \`\`\` の間以外に文字を出さないこと

## 出力（これのみ）
\`\`\`json
{ ... }（完全なJSONを最後まで）
\`\`\``
}

// SNS生成でcomplianceリトライが必要か判定
function needsComplianceRetry(outputType: OutputType, compliance: ComplianceResult): boolean {
  if (outputType !== 'sns') return false
  if (compliance.is_critical) return true
  const highCount = compliance.violations.filter(v => v.severity === 'high').length
  return highCount >= 2
}

// Compliance違反を理由としたリトライプロンプト
function buildComplianceRetryPrompt(
  originalPrompt: string,
  compliance: ComplianceResult,
  attemptNumber: number
): string {
  const violationList = compliance.violations
    .map(v => {
      const rewrite = v.rewrite_suggestion ? ` → 代替: 「${v.rewrite_suggestion}」` : ''
      return `- 「${v.matched_text}」（${v.category}・${v.severity}）${rewrite}`
    })
    .join('\n')

  return `前回の出力に薬機法違反表現が含まれていました。それらを除いて再生成してください。

## 再生成指示（試行 ${attemptNumber}/3）

${originalPrompt}

---

## ✗ 前回検出された薬機法違反（これらを絶対に使わないこと）
${violationList}

## 代替表現の方針（必ずこれを使え）
- 「〜をサポートする」「〜に働きかける」「〜を整える」
- 「継続ケアで」「3ヶ月続けて」「毎日の習慣に」
- 「低刺激処方」「敏感肌でも使いやすい」「パラベン無添加」
- 断定・保証・比較・即効の表現を一切含めないこと

## 出力（これのみ）
\`\`\`json
{ ... }
\`\`\``
}

// --- Schema Validation with Error Details ---

function validateSchemaWithErrors(data: unknown, schema: object): { valid: boolean; errors: ErrorObject[] } {
  const ajv = new Ajv({ allErrors: true })
  const validate = ajv.compile(schema)
  const valid = validate(data) as boolean
  return { valid, errors: validate.errors ?? [] }
}

// --- JSON Extraction ---
// 優先順位: 1. ```json``` 2. ``` ``` 3. { から } まで

function extractJSON(text: string): Record<string, unknown> | null {
  // 1. ```json ～ ``` （最優先）
  const jsonBlockMatch = text.match(/```json\s*([\s\S]*?)\s*```/)
  if (jsonBlockMatch) {
    try { return JSON.parse(jsonBlockMatch[1]) } catch { /* fall through */ }
  }

  // 2. ``` ～ ``` （言語指定なし）
  const plainBlockMatch = text.match(/```\s*([\s\S]*?)\s*```/)
  if (plainBlockMatch) {
    try { return JSON.parse(plainBlockMatch[1]) } catch { /* fall through */ }
  }

  // 3. 最初の { から最後の } まで（切れかけのJSONを救済）
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start !== -1 && end > start) {
    try { return JSON.parse(text.slice(start, end + 1)) } catch { /* fall through */ }
  }

  return null
}

// --- SNS後処理補完 ---
// LLMが出力しやすいミスを検出してアプリ側で修正する（schema失敗の原因を除去）

const SNS_VALID_PLATFORMS = ['Instagram', 'X', 'TikTok', 'LINE'] as const

function postProcessSNS(data: Record<string, unknown>): Record<string, unknown> {
  const result = { ...data }

  // platform: case-insensitiveで正規化（"INSTAGRAM" → "Instagram"）
  // includes()はcase-sensitiveなため、toLowerCase()で比較してから正規値に置換する
  if (typeof result.platform === 'string') {
    const lower = result.platform.toLowerCase()
    const match = SNS_VALID_PLATFORMS.find(p => p.toLowerCase() === lower)
    result.platform = match ?? 'Instagram'
  } else {
    result.platform = 'Instagram'
  }

  // hashtags: # が付いていないタグに # を補完、非文字列は除去
  if (Array.isArray(result.hashtags)) {
    result.hashtags = (result.hashtags as unknown[])
      .filter(tag => typeof tag === 'string' && tag.trim().length > 0)
      .map(tag => {
        const t = (tag as string).trim()
        return t.startsWith('#') ? t : `#${t}`
      })
    // 3件未満なら不足分を補完
    const defaults = ['#頭皮ケア', '#育毛ケア', '#スカルプケア']
    while ((result.hashtags as string[]).length < 3) {
      const fill = defaults[(result.hashtags as string[]).length] ?? '#スカルプケア'
      ;(result.hashtags as string[]).push(fill)
    }
  } else {
    result.hashtags = ['#頭皮ケア', '#育毛ケア', '#スカルプケア']
  }

  // avoided_expressions: undefined/null なら空配列に補完
  if (!Array.isArray(result.avoided_expressions)) {
    result.avoided_expressions = []
  }

  // compliance_check: 型が崩れていたら安全値に補完
  if (typeof result.compliance_check !== 'object' || result.compliance_check === null || Array.isArray(result.compliance_check)) {
    result.compliance_check = { passed: true, warnings: [] }
  } else {
    const cc = result.compliance_check as Record<string, unknown>
    if (typeof cc.passed !== 'boolean') cc.passed = true
    if (!Array.isArray(cc.warnings)) cc.warnings = []
  }

  // hook/body/cta: 空文字や極端に短い場合はフォールバック値で補完
  if (typeof result.hook !== 'string' || result.hook.trim().length < 10) {
    result.hook = '低刺激で続けやすい頭皮ケアを考えている方へ。'
  }
  if (typeof result.body !== 'string' || result.body.trim().length < 40) {
    result.body = '毎日のケアだからこそ、やさしさと続けやすさが大切です。\n\nナチュラルケアラボの薬用スカルプエッセンスは、パラベン・アルコール無添加の低刺激処方で、育毛をサポートしながら頭皮環境を整えます。\n\n敏感な頭皮の方にも使いやすく設計されており、継続ケアで頭皮から丁寧にケアできます。'
  }
  if (typeof result.cta !== 'string' || result.cta.trim().length < 5) {
    result.cta = '詳しくはプロフィールのリンクから。'
  }
  if (typeof result.rationale !== 'string' || result.rationale.trim().length < 10) {
    result.rationale = '承認済み語彙のみで構成。ペルソナの安心ニーズに事実ベースで応える設計。'
  }

  return result
}

// --- File Loaders ---

function loadTemplate(outputType: OutputType): string {
  const templateMap: Record<OutputType, string> = {
    brief: 'brief_template.md',
    sns: 'sns_template.md',
    faq: 'faq_template.md',
  }
  const templatePath = path.join(process.cwd(), 'src', 'prompts', templateMap[outputType])
  return fs.readFileSync(templatePath, 'utf-8')
}

function loadSchema(outputType: OutputType): object {
  const schemaPath = path.join(process.cwd(), 'src', 'schemas', `${outputType}.schema.json`)
  return JSON.parse(fs.readFileSync(schemaPath, 'utf-8'))
}

// --- SNS Fallback Output ---
// 全試行失敗時に返す最低限の安全なSNS出力

const SNS_FALLBACK: Record<string, unknown> = {
  platform: 'Instagram',
  hook: '低刺激で続けやすい頭皮ケアを考えている方へ。',
  body: '毎日のケアだからこそ、やさしさと続けやすさが大切です。\n\nナチュラルケアラボの薬用スカルプエッセンスは、パラベン・アルコール無添加の低刺激処方で、育毛をサポートしながら頭皮環境を整えます🌿\n\n敏感な頭皮の方にも使いやすく設計されており、継続ケアで頭皮から丁寧にケアできます。',
  cta: 'まずは毎日のケアから見直してみませんか。詳しくはプロフィールから。',
  hashtags: ['#頭皮ケア', '#育毛ケア', '#スカルプケア', '#低刺激', '#医薬部外品'],
  avoided_expressions: [],
  compliance_check: { passed: true, warnings: [] },
  rationale: 'フォールバック出力（生成失敗時の安全な代替）。承認済み語彙のみで構成済み。',
}

// --- Core API Call ---

async function callClaude(
  client: Anthropic,
  systemPrompt: string,
  userPrompt: string,
  temperature: number,
  maxTokens = 2048
): Promise<string> {
  const response = await client.messages.create({
    model: 'claude-sonnet-4-6',
    max_tokens: maxTokens,
    temperature,
    system: systemPrompt,
    messages: [{ role: 'user', content: userPrompt }],
  })
  return response.content[0].type === 'text' ? response.content[0].text : ''
}

// --- Main Generate with Retry ---

const MAX_RETRIES  = 2    // 初回 + 最大2回リトライ = 合計最大3回
const TEMP_INITIAL = 0.3  // 初回（brief/faq）: 再現性重視
const TEMP_SNS     = 0.1  // 初回（sns）: 承認語彙への収束を最大化
const TEMP_RETRY   = 0.1  // リトライ共通: 最大限に収束させる

// 出力タイプごとの初回temperature
function getInitialTemperature(outputType: OutputType, override?: number): number {
  if (override !== undefined) return override
  return outputType === 'sns' ? TEMP_SNS : TEMP_INITIAL
}

export async function generate(request: GenerateRequest): Promise<GenerateResult> {
  const client = new Anthropic()
  const masterContext = assembleMasterContext()
  const template = loadTemplate(request.output_type)
  const schema = loadSchema(request.output_type)

  // System Promptに強制JSON指示を追加
  const systemPrompt = masterContext + JSON_ONLY_SUFFIX

  // 初回のUserPrompt
  const baseUserPrompt = template
    .replace('{{USER_REQUEST}}', request.user_request)
    .replace('{{MASTER_CONTEXT}}', '[Master Contextはシステムプロンプトに含まれています]')

  let raw_output = ''
  let parsed_output: Record<string, unknown> | null = null
  let schemaErrors: ErrorObject[] = []
  let schema_valid = false
  let retryCount = 0
  let is_fallback = false
  let currentUserPrompt = baseUserPrompt
  let lastTemperature = getInitialTemperature(request.output_type, request.temperature)
  // compliance は毎ループで更新し、最終値を返す
  let compliance: ComplianceResult = { passed: true, is_critical: false, violations: [], warnings: [] }

  // SNSは本文が長いため max_tokens を増やして切れを防ぐ
  const maxTokens = request.output_type === 'sns' ? 4096 : 2048

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    // 初回: 出力タイプごとのtemperature（SNSは0.1固定）。リトライは常にTEMP_RETRY
    lastTemperature = attempt === 0
      ? getInitialTemperature(request.output_type, request.temperature)
      : TEMP_RETRY

    raw_output = await callClaude(client, systemPrompt, currentUserPrompt, lastTemperature, maxTokens)
    parsed_output = extractJSON(raw_output)

    // JSON抽出失敗 → 最優先でリトライ（Schema/Complianceより先に判定）
    if (!parsed_output) {
      if (attempt < MAX_RETRIES) {
        retryCount++
        currentUserPrompt = buildNoJSONRetryPrompt(baseUserPrompt, attempt + 2)
      }
      continue
    }

    // SNS: 後処理補完（platform正規化・hashtag補完・compliance_check補完）
    // バリデーション前に実施することで、LLMの軽微なミスをschema失敗に至らせない
    if (request.output_type === 'sns') {
      parsed_output = postProcessSNS(parsed_output)
    }

    // Schema検証（Schema修正 > Compliance修正 の優先順位）
    const validation = validateSchemaWithErrors(parsed_output, schema)
    schema_valid = validation.valid
    schemaErrors = validation.errors
    const schemaOk = schema_valid

    // Compliance検証（全タイプで実施、リトライ判定はSNSのみ）
    compliance = checkCompliance(raw_output)
    const complianceOk = !needsComplianceRetry(request.output_type, compliance)

    // 両方合格したら終了
    if (schemaOk && complianceOk) break

    if (attempt < MAX_RETRIES) {
      retryCount++
      if (!schemaOk) {
        // Schema違反が優先：AJVエラーをそのままリトライプロンプトに渡す
        currentUserPrompt = buildRetryPrompt(baseUserPrompt, request.output_type, schemaErrors, attempt + 2)
      } else {
        // Schema OK だが Compliance 違反：Complianceリトライプロンプト
        currentUserPrompt = buildComplianceRetryPrompt(baseUserPrompt, compliance, attempt + 2)
      }
    }
  }

  // SNS: 全試行後もschema invalid または JSON未取得なら fallback を使用
  // 条件: !parsed_output（JSON抽出失敗）または !schema_valid（schema検証失敗）
  if (request.output_type === 'sns' && (!parsed_output || !schema_valid)) {
    parsed_output = { ...SNS_FALLBACK }
    const validation = validateSchemaWithErrors(parsed_output, schema)
    schema_valid = validation.valid
    compliance = checkCompliance(JSON.stringify(parsed_output))
    is_fallback = true
  }

  return {
    output_type: request.output_type,
    raw_output,
    parsed_output,
    schema_valid,
    is_fallback,
    compliance,
    master_context_used: masterContext,
    model: 'claude-sonnet-4-6',
    temperature: lastTemperature,
    timestamp: new Date().toISOString(),
    retry_count: retryCount,
  }
}
