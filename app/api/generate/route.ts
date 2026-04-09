import { NextRequest, NextResponse } from 'next/server'
import { generate, detectMissingInfo, OutputType } from '@/src/services/generator'

export async function POST(req: NextRequest) {
  try {
    const body = await req.json()
    const { user_request, output_type } = body as { user_request: string; output_type: OutputType }

    if (!user_request || !output_type) {
      return NextResponse.json({ error: 'user_request と output_type は必須です' }, { status: 400 })
    }

    if (!['brief', 'sns', 'faq'].includes(output_type)) {
      return NextResponse.json({ error: 'output_type は brief / sns / faq のいずれかです' }, { status: 400 })
    }

    // 情報不足チェック
    const missingInfo = detectMissingInfo(user_request)
    if (missingInfo) {
      return NextResponse.json({ type: 'clarification_needed', data: missingInfo })
    }

    const result = await generate({ user_request, output_type })

    return NextResponse.json({ type: 'success', data: result })
  } catch (error) {
    console.error('generate error:', error)
    return NextResponse.json({ error: '生成中にエラーが発生しました' }, { status: 500 })
  }
}
