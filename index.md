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
  - title: From discovery to patch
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
audience_label: Who it is for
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
    audience: Developers who build their own checkout, and agencies that build one for clients
    tags: [Open source, Node.js, Payments, Webhooks, Business Logic]
  - name: sinkscope
    url: /en/projects/sinkscope/
    summary: A tool that finds where a value chosen by the model reaches a dangerous function in AI agent code, then sends a harmless attack to see whether it really breaks. The code is private.
    audience: Teams that ship AI agents or MCP servers and want to check the tools before a release
    tags: [In progress, Python, Taint Analysis, MCP, Prompt Injection, Docker]
  - name: KrPII
    url: /en/projects/krpii/
    try_url: https://seoyeon223.github.io/krpii/
    summary: One detection engine, two ways to use it. KrPII masks Korean personal data both in files and in prompts sent to an LLM. Its 15.5 MB name and address model is small enough to run inside the browser, so files are never sent anywhere. I fixed 8 issues found while reviewing it.
    audience: People who have to share Korean customer data, or send it to an LLM, without the personal details
    tags: [Rust → WASM, On-device NER, Cloudflare Workers, Prompt Injection, Fuzzing]
approach_title: How I work
approach:
  - title: I take an idea to something people can use
    text: falsepaid can be tried with one command. KrPII runs in the browser, and I built it from the Rust detection engine and a small fine-tuned model to the web page. I develop with AI and check the results with tests and real attacks.
    url: /en/projects/krpii/
    link: See how KrPII is built
  - title: I test on real software
    text: falsepaid was run on releases of 6 real apps with a known payment flaw and on the fixed releases of 5 of them. It told them apart each time.
    url: /en/projects/falsepaid/#tested-against-known-bugs
    link: See the results
  - title: I stop when the numbers say so
    text: My scanner rulebreach found a flaw in only 2 of 40 apps it had not seen. I ended it, published why, and wrote down what I do differently now.
    url: /en/writeups/rulebreach-postmortem/
    link: Read the postmortem
  - title: I work with the people who have to fix it
    text: I reported the taOS flaw privately, with steps to reproduce it and a suggested fix. The maintainer's fix went the same way, and I published the details after the patch.
    url: /en/writeups/taos-canvas-unfurl-ssrf/
    link: Read the write-up
research_title: Zero-Knowledge Proof Research
research:
  - name: LatticeBench
    url: /en/projects/latticebench/
    summary: Research measuring what the lattice-based hash SWIFFT costs inside a zero-knowledge proof (STARK), compared with Keccak and Poseidon2.
    tags: [Rust, Plonky3, STARK, SWIFFT, AVX2]
---

I build security tools from idea to working product, and find and report vulnerabilities in web apps and AI agents.

Application security · Payment and business logic flaws · LLM and agent security
