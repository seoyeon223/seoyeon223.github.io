---
layout: page
title: Home
permalink: /
---

<p align="right"><a href="{{ '/en/' | relative_url }}">English</a></p>

AI·LLM 애플리케이션 모의해킹과 보안 컨설팅을 공부하고 있습니다.
LLM을 사용하는 서비스를 점검하고 고친 과정을 기록합니다.

## Write-ups

찾은 문제와 재현, 수정 과정을 정리합니다.

{% assign ko_posts = site.posts | where: "lang", "ko" %}
{% for post in ko_posts %}
- {{ post.date | date: "%Y-%m-%d" }} · [{{ post.title }}]({{ post.url | relative_url }})
{% endfor %}

## Tools & Programs

- **[KrPII Gateway]({{ '/projects/krpii/' | relative_url }})**: LLM API 앞단에서 한국 개인정보를 마스킹하고 응답에서 복원하는 프록시입니다. 점검하면서 찾은 문제 8건을 고쳤습니다.
  `Rust → WASM` `Cloudflare Workers` `Prompt Injection` `Fuzzing`

## Security Reports

- 준비 중
