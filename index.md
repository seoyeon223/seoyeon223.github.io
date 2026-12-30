---
layout: tiles
title: Portfolio
lang: en
permalink: /
alt_url: /ko/
redirect_from: /en/
description: I build security tools, and find and report vulnerabilities in web apps and AI agents.
email_label: Send email
highlights_label: Highlights
highlights:
  - title: 8 vulnerabilities reported, 2 patched
  - title: Youngcart5 payment flaw
    detail: Unpaid orders saved as paid · Fixed in 5.6.71 (notice in Korean)
    url: https://sir.kr/boards/g5_pds/7985
  - title: taOS SSRF
    detail: GHSA-24p3-9rhr-5qmg · CVE requested
    url: https://github.com/jaylfc/taOS/security/advisories/GHSA-24p3-9rhr-5qmg
  - title: falsepaid, open source
    detail: Finds known payment flaws in 6 real apps
    url: /en/projects/falsepaid/
writeups_intro: Vulnerability research and analysis, from root cause to fix.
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
  - name: falsepaid
    url: /en/projects/falsepaid/
    try_url: https://github.com/seoyeon223/falsepaid
    try_label: View on GitHub
    summary: A command-line tool that tests whether an app can be tricked into marking unpaid orders as paid. It stands in for Stripe, PayPal, Mollie or Toss Payments, attacks the checkout of an app you run locally, and checks which orders ended up paid.
    tags: [Open source, Node.js, Payments, Webhooks, Business Logic]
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
    try_url: /en/projects/rulebreach/#try-it
    try_label: Try it
    repo_url: https://github.com/seoyeon223/rulebreach-public
    summary: A tool that attacks one authorized service in an isolated copy with 85 kinds of attacks, then reports what to fix and retests the fixes. It is still weak on real apps it has not seen, and I wrote down why.
    tags: [Experimental, Python, Playwright, Docker, DAST]
  - name: LatticeBench
    url: /en/projects/latticebench/
    summary: Research measuring what the lattice-based hash SWIFFT costs inside a zero-knowledge proof (STARK), compared with Keccak and Poseidon2.
    tags: [Rust, Plonky3, STARK, SWIFFT, AVX2]
---

I build security tools, and find and report vulnerabilities in web apps and AI agents.

Application security · Payment and business logic flaws · LLM and agent security
