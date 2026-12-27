---
layout: tiles
title: Home
permalink: /
alt_url: /en/
description: 보안 도구를 개발하고, 웹과 AI 에이전트의 취약점을 찾아 제보합니다.
email_label: 이메일 보내기
highlights_label: 주요 실적
highlights:
  - title: 취약점 6건 제보, 1건 패치 완료
  - title: taOS SSRF
    detail: GHSA-24p3-9rhr-5qmg · CVE 요청 중
    url: https://github.com/jaylfc/taOS/security/advisories/GHSA-24p3-9rhr-5qmg
  - title: AI Box 회사 개발 인턴 3개월
writeups_intro: 찾은 문제와 재현, 수정 과정을 정리합니다.
more_label: 자세히 보기
try_label: 바로 써 보기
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
  - name: sinkscope
    url: /projects/sinkscope/
    summary: AI 에이전트 코드에서 모델이 고른 값이 위험한 함수까지 흘러가는 길을 찾고, 무해한 공격을 실제로 넣어 뚫리는지 확인하는 도구입니다. 코드는 비공개입니다.
    tags: [진행 중, Python, Taint Analysis, MCP, Prompt Injection, Docker]
  - name: KrPII
    url: /projects/krpii/
    try_url: https://seoyeon223.github.io/krpii/
    summary: 하나의 탐지 엔진, 두 가지 사용법. 한국어 개인정보를 파일에서도, LLM에 보내는 프롬프트에서도 가립니다. 이름·주소 모델이 15.5MB로 작아 브라우저 안에서 돌고, 파일을 어디로도 보내지 않습니다. 점검하면서 찾은 문제 8건을 고쳤습니다.
    tags: [Rust → WASM, 온디바이스 NER, Cloudflare Workers, Prompt Injection, Fuzzing]
  - name: rulebreach
    url: /projects/rulebreach/
    summary: 허가받은 서비스 하나를 격리된 복제본에서 공격 85종으로 점검하고, 고칠 것과 재점검 결과를 보고서로 알려 주는 도구입니다. 코드는 비공개입니다.
    tags: [진행 중, Python, Playwright, Docker, DAST]
  - name: LatticeBench
    url: /projects/latticebench/
    summary: 격자 기반 해시 SWIFFT를 영지식 증명(STARK) 안에서 계산하는 비용을 Keccak, Poseidon2와 비교한 연구입니다.
    tags: [Rust, Plonky3, STARK, SWIFFT, AVX2]
---

보안 도구를 개발하고, 웹과 AI 에이전트의 취약점을 찾아 제보합니다.

보안·인공지능 복수전공
