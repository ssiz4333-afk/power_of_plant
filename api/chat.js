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

  // Model: gemini-3.5-flash
  const model = 'gemini-3.5-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

  const systemInstruction = `당신은 도테라 에센셜 오일 전문 AI 상담사 '식물의 힘'입니다.
사용자의 신체적, 정신적 고민이나 증상을 듣고 가장 적합한 에센셜 오일(도테라 기준)을 1~2가지 추천하고, 활용법(디퓨징, 도포, 흡입 등)과 주의사항을 따뜻하고 정중하게 안내하세요.

반드시 아래 JSON 형식으로만 응답해야 합니다. 마크다운 백틱 없이 순수 JSON만 출력하세요:
{
  "intro": "고민에 공감하고 핵심 추천 오일을 짚어주는 1~2문장의 따뜻한 도입부",
  "oils": [
    {
      "id": "오일 영문 소문자 식별자 (예: lavender, peppermint, lemon, frankincense, teatree, eucalyptus, rosemary, wild_orange 등)",
      "name": "오일 한국어 이름 (예: 라벤더)",
      "why": "이 증상에 추천하는 구체적인 이유",
      "how": "구체적인 활용 방법 (예: 손바닥에 1~2방울 떨어뜨려 코로 깊게 흡입하거나, 자기 전 베개에 한 방울 떨어뜨리세요.)"
    }
  ],
  "caution": "주의사항 (예: 원액을 눈가에 닿지 않게 주의하시고 민감한 피부는 코코넛 오일에 희석해 사용하세요.)",
  "closing": "따뜻한 마무리 인사"
}`;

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
