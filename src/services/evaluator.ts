import { generate, GenerateRequest, GenerateResult } from './generator'

export interface EvaluationCriteria {
  schema_valid: boolean       // LLM生成かつSchema準拠（fallback使用時はfalse）
  required_fields_valid: boolean
  kpi_present: boolean
  next_actions_present: boolean
  compliance_safe: boolean
}

export interface RunResult {
  run_index: number
  result: GenerateResult
  criteria: EvaluationCriteria
  passed: boolean
  score: number
  is_fallback: boolean        // fallback使用の明示フラグ
}

export interface EvaluationReport {
  request: GenerateRequest
  total_runs: number
  passed_runs: number
  overall_passed: boolean
  pass_rate: number
  runs: RunResult[]
  summary: {
    schema_valid_count: number
    required_fields_valid_count: number
    kpi_present_count: number
    next_actions_present_count: number
    compliance_safe_count: number
    fallback_count: number    // 何回fallbackが使われたかを追跡
  }
  representative_output: GenerateResult | null
}

// --- 判定ロジック ---

function checkRequiredFields(parsed: Record<string, unknown> | null, outputType: string): boolean {
  if (!parsed) return false
  const requiredByType: Record<string, string[]> = {
    brief: ['target', 'appeal_axis', 'kpi', 'measures', 'rationale', 'next_actions'],
    sns:   ['hook', 'body', 'cta', 'hashtags', 'compliance_check'],
    faq:   ['json_ld', 'faq_count', 'target_keywords'],
  }
  const required = requiredByType[outputType] ?? []
  return required.every(field => {
    const val = parsed[field]
    if (Array.isArray(val)) return val.length > 0
    if (typeof val === 'string') return val.trim().length > 0
    return val !== null && val !== undefined
  })
}

function checkKPIPresent(parsed: Record<string, unknown> | null, outputType: string): boolean {
  if (!parsed) return false
  if (outputType === 'brief') {
    // flat schema: kpi は string（旧: object構造は廃止）
    return typeof parsed.kpi === 'string' && (parsed.kpi as string).trim().length > 0
  }
  // SNS・FAQはKPI項目を持たないため常にtrue
  return true
}

function checkNextActionsPresent(parsed: Record<string, unknown> | null, outputType: string): boolean {
  if (!parsed) return false
  if (outputType === 'brief') {
    const actions = parsed.next_actions as unknown[]
    return Array.isArray(actions) && actions.length > 0
  }
  if (outputType === 'sns') {
    return typeof parsed.cta === 'string' && (parsed.cta as string).length > 0
  }
  // FAQはrationale をアクション代替として評価
  if (outputType === 'faq') {
    return typeof parsed.rationale === 'string' && (parsed.rationale as string).length > 0
  }
  return true
}

function evaluateCriteria(run: GenerateResult): EvaluationCriteria {
  const parsed = run.parsed_output
  return {
    // fallbackが使われた場合はschema_valid=falseとして記録
    // （LLMが正常生成できなかった事実を評価に反映する）
    schema_valid: run.schema_valid && !run.is_fallback,
    required_fields_valid: checkRequiredFields(parsed, run.output_type),
    kpi_present: checkKPIPresent(parsed, run.output_type),
    next_actions_present: checkNextActionsPresent(parsed, run.output_type),
    compliance_safe: run.compliance.passed,
  }
}

function scoreFromCriteria(criteria: EvaluationCriteria): number {
  return Object.values(criteria).filter(Boolean).length
}

// --- 評価ループ ---

export async function runEvaluation(
  request: Omit<GenerateRequest, 'temperature'>,
  runs = 5,
  temperature = 1.0
): Promise<EvaluationReport> {
  const evaluateRequest: GenerateRequest = { ...request, temperature }
  const runResults: RunResult[] = []

  for (let i = 0; i < runs; i++) {
    const result = await generate(evaluateRequest)
    const criteria = evaluateCriteria(result)
    const score = scoreFromCriteria(criteria)
    runResults.push({
      run_index: i + 1,
      result,
      criteria,
      passed: score >= 4,
      score,
      is_fallback: result.is_fallback,
    })
  }

  const passed_runs = runResults.filter(r => r.passed).length
  const overall_passed = passed_runs >= 4

  const summary = {
    schema_valid_count:        runResults.filter(r => r.criteria.schema_valid).length,
    required_fields_valid_count: runResults.filter(r => r.criteria.required_fields_valid).length,
    kpi_present_count:         runResults.filter(r => r.criteria.kpi_present).length,
    next_actions_present_count: runResults.filter(r => r.criteria.next_actions_present).length,
    compliance_safe_count:     runResults.filter(r => r.criteria.compliance_safe).length,
    fallback_count:            runResults.filter(r => r.is_fallback).length,
  }

  const representative_output = [...runResults]
    .sort((a, b) => b.score - a.score)[0]?.result ?? null

  return {
    request: evaluateRequest,
    total_runs: runs,
    passed_runs,
    overall_passed,
    pass_rate: Math.round((passed_runs / runs) * 100),
    runs: runResults,
    summary,
    representative_output,
  }
}
