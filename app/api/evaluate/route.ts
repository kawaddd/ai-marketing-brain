import { NextRequest, NextResponse } from 'next/server'
import { runEvaluation, EvaluationReport } from '@/src/services/evaluator'
import { OutputType } from '@/src/services/generator'

export async function POST(req: NextRequest) {
  try {
    const body = await req.json()
    const { user_request, output_type } = body as { user_request: string; output_type: OutputType }

    if (!user_request || !output_type) {
      return NextResponse.json({ error: 'user_request と output_type は必須です' }, { status: 400 })
    }

    // 5回実行・temperature=1.0固定
    const report: EvaluationReport = await runEvaluation(
      { user_request, output_type },
      5,
      1.0
    )

    return NextResponse.json({
      type: 'evaluation_complete',
      data: report,
    })
  } catch (error) {
    console.error('evaluate error:', error)
    return NextResponse.json({ error: '評価中にエラーが発生しました' }, { status: 500 })
  }
}
