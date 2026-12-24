---
layout: page
title: English
permalink: /en/
---

<p align="right"><a href="{{ '/' | relative_url }}">한국어</a></p>

I am studying penetration testing and security consulting for AI/LLM applications.
This site records how I reviewed and fixed services that use LLMs.

## Write-ups

Issues I found, how I reproduced them, and how they were fixed.

{% assign en_posts = site.posts | where: "lang", "en" %}
{% for post in en_posts %}
- {{ post.date | date: "%Y-%m-%d" }} · [{{ post.title }}]({{ post.url | relative_url }})
{% endfor %}

## Tools & Programs

- **[KrPII Gateway]({{ '/en/projects/krpii/' | relative_url }})**: A proxy that masks Korean personal data before a prompt reaches an LLM API and restores it in the response. I fixed 8 issues found while reviewing it.
  `Rust → WASM` `Cloudflare Workers` `Prompt Injection` `Fuzzing`

## Security Reports

- Coming soon
