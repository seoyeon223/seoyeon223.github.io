---
title: "taOS 링크 미리보기에서 찾은 SSRF: 검사한 주소와 접속한 주소가 달랐던 문제"
lang: ko
permalink: /writeups/taos-canvas-unfurl-ssrf/
alt_url: /en/writeups/taos-canvas-unfurl-ssrf/
---

- 대상: [taOS](https://github.com/jaylfc/taOS) (AI 에이전트를 직접 설치해 운영하는 오픈소스 플랫폼)
- 영향받는 버전: 1.0.0-beta.62 이하
- 관련 항목: CWE-918 (SSRF), CWE-367 (TOCTOU)
- 상태: 1.0.0-beta.63에서 수정 완료
- 공개 권고문: [GHSA-24p3-9rhr-5qmg](https://github.com/jaylfc/taOS/security/advisories/GHSA-24p3-9rhr-5qmg) (CVE는 메인테이너가 요청함)
- AI를 이용함

목차

* TOC
{:toc}

## 개요

taOS의 캔버스에 링크를 붙이면 서버가 그 페이지에 접속해 제목과 설명을 가져옵니다. 메신저에 링크를 보내면 뜨는 미리보기와 같은 기능입니다.

서버가 내부 주소에 접속하지 않도록 막는 검사가 있었지만, 두 가지 방법으로 우회할 수 있었습니다.

1. **DNS 리바인딩**: 검사할 때와 접속할 때 도메인의 IP를 따로 조회해서, 그 사이에 IP를 바꿀 수 있었습니다.
2. **빠진 IP 대역**: `100.64.0.0/10`과 `fec0::/10`이 차단 조건에 없었습니다. `http://100.64.0.1/`처럼 IP를 그대로 넣어도 통과했습니다.

그 결과 캔버스 쓰기 권한 하나만 받은 에이전트도 서버를 통해 내부 서비스 페이지의 제목을 읽을 수 있었습니다.

## 배경 개념

### SSRF

SSRF(Server-Side Request Forgery)는 **공격자가 고른 주소로 서버가 대신 요청을 보내게 만드는** 취약점입니다.

내부 관리 페이지는 보통 외부에서 접속할 수 없습니다. 하지만 서버는 그 네트워크 안에 있으니 접속할 수 있습니다. 서버에게 "이 URL 좀 열어 봐"라고 시킬 수 있다면, 서버가 외부 공격자와 내부망 사이의 다리가 됩니다.

링크 미리보기는 사용자가 준 URL을 서버가 여는 기능이라 SSRF가 생기기 쉽습니다. 기능을 없앨 수는 없으니 **어디로 접속하는지**를 검사해야 합니다.

### 막아야 하는 주소

| 대역 | 용도 |
|---|---|
| `127.0.0.0/8`, `::1` | 루프백. 서버 자기 자신 |
| `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16` | 사설망. 집이나 회사 내부 네트워크 |
| `169.254.0.0/16` | 링크 로컬. 클라우드 메타데이터 서버(`169.254.169.254`)가 있음 |
| `100.64.0.0/10` | CGNAT. 통신사 공유 대역이고 Tailscale 같은 VPN도 사용 |
| `fec0::/10` | 지금은 폐기된 IPv6 사이트 로컬 주소 |

아래 두 줄이 이번 문제에서 빠져 있던 대역입니다.

### DNS와 TTL

`example.com`에 접속하려면 먼저 DNS로 IP를 알아내야 합니다. 답은 그 도메인의 네임서버가 정합니다. **공격자가 자기 도메인의 네임서버를 운영하면 물을 때마다 다른 IP를 답할 수 있습니다.**

DNS 응답에는 캐시해도 되는 시간인 TTL이 붙습니다. TTL을 0으로 주면 다음에 다시 물어보게 됩니다.

### TOCTOU

TOCTOU(Time Of Check to Time Of Use)는 **검사한 시점과 사용하는 시점 사이에 대상이 바뀌는** 문제입니다. 입구에서 신분증을 확인했는데, 실제로 들어간 사람은 다른 사람인 경우와 같습니다.

### DNS 리바인딩

TOCTOU가 DNS에서 일어나는 경우입니다. 같은 도메인에 대해 첫 조회에는 공인 IP를, 다음 조회에는 내부 IP를 답합니다. 검사 코드는 공인 IP를 보고 통과시키지만 실제 접속은 내부로 갑니다.

## 찾은 과정

taOS에는 이미 SSRF를 막는 공용 코드 `routes/desktop_browser/ssrf.py`가 있었습니다. 그래서 "이 공용 코드를 **쓰지 않고** 사용자 URL을 여는 곳이 있는가?"를 기준으로 외부 요청을 보내는 코드를 확인했습니다.

공용 코드의 주석에는 이런 설명이 있습니다.

> Any client that fetches a user-supplied URL must come from `guarded_async_client`; a bare `httpx.AsyncClient` re-resolves the name and reopens the hole.

사용자가 준 URL은 반드시 `guarded_async_client`로 열어야 하고, 그냥 `httpx.AsyncClient`를 쓰면 이름을 다시 조회해서 구멍이 다시 열린다는 뜻입니다. 브라우저 프록시나 지식 수집 기능은 이 규칙을 지키고 있었는데, 캔버스 링크 미리보기를 담당하는 `projects/canvas/unfurl.py`는 자체 검사를 따로 만들어 쓰고 있었습니다.

## 원인

수정 전 코드에서 필요한 부분만 옮겼습니다.

```python
async def _check_ssrf_safe(host: str) -> None:
    infos = await loop.getaddrinfo(host, None)          # 조회 1: 검사용
    for _family, _type, _proto, _canon, sockaddr in infos:
        ip = ipaddress.ip_address(sockaddr[0])
        if (
            ip.is_private or ip.is_loopback or ip.is_link_local
            or ip.is_multicast or ip.is_reserved or ip.is_unspecified
        ):
            raise ValueError(...)

async def _http_get(url: str):
    await _check_ssrf_safe(parsed.hostname)
    async with httpx.AsyncClient(follow_redirects=False, ...) as client:
        async with client.stream("GET", url) as r:      # 조회 2: 접속용
            ...
```

### 문제 1. 이름을 두 번 조회함

`_check_ssrf_safe()`는 IP를 검사만 하고 돌려주지 않습니다. `httpx`에는 원래 URL이 그대로 전달되므로, 접속할 때 도메인을 **다시 조회**합니다. 두 번째 답은 아무도 검사하지 않습니다.

![서버가 검사할 때는 공격자 DNS가 공인 IP 1.1.1.1을 답해 통과하고, 접속할 때는 127.0.0.1을 답해 내부 서비스에 연결되는 순서]({{ '/assets/img/taos-rebinding.svg' | relative_url }})

`follow_redirects=False`는 공인 페이지가 내부 주소로 리다이렉트하는 우회를 막습니다. 리바인딩은 리다이렉트를 쓰지 않고 첫 접속부터 내부로 가기 때문에 이 설정으로는 막을 수 없습니다.

### 문제 2. `is_private`에 없는 대역

파이썬 `ipaddress`의 속성만으로 검사했는데, 두 대역은 여섯 가지 조건에 모두 걸리지 않습니다. 직접 확인한 결과입니다(Python 3.13).

| 주소 | `is_private` | 나머지 5개 조건 | 결과 |
|---|---|---|---|
| `127.0.0.1` | True | `is_loopback` True | 차단 |
| `169.254.169.254` | True | `is_link_local` True | 차단 |
| `100.64.0.1` | False | 모두 False | **통과** |
| `fec0::1` | False | 모두 False | **통과** |

`100.64.0.0/10`은 공인 주소도 아니고, 파이썬 기준으로는 사설 주소도 아닙니다. `is_private`가 False라고 해서 외부 주소라는 뜻은 아닙니다.

공용 코드는 이 점을 알고 두 대역을 `_BLOCKED_NETWORKS`에 따로 적어 두었습니다. 주석에는 taOS의 에이전트 간 통신(A2A) 버스가 CGNAT 대역에 있다는 설명도 있습니다.

## 재현

모두 제 PC의 WSL2(Ubuntu 24.04)에 새로 설치한 taOS에서만 실행했습니다. 내부 서비스 역할은 제목이 `INTERNAL-SECRET-123`인 테스트 페이지가 맡았습니다.

```bash
echo '<html><head><title>INTERNAL-SECRET-123</title></head></html>' > index.html
python3 -m http.server 18081 --bind 127.0.0.1
```

요청은 모두 같은 API로 보내고 URL만 바꿨습니다.

```text
POST /api/projects/<project_id>/canvas/elements
{"kind":"link","x":0,"y":0,"w":300,"h":100,"payload":{"url":"<URL>"}}
```

접속에 실패하면 taOS는 제목 자리에 URL을 그대로 넣습니다. 그래서 응답의 `title`만 보면 내부 페이지를 읽었는지 알 수 있습니다.

### 기준: 내부 주소를 그대로 넣기

```text
URL    http://127.0.0.1:18081/
응답   "title":"http://127.0.0.1:18081/"
```

검사가 정상으로 막았습니다.

### A. DNS 리바인딩

`rebind.test`를 물을 때마다 두 IP를 번갈아 답하는 작은 DNS 서버를 만들고, WSL2가 이 서버를 쓰게 했습니다. 실제 공격이라면 공격자 도메인의 네임서버가 이 역할을 합니다.

```python
count += 1
ip = "1.1.1.1" if count % 2 == 1 else "127.0.0.1"   # TTL은 0
```

```text
URL        http://rebind.test:18081/
응답       "title":"INTERNAL-SECRET-123"
DNS 로그   A #1 rebind.test -> 1.1.1.1      (검사)
           A #2 rebind.test -> 127.0.0.1    (접속)
```

기준 테스트에서 막혔던 바로 그 페이지가 읽혔습니다.

### B. CGNAT 주소를 그대로 넣기

루프백 인터페이스에 `100.64.0.1`을 추가하고 같은 페이지를 띄웠습니다. DNS는 건드리지 않았습니다.

```text
URL          http://100.64.0.1:18082/
응답         "title":"INTERNAL-SECRET-123"
서버 로그    100.64.0.1 - - "GET / HTTP/1.1" 200 -
```

### C. 권한이 가장 좁은 에이전트로

A와 B는 관리자 계정으로 실행했습니다. 관리자는 원래 권한이 크니, 권한이 좁은 쪽에서도 되는지가 중요했습니다.

1. 에이전트가 `canvas_write` 권한 하나만 요청합니다.
2. 프로젝트 소유자가 그 프로젝트에 한해 승인합니다.
3. 에이전트가 발급받은 토큰으로 요청합니다.

| 같은 토큰으로 보낸 요청 | 결과 |
|---|---|
| `GET /api/projects` (프로젝트 목록) | `401`. 권한이 좁은 것을 확인 |
| 캔버스에 `http://100.64.0.1:18083/` 링크 추가 | `"title":"INTERNAL-SECRET-123"` |

프로젝트 목록도 볼 수 없는 토큰으로 내부 서비스 페이지를 읽었습니다.

## 영향

캔버스에 링크를 추가할 수 있는 사용자나 에이전트는 다음 위치로 서버가 GET 요청을 보내게 할 수 있었습니다.

- 리바인딩: 서버 자신의 루프백 서비스, 내부망(LAN), 링크 로컬 주소
- IP 직접 입력: CGNAT 대역의 A2A 버스나 Tailscale 기기

**AI 에이전트 플랫폼이라서 더 생각할 점이 있습니다.** 에이전트는 외부 웹페이지나 문서를 읽습니다. 그 안에 숨은 지시를 따르게 되면(프롬프트 인젝션), 에이전트 자체는 악의가 없어도 "이 링크를 캔버스에 추가해"라는 지시로 내부망을 들여다보는 통로가 될 수 있습니다. 이 시나리오는 직접 재현하지 않았고, 재현 C의 권한 조건에서 추론한 것입니다.

한계도 있습니다.

- GET 요청만 보낼 수 있습니다.
- 응답 본문 전체가 아니라 `<title>`, 설명과 OpenGraph 같은 메타 태그, 아이콘 주소만 돌아옵니다. 제목이나 메타 태그가 없는 JSON이나 일반 텍스트 응답은 내용이 돌아오지 않습니다.
- 응답 코드가 2xx가 아니면 버려집니다.
- 에이전트는 먼저 소유자에게 `canvas_write` 승인을 받아야 합니다.

## 수정

메인테이너는 자체 검사를 지우고 공용 `guarded_async_client`를 쓰도록 바꿨습니다([커밋 `88ac34a`](https://github.com/jaylfc/taOS/commit/88ac34ad509aac4797bb74e0fc4e82762a77c56f)). 신고할 때 제안한 방향과 같습니다.

```python
from tinyagentos.routes.desktop_browser.ssrf import guarded_async_client

async with guarded_async_client(follow_redirects=False, timeout=_TIMEOUT, ...) as client:
    async with client.stream("GET", url) as r:
        ...
```

공용 클라이언트는 소켓을 여는 단계에서 이름을 **한 번만** 조회하고, 그 답을 검사한 뒤, **검사한 그 IP로** 접속합니다.

| | 수정 전 | 수정 후 |
|---|---|---|
| DNS 조회 | 검사할 때, 접속할 때 각각 | 접속할 때 한 번 |
| 접속하는 IP | 검사하지 않은 두 번째 답 | 검사한 IP |
| `100.64.0.0/10`, `fec0::/10` | 통과 | 차단 |
| `.local`, `.internal` 같은 내부용 이름 | IP로만 판단 | 이름에서 차단 |

URL의 도메인은 그대로 두기 때문에 HTTPS 인증서 검사도 원래 이름으로 정상 동작합니다.

## 검증

수정 커밋에는 회귀 테스트가 함께 들어 있습니다. 같은 테스트 파일을 두 버전의 `unfurl.py`로 각각 실행했습니다.

| 테스트 | beta.62 코드 | beta.63 코드 |
|---|---|---|
| `http://100.64.0.1/`에 접속하지 않음 | 실패 | 통과 |
| `http://[fec0::1]/`에 접속하지 않음 | 실패 | 통과 |
| 두 번째 조회가 `127.0.0.1`이어도 접속하지 않음 | 실패 | 통과 |
| 공인 주소에는 정상으로 접속 | 통과 | 통과 |
| 기존 미리보기 테스트 4개 | 통과 | 통과 |

`fec0::/10`은 실제 네트워크로 재현하지 않고 코드와 이 테스트로만 확인했습니다. 테스트 코드: [`tests/projects/test_canvas_unfurl.py`](https://github.com/jaylfc/taOS/blob/v1.0.0-beta.63/tests/projects/test_canvas_unfurl.py)

## 진행 과정

날짜는 한국 시간입니다.

| 날짜 | 내용 |
|---|---|
| 2026-12-12 | 코드 검토 중 발견 |
| 2026-12-13 | 로컬에서 재현하고 GitHub 비공개 신고로 제보 |
| 2026-12-16 | 1.0.0-beta.63으로 수정 배포, 권고문 공개, 메인테이너가 CVE 요청 |
| 2026-12-24 | 이 글 공개 |

빠르게 고치고 신고자로 기록해 준 메인테이너 Jay에게 감사드립니다.

## 정리

- **검사한 값과 사용하는 값이 같아야 합니다.** URL을 검사했다면 그때 얻은 IP로 접속해야 합니다.
- **차단 목록은 한곳에서 관리해야 합니다.** 공용 코드에는 두 문제의 해결책이 이미 있었고, 한 파일이 그것을 쓰지 않았습니다.
- **`is_private`만 믿으면 안 됩니다.** 사설 주소가 아니라는 것과 외부 주소라는 것은 다릅니다.
- 안전한 공용 코드가 있는 프로젝트라면, 그 코드를 쓰지 않는 곳을 찾는 것이 좋은 출발점이었습니다.

## AI 활용

이 작업에는 AI(Claude)를 이용했습니다.

- **AI가 한 일**: 코드에서 후보를 찾고 원인 분석, 재현 절차와 DNS 서버 스크립트 작성, 신고서 초안 작성, 두 버전의 회귀 테스트 실행, 이 글의 초안 작성
- **제가 한 일**: 제 PC에 격리된 환경을 만들어 재현 명령을 직접 실행하고 결과 확인, 신고서 제출

AI의 코드 분석만으로 신고하지 않고, 실제로 실행해 내부 페이지의 제목이 돌아오는 것을 확인한 뒤 제보했습니다.
