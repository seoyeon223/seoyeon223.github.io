---
layout: tiles
title: 포트폴리오
lang: ko
permalink: /ko/
alt_url: /
description: 돈을 내지 않은 주문이 결제 완료가 되는지 시험하는 falsepaid와 AI 에이전트의 위험한 도구를 찾는 sinkscope를 만들고, 취약점을 찾아 제보합니다.
email_label: 이메일 보내기
highlights_label: 주요 실적
highlights:
  - title: 발견에서 패치까지
  - title: 영카트5 결제 취약점
    detail: 입금하지 않은 주문이 입금 완료로 저장되던 문제 · 5.6.71에서 수정
    url: https://sir.kr/boards/g5_pds/7985
  - title: taOS SSRF
    detail: GHSA-24p3-9rhr-5qmg · CVE 요청 중
    url: https://github.com/jaylfc/taOS/security/advisories/GHSA-24p3-9rhr-5qmg
  - title: 오픈소스 도구 falsepaid
    detail: 실제 앱 6개의 알려진 결제 취약점을 찾아냄
    url: /projects/falsepaid/
writeups_intro: 취약점의 원인부터 수정 방법까지 분석한 글입니다.
more_label: 자세히 보기
try_label: 바로 써 보기
audience_label: 필요한 사람
reports_intro: 점검 범위와 결과, 조치 방법을 담은 보고서입니다.
reports_status: 준비 중
reports:
  - title: AI에게 맡겨 만든 쇼핑몰과 챗봇, 몽글샵 모의해킹 보고서
    url: /reports/mongle-shop-security-assessment/
    summary: 보안 요구 없이 LLM으로만 만든 서비스에서 재현한 취약점 18건, 찾은 방법, LLM으로만 개발하면 위험한 이유
  - title: KrPII Gateway 보안 진단 보고서
    url: /reports/krpii-security-assessment/
    summary: 점검 범위와 방법, 발견 사항 8건(높음 2, 중간 3, 낮음 3)의 재현·조치·검증, 남은 위험
tools:
  - name: falsepaid
    url: /projects/falsepaid/
    try_url: https://github.com/seoyeon223/falsepaid
    try_label: GitHub에서 보기
    summary: 아무도 돈을 내지 않은 주문이 결제 완료가 되어도 겉으로는 정상으로 보입니다. falsepaid는 결제사 역할을 대신하며 로컬에서 띄운 앱의 결제 과정을 공격하고, 어떤 주문이 결제 완료가 됐는지 확인합니다.
    points:
      - 허술하게 만든 데모 가게에서 취약점 11개를 찾고, 고친 가게에서는 모두 막혔다고 판정합니다. 명령어 한 줄로 둘 다 돌려 볼 수 있습니다
      - 실제 앱 6개에서 공개된 결제 취약점을 찾습니다. 이 앱들은 개발하면서도 시험에 썼습니다
      - WooCommerce 결제 플러그인 3개의 공개된 취약점을 재현했고, 수정 후 버전은 막혔다고 판정했습니다
      - Stripe, PayPal, Mollie, 토스페이먼츠를 바로 지원하고, 다른 결제사는 연결 파일로 더할 수 있습니다
    audience: 결제 기능을 직접 만드는 개발자, 고객사의 결제 기능을 만들어 주는 개발사, 결제 플러그인을 내는 팀
    tags: [오픈소스, Node.js, 결제, 웹훅, 비즈니스 로직]
  - name: sinkscope
    url: /projects/sinkscope/
    summary: AI 에이전트는 모르는 사람이 쓴 글도 읽고, 그 글에 속아 위험한 도구를 쓸 수 있습니다. sinkscope는 모델이 고른 값이 셸, 파일, 데이터베이스까지 닿는 길을 찾고, 정말 뚫리는지 확인합니다.
    points:
      - 찾은 길마다 무해한 공격을 실제로 넣어 보므로 결과에 증거가 남습니다
      - 개발에 쓰지 않은 공개 취약점으로 쟀을 때 처음에는 20건 중 6건, 두 번째에는 18건 중 9건을 찾았습니다
      - Python, TypeScript, JavaScript 코드를 읽습니다. 코드는 비공개입니다
    audience: AI 에이전트나 MCP 서버를 내놓기 전에 도구가 안전한지 확인하려는 팀
    tags: [진행 중, Python, Taint Analysis, MCP, Prompt Injection, Docker]
more_title: 다른 프로젝트
more:
  - name: KrPII
    url: /projects/krpii/
    try_url: https://seoyeon223.github.io/krpii/
    summary: 하나의 탐지 엔진, 두 가지 사용법. 한국어 개인정보를 파일에서도, LLM에 보내는 프롬프트에서도 가립니다. 이름·주소 모델이 15.5MB로 작아 브라우저 안에서 돌고, 파일을 어디로도 보내지 않습니다. 게이트웨이는 팀별 정책과 감사 기록을 관리하는 백엔드(FastAPI, PostgreSQL)와 함께 Docker로 설치합니다.
    audience: 고객 정보가 든 한국어 자료를 개인정보 없이 공유하거나 LLM에 보내야 하는 사람
    tags: [Rust → WASM, 온디바이스 NER, FastAPI, PostgreSQL, Docker, Cloudflare Workers, Prompt Injection]
approach_title: 일하는 방식
approach:
  - title: 아이디어를 쓸 수 있는 제품까지 만듭니다
    text: falsepaid는 명령어 한 줄로 써 볼 수 있습니다. KrPII는 Rust 탐지 엔진, 추가 학습시킨 작은 모델, 웹페이지까지 만들어 브라우저에서 돌아갑니다. AI로 개발하고, 결과는 테스트와 실제 공격으로 확인합니다.
    url: /projects/krpii/
    link: KrPII 구조 보기
  - title: 실제 소프트웨어로 시험합니다
    text: falsepaid를 결제 취약점이 알려진 실제 앱 6개의 취약한 버전과, 그중 5개의 수정 버전에서 돌렸습니다. 모두 맞게 구분했습니다.
    url: /projects/falsepaid/#알려진-취약점으로-확인
    link: 결과 보기
  - title: 숫자가 나쁘면 멈춥니다
    text: 자동 점검 도구 rulebreach는 처음 보는 앱 40개 중 2개에서만 취약점을 찾았습니다. 개발을 끝내고, 실패한 이유와 다음에 바꿀 점을 공개했습니다.
    url: /writeups/rulebreach-postmortem/
    link: 실패 분석 읽기
  - title: 고치는 사람과 함께 일합니다
    text: taOS 취약점을 재현 방법, 수정 방향과 함께 비공개로 제보했습니다. 개발자도 같은 방향으로 고쳤고, 자세한 내용은 패치 뒤에 공개했습니다.
    url: /writeups/taos-canvas-unfurl-ssrf/
    link: 분석 글 읽기
research_title: 영지식 증명 연구
research:
  - name: LatticeBench
    url: /projects/latticebench/
    summary: 격자 기반 해시 SWIFFT를 영지식 증명(STARK) 안에서 계산하는 비용을 Keccak, Poseidon2와 비교한 연구입니다.
    tags: [Rust, Plonky3, STARK, SWIFFT, AVX2]
---

보안 도구 두 가지를 만듭니다. **falsepaid**는 돈을 내지 않고 주문을 결제 완료로 만드는 방법을 찾고, **sinkscope**는 AI 에이전트의 도구를 악용하는 방법을 찾습니다. 실제 소프트웨어의 취약점도 찾아 제보합니다.

애플리케이션 보안 · 결제와 비즈니스 로직 취약점 · LLM과 에이전트 보안
