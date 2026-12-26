---
layout: tiles
title: Home
permalink: /
alt_url: /en/
description: 웹과 AI 에이전트의 취약점을 찾아 증명하고, 고칠 수 있는 보고서로 전달합니다.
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
reports_status: 준비 중
reports:
  - title: AI에게 맡겨 만든 쇼핑몰과 챗봇, 몽글샵 모의해킹 보고서
    url: /reports/mongle-shop-security-assessment/
    summary: 보안 요구 없이 LLM으로만 만든 서비스에서 재현한 취약점 18건, 찾은 방법, LLM으로만 개발하면 위험한 이유
  - title: KrPII Gateway 보안 진단 보고서
    url: /reports/krpii-security-assessment/
    summary: 점검 범위와 방법, 발견 사항 8건의 재현·조치·검증, 남은 위험
tools:
  - name: ruleproof
    url: /projects/ruleproof/
    summary: 허가받은 서비스 하나를 격리된 복제본에서 공격 85종으로 점검하고, 고칠 것과 재점검 결과를 보고서로 알려 주는 도구입니다. 코드는 비공개입니다.
    tags: [진행 중, Python, Playwright, Docker, DAST]
  - name: sinkscope
    url: /projects/sinkscope/
    summary: AI 에이전트 코드에서 모델이 고른 값이 위험한 함수까지 흘러가는 길을 찾고, 무해한 표식으로 확인하는 도구입니다. (진행 중)
    tags: [Python, Taint Analysis, MCP, Prompt Injection, Docker]
  - name: CanaryProof
    url: /projects/canaryproof/
    summary: AI 에이전트용 오픈소스의 취약점을 격리된 환경에서 실제로 공격해 확인하는 도구입니다. 개발 중이며 코드는 아직 비공개입니다.
    tags: [진행 중, Python, Semgrep, Docker, MCP]
  - name: KrPII Gateway
    url: /projects/krpii/
    summary: LLM API 앞단에서 한국 개인정보를 마스킹하고 응답에서 복원하는 프록시입니다. 점검하면서 찾은 문제 8건을 고쳤습니다.
    tags: [Rust → WASM, Cloudflare Workers, Prompt Injection, Fuzzing]
  - name: LatticeBench
    url: /projects/latticebench/
    summary: 격자 기반 해시 SWIFFT를 영지식 증명(STARK) 안에서 계산하는 비용을 Keccak, Poseidon2와 비교한 연구입니다.
    tags: [Rust, Plonky3, STARK, SWIFFT, AVX2]
---

웹과 AI 에이전트의 취약점을 찾아 증명하고, 고칠 수 있는 보고서로 전달합니다.

보안·인공지능 복수전공
