---
layout: tiles
title: English
permalink: /en/
alt_url: /
writeups_intro: Issues I found, how I reproduced them, and how they were fixed.
more_label: Read more
reports_status: Coming soon
tools:
  - name: KrPII Gateway
    url: /en/projects/krpii/
    summary: A proxy that masks Korean personal data before a prompt reaches an LLM API and restores it in the response. I fixed 8 issues found while reviewing it.
    tags: [Rust → WASM, Cloudflare Workers, Prompt Injection, Fuzzing]
  - name: LatticeBench
    url: /en/projects/latticebench/
    summary: Research measuring what the lattice-based hash SWIFFT costs inside a zero-knowledge proof (STARK), compared with Keccak and Poseidon2.
    tags: [Rust, Plonky3, STARK, SWIFFT, AVX2]
---

I am studying penetration testing and security consulting for AI/LLM applications.
This site records how I reviewed and fixed services that use LLMs.
