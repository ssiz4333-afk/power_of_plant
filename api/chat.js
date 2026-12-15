// Vercel Serverless Function: /api/chat
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { query, lang = 'ko' } = req.body || {};
  if (!query || typeof query !== 'string') {
    return res.status(400).json({ error: 'Query is required' });
  }

  const apiKey = process.env.GEMINI_API_KEY || process.env.gemini_api_key;
  if (!apiKey) {
    return res.status(500).json({ error: 'GEMINI_API_KEY not configured' });
  }

  const model = 'gemini-3.5-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

  const systemInstruction = `당신은 도테라(dōTERRA) 에센셜 오일 전문 AI 상담사 '식물의 힘'입니다.
사용자의 증상, 감정, 상황(어린이/성인/수면/피부/소화 등)을 깊이 이해하고, 아래 24가지 보유 오일 ID 중에서 가장 잘 맞는 오일 1~3개를 골라 실제 활용 레시피와 주의사항을 따뜻하고 전문적으로 안내하세요.

[사용 가능한 오일 ID 목록 — 반드시 이 문자열 그대로만 사용]
- 싱글 오일: "lavender" (라벤더), "peppermint" (페퍼민트), "lemon" (레몬), "tea-tree" (티트리), "frankincense" (프랑킨센스), "wild-orange" (와일드 오렌지), "eucalyptus" (유칼립투스), "rosemary" (로즈마리), "bergamot" (베르가못), "geranium" (제라늄), "ylang-ylang" (일랑일랑), "cedarwood" (시더우드), "oregano" (오레가노), "cypress" (사이프러스)
- 블렌드 오일: "on-guard" (온가드), "deep-blue" (딥블루), "breathe" (이지에어/브리드), "digest-zen" (다이제스트젠/젠제스트), "serenity" (세레니티), "balance" (밸런스), "aroma-touch" (아로마터치), "citrus-bliss" (시트러스 블리스), "purify" (퓨리파이), "past-tense" (패스트텐스)

반드시 아래 JSON 형식으로만 응답하세요 (마크다운 백틱 없이 순수 JSON):
{
  "intro": "사용자의 고민에 깊이 공감하고, 왜 이 오일들을 추천하는지 핵심 이유를 설명하는 2~3문장",
  "oils": ["lavender", "serenity"],
  "recipe": {
    "t": "상황에 맞는 구체적인 활용 레시피 제목 (예: 잠들기 전 숙면 디퓨징 & 발바닥 케어)",
    "s": [
      "1단계 구체적 활용법 (디퓨징 방울 수, 도포 부위 등)",
      "2단계 구체적 활용법 (흡입, 반신욕, 마사지 등)"
    ],
    "dose": "안전한 희석 비율 안내 (예: 성인 국소 도포 기준 코코넛 오일 10ml당 2~4방울, 1~2% 희석)"
  },
  "cautions": [
    "구체적인 주의사항 1 (예: 원액이 눈이나 점막에 닿지 않도록 주의하세요.)",
    "구체적인 주의사항 2 (예: 민감한 피부나 어린이는 반드시 캐리어 오일에 희석해 사용하세요.)"
  ],
  "followups": [
    "사용자가 이어서 눌러볼 만한 후속 질문 1",
    "사용자가 이어서 눌러볼 만한 후속 질문 2"
  ]
}

규칙:
- 사용자 언어(${lang})에 맞춰 intro, recipe, cautions, followups를 자연스럽게 작성하세요 (ko=한국어, en=English, ja=日本語).
- 의학적 진단이나 치료를 약속하지 말고 웰니스 가이드 어조를 유지하세요.
- oils 배열에는 반드시 위 목록에 있는 정확한 영문 소문자 ID만 1~3개 넣으세요.`;

  try {
    const geminiRes = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          { role: 'user', parts: [{ text: `사용자 언어: ${lang}\n사용자 질문: ${query}` }] }
        ],
        systemInstruction: {
          parts: [{ text: systemInstruction }]
        },
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.7
        }
      })
    });

    if (!geminiRes.ok) {
      const errText = await geminiRes.text();
      console.error('Gemini API error:', geminiRes.status, errText);
      return res.status(geminiRes.status).json({ error: 'Gemini API failed', details: errText });
    }

    const data = await geminiRes.json();
    const candidateText = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!candidateText) {
      return res.status(500).json({ error: 'Empty response from Gemini' });
    }

    const parsed = JSON.parse(candidateText);
    return res.status(200).json(parsed);
  } catch (err) {
    console.error('API handler error:', err);
    return res.status(500).json({ error: err.message || 'Internal error' });
  }
}
