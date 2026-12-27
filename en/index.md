---
layout: tiles
title: English
permalink: /en/
alt_url: /
description: I build security tools, and find and report vulnerabilities in web apps and AI agents.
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
try_label: Try it now
reports_intro: What I tested, what I found, and how to fix it.
reports_status: Coming soon
reports:
  - title: "Mongle Shop: Penetration Test Report on an AI-Built Store and Chatbot"
    url: /en/reports/mongle-shop-security-assessment/
    summary: 18 vulnerabilities reproduced in a service built by an LLM with no security requirements, how I found them, and why developing with an LLM alone is risky
  - title: KrPII Gateway Security Assessment Report
    url: /en/reports/krpii-security-assessment/
    summary: Scope and methods; reproduction, remediation and verification for 8 findings (2 high, 3 medium, 3 low); residual risks
tools:
  - name: sinkscope
    url: /en/projects/sinkscope/
    summary: A tool that finds where a value chosen by the model reaches a dangerous function in AI agent code, then sends a harmless attack to see whether it really breaks. The code is private.
    tags: [In progress, Python, Taint Analysis, MCP, Prompt Injection, Docker]
  - name: KrPII
    url: /en/projects/krpii/
    try_url: https://seoyeon223.github.io/krpii/
    summary: One detection engine, two ways to use it. KrPII masks Korean personal data both in files and in prompts sent to an LLM. Its 15.5 MB name and address model is small enough to run inside the browser, so files are never sent anywhere. I fixed 8 issues found while reviewing it.
    tags: [Rust → WASM, On-device NER, Cloudflare Workers, Prompt Injection, Fuzzing]
  - name: rulebreach
    url: /en/projects/rulebreach/
    summary: A tool that attacks one authorized service in an isolated copy with 85 kinds of attacks, then reports what to fix and retests the fixes. The code is private.
    tags: [In progress, Python, Playwright, Docker, DAST]
  - name: LatticeBench
    url: /en/projects/latticebench/
    summary: Research measuring what the lattice-based hash SWIFFT costs inside a zero-knowledge proof (STARK), compared with Keccak and Poseidon2.
    tags: [Rust, Plonky3, STARK, SWIFFT, AVX2]
---

I build security tools, and find and report vulnerabilities in web apps and AI agents.

Double major in Security and Artificial Intelligence
