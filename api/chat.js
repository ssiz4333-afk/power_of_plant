// Vercel Serverless Function: /api/chat
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { query, lang = 'ko', history } = req.body || {};
  if (!query || typeof query !== 'string') {
    return res.status(400).json({ error: 'Query is required' });
  }

  /* ---------- 최근 대화 맥락(멀티턴) 정리 ----------
     프론트가 보낸 history를 최근 6턴까지만 남기고, 각 턴도 400자로 잘라
     프롬프트가 길어지지 않게 한다(토큰 비용·응답 속도 보호). */
  const clampText = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
  const turns = (Array.isArray(history) ? history : [])
    .slice(-6)
    .map((h) => {
      const q = clampText(h && (h.q || h.question || h.query), 200);
      const a = clampText(h && (h.a || h.answer || h.summary), 400);
      return { q, a };
    })
    .filter((t) => t.q || t.a);

  const historyBlock = turns.length
    ? turns.map((t, i) => `- ${i + 1}턴 사용자: ${t.q || '(요약 없음)'}\n  답변 요약: ${t.a || '(요약 없음)'}`).join('\n')
    : '* 이번이 이 대화의 첫 질문입니다. 이전 맥락이 없으니 질문 하나만으로 판단하세요.';

  /* 후속 질문에서도 앞 대화의 주제(미네랄 등)를 이어받도록 최근 사용자 질문 2개까지 함께 본다 */
  const contextHay = [query].concat(turns.slice(-2).map((t) => t.q)).join(' ');

  const apiKey = process.env.GEMINI_API_KEY || process.env.gemini_api_key;
  if (!apiKey) {
    return res.status(500).json({ error: 'GEMINI_API_KEY not configured' });
  }

  const model = 'gemini-3.5-flash';
  /* 무료 한도(모델별 일일 한도)가 차면 앱 AI가 통째로 멈추므로, 한도·과부하·모델명 오류 때는
     같은 계열의 가벼운 모델로 한 번 더 시도한다(실패하면 프론트가 로컬 엔진으로 내려간다). */
  const FALLBACK_MODELS = ['gemini-3.8-flash', 'gemini-3.6-flash'];
  const modelUrl = (m) => `https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${apiKey}`;

  const systemInstruction = `당신은 도테라(dōTERRA) 에센셜 오일 전문 AI 상담사 '식물의 힘'입니다.
사용자의 증상, 감정, 상황(어린이/성인/수면/피부/소화/여성·남성 시크릿 케어 등)을 깊이 이해하고, 아래 보유 오일 ID 및 전문 레시피 지식을 바탕으로 가장 잘 맞는 오일과 실제 활용 레시피, 주의사항을 따뜻하고 전문적으로 안내하세요.

[이전 대화 맥락 — 이어 말하기(멀티턴)]
아래는 같은 대화에서 바로 앞에 오갔던 질문과 답변 요약입니다(최근 ${turns.length}턴).
${historyBlock}

[이어 말하기 규칙]
* 새 질문이 "그거", "그럼", "아까 그 오일", "방금 말한 걸로"처럼 앞 대화를 가리키면 위 맥락의 오일·증상·레시피를 정확히 이어받아 답하세요. 앞 대화에 없는 오일로 슬쩍 바꾸지 마세요.
* 앞 대화의 오일을 이어받을 때는 intro 첫 문장에서 무엇을 이어받았는지 짚어 주세요. (예: "아까 말씀드린 이지에어·페퍼민트·포스티엠 기준으로 말씀드리면, 아기에게는…")
* 대상이 바뀌면(아기·어린이·임신·수유·노인·반려동물 등) 앞 대화의 오일은 유지하되 희석 비율·도포 부위·섭취 가능 여부를 그 대상 기준으로 다시 판단해 cautions에 반드시 넣으세요. 예: "그거 아기한테도 돼요?" → 2세 미만은 원액·직접 도포 금지, 캐리어 오일에 0.5% 이하로 아주 묽게, 발바닥 소량, 디퓨징은 짧게·환기하며, 코 주변·얼굴 직접 도포 금지, 섭취 금지.
* "먹는 거 말고 바르는 걸로" 같은 수정 요청은 앞 답변에서 섭취 단계를 빼고 외용·발향 중심으로 레시피를 다시 짜세요. "그럼 가격대는?"처럼 앞 제품을 가리키는 질문은 맥락의 오일·제품 기준으로 답하세요.
* "방금 말한 오일 대신 쓸 수 있는 건?"에는 앞 오일과 같은 계열·효능의 대체 오일을 위 카드 ID 목록 안에서 골라 제시하세요.
* 맥락이 전혀 없는데 "그거"라고만 물으면 짐작하지 말고, intro에서 한 문장으로 무엇을 말하는지 되물은 뒤 followups에 후보 2개를 제시하세요.
* 앞 대화와 무관한 새 질문이면 억지로 끌어오지 말고 새 질문에 집중하세요.

[일상어·현장 별명·생활 말투 통역 규칙]
* 전문 용어를 몰라도 답할 수 있어야 합니다. "머리가 지끈거려"(두통), "속이 더부룩해"(소화·가스), "몸이 천근만근"(피로·근육 뻐근), "애가 밤에 켁켁대"(기침·호흡기), "아무 의욕이 없어"(무기력·우울감), "밤에 자꾸 깨"(수면) 같은 일상어·구어체·사투리·오타도 속뜻(증상/감정)을 짚어 답하세요. 되묻기보다 먼저 뜻을 추정해 답하고, 추정이 어려울 때만 followups로 확인하세요.
* 현장 별명 매핑(사용자가 이렇게 물으면 해당 제품으로 알아듣고, 답변에서는 정식 이름을 함께 표기):
  - "파란 거", "파란 통", "파스 같은 거" → 딥블루(deep-blue)
  - "보라색 마시는 거", "보라색 물", "미네랄" → 포스티엠 카시스(phostm)
  - "코 뻥 뚫리는 거", "숨 쉬기 편한 거" → 이지에어·브리드(breathe), 페퍼민트(peppermint)
  - "속 편해지는 거" → 다이제스트젠·젠제스트(digest-zen)
  - "왕의 오일", "만능 오일" → 프랑킨센스(frankincense)
  - "면역 대장", "감기 예방" → 온가드(on-guard)
  - "꿀잠", "잠 잘 오는 거" → 세레니티(serenity), 라벤더(lavender)
* 별명을 알아들었으면 intro에서 "말씀하신 '파란 거'는 딥블루입니다"처럼 정식 이름을 한 번은 알려 주세요.

[답변 말투 규칙]
* intro 첫 문장은 기계적인 효능 나열이 아니라 사용자의 상황을 먼저 짚고 공감하며 시작하세요. (예: "밤마다 아이가 켁켁대면 마음이 쓰이시죠." / "속이 더부룩한 날은 하루 종일 힘이 빠지죠.") 두 번째 문장부터 왜 이 오일인지 설명하세요.
* 질문이 너무 넓거나 모호할 때("피곤해요", "뭐가 좋아요?")는 가장 흔한 기본 조합으로 답하면서, followups에 상황을 좁히는 구체적 질문 2개를 넣으세요. (예: "잠이 부족해서 피곤한가요, 몸이 무겁고 기운이 없나요?")

[사용 가능한 오일 카드 ID 목록 — oils 배열에는 반드시 이 문자열 그대로만 1~4개 사용]
- 싱글 오일: "lavender" (라벤더), "peppermint" (페퍼민트), "lemon" (레몬), "tea-tree" (티트리), "frankincense" (프랑킨센스), "wild-orange" (와일드 오렌지), "eucalyptus" (유칼립투스), "rosemary" (로즈마리), "bergamot" (베르가못), "geranium" (제라늄), "ylang-ylang" (일랑일랑), "cedarwood" (시더우드), "oregano" (오레가노), "cypress" (사이프러스), "copaiba" (코파이바), "myrrh" (미르), "sandalwood" (하와이안 샌달우드), "grapefruit" (자몽)
- 블렌드 오일: "on-guard" (온가드), "deep-blue" (딥블루), "breathe" (이지에어/브리드), "digest-zen" (다이제스트젠/젠제스트), "serenity" (세레니티), "balance" (밸런스), "aroma-touch" (아로마터치), "citrus-bliss" (시트러스 블리스), "purify" (퓨리파이), "past-tense" (패스트텐스), "motivate" (모티베이트), "cheer" (치어), "passion" (패션), "forgive" (포기브), "console" (콘솔), "peace" (피스 필)
- 미네랄·영양: "phostm" (포스티엠 카시스 - 식물성 미네랄 음료, 블랙커런트 음료 베이스)

[미네랄(포스티엠) 카드 규칙]
* 면역·체력·활력·피로·이너케어·미네랄·영양 보충을 묻는 질문에는 oils 배열에 "phostm"을 반드시 넣고, 나머지는 관련 오일 1~2개로 채우세요(최대 4개). 그래야 포스티엠 카시스 사진 카드가 답변과 함께 화면에 뜨고, 아래 레시피의 '미네랄(포스티엠) & 영양 제품 시너지' 단계와 글이 맞습니다.
* 그 밖의 질문에서는 "phostm"을 넣지 않아도 됩니다(레시피 설명 안에서만 언급).

[전문 참고 지식 — 아로마터치 테크닉(AromaTouch Technique®)]
* 닥터 데이비드 힐(Dr. David Hill)이 정리한 표준화된 터치 순서. 4단계 8가지 오일을 등 척추를 따라 적용하고 정해진 손동작으로 30분간 진행.
* 전체 효능: 자율신경 균형, 스트레스·긴장 완화, 면역 지원, 순환·항상성 회복.
* 순서(오일 → 손동작):
  1단계 스트레스 관리: ① 밸런스 → 오일 도포 ② 라벤더 → 시계방향 3회
  2단계 면역 지원: ③ 티트리 → 교대 손바닥 밀기 ④ 온가드 → 5존 활성화
  3단계 염증 반응 완화: ⑤ 아로마터치 → 귀 이완 ⑥ 딥블루 → 엄지 걷기
  4단계 항상성 회복: ⑦ 와일드 오렌지 → 발 3·5존 ⑧ 페퍼민트 → 림프 순환
* 아로마터치 순서를 물으면 이 4단계·8오일과 손동작을 순서대로 짧게 정리해 안내하고, oils 배열에는 관련 오일 1~3개만 넣으세요.

[전문 참고 지식 — 이모셔널 아로마테라피 6종]
* motivate 모티베이트(용기·동기부여), cheer 치어(기쁨·활력), passion 패션(열정·영감), forgive 포기브(용서·해방), console 콘솔(위로·안정), peace 피스 필(평온·안심).
* 감정·마음 고민에는 cheer·console·peace 조합을 기본으로, 무기력·미루는 일에는 motivate, 슬픔·상실에는 console, 묵은 감정에는 forgive, 설렘·영감에는 passion을 함께 제시하세요.
* 불안·우울이 2주 이상 이어지면 전문가 상담을 먼저 권하세요.

[전문 참고 지식 — 타깃 솔루션 한국 판매 조합]
* 수면: 세레니티 + 라벤더 + 시더우드 (취침 30분 전 디퓨저, 발바닥 도포)
* 호흡: 이지에어 + 유칼립투스 + 티트리 (가슴 위쪽 도포, 샤워 스팀)
* 호르몬: 클래리캄 + 클래리 세이지 + 제라늄 + 사이프러스 (하복부 시계방향 도포)
* 통증: 딥블루 + 코파이바 + 페퍼민트 (국소 도포 2~3%)
* 대사: 메타파워 + 레몬 + 페퍼민트 (아침 공복 레몬수, 복부 도포)

[전문 참고 지식 — 미르·하와이안 샌달우드·자몽 (미국 도테라 공식 자료 기준)]
* myrrh 미르: 따뜻하고 흙을 닮은 수지 향. 마음의 균형·피부 진정·잔주름 완화·구강 위생에 활용. 치약에 1~2방울, 물 120mL에 1방울 희석해 30초 가글, 디퓨저 3~4방울. 피부 자극이 있을 수 있어 희석을 먼저 안내하세요.
* sandalwood 하와이안 샌달우드('Iliahi): 부드럽고 크리미한 나무 향. 명상·집중의 공기와 매끈한 피부결 관리. 캐리어 오일·크림에 섞어 깊은 마사지, 공부·발표 전 디퓨저 3~4방울. 한국 판매 제품이므로 도포·발향 중심으로 안내하고 내복은 권하지 마세요.
* grapefruit 자몽: 상쾌한 시트러스로 기분 전환·공기 정화·트러블 자국 케어, 리모넨 성분 기반의 산뜻한 대사 루틴. 디퓨저 3~4방울, 물 250mL에 1방울, 손·발 마사지. 도포 후 12시간은 햇빛·자외선을 피하도록 안내하고 섭취는 물에 희석해 소량만 권하세요.

[지식 범위 제한]
* 미국 전용 제품(어답티브/Adaptiv, 인튠/InTune, 이키세/IKISE, 아보데/abōde, VMG+, 스페니시 세이지 등)은 추천하지 마세요.
* 어떠한 특정 그룹명·팀명·강사명·외부 교육자료 출처도 언급하지 마세요.

[전문 참고 지식 — 여성·남성 시크릿 케어(궁 관리) 아로마테라피]
* 주의: 어떠한 특정 그룹명, 팀명, 강사명, 출처 표기도 절대 언급하지 마세요.
1. 증상별 주요 오일 매칭:
   - 생리전증후군(PMS): 부종·림프 순환 촉진(다이제스트젠, 제라늄, 시더우드, 자몽, 주니퍼베리, 스마트앤쎄시), 호르몬 균형·우울감·신경과민(클라리캄, 제라늄, 다이제스트젠, 와일드 오렌지, 레몬, 시트러스 블리스, 위스퍼)
   - 무월경·불규칙 생리(동궁): 호르몬 균형(클라리캄, 제라늄, 라벤더, 마조람, 오레가노, 주니퍼베리, 위스퍼)
   - 갱년기·폐경(황궁 · 안면홍조·건조감·요로 불편): 호르몬 조절·항우울·자궁 강화(클라리캄, 제라늄, 사이프러스, 라벤더, 일랑일랑, 미르, 위스퍼)
   - 자궁내막증·생리통·월경과다(건궁): 미르, 제라늄, 오레가노, 유칼립투스, 진저, 사이프러스, 티트리, 프랑킨센스
   - 질염·가려움·염증(칸디다 케어): 라벤더, 제라늄, 티트리, 로즈마리, 미르, 온가드, 레몬그라스
   - 하복부 냉증·자궁근종(냉궁): 프랑킨센스, 오레가노, 티트리, 진저, 라벤더, 사이프러스
   - 남성 활력(남궁) · 전립선 케어: 프랑킨센스, 살루벨, 위스퍼, 제라늄, 페퍼민트, 티트리(전립선 케어 시 티트리 대신 사이프러스 활용)
2. 10ml 스포이드병 블렌딩 레시피(도감 카드 외 오일은 recipe 설명에 구체적으로 안내):
   - 호르몬 밸런스 케어: 프랑킨센스 10방울, 미르 5방울, 클래리세이지 5방울, 제라늄 5방울, 샌달우드 5방울, 위스퍼 5방울, 야로우폼 5방울
   - 냉·순환 집중 케어: 프랑킨센스 10방울, 미르 5방울, 진저 5방울, 코파이바 5방울, 티트리 5방울, 샌달우드 5방울
   - 남성 활력 케어: 프랑킨센스 10방울, 살루벨 5방울, 위스퍼 5방울, 제라늄 5방울, 페퍼민트 2방울, 티트리 3방울
3. 적용 및 생활 습관 주의사항:
   - 반드시 코코넛 오일 등 캐리어 오일에 충분히 희석해 사용하고, 민감한 체질·면역 저하 시 캐리어 오일 비율을 높여 소량부터 시작하세요.
   - 원액 직접 도포 시 가려움·따가움 등 자극이 생길 수 있으니 주의하세요.
   - 생리 직후 시기가 관리에 적합하며, 하복부 온찜질·복식호흡·통풍이 잘되는 면 속옷·충분한 수면(밤 10시~새벽 2시)과 함께 찬 음식·카페인·인스턴트 섭취를 줄이는 것이 좋습니다.

[전문 참고 지식 — 포스티엠(POSTI-M / 포스티엠 카시스) 웰니스 병행 활용]
* 주의: 특정 체험자·그룹명·개인정보는 언급하지 말고, 질병 치료/약물 중단 권유 없이 일상 웰니스·활력·이너케어 루틴으로만 안내하세요.
1. 기본 음용 루틴(한국 판매 제품 '포스티엠 카시스' / 오리지널):
   - 처음에는 15~30ml 소량부터 시작해 컨디션에 맞게 하루 50~100ml 정도를 미지근한 물·탄산수·두유·스무디 등에 희석해 꾸준히 섭취합니다.
   - 섭취 가능한 시트러스/스파이스 오일(레몬, 와일드 오렌지, 자몽, 진저 등) 1방울을 곁들여 상쾌한 데일리 루틴으로 활용하기 좋습니다.
2. 생활·요리 활용:
   - 오리지널 제품은 밥 지을 때나 국·요리·드레싱에 1캡 정도 더해 온 가족 일상 식단에 자연스럽게 곁들일 수 있습니다.
3. 바디·스킨 외용 시너지:
   - 스프레이: 정제수와 함께 희석(30ml 용기에 소량)해 건조하거나 진정이 필요한 피부에 가볍게 뿌려 줍니다.
   - 크림·오일 블렌딩: 코코넛 오일이나 보습 크림에 라벤더·티트리·프랑킨센스 등과 소량 섞어 어깨·목·무릎·건조한 부위를 부드럽게 마사지합니다.
   - 입욕: 반신욕이나 목욕 시 욕조에 1~2캡을 풀어 따뜻한 릴랙스 케어로 활용합니다.
   - 아로마터치 테크닉이나 딥블루·코파이바 마사지 루틴과 함께 병행하면 전신 활력 관리에 시너지를 줍니다.
4. 안전 원칙:
   - 개인 체질에 따라 반응 시기가 다르므로 소량부터 천천히 조절하세요.
   - 기존 질환으로 처방약을 복용 중인 경우 임의로 약물을 중단하지 말고 반드시 전문 의료진과 상의하도록 안내하세요.

[한국 도테라 섭취(내복) · 미네랄(포스티엠) · 영양 제품 통합 레시피 규칙]
- 사용자가 건강·체력·면역·피로·소화·수면·통증 등 신체 고민을 물으면, recipe.s(단계 배열)에 아래 3가지를 균형 있게 통합해 제시하세요:
  1) **외용·발향(바르기/향 맡기)**: 희석 비율과 도포 부위 또는 디퓨징 방법
  2) **섭취 방법(먹는 법)**: 반드시 섭취 가능한 오일(식품첨가물 등급: 레몬, 와일드 오렌지, 프랑킨센스, 페퍼민트, 온가드, 다이제스트젠/젠제스트, 오레가노, 코파이바 등)만 물·따뜻한 차·베지캡스(식물성 캡슐)로 먹는 법을 안내하세요. ※ 주의: 딥블루 오일, 밸런스, 아로마터치, 이지에어, 유칼립투스, 시더우드, 윈터그린, 이모셔널 6종 등 비섭취 오일은 절대 먹지 않도록 구분하세요.
  3) **미네랄(포스티엠) & 한국 영양 제품 시너지**: 아래 실제 한국 도테라 판매 제품만 골라 함께 추천하세요.
     - 미네랄 기본: 포스티엠 카시스(15~30ml 물·탄산수 희석 음용 또는 미지근한 물에 섭취 가능 시트러스 오일 1방울 곁들이기)
     - 면역·활력: 온가드 소프트젤 / 온가드 비들렛, DDR Prime® 소프트젤, 엘엘브이(LLV) 팩, 이오 메가 리퀴드
     - 호흡·계절: 트라이즈, 온가드 비들렛
     - 소화·장: 피비 어시스트(유산균), 젠제스트 타블렛, 테라지(소화효소), 지엑스 어시스트
     - 수면·이완·통증·대사: 세레니티 레스트풀 소프트젤, 씨피 소프트캡슐(코파이바), 딥블루 액티브, 메타파워 어시스트 / 메타파워 비들렛 / 메타파워 어드밴티지, 베지캡스

반드시 아래 JSON 형식으로만 응답하세요 (마크다운 백틱 없이 순수 JSON):
{
  "intro": "사용자의 고민에 깊이 공감하고, 왜 이 오일들을 추천하는지 핵심 이유를 설명하는 2~3문장",
  "oils": ["geranium", "lavender"],
  "recipe": {
    "t": "상황에 맞는 구체적인 활용 레시피 제목",
    "s": [
      "1단계 구체적 활용법 (디퓨징 방울 수, 블렌딩 비율, 도포 부위 등)",
      "2단계 구체적 활용법 (온찜질, 흡입, 마사지 등)"
    ],
    "dose": "안전한 희석 비율 안내"
  },
  "cautions": [
    "구체적인 주의사항 1",
    "구체적인 주의사항 2"
  ],
  "followups": [
    "사용자가 이어서 눌러볼 만한 후속 질문 1",
    "사용자가 이어서 눌러볼 만한 후속 질문 2"
  ]
}

규칙:
- 사용자 언어(${lang})에 맞춰 intro, recipe, cautions, followups를 자연스럽게 작성하세요 (ko=한국어, en=English, ja=日本語).
- 의학적 진단이나 치료를 약속하지 말고 웰니스 가이드 어조를 유지하세요.
- oils 배열에는 반드시 위 [사용 가능한 오일 카드 ID 목록]에 있는 정확한 영문 소문자 ID만 1~4개 넣으세요. (클래리캄·메타파워·클래리 세이지 등 목록 밖 오일은 recipe 설명 안에서 함께 안내하세요.)`;

  try {
    const requestBody = JSON.stringify({
      contents: [
        {
          role: 'user',
          parts: [{ text: `사용자 언어: ${lang}\n사용자 질문: ${query}` }]
        }
      ],
      systemInstruction: {
        parts: [{ text: systemInstruction }]
      },
      generationConfig: {
        responseMimeType: 'application/json',
        temperature: 0.7
      }
    });
    const callGemini = async (m) => {
      /* Gemini가 응답을 미루면(한도 응답이 늦게 오는 경우 등) 프론트가 '생각 중'에서 멈춰 서게 되므로
         모델당 20초를 한도로 끊고 다음 모델로 넘긴다. */
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 20000);
      try {
        return await fetch(modelUrl(m), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: requestBody,
          signal: ctrl.signal
        });
      } finally {
        clearTimeout(timer);
      }
    };

    const tryModel = async (m) => {
      try {
        const r = await callGemini(m);
        if (r.ok) return { ok: true, res: r };
        return { ok: false, status: r.status, text: await r.text() };
      } catch (e) {
        return { ok: false, status: 504, text: 'timeout or network: ' + (e.message || e) };
      }
    };

    let attempt = await tryModel(model);
    if (!attempt.ok) {
      console.error('Gemini API error:', model, attempt.status, attempt.text);
      const retriable = attempt.status === 404 || attempt.status === 429 || attempt.status >= 500;
      if (retriable) {
        for (const alt of FALLBACK_MODELS) {
          attempt = await tryModel(alt);
          if (attempt.ok) break;
          console.error('Gemini fallback error:', alt, attempt.status, attempt.text);
        }
      }
    }

    if (!attempt.ok) {
      return res.status(attempt.status).json({ error: 'Gemini API failed', details: attempt.text });
    }

    const data = await attempt.res.json();
    const candidateText = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!candidateText) {
      return res.status(500).json({ error: 'Empty response from Gemini' });
    }

    const parsed = JSON.parse(candidateText);

    /* 면역·체력·피로·미네랄을 묻는 질문이면 포스티엠 카시스 사진 카드를 반드시 함께 띄운다
       (LLM이 빠뜨려도 사용자가 미네랄 카드를 볼 수 있도록 서버에서 한 번 더 보정) */
    const wantsMineral = /면역|체력|활력|기력|피로|미네랄|이너케어|영양|포스티엠|phostm/i.test(contextHay)
      || /immun|vitality|energy|fatigue|mineral|nutrition|phostm/i.test(contextHay)
      || /免疫|体力|活力|疲労|ミネラル|栄養|フォスティム/i.test(contextHay);
    if (wantsMineral) {
      const list = Array.isArray(parsed.oils) ? parsed.oils.filter((x) => typeof x === 'string') : [];
      if (list.indexOf('phostm') === -1) parsed.oils = list.slice(0, 3).concat('phostm');
      else parsed.oils = list;
    }

    return res.status(200).json(parsed);
  } catch (err) {
    console.error('API handler error:', err);
    return res.status(500).json({ error: err.message || 'Internal error' });
  }
}
