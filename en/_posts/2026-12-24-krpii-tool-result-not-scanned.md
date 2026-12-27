---
title: "Personal data in tool results (tool_result) sent without scanning"
summary: "Which parts of an AI agent conversation were never scanned, and how I changed it to scan the whole request"
lang: en
order: 4
permalink: /en/writeups/krpii-tool-result-not-scanned/
alt_url: /writeups/krpii-tool-result-not-scanned/
---

- Target: [KrPII Gateway](https://github.com/seoyeon223/krpii) v0.2.0 (my own project)
- Related: OWASP LLM02 Sensitive Information Disclosure
- Status: fixed
- AI was used
- Assessment report item: [KRPII-03]({{ '/en/reports/krpii-security-assessment/' | relative_url }}#krpii-03)

## Overview

KrPII Gateway finds personal data in requests to LLM APIs and replaces it with tokens. Version 0.2.0 scanned only **selected text fields of user messages** in the request body. Personal data in tool results (`tool_result`), previous-turn tool-call arguments and fields such as `metadata` was sent to the LLM unscanned.

## Why I checked this

When an LLM is used as an agent, a conversation goes like this:

```text
1. User:  "Check the customer for the latest order"
2. Model: calls the lookup_customer(phone=...) tool
3. App:   queries the database and sends the result back as tool_result
          {"name": "김민수", "rrn": "800101-1000008", "email": "..."}
4. Model: answers from the result or calls the next tool
```

In this flow, most personal data is not in what the user types (step 1) but in **the tool result the app pulls from the database (step 3)**. So I checked whether the gateway scanned step 3.

## Cause

The handlers picked the fields to scan themselves.

| API | What was scanned |
|---|---|
| Anthropic | `system` and `type: "text"` blocks in messages |
| OpenAI | Message `content` (strings and text parts) |

This misses every field that is not on the list. By path:

| Path | Before |
|---|---|
| OpenAI `role: "tool"` results (string) | Scanned |
| OpenAI previous-turn `tool_calls[].function.arguments` (JSON string) | Not scanned |
| Anthropic `tool_result` (string or block array) | Not scanned |
| Anthropic previous-turn `tool_use.input` | Not scanned |
| Anthropic `document` block text | Not scanned |
| `metadata`, `tools[].description` and other fields | Not scanned |

There were two more problems on the response side:

- **Tool-call arguments were not restored.** When the model called a tool with a token, as in `send_sms(to="${PHONE_MOBILE_001}")`, the app ran the tool with the token string instead of the real number.
- **OpenAI `tool_calls` were dropped when streaming was downgraded.** Requests containing personal data are fetched without streaming and re-emitted as SSE, and tool calls were lost in that step.

## Reproduction

The tests call the real request handler and replace the upstream `fetch` with a stub that **records the body the upstream received**. The agent conversation above became the request:

```js
messages: [
  { role: 'user', content: 'Check the customer for the latest order' },
  { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'lookup_customer',
      input: { phone: '010-2345-6789', card: 4532015112830366 } }] },   // card number as a JSON number
  { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1',
      content: '{"name":"김민수","rrn":"800101-1000008","email":"kim.minsu@hospital.kr"}' }] },
]
```

A test fails if the RRN, phone number, card number or email appears anywhere in the body the upstream received. The OpenAI format (`role: "tool"` results and `tool_calls` arguments) was built the same way.

There are 12 tests; reverting the scan scope to the old behavior makes 7 of them fail. → [`tests/tool-scan.test.ts`](https://github.com/seoyeon223/krpii/blob/main/krpii-gateway/tests/tool-scan.test.ts)

## Fix

### Walk the whole body instead of picking fields

Instead of adding fields to the list, the gateway now walks the entire request JSON recursively (`src/lib/body.ts`). An allowlist misses every new API field; a full walk scans new fields by default.

| Target | Handling |
|---|---|
| Strings under `messages` and `system` | Stage 1 (regex, checksums) + NER |
| Other strings (`metadata`, `tools[].description` …) | Stage 1 only; NER on tool descriptions only adds false positives |
| Numbers | Converted to strings and checked; replaced by a token string if masked |
| `arguments` (JSON string) | Parsed, inner values checked with the same rules, then re-serialized |
| `type`, `role`, `id`, `tool_use_id`, `model`, `signature` … | Protocol identifiers, skipped; tool names are left alone |

An example of number handling. A card number sent as a JSON number cannot be caught by a check that only looks at string fields:

```json
{"card": 4532015112830366}   →   {"card": "${CREDIT_CARD_001}"}
```

`arguments` holds JSON inside a string. It is parsed, its inner values are checked with the same rules as other fields (including numbers), and it is re-serialized. If nothing changed, the original string is kept; when it does change, a test confirms the result is still valid JSON.

### One NER call per request

Walking the whole body yields tens to hundreds of strings. Calling the NER server per value would turn one request into hundreds of network calls, so the texts for NER are joined with blank lines and sent once (in batches of up to 90,000 characters), and results are split back to positions in each text. Matches that cross a join boundary are dropped.

### Detect everything first, then mask

All strings are detected first, the values found are registered in the session in body order, and only then is anything masked. A value that appears in an undetectable form in an earlier message is therefore masked with the same token if it is detected later in a `tool_result`.

### Restore tool-call arguments in responses

Tokens inside `tool_use.input` and `tool_calls[].function.arguments` in responses are restored too, so the app runs tools with real values, as in `send_sms(to="010-2345-6789")`. Downgraded streams now include `tool_calls`.

### Report what cannot be scanned

The following are not scanned and are reported in the `X-KrPII-Unscanned` response header (for example `image/png,thinking`):

- base64 images, PDFs, audio and `data:` URLs: they are not text.
- `thinking` blocks: they carry a signature, and the API rejects modified ones. The model produced them from masked input only, so they hold no original values, and they are also excluded from restoration. If they were restored, the client would send the thinking with original values back on the next turn, and since thinking is not scanned on the request side, the values would go upstream.

## Verification

| Test | What it checks |
|---|---|
| Anthropic `tool_result` (string) and previous-turn `tool_use.input` | No RRN, phone, card or email in the upstream body; the numeric card number becomes a `${CREDIT_CARD_NNN}` string; tool name and `tool_use_id` unchanged |
| `tool_result` (block array) and `document` text | No RRN or email |
| Response `tool_use.input` | The token the model used is restored to the real phone number |
| `metadata` and other fields | Scanned with Stage 1 |
| Images, `thinking` | Left unchanged and reported in `X-KrPII-Unscanned` |
| `block_on_pii` | The request is blocked even when personal data is only in a `tool_result` |
| OpenAI `role: "tool"` results and `tool_calls` arguments | No values; arguments remain valid JSON |
| OpenAI response `tool_calls`, downgraded stream | Tokens in arguments restored; `tool_calls` present in the downgraded stream |

A property-based test (fast-check) was also added: it places personal data at random positions in arbitrarily nested JSON and checks that the outgoing body contains no value and that restoration returns the original body.

## What remains

- JSON key names are not scanned, only values.
- JSON numbers above 2^53 are rounded by `JSON.parse` and cannot be checked as originally written. 2^53 is about 9.007×10^15, so a 16-digit number below it, such as the `4532…` used in the tests, is exact, but larger 16-digit numbers (starting with 9) and longer ones are rounded. Card numbers should be sent as strings to be scanned reliably.
- Text inside images and PDFs is not scanned.

## Summary

The cause was choosing the fields to scan with an allowlist. In agentic use, more personal data travels in tool results than in user messages, and that path was not on the list. The gateway now scans the whole body by default and skips only the exceptions (protocol keys, binary data).
