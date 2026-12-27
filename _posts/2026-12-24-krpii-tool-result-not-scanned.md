---
title: "도구 호출 결과(tool_result)에 든 개인정보가 그대로 전송되던 문제"
summary: "에이전트 대화에서 검사가 빠졌던 경로와 요청 전체를 검사하게 한 수정"
lang: ko
order: 4
permalink: /writeups/krpii-tool-result-not-scanned/
alt_url: /en/writeups/krpii-tool-result-not-scanned/
---

- 대상: [KrPII Gateway](https://github.com/seoyeon223/krpii) v0.2.0 (직접 만든 프로젝트)
- 관련 항목: OWASP LLM02 Sensitive Information Disclosure
- 상태: 수정 완료
- AI를 이용함
- 진단 보고서 항목: [KRPII-03]({{ '/reports/krpii-security-assessment/' | relative_url }}#krpii-03)

## 개요

KrPII Gateway는 LLM API로 가는 요청에서 개인정보를 찾아 토큰으로 바꿉니다. v0.2.0은 요청 본문에서 **사용자 메시지의 텍스트 필드만 골라서** 검사했습니다. 그래서 에이전트가 도구를 호출하고 받은 결과(`tool_result`), 이전 턴의 도구 호출 인자, `metadata` 같은 필드에 든 개인정보는 검사 없이 LLM으로 전송됐습니다.

## 확인하게 된 계기

LLM을 에이전트로 쓰면 대화가 이렇게 흘러갑니다.

```text
1. 사용자: "최근 주문 고객 정보 확인해줘"
2. 모델:   lookup_customer(phone=...) 도구 호출
3. 앱:     DB를 조회해서 결과를 tool_result로 다시 보냄
           {"name": "김민수", "rrn": "800101-1000008", "email": "..."}
4. 모델:   결과를 보고 답변하거나 다음 도구 호출
```

이 흐름에서 개인정보가 가장 많이 실리는 곳은 사용자가 친 문장(1번)이 아니라 **앱이 DB에서 꺼내 보내는 도구 결과(3번)**입니다. 그래서 "게이트웨이가 3번 경로를 검사하고 있는가?"를 확인했습니다.

## 원인

핸들러가 검사할 필드를 직접 골라 읽고 있었습니다.

| API | 검사하던 곳 |
|---|---|
| Anthropic | `system`, 메시지 안의 `type: "text"` 블록 |
| OpenAI | 메시지의 `content` (문자열, text 파트) |

이 방식은 목록에 없는 필드를 모두 놓칩니다. 경로별로 확인한 결과는 이렇습니다.

| 경로 | 수정 전 |
|---|---|
| OpenAI `role: "tool"` 결과 (문자열) | 검사함 |
| OpenAI 이전 턴 `tool_calls[].function.arguments` (JSON 문자열) | 검사 안 함 |
| Anthropic `tool_result` (문자열, 블록 배열) | 검사 안 함 |
| Anthropic 이전 턴 `tool_use.input` | 검사 안 함 |
| Anthropic `document` 블록의 텍스트 | 검사 안 함 |
| `metadata`, `tools[].description` 등 그 밖의 필드 | 검사 안 함 |

응답 쪽에도 문제가 두 가지 있었습니다.

- **도구 호출 인자를 복원하지 않았습니다.** 모델이 `send_sms(to="${PHONE_MOBILE_001}")`처럼 토큰을 넣어 도구를 호출하면, 앱이 실제 번호가 아닌 토큰 문자열로 도구를 실행했습니다.
- **스트리밍을 강등할 때 OpenAI `tool_calls`가 빠졌습니다.** 개인정보가 있는 요청은 스트리밍을 끄고 받은 뒤 SSE로 다시 만들어 보내는데, 이때 도구 호출이 사라졌습니다.

## 재현

실제 요청 핸들러를 호출하고, 업스트림 `fetch`를 가짜 함수로 바꿔 **업스트림이 받은 본문을 직접 기록**했습니다. 위 에이전트 대화를 그대로 요청으로 만들었습니다.

```js
messages: [
  { role: 'user', content: '최근 주문 고객 정보 확인해줘' },
  { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'lookup_customer',
      input: { phone: '010-2345-6789', card: 4532015112830366 } }] },   // 카드번호가 JSON 숫자
  { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1',
      content: '{"name":"김민수","rrn":"800101-1000008","email":"kim.minsu@hospital.kr"}' }] },
]
```

업스트림이 받은 본문에 주민번호, 전화번호, 카드번호, 이메일이 하나라도 남아 있으면 실패로 봤습니다. OpenAI 형식(`role: "tool"` 결과와 `tool_calls` 인자)도 같은 방식으로 만들었습니다.

테스트는 12개이고, 검사 범위를 수정 전처럼 되돌리면 7개가 실패합니다. → [`tests/tool-scan.test.ts`](https://github.com/seoyeon223/krpii/blob/main/krpii-gateway/tests/tool-scan.test.ts)

## 수정

### 필드를 고르지 않고 본문 전체를 순회

검사할 필드 목록을 늘리는 대신, 요청 JSON 전체를 재귀로 순회하도록 바꿨습니다(`src/lib/body.ts`). 허용 목록 방식은 API에 새 필드가 생길 때마다 빠지지만, 전체 순회는 새 필드도 기본으로 검사합니다.

| 대상 | 처리 |
|---|---|
| `messages`, `system` 아래 문자열 | Stage 1(정규식·체크섬) + NER |
| 그 밖의 문자열 (`metadata`, `tools[].description` 등) | Stage 1만. 도구 설명 문구에 NER을 돌리면 오탐만 늘어남 |
| 숫자 값 | 문자열로 바꿔 검사. 가려지면 토큰 문자열이 됨 |
| `arguments` (JSON 문자열) | 파싱해서 안쪽 값을 같은 규칙으로 검사한 뒤 다시 직렬화 |
| `type`, `role`, `id`, `tool_use_id`, `model`, `signature` 등 | 프로토콜 식별자라서 건너뜀. 도구 이름도 건드리지 않음 |

숫자 처리 예시입니다. 카드번호가 JSON 숫자로 들어오면 문자열 필드만 보는 검사로는 잡을 수 없습니다.

```json
{"card": 4532015112830366}   →   {"card": "${CREDIT_CARD_001}"}
```

`arguments`는 JSON이 문자열 안에 들어 있는 형태입니다. 파싱해서 안쪽 값을 다른 필드와 같은 규칙(숫자 값 포함)으로 검사한 뒤 다시 직렬화합니다. 바뀐 값이 없으면 원래 문자열을 그대로 두고, 바뀐 경우에도 결과가 유효한 JSON인지 테스트로 확인합니다.

### NER 호출은 요청당 한 번

본문 전체를 순회하면 검사할 문자열이 수십~수백 개가 됩니다. 값마다 NER 서버를 부르면 요청 하나가 수백 번의 네트워크 호출이 되므로, NER 대상 텍스트를 빈 줄로 이어 붙여 한 번(최대 90,000자 단위)만 보내고, 결과를 각 텍스트의 위치로 나눠 돌려줍니다. 이어 붙인 경계를 넘는 매치는 버립니다.

### 먼저 전부 탐지하고, 그다음 마스킹

모든 문자열을 먼저 탐지하고 찾은 값을 본문 순서대로 세션에 등록한 뒤 마스킹합니다. 그래서 앞 메시지에서는 탐지되지 않는 모양으로 나온 값도, 뒤의 `tool_result`에서 탐지되면 같은 토큰으로 함께 가려집니다.

### 응답의 도구 호출 인자 복원

응답의 `tool_use.input`과 `tool_calls[].function.arguments` 안의 토큰도 원래 값으로 복원합니다. 그래야 앱이 `send_sms(to="010-2345-6789")`처럼 실제 값으로 도구를 실행할 수 있습니다. 스트리밍을 강등할 때도 `tool_calls`를 포함하도록 고쳤습니다.

### 검사할 수 없는 부분은 알림

아래는 검사하지 않고, 응답 헤더 `X-KrPII-Unscanned`(예: `image/png,thinking`)로 알립니다.

- base64 이미지·PDF·오디오, `data:` URL: 텍스트가 아닙니다.
- `thinking` 블록: 서명(signature)이 붙어 있어서 고치면 API가 요청을 거절합니다. 모델이 마스킹된 입력만 보고 만든 내용이라 원본이 들어 있지 않고, 응답 복원에서도 제외합니다. 복원하면 클라이언트가 다음 턴에 원본이 든 thinking을 그대로 돌려보내는데, 요청 쪽에서는 thinking을 검사하지 않으므로 원본이 업스트림으로 나가게 됩니다.

## 검증

| 테스트 | 확인 내용 |
|---|---|
| Anthropic `tool_result`(문자열)와 이전 턴 `tool_use.input` | 업스트림 본문에 주민번호·전화·카드·이메일이 없음. 숫자 카드번호가 `${CREDIT_CARD_NNN}` 문자열로 바뀜. 도구 이름과 `tool_use_id`는 그대로 |
| `tool_result`(블록 배열), `document` 텍스트 | 주민번호·이메일이 없음 |
| 응답 `tool_use.input` | 모델이 넣은 토큰이 실제 전화번호로 복원됨 |
| `metadata` 등 그 밖의 필드 | Stage 1로 검사됨 |
| 이미지, `thinking` | 건드리지 않고 `X-KrPII-Unscanned`로 알림 |
| `block_on_pii` | 개인정보가 `tool_result`에만 있어도 요청을 차단함 |
| OpenAI `role: "tool"` 결과와 `tool_calls` 인자 | 값이 없고, 인자는 유효한 JSON으로 남음 |
| OpenAI 응답 `tool_calls`, 스트림 강등 | 인자의 토큰이 복원되고, 강등된 스트림에도 `tool_calls`가 있음 |

여기에 속성 기반 테스트(fast-check)를 추가했습니다. 임의 깊이의 JSON 임의 위치에 개인정보를 넣고, 나가는 본문에 값이 없는지와 복원하면 원래 본문으로 돌아오는지를 확인합니다.

## 남은 부분

- JSON 키 이름은 검사하지 않습니다. 값만 검사합니다.
- 2^53을 넘는 JSON 숫자는 `JSON.parse`가 반올림해서 원래 값으로 검사할 수 없습니다. 2^53은 약 9.007×10^15라서, 테스트에 쓴 `4532…`처럼 그보다 작은 16자리 번호는 정확히 표현되지만 9로 시작하는 큰 16자리 번호나 더 긴 번호는 반올림됩니다. 카드번호는 문자열로 보내야 확실히 검사됩니다.
- 이미지·PDF 안의 글자는 검사하지 않습니다.

## 정리

원인은 검사할 필드를 허용 목록으로 고른 것이었습니다. 에이전트형 사용에서는 개인정보가 사용자 문장보다 도구 결과에 더 많이 실리는데, 그 경로가 목록에 없었습니다. 본문 전체를 기본으로 검사하고 예외(프로토콜 키, 바이너리)만 건너뛰는 방식으로 바꿨습니다.
