import fs from 'fs'
import path from 'path'

export interface ComplianceViolation {
  pattern: string
  category: string
  severity: 'critical' | 'high' | 'medium'
  matched_text: string
  rewrite_suggestion?: string
}

export interface ComplianceResult {
  passed: boolean
  is_critical: boolean
  violations: ComplianceViolation[]
  warnings: string[]
}

interface NGCategory {
  label: string
  severity: 'critical' | 'high' | 'medium'
  description: string
  patterns: string[]
  rewrites: Record<string, string>
}

interface NGRules {
  categories: Record<string, NGCategory>
}

function loadRules(): NGRules {
  const rulesPath = path.join(process.cwd(), 'src', 'rules', 'yakuji_ng_patterns.json')
  const raw = fs.readFileSync(rulesPath, 'utf-8')
  return JSON.parse(raw)
}

export function checkCompliance(text: string): ComplianceResult {
  const rules = loadRules()
  const violations: ComplianceViolation[] = []

  for (const [, category] of Object.entries(rules.categories)) {
    for (const pattern of category.patterns) {
      const regex = new RegExp(pattern, 'g')
      const matches = text.match(regex)
      if (matches) {
        for (const matched_text of matches) {
          const rewrite_suggestion = category.rewrites[matched_text]
          violations.push({
            pattern,
            category: category.label,
            severity: category.severity,
            matched_text,
            rewrite_suggestion,
          })
        }
      }
    }
  }

  const hasCritical = violations.some(v => v.severity === 'critical')
  const hasHigh = violations.some(v => v.severity === 'high')

  // 合格条件: critical違反が0件、かつhigh違反が2件以内
  const passed = !hasCritical && violations.filter(v => v.severity === 'high').length <= 2

  const warnings = violations.map(v => {
    const base = `【${v.category}（${v.severity}）】「${v.matched_text}」が検出されました。`
    return v.rewrite_suggestion ? `${base} 言い換え案: 「${v.rewrite_suggestion}」` : base
  })

  return {
    passed,
    is_critical: hasCritical,
    violations,
    warnings,
  }
}
