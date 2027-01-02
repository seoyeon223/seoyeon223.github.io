---
layout: tiles
title: Portfolio
lang: en
permalink: /
alt_url: /ko/
redirect_from: /en/
description: "falsepaid tests whether unpaid orders can be marked as paid. sinkscope tests whether AI agent tools can be abused. Security tools and vulnerability research by Seoyeon Park."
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
    summary: An order can be marked as paid when nobody paid, and nothing looks broken. falsepaid stands in for the payment provider, attacks the checkout of an app you run locally, and checks which orders ended up paid.
    points:
      - Finds 11 flaws in the careless demo shop and none in the fixed one. One command runs both
      - Finds a publicly known payment flaw in each of 6 real apps, which I also used while building it
      - Reproduces public flaws in three WooCommerce payment plugins, and reports them as blocked after the fix
      - Stripe, PayPal, Mollie and Toss Payments are built in. Others can be added in the connection file
    audience: Developers who build their own checkout, agencies that build one for clients, and teams that publish payment plugins
    tags: [Open source, Node.js, Payments, Webhooks, Business Logic]
  - name: sinkscope
    url: /en/projects/sinkscope/
    summary: AI agents read text written by strangers, and that text can talk the model into calling a dangerous tool. sinkscope finds where a value chosen by the model reaches a shell, a file or a database, then checks whether it really breaks.
    points:
      - Attacks each path for real with harmless payloads, so a finding comes with evidence
      - On published vulnerabilities not used in development, it found 6 of 20, then 9 of 18 in a second measurement
      - Reads Python, TypeScript and JavaScript. The code is private
    audience: Teams that ship AI agents or MCP servers and want to check the tools before a release
    tags: [In progress, Python, Taint Analysis, MCP, Prompt Injection, Docker]
more_title: Also built
more:
  - name: KrPII
    url: /en/projects/krpii/
    try_url: https://seoyeon223.github.io/krpii/
    summary: One detection engine, two ways to use it. KrPII masks Korean personal data both in files and in prompts sent to an LLM. Its 15.5 MB name and address model is small enough to run inside the browser, so files are never sent anywhere. The gateway installs with Docker, together with a backend (FastAPI, PostgreSQL) that manages team policies and audit logs.
    audience: People who have to share Korean customer data, or send it to an LLM, without the personal details
    tags: [Rust → WASM, On-device NER, FastAPI, PostgreSQL, Docker, Cloudflare Workers, Prompt Injection]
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

I build two security tools. **falsepaid** finds ways to get an order marked as paid without paying. **sinkscope** finds ways to turn an AI agent's tools against its owner. I also find and report vulnerabilities in real software.

Application security · Payment and business logic flaws · LLM and agent security
