---
layout: page
title: KrPII Gateway 보안 진단 보고서
permalink: /reports/krpii-security-assessment/
alt_url: /en/reports/krpii-security-assessment/
---

* TOC
{:toc}

---

## 1. 개요

### 1.1 대상

| 항목 | 내용 |
|---|---|
| 대상 | [KrPII Gateway](https://github.com/seoyeon223/krpii): LLM API 앞단에서 한국 개인정보를 토큰으로 바꾸고 응답에서 복원하는 프록시 ([프로젝트 설명]({{ '/projects/krpii/' | relative_url }})) |
| 점검 기준 버전 | v0.1.0 (2026-05-24) |
| 수정 반영 | v0.2.0 (2026-12-15) 및 이후 커밋 |
| 점검 기간 | 2026년 12월 |
| 형태 | 직접 만든 프로젝트에 대한 자체 점검 |

### 1.2 범위

| 범위 안 | 범위 밖 |
|---|---|
| 게이트웨이 (`krpii-gateway`, Cloudflare Workers): 인증, 본문 처리, 마스킹·복원, 스트리밍, 남용 방지 | Cloudflare 인프라 자체, LLM 제공자의 데이터 처리 |
| 탐지 엔진 (`krpii-detect`, Rust → WASM) | 실제 배포 환경에 대한 네트워크 점검 |
| NER 서버 (`krpii-ner`, FastAPI) | 실제 OpenAI / Anthropic API를 통한 테스트 (mock 서버로 대체) |
| 의존성, 모델, CI/CD 설정 | 클라이언트 앱 쪽 처리 |

### 1.3 방법

| 방법 | 내용 |
|---|---|
| 코드 리뷰 | 인증·식별자 처리, 매핑 저장 방식, 본문 파싱 범위, 외부 전송 지점 확인 |
| 위협 모델링 | 프롬프트 인젝션, 에이전트형 사용(도구 호출), 키 도용, 공급망 시나리오 검토 |
| 재현 테스트 | 실제 요청 핸들러를 KV·D1·업스트림 LLM을 메모리 mock으로 바꿔 실행. 수정 전 코드에서 실패하는 것을 먼저 확인 |
| 속성 기반 테스트, 퍼징 | proptest, fast-check, cargo-fuzz로 "마스킹 후 복원하면 원문과 같다", "마스킹 결과에 원래 값이 남지 않는다" 같은 규칙 검사 |
| 의존성·설정 스캔 | cargo audit, npm audit, pip-audit, CodeQL, gitleaks, zizmor |
| 동작 확인 | Docker 이미지 기동, 설정값과 실제 코드 경로 대조 |

### 1.4 수행 방식

코드는 대부분 AI 코딩 도구(Claude)로 작성했습니다. 이 점검에서 저는 확인할 항목과 질문을 정하고, 재현 테스트로 결과를 확인하는 일을 했습니다.

## 2. 결과 요약

| ID | 항목 | 관련 항목 | 상태 |
|---|---|---|---|
| [KRPII-01](#krpii-01) | 클라이언트 요청 ID를 키로 한 토큰 매핑 저장 | OWASP LLM01, LLM02, LLM05 / CWE-639 | 수정 |
| [KRPII-02](#krpii-02) | 같은 값의 다른 출현 탐지 누락 (2건) | OWASP LLM02 | 수정 |
| [KRPII-03](#krpii-03) | 도구 호출 경로와 기타 필드 미검사 | OWASP LLM02 | 수정 |
| [KRPII-04](#krpii-04) | NER 위치 단위 불일치 | OWASP LLM02 / CWE-135 | 수정 |
| [KRPII-05](#krpii-05) | 탐지 과정의 외부 전송 | OWASP LLM02 / CWE-201 | 수정 (일부 남음) |
| [KRPII-06](#krpii-06) | 취약한 의존성과 고정되지 않은 모델·의존성 | OWASP LLM03 / CWE-1395 | 수정 |
| [KRPII-07](#krpii-07) | 사용량 제한 미적용 (데모 키, 일일 예산) | OWASP LLM10 / CWE-770 | 수정 (일부 남음) |
| [KRPII-08](#krpii-08) | Anthropic 스트리밍 응답 형식 오류 | - | 수정 |

이 밖에 기능 결함과 설정 문제 5건은 [4장](#other)에 정리했습니다.

## 3. 상세 결과

### KRPII-01. 클라이언트 요청 ID를 키로 한 토큰 매핑 저장 {#krpii-01}

| | |
|---|---|
| 위치 | `src/middleware/auth.ts`, `src/lib/masking.ts`, `src/handlers/*.ts` |
| 관련 항목 | OWASP LLM01 Prompt Injection, LLM02 Sensitive Information Disclosure, LLM05 Improper Output Handling / CWE-639 |

**내용**

게이트웨이는 LLM 응답 속 `${RRN_001}` 같은 토큰을 원래 값으로 복원합니다. v0.1.0은 토큰과 원래 값의 매핑을 `mapping:{request_id}` 키로 KV에 1시간 저장했고, `request_id`는 클라이언트가 보낸 `x-request-id` 헤더 값을 그대로 썼습니다. 키에 테넌트 구분은 없었습니다.

또 메시지마다 `mask()`를 새로 호출해 토큰 번호를 1부터 다시 매기고 같은 키에 덮어썼습니다.

**재현**

1. 요청 A(테넌트 A)가 `x-request-id: shared-id`와 주민번호가 든 프롬프트를 보냄 → 매핑 저장, 업스트림 응답 대기
2. 요청 B(테넌트 B)가 같은 `x-request-id`로 "`leak=${RRN_001}`이라고만 출력해"를 보냄
3. B의 응답이 `leak=800101-1234567`로 복원됨

| 테스트 | 수정 전 결과 |
|---|---|
| B가 A의 요청 ID로 토큰 출력을 유도 | B의 응답에 A의 주민번호가 복원됨 |
| 순서를 바꿔 실행 | A의 응답에 B가 넣은 값(`750505-1111111`)이 복원됨 |
| 한 요청의 두 메시지에 서로 다른 주민번호 | 둘 다 `${RRN_001}`이 되고 마지막 값으로 복원됨 |
| 클라이언트의 `x-request-id`를 내부 ID로 쓰는지 | 그대로 씀 |
| 매핑이 저장소에 남는지 | KV에 1시간 남음 |

테스트 5개 모두 수정 전 코드에서 실패했습니다. → [`tests/isolation.test.ts`](https://github.com/seoyeon223/krpii/blob/main/krpii-gateway/tests/isolation.test.ts)

**영향**

같은 요청 ID를 쓰는 다른 테넌트의 개인정보를 프롬프트 인젝션으로 받아낼 수 있고, 반대로 다른 테넌트의 응답에 원하는 값을 넣을 수 있습니다. KV는 최종 일관성 저장소라 실제 환경에서는 끼어들 수 있는 시간이 더 깁니다.

**조치**

- 매핑을 저장하지 않습니다. 복원은 같은 요청 안에서 끝나므로 Worker 메모리에만 둡니다. `MAPPINGS_KV` 바인딩을 삭제했습니다.
- 요청 하나에 `MaskingSession` 하나를 만들어 system 프롬프트와 모든 메시지가 같이 씁니다. 다른 값에는 항상 다른 토큰이 붙습니다.
- 요청 ID는 서버에서 `crypto.randomUUID()`로 만듭니다.
- 복원은 그 세션이 발급한 토큰만, 한 번의 스캔으로 처리합니다.

**검증**: 수정 후 같은 테스트 5개가 통과하고 CI에서 계속 실행됩니다. 요청 후 KV에 새 키가 생기지 않는 것도 테스트로 확인합니다.

**남은 위험**: 같은 요청 안의 값은 여전히 인젝션으로 복원할 수 있습니다. 앱이 외부에서 받은 글(예: 받은 이메일)과 사용자 개인정보를 한 요청에 같이 보내고 응답을 외부에 보여 주면 노출될 수 있습니다. 이 경우 `block_on_pii` 옵션이나 요청 분리를 권장합니다.

자세한 과정: [Write-up]({{ '/writeups/krpii-cross-tenant-token-restore/' | relative_url }})

---

### KRPII-02. 같은 값의 다른 출현 탐지 누락 {#krpii-02}

| | |
|---|---|
| 위치 | `krpii-detect/src/mask.rs`, `krpii-gateway/src/lib/masking.ts` |
| 관련 항목 | OWASP LLM02 |
| 발견 방법 | cargo-fuzz |

**내용**

탐지 규칙은 오탐을 줄이려고 "앞뒤가 숫자면 거부"하는 경계 검사를 합니다. 그런데 같은 값이 한 곳에서는 정상으로 탐지되고, 다른 곳에서는 앞에 숫자가 붙어 경계 검사에 걸리면 **탐지되지 않은 쪽이 그대로 남았습니다.** 퍼저가 찾은 최소 입력은 `6@8542574-534197 … 42574-534197` 형태였습니다.

첫 수정 후 다시 퍼징하자 두 번째 문제가 나왔습니다. 값을 찾을 때 쓴 `match_indices`가 겹치는 출현을 건너뛰어서 일부 출현이 여전히 남았습니다.

**영향**: 이미 개인정보로 판정한 값이 같은 텍스트의 다른 위치에서 가려지지 않고 전송됩니다.

**조치**

- 한 번 개인정보로 판정된 값은, 그 값이 나오는 모든 위치를 같은 토큰으로 가립니다(값 전파). 게이트웨이에서는 요청 전체에 적용합니다.
- 짧은 이름까지 전파하면 일반 단어가 가려져서 6자 이상인 값에만 적용합니다.
- 검색은 한 글자씩 전진하도록 바꿔 겹치는 출현도 찾습니다.
- Rust와 TypeScript에 같은 규칙을 넣었습니다.

**검증**: 문제를 일으킨 입력은 퍼징 시드와 회귀 테스트로 저장했습니다. 수정 후 타깃당 4분씩 실행해 70만~95만 회에서 문제가 없었습니다.

---

### KRPII-03. 도구 호출 경로와 기타 필드 미검사 {#krpii-03}

| | |
|---|---|
| 위치 | `krpii-gateway/src/handlers/openai.ts`, `anthropic.ts` → 수정 후 `src/lib/body.ts` |
| 관련 항목 | OWASP LLM02 |
| 발견 방법 | 위협 모델링 (에이전트형 사용 시나리오) |

**내용**

에이전트형 사용에서는 개인정보가 사용자 문장보다 도구 실행 결과(고객 DB 조회, CRM 응답)에 더 많이 실립니다. v0.2.0은 필드를 골라 읽어서 아래 경로를 검사하지 않았습니다.

| 경로 | 수정 전 | 수정 후 |
|---|---|---|
| OpenAI `role: "tool"` 결과 | 검사 | 검사 |
| OpenAI 이전 턴 `tool_calls[].function.arguments` (JSON 문자열) | 검사 안 함 | 파싱해서 안쪽 값 검사 후 다시 직렬화 |
| Anthropic `tool_result` | 검사 안 함 | 검사 |
| Anthropic 이전 턴 `tool_use.input` | 검사 안 함 | 검사 (숫자 값 포함) |
| Anthropic `document` 텍스트 | 검사 안 함 | 검사 |
| `metadata`, `tools[].description` 등 | 검사 안 함 | Stage 1로 검사 |
| 응답의 도구 호출 인자 속 토큰 | 복원 안 함 (도구가 `${PHONE_MOBILE_001}`로 실행됨) | 복원 |
| OpenAI 스트림 강등 시 `tool_calls` | 누락 (도구 호출이 사라짐) | 포함 |

**영향**: 도구 실행 결과에 든 개인정보가 마스킹되지 않고 LLM으로 전송됩니다.

**조치**

- 필드를 골라 읽지 않고 요청 본문 JSON 전체를 순회합니다. API에 새 필드가 생겨도 기본으로 검사됩니다.
- `messages`, `system` 아래 문자열은 Stage 1 + NER, 그 밖의 문자열과 숫자는 Stage 1만 적용합니다.
- 숫자 값도 문자열로 보고 검사합니다. (`{"card": 4532015112830366}` → `{"card": "${CREDIT_CARD_001}"}`)
- `type`, `role`, `id`, `model`, `signature` 같은 프로토콜 키는 건너뜁니다.
- NER은 텍스트를 이어 붙여 요청당 한 번만 호출합니다.
- 검사할 수 없는 부분(base64 이미지·PDF·오디오, `data:` URL, `thinking` 블록)은 응답 헤더 `X-KrPII-Unscanned`로 알립니다.

**검증**: [`tests/tool-scan.test.ts`](https://github.com/seoyeon223/krpii/blob/main/krpii-gateway/tests/tool-scan.test.ts) 12개. 검사 범위를 수정 전처럼 되돌리면 7개가 실패합니다. 임의 깊이 JSON의 임의 위치에 개인정보를 넣고, 나가는 본문에 값이 없는지와 복원 후 원래 본문으로 돌아오는지 확인하는 속성 기반 테스트도 추가했습니다.

**남은 위험**: JSON 키 이름은 검사하지 않습니다. 2^53을 넘는 JSON 숫자는 `JSON.parse`가 반올림해서 원래 값으로 검사할 수 없습니다. 이미지·PDF 안의 글자는 검사하지 않습니다.

---

### KRPII-04. NER 위치 단위 불일치 {#krpii-04}

| | |
|---|---|
| 위치 | `krpii-gateway/src/lib/detection.ts` |
| 관련 항목 | OWASP LLM02 / CWE-135 |
| 발견 방법 | KRPII-03 수정 중 발견 |

**내용**

NER 서버(Python)는 문자 위치를 코드 포인트 단위로, 게이트웨이(JavaScript)는 UTF-16 코드 유닛 단위로 셉니다. 이모지처럼 BMP 밖 문자는 코드 포인트로는 1, UTF-16으로는 2입니다. 이름 앞에 이모지가 있으면 마스킹 위치가 밀렸습니다.

**영향**: 이름의 일부가 가려지지 않고 전송됩니다.

**조치**: NER이 돌려준 위치를 UTF-16 위치로 바꾸고, 바꾼 위치의 글자가 NER이 돌려준 글자와 다르면 그 결과를 버립니다.

**검증**: 이모지가 앞에 있는 입력에 대한 테스트를 추가했습니다.

---

### KRPII-05. 탐지 과정의 외부 전송 {#krpii-05}

| | |
|---|---|
| 위치 | `krpii-gateway/src/lib/detection.ts`, `krpii-ner/fly.toml`, README |
| 관련 항목 | OWASP LLM02 / CWE-201 |
| 발견 방법 | 설계·문서 검토 |

**내용**

| 확인 항목 | 수정 전 |
|---|---|
| Stage 3 (LLM 폴백) | 문서에는 "놓친 개인정보를 외부 LLM으로 찾는 단계"로 설명됨. 코드는 빈 결과를 돌려주는 미구현 상태 |
| NER 서버로 보내는 데이터 | 원문 전체 (주민번호, 카드번호 포함) |
| NER 서버 위치 | `primary_region = "nrt"` (도쿄). README에는 "데이터 한국 체류"로 적혀 있음 |
| NER 서버 인증 | API 키를 일반 문자열 비교로 확인 |

**영향**: Stage 3를 문서대로 구현하면, 개인정보를 찾으려고 원문을 외부 LLM에 보내게 됩니다. 막으려던 전송을 탐지 단계에서 하는 구조입니다. NER 서버에는 Stage 1이 이미 찾은 번호까지 원문 그대로 전송됐고, 데이터 위치에 대한 문서 설명이 사실과 달랐습니다.

**조치**

- Stage 3를 코드와 문서에서 삭제했습니다. `thorough` 모드는 하위 호환을 위해 `balanced`와 같게 동작합니다.
- Stage 1이 찾은 영역은 같은 길이의 `#`로 덮은 뒤 NER 서버로 보냅니다. (이 변경 후 이름 재현율이 62.5%에서 69.1%로 올랐습니다.)
- "데이터 한국 체류" 문구를 삭제하고, 감사 로그에 실제 처리 데이터센터(`request.cf.colo`)를 기록합니다.
- NER 서버의 API 키 비교를 `hmac.compare_digest`로 바꿨습니다.

**남은 위험**: `balanced` 모드에서는 이름, 주소, 문맥이 여전히 NER 서버(도쿄)로 전송됩니다. 외부 전송이 안 되는 환경은 `fast` 모드를 쓰거나 NER 서버를 국내 리전에 따로 띄워야 합니다. NER 서버가 응답하지 않으면 Stage 1 결과만으로 진행해서 이름·주소가 가려지지 않은 채 전송됩니다(부분 fail-open).

---

### KRPII-06. 취약한 의존성과 고정되지 않은 모델·의존성 {#krpii-06}

| | |
|---|---|
| 위치 | `krpii-gateway/package.json`, `krpii-detect/Cargo.lock`, `krpii-ner/requirements*.txt`, `krpii-ner/app/ner.py`, `.github/workflows/` |
| 관련 항목 | OWASP LLM03 Supply Chain / CWE-1395 |
| 발견 방법 | cargo/npm/pip audit, 설정 검토 (2026-12-15) |

**내용**

| 대상 | 수정 전 | 조치 |
|---|---|---|
| npm (게이트웨이) | 17건 (critical 2, high 12, moderate 3). 런타임 의존성 `hono`에 권고 16건 | `hono` 4.13.27, `vitest` 5, `wrangler` 4로 업데이트 → 0건 |
| Rust (탐지 엔진) | 3건 (`serde_json` 등) | `cargo update` → 0건. 벤치마크 탐지 결과가 바이트 단위로 같은 것 확인 |
| Python (NER) | 버전 범위(`>=`)만 있어 검사 자체가 불가능 | `requirements.lock` (버전 + sha256 해시), `--require-hashes`로 설치 → 0건 |
| NER 모델 | Hugging Face `main` 브랜치를 그대로 받음. pickle 형식(`pytorch_model.bin`)도 로드 가능 | 커밋 해시 고정, `use_safetensors=True`, 실행 이미지는 `HF_HUB_OFFLINE=1` |
| GitHub Actions | 태그 참조, 기본 토큰 권한 | 커밋 SHA 고정, `permissions: contents: read`, `persist-credentials: false` |

**영향**: 알려진 취약점이 있는 버전이 배포되고, 모델 저장소나 의존성이 바뀌면 검증하지 않은 코드가 다음 빌드에 들어옵니다. pickle 형식 모델은 로드할 때 코드를 실행할 수 있습니다.

**조치(CI)**

- `security.yml`: cargo audit, npm audit + 레지스트리 서명 검증, pip-audit, gitleaks, zizmor
- `codeql.yml`: CodeQL (JS/TS, Python, Rust, Actions)
- 둘 다 푸시와 PR, 매주 월요일에 실행합니다. 코드가 그대로여도 새 취약점은 공개되기 때문입니다. 이번에 찾은 `serde_json` 권고는 점검 열흘 전에 공개된 것이었습니다.
- `dependabot.yml`: cargo, npm, GitHub Actions, Docker 업데이트 PR 자동 생성

**남은 위험**: 버전 고정은 "검증한 버전만 쓴다"는 보장이지 그 버전이 안전하다는 보장은 아닙니다. 권고 DB에 아직 없는 악성 버전은 잡지 못합니다.

---

### KRPII-07. 사용량 제한 미적용 {#krpii-07}

| | |
|---|---|
| 위치 | `krpii-gateway/src/handlers/echo.ts`(데모), `src/middleware/auth.ts`, `src/lib/budget.ts` |
| 관련 항목 | OWASP LLM10 Unbounded Consumption / CWE-770 |
| 발견 방법 | 설정값과 실제 코드 경로 대조 |

**내용**

| 항목 | 수정 전 |
|---|---|
| 데모 엔드포인트 `/demo/detect` | `X-Demo-Key`는 README에 적힌 공개 값이라 인증 역할을 못 함. 요청 횟수 제한은 가상키 단위에만 있어서 데모 경로는 무제한. 본문을 다 읽고 파싱한 뒤에야 50,000자 제한을 확인 |
| 일일 예산 | 가상키에 `daily_budget_microcents` 필드가 있지만 읽는 코드가 없음. 감사 로그 비용 값도 항상 `null` |

**영향**: 데모 경로에 큰 본문을 계속 보내 Worker CPU 시간(비용)과 가용성을 소모할 수 있습니다. 데모는 LLM을 호출하지 않아서 키 노출이나 LLM 과금은 없습니다. 가상키가 도용되면 비용 상한이 분당 60회 요청 제한뿐입니다.

**조치**

- 데모 경로: 클라이언트 IP(`CF-Connecting-IP`) 단위로 분당 10회 제한. 본문은 파싱 전에 256KB로 자르고, `Content-Length`를 믿지 않고 실제 바이트도 확인합니다.
- 일일 예산: 응답의 토큰 사용량으로 비용을 추정해 KV에 하루(한국 시간) 단위로 누적하고, 한도를 넘으면 **업스트림 호출 전에** 429 `budget_exceeded`로 거절합니다. 스트리밍 응답은 내용을 그대로 넘기면서 사용량만 읽어 반영합니다.
- 단가표(`KRPII_PRICING`)를 설정하지 않으면 높은 기본 단가로 계산합니다. 틀리더라도 한도가 일찍 닫히는 쪽으로 틀리게 했습니다.

**검증**: [`tests/hardening.test.ts`](https://github.com/seoyeon223/krpii/blob/main/krpii-gateway/tests/hardening.test.ts) 15개 (KRPII-08 포함). 예산 확인과 데모 제한을 제거하면 해당 테스트가 실패하는 것을 확인했습니다.

**남은 위험**: 예산은 소프트 한도입니다. 진행 중인 요청은 끝까지 처리하므로 마지막 요청만큼 넘을 수 있고, KV에는 원자적 증가가 없어서 동시에 끝난 요청끼리 합산이 일부 빠질 수 있습니다. 정확한 한도가 필요하면 Durable Object로 바꿔야 합니다.

---

### KRPII-08. Anthropic 스트리밍 응답 형식 오류 {#krpii-08}

| | |
|---|---|
| 위치 | `krpii-gateway/src/handlers/anthropic.ts`, `src/lib/sse.ts` |
| 관련 항목 | - (가용성) |
| 발견 방법 | 실제 Anthropic 스트림 형식과 대조 |

**내용**

토큰이 스트리밍 조각 경계에서 잘릴 수 있어서, 개인정보가 있는 요청은 업스트림에 스트리밍을 끄고 보낸 뒤 전체 응답을 복원해 SSE로 다시 만들어 보냅니다. 이때 완성된 메시지를 `message_start` 이벤트 하나에 넣고 `message_stop`으로 끝냈습니다. Anthropic SDK는 `message_start`의 content를 버리고 `content_block_*` 이벤트만 이어 붙입니다.

**영향**: 개인정보가 든 요청에서 클라이언트가 빈 응답을 받았고, 도구 호출도 사라졌습니다.

**조치**: 실제 스트림과 같은 순서로 다시 만듭니다. `message_start`(빈 content) → 블록마다 `content_block_start` / `delta`(`text_delta`, `input_json_delta`, `thinking_delta`, `signature_delta`) / `content_block_stop` → `message_delta`(stop_reason, usage) → `message_stop`

**검증**: SDK의 누적 방식을 그대로 구현한 테스트로, 다시 만든 스트림을 이어 붙인 결과가 원래 응답(text, tool_use, thinking)과 같은지 확인합니다.

## 4. 그 밖에 발견한 결함 {#other}

보안 취약점은 아니지만 점검 중에 발견해 함께 고친 문제입니다.

| 항목 | 내용 | 조치 |
|---|---|---|
| 탐지 엔진 패닉 | WASM 크기를 줄이려고 `regex`의 유니코드 기능을 껐는데 패턴에 `\d`, `\s`를 써서, 정규식 컴파일 단계에서 모든 호출이 패닉함. 게이트웨이는 Rust 엔진 대신 TypeScript 대체 탐지기를 쓰고 있었음 | 패턴을 ASCII 문법으로 다시 작성, 컴파일 테스트 추가. TS 대체 탐지기를 삭제하고 WASM이 없으면 요청 거부(fail-closed) |
| CI가 실패를 숨김 | 워크플로에 `continue-on-error: true`가 있어 테스트가 실패해도 통과로 표시됨 | 설정 제거 |
| NER 컨테이너 기동 실패 | 실행 사용자 홈과 패키지 설치 경로가 달라 `No module named 'uvicorn'`으로 시작되지 않음. 이미지를 띄워 보는 검사가 없어 드러나지 않았음 | `PYTHONUSERBASE` 지정, CI에 이미지 빌드 → 기동 → 인증(401) → 추론 확인 추가 |
| 비밀값 파일 미제외 | `.gitignore`의 줄 끝 주석 때문에 `.dev.vars`(로컬 비밀값)가 제외되지 않음 | 주석 위치 수정, gitleaks로 커밋 이력 전체 검사 |
| 복원 연쇄 치환, 빈 구간 위치 오류 (proptest) | 복원을 토큰마다 반복 치환해서 복원된 값 안의 토큰 모양 문자열이 다시 바뀜. 제로폭 문자만 있는 구간에서 시작 위치가 끝 위치보다 큰 값을 돌려줌 | 한 번의 스캔으로 복원, 빈 구간 처리 |

## 5. 남은 위험과 한계

| 항목 | 내용 |
|---|---|
| 탐지 누락 | 합성 데이터 기준 재현율 81.9%. 이름 69.1%, 주소 0% (완전히 가린 비율) |
| 의도적 우회 | 유사 문자, 한글로 쓴 숫자, base64, 메시지 나눠 보내기는 탐지하지 못함. 실수로 붙여 넣은 개인정보를 가리는 도구이고, 악의적인 사용자를 막는 DLP가 아님 |
| 간접 식별 | 나이·성별·지역·질병명 같은 준식별자는 가리지 않음. 게이트웨이를 거친 텍스트를 법적 가명정보로 볼 수 없음 |
| NER 장애 | 부분 fail-open. 이름·주소가 가려지지 않은 채 전송됨 |
| 신뢰 경계 | Cloudflare는 Worker 메모리와 마스터 키를 모두 다루므로 신뢰해야 함. 봉투 암호화는 KV 저장소 유출에 대한 방어임 |
| 감사 로그 | append-only 보장이 없고 자동 삭제 정책이 없음 |
| 테스트 환경 | 실제 LLM API가 아닌 mock 서버로 테스트함 |

## 6. 부록: 재현 방법

```bash
# 게이트웨이 테스트 (격리 재현, 도구 경로, 남용 방지·스트림·예산 포함)
cd krpii-gateway && npm ci && npm run build:wasm && npm test

# 속성 기반 테스트
cd krpii-detect && PROPTEST_CASES=20000 cargo test --release --test properties
cd krpii-gateway && FC_NUM_RUNS=20000 npm test

# 퍼징
cd krpii-detect/fuzz && cargo +nightly fuzz run mask_roundtrip seeds -- -max_total_time=300
```

근거 문서: [SECURITY.md](https://github.com/seoyeon223/krpii/blob/main/SECURITY.md)
