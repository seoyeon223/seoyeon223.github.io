---
layout: tiles
title: English
permalink: /en/
alt_url: /
description: I find and prove vulnerabilities in web apps and AI agents, and deliver them as reports teams can act on.
email_label: Send email
highlights_label: Highlights
highlights:
  - title: 6 vulnerabilities reported, 1 patched
  - title: taOS SSRF
    detail: GHSA-24p3-9rhr-5qmg · CVE requested
    url: https://github.com/jaylfc/taOS/security/advisories/GHSA-24p3-9rhr-5qmg
  - title: 3-month developer internship at an AI Box company
writeups_intro: Issues I found, how I reproduced them, and how they were fixed.
more_label: Read more
reports_status: Coming soon
reports:
  - title: "Mongle Shop: Penetration Test Report on an AI-Built Store and Chatbot"
    url: /en/reports/mongle-shop-security-assessment/
    summary: 18 vulnerabilities reproduced in a service built by an LLM with no security requirements, how I found them, and why developing with an LLM alone is risky
  - title: KrPII Gateway Security Assessment Report
    url: /en/reports/krpii-security-assessment/
    summary: Scope and methods; reproduction, remediation and verification for 8 findings; residual risks
tools:
  - name: ruleproof
    url: /en/projects/ruleproof/
    summary: A tool that attacks one authorized service in an isolated copy with 85 kinds of attacks, then reports what to fix and retests the fixes. The code is private.
    tags: [In progress, Python, Playwright, Docker, DAST]
  - name: sinkscope
    url: /en/projects/sinkscope/
    summary: A tool that finds where a value chosen by the model reaches a dangerous function in AI agent code, then confirms it with a harmless canary. (In progress)
    tags: [Python, Taint Analysis, MCP, Prompt Injection, Docker]
  - name: CanaryProof
    url: /en/projects/canaryproof/
    summary: A tool that checks open-source AI agent software for vulnerabilities by actually attacking it in an isolated environment. In development; the code is still private.
    tags: [In progress, Python, Semgrep, Docker, MCP]
  - name: KrPII Gateway
    url: /en/projects/krpii/
    summary: A proxy that masks Korean personal data before a prompt reaches an LLM API and restores it in the response. I fixed 8 issues found while reviewing it.
    tags: [Rust → WASM, Cloudflare Workers, Prompt Injection, Fuzzing]
  - name: LatticeBench
    url: /en/projects/latticebench/
    summary: Research measuring what the lattice-based hash SWIFFT costs inside a zero-knowledge proof (STARK), compared with Keccak and Poseidon2.
    tags: [Rust, Plonky3, STARK, SWIFFT, AVX2]
---

I find and prove vulnerabilities in web apps and AI agents, and deliver them as reports teams can act on.

Double major in Security and Artificial Intelligence
