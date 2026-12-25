---
layout: page
title: KrPII Gateway
permalink: /en/projects/krpii/
alt_url: /projects/krpii/
---

A proxy that sits in front of LLM APIs. It replaces Korean personal data in a prompt with tokens such as `${RRN_001}` and puts the original values back into the response. Existing OpenAI/Anthropic SDKs work by changing only `base_url`.

- GitHub: [seoyeon223/krpii](https://github.com/seoyeon223/krpii)
- Security assessment report: [KrPII Gateway Security Assessment Report]({{ '/en/reports/krpii-security-assessment/' | relative_url }})
- Original review notes: [SECURITY.md](https://github.com/seoyeon223/krpii/blob/main/SECURITY.md) (Korean)
- Benchmark: [benchmark/](https://github.com/seoyeon223/krpii/tree/main/benchmark)

![Terminal demo: resident registration, phone and card numbers in a prompt are replaced with tokens before reaching the LLM, then restored in the response]({{ '/assets/img/krpii-demo.svg' | relative_url }})

| Period | May 2026 – Dec 2026 |
| Type | Personal project, open source (MIT) |
| Use of AI | Used |
| Stack | Rust (WebAssembly), TypeScript (Hono, Cloudflare Workers · KV · D1), Python (FastAPI, KoELECTRA) |
| Testing tools | proptest, cargo-fuzz, fast-check, CodeQL, gitleaks, zizmor, cargo/npm/pip audit |

Contents

* TOC
{:toc}

---

## Why I built it

People sometimes paste text containing customer names, resident registration numbers (RRN) or phone numbers straight into an LLM at work. I wanted to build a tool that masks that data before it is sent.

When I measured Microsoft Presidio on Korean data, recall was 36.4% with its Korean recognizers enabled. It caught almost no mobile numbers (1.0%) or bank account numbers (6.2%).

## My role

- **Ideas and review direction**: deciding what to build and which parts to question and check.
- **Verification**: for each suspected problem, I first wrote a reproduction test to confirm it, then fixed it. I measured detection accuracy with a benchmark.
- **Learning**: I studied the code by reading through it. The design notes below are what I wrote down in that process.

## Architecture

| Component | Language / runtime | Role |
|---|---|---|
| `krpii-detect` | Rust → WASM | Stage 1 detector: normalization, regex, checksums, context keywords |
| `krpii-gateway` | TypeScript (Hono) / Cloudflare Workers | Auth, body scanning, masking, upstream call, restoration, audit log |
| `krpii-ner` | Python (FastAPI + KoELECTRA) / Fly.io Tokyo | Stage 2: names, addresses, organizations (optional) |
| `benchmark` | Python, Node | Synthetic dataset, Presidio comparison, evasion tests |

### Lifecycle of one request

```
1. Auth          look up the virtual key (kp_...) in KV → decrypt the real LLM key (envelope encryption)
2. Limits        per-key rate limit
3. Request ID    generated on the server with crypto.randomUUID() (client header is ignored)
4. Body scan     walk the whole request JSON and collect strings and numbers to check
5. Detection     Stage 1 (WASM, inside the Worker) → Stage 2 (NER server, balanced mode only; 503 if it fails)
6. Masking       one MaskingSession per request issues tokens
7. Budget        budgeted keys only: reserve the maximum cost in a Durable Object, 429 if over
8. Upstream      only the masked body goes to OpenAI / Anthropic
9. Restore       replace only tokens issued by this session
10. Audit log    D1 stores PII types and counts only, never the values; settle the budget with the actual cost
```

### Detection modes

| Mode | Behavior | Does text leave the Worker during detection? |
|---|---|---|
| `fast` | Stage 1 only | No |
| `balanced` | Stage 1 + NER | Text with Stage 1 numbers blanked out goes to the NER server |
| `thorough` | Same as `balanced` | Used to be Stage 3 (detection by an external LLM); removed, see below |

## Stage 1: number detection (Rust → WASM)

Numbers with a fixed shape and validation rules are detected with rules. The engine is written in Rust, compiled to WASM and runs in the same process as the gateway Worker, so in `fast` mode no text leaves it. Latency for a 61-character average input was 0.026 ms at p50 and 0.185 ms at p99.

The pipeline is `normalize → regex candidates → boundary check → validation (checksum, keywords) → overlap resolution`.

### 1) Normalization (`normalize.rs`)

Simple evasions are undone before detection. A mapping between original and normalized positions is built at the same time, so results are returned **as positions in the original text**.

| Step | Example |
|---|---|
| Remove zero-width characters (U+200B, U+200C, U+200D, U+2060, U+FEFF, U+00AD) | `0​1​0-1234-5678` → `010-1234-5678` |
| Full-width digits and symbols to ASCII | `０１０－１２３４` → `010-1234` |
| Dash variants (`–`, `—`, `‐`, `−` …) to `-` | |
| `/ ~ · • _` between digits to `-` | `800101/1234567` → `800101-1234567` |
| Digits spaced one by one: spaces removed only for runs of 9 or more | `0 1 0 - 1 2 3 4 …` → `010-1234…` (`1 2 3 단계` unchanged) |

Look-alike characters (O→0), numbers written out in Korean and base64 are deliberately not decoded: they are hard to tell apart from ordinary text and would add many false positives.

### 2) Regex and boundary checks (`patterns.rs`)

- To keep the WASM small, the `regex` crate is used with `default-features = false`. That means no Unicode classes such as `\d`, `\s` or `\b`, only ASCII classes like `[0-9]`. (The first version mixed them in, and every call panicked when compiling the regex.)
- There is another reason to avoid `\b`: Unicode `\b` treats Hangul as word characters, so `hong@hospital.kr로` (with a Korean particle attached) fails to match.
- "Not preceded or followed by a digit" is checked in `find_bounded()`, not consumed inside the regex as `(?:^|[^0-9])`. If the regex consumes the separator, the second number in `010-1234-5678,010-2222-3333` is missed.
- A candidate that fails the boundary check is not skipped as a whole; the search restarts one character later so that overlapping valid matches are not lost.

### 3) Validation by type

| Type | Pattern | Validation | Reason |
|---|---|---|---|
| Resident registration number | `YYMMDD-[1-4]XXXXXX` | Valid date required; reported **even if the checksum fails** | Numbers issued since October 2020 no longer follow the checksum |
| Alien registration number | `YYMMDD-[5-8]XXXXXX` | Valid date required; reported even if the checksum fails | Same weights as RRN, different final step `((sum % 11) + 2) % 10` |
| Business registration number | `XXX-XX-XXXXX` | Checksum **must pass** | 10-digit numbers are common; a failing one is probably something else |
| Corporate registration number | 13 digits | Checksum **and** a context keyword | The checksum passes by chance about 1 in 10 |
| Credit card | 4-4-4-4 (consistent separators), AMEX 4-6-5, 15–16 digits | Luhn must pass | The old pattern matched date-shaped order numbers like `20251215-6399065` |
| Bank account | 2–4 hyphenated digit groups, or 10–14 digits | 10–14 digits total + context keyword required | Grouping differs by bank (KB 6-2-6, Woori 4-3-6, KakaoBank 4-2-7 …) |
| Driver's license, health insurance | Format | Context keyword required | Format alone cannot tell them from other numbers |
| Passport | Old `M12345678`, new `M123A4567` | No alphanumeric before or after; keyword raises confidence | |
| Mobile, landline, email, IPv4 | Format | Format only | Landline: 02, area codes 031–064, 070 |

- **Context keywords** are searched within 30 bytes (UTF-8, about 10 Hangul characters) on each side of the candidate. Bank short names like "우리" (also "we"), "하나" (also "one") and "국민" were removed from the keyword list because they matched ordinary words.
- **Confidence**: 0.70 for format only, 0.75 for a failed checksum, 0.95 for a passed checksum, 0.99 with a keyword.
- **Overlaps**: if one span matches several types, only the highest-priority one is kept (RRN > ARN > corporate > card > business > … > IP).
- **Offset units**: Rust counts UTF-8 bytes and JavaScript counts UTF-16 code units. Hangul is 3 bytes in UTF-8, so positions are converted to UTF-16 at the WASM boundary.
- If the WASM module is not initialized, the request is rejected (fail-closed). There is deliberately no TypeScript fallback detector, so no path sends unscanned text.

## Stage 2: names and addresses (NER server)

### Why NER

Names have no fixed shape and no checksum. A rule like "one-character surname + two characters" would also match ordinary words such as "이번 주" (this week), "정말" (really) or "김치찌개" (kimchi stew). A named-entity recognition (NER) model judges from context instead. Name recall was 0% with Stage 1 alone and 69.1% with NER added.

### Model and server

- Model: `Leo97/KoELECTRA-small-v3-modu-ner` (tag set of the National Institute of Korean Language's Modu corpus).
- Only `PS` (person) → `PERSON`, `LC` (location) → `ADDRESS` and `OG` (organization) → `ORGANIZATION` are used; dates, quantities and other labels are ignored.
- Minimum confidence per type: names 0.75, addresses 0.80, organizations 0.85, higher for types that overlap more with common nouns.
- Because of the 512-token input limit, long text is split into 1,400-character chunks with a 50-character overlap and deduplicated afterwards.
- The server is FastAPI with a `/detect` endpoint. Requests are authenticated with `X-API-Key`, compared in constant time with `hmac.compare_digest`.
- The model is pinned to a Hugging Face commit hash and loaded from `safetensors` only; pickle (`pytorch_model.bin`) can run code on load.
- Regex-based domain rules run alongside: patient IDs, prescription numbers, clinical trial IDs (NCT, KCT), diagnosis codes (only near medical keywords), loan numbers and crypto wallet addresses.

### Why a separate server, and what it costs

Workers have a 128 MB memory limit and cannot run Python or PyTorch, so NER runs separately on Fly.io. In `balanced` mode text therefore leaves the gateway for a server in Tokyo. This is handled as follows:

- **Data minimization**: numbers already found by Stage 1 are overwritten with `#` of the same length before sending. Because the length is unchanged, offsets returned by NER apply directly to the original. (Blanking them also raised name recall from 62.5% to 69.1%.)
- **Call count**: texts in one request body are joined with blank lines and sent in a single call per request (in batches of up to 90,000 characters). Calling per value would turn one tool-heavy request into hundreds of network calls. Matches that cross a join boundary are dropped.
- **Offset units**: Python counts code points and JavaScript counts UTF-16 units. With an emoji (outside the BMP) earlier in the text, positions shifted and part of a name stayed visible. Offsets are now converted to UTF-16, and a match is dropped if the text at the converted position differs from what NER returned.
- **Failure mode**: a 5-second timeout; if NER fails, the gateway returns 503 by default and does not send the request to the LLM (fail-closed). It was originally partial fail-open (continue with Stage 1 results only), but a failed request is better than names and addresses leaking, so I changed it. The NER server also reports model errors as 503 instead of 200. If availability matters more, a virtual key can opt back in with `ner_fail_open`.
- **Documentation**: the original "data stays in Korea" claim was not true and was removed.

### Why Stage 3 was removed

The first version's documentation described a stage that would ask an external LLM to find PII the other stages missed (the code was an unimplemented stub). Sending raw text to an external LLM in order to find PII is exactly the transfer the tool is meant to prevent, so it was removed.

## Masking and restoration

- **Token format**: `${TYPE_NNN}` (e.g. `${RRN_001}`, `${PHONE_MOBILE_002}`).
- **Session**: one `MaskingSession` per request, shared by the system prompt and all messages. The same (type, value) gets the same token anywhere in the request; different values always get different tokens. Numbering follows body order.
- **Value propagation**: once a value (6+ characters) is classified as PII, every other occurrence is masked with the same token even if that occurrence does not match the pattern, for example because a digit is attached and the boundary check rejects it. This rule was added to fix leaks found by fuzzing, and exists in both Rust and TypeScript.
- **Restoration**: one regex pass over the response replaces only tokens issued by this session; unknown tokens are left as they are. Because it is a single pass, token-like text inside a restored value is not replaced again.
- **Nothing is stored**: the mapping lives only in Worker memory and is never written to KV, D1 or logs. Restoration finishes within the same request, so there is no reason to store it. (The first version did store it, which caused issue 1 below.)

## Scanning the whole request body

In agentic use, more personal data travels in tool results (`tool_result`, database lookups) than in what the user types. At first only text in `messages[].content` was scanned, so this path was missed. Now the gateway **walks the entire request JSON** instead of picking fields, so that new API fields are scanned by default.

| Target | Handling |
|---|---|
| Strings under `messages` and `system` | Stage 1 + NER |
| Other strings (`metadata`, `tools[].description` …) | Stage 1 only (NER on tool descriptions only adds false positives) |
| Numeric values | Checked as strings; replaced by a token string if masked (`{"card": 4532015112830366}` → `"${CREDIT_CARD_001}"`) |
| `tool_calls[].function.arguments` (a JSON string) | Parsed, inner values checked with the same rules, then re-serialized |
| Protocol keys such as `type`, `role`, `id`, `model`, `signature` | Not scanned |
| base64 images, PDFs, audio, `data:` URLs, `thinking` blocks | Cannot be scanned; reported in the `X-KrPII-Unscanned` response header |

On the response side, tokens inside tool-call arguments generated by the LLM are restored too, so that tools such as "send an SMS to this number" receive the real value.

## Streaming

A token such as `${RRN_001}` can be split across streaming chunks, which makes chunk-by-chunk restoration unreliable. So when a request contains PII and asks for streaming, the gateway calls the upstream without streaming, restores the full response, and re-emits it to the client as SSE. Requests without PII are streamed through unchanged.

For Anthropic, the first version sent only the completed message, and the official SDK received an empty answer. It now rebuilds the same event sequence as the real stream (`message_start` → per block `content_block_start` / `delta` / `stop` → `message_delta` → `message_stop`).

## Key management and audit log

- Users get a virtual key (`kp_...`) instead of the real LLM key. Key metadata is stored in KV.
- The real LLM key is stored with envelope encryption: a fresh data key encrypts it with AES-256-GCM, and the data key is encrypted with a master key that exists only as a Workers secret.
- The audit log (D1) keeps counts and average confidence per PII type, the model, status code and processing data center (`colo`), never the values.
- Each virtual key has a per-minute rate limit and a daily budget. The budget is held by one Durable Object per key: just before the LLM call, the request's maximum cost (from body size and `max_tokens`) is reserved, and the request is rejected with 429 if that would exceed the limit. After the response, the reservation is settled with the actual token counts. Because the check and the reservation happen in one step, concurrent requests cannot push spend past the limit. Without a price table, a deliberately high price is used so that any error closes the budget early rather than late.

## Issues found and fixed

| # | Issue | Effect | Related (OWASP LLM Top 10 2025) |
|---|---|---|---|
| 1 | Token mapping stored under the client-supplied `x-request-id` | Prompt injection could restore another request's RRN | LLM01, LLM02, LLM05 |
| 2 | A value was missed when it appeared again elsewhere (2 cases, found by fuzzing) | Some PII left unmasked → value propagation added | LLM02 |
| 3 | `tool_result`, tool arguments and `metadata` were not scanned | PII in tool results sent as is → whole-body scan | LLM02 |
| 4 | The NER server and JS counted offsets in different units | Part of a name after an emoji left unmasked → conversion and check | LLM02 |
| 5 | The design included a stage (Stage 3) that sent raw text to an external LLM for detection, and the NER server received full text including numbers; on NER failure, names and addresses were sent unmasked | Detection itself sends data out → Stage 3 removed; numbers blanked before NER; requests blocked on NER failure | LLM02 |
| 6 | Vulnerable dependencies (17 npm, 3 Rust); unpinned model and dependencies | Updated; pinned by hash and commit | LLM03 |
| 7 | No rate limit on the public demo key; daily budget not enforced | Per-IP limit; budget enforced (first a soft limit, later a hard limit via Durable Object reservations) | LLM10 |
| 8 | Malformed Anthropic streaming response | Empty answers for requests with PII → format fixed | - |

In addition, in the first version the detection engine panicked on every call, and CI had `continue-on-error: true`, so failing tests showed as passing. The NER Docker image did not start because of a package path problem. CI now starts the image and checks authentication and name detection.

Reproduction, remediation and verification for all 8 are in the [security assessment report]({{ '/en/reports/krpii-security-assessment/' | relative_url }}); issues 1 and 3 are described in detail in [write-up 1]({{ '/en/writeups/krpii-cross-tenant-token-restore/' | relative_url }}) and [write-up 2]({{ '/en/writeups/krpii-tool-result-not-scanned/' | relative_url }}).

## Tests

| Area | Contents |
|---|---|
| Rust | 39 unit tests, 10 property-based tests (proptest), 2 doc tests |
| Gateway | 80: isolation 5, tool paths / body traversal 19, property-based 6 (fast-check), masking 19, abuse limits/stream/budget 23, NER failure 7, key issuing 1 |
| NER | 16 |
| Fuzzing | 2 cargo-fuzz targets; after the fixes, 700k–950k executions per target with no findings. Failing inputs are kept as seeds and run first |
| CI | 14 GitHub Actions checks; cargo/npm/pip audit, CodeQL, gitleaks and zizmor also run weekly |

Property-based tests check rules such as "masking then restoring returns the original", "masked output never contains an original value" and "detected positions always fall inside the text".

## Results

Measured on a synthetic dataset (600 documents, 1,315 personal data items, 538 PII-like numbers). The generator uses a fixed seed, and data and scoring code are in the repository.

| | Stage 1 | Stage 1 + NER | Presidio default | Presidio + Korean recognizers |
|---|---|---|---|---|
| Recall | 57.8% | 81.9% | 24.9% | 36.4% |
| Precision | 98.6% | 97.7% | 85.9% | 89.1% |
| False positives (order numbers etc.) | 2.0% | 2.0% | 9.1% | 11.2% |

| Type | Stage 1 | Stage 1 + NER | Presidio + Korean recognizers |
|---|---|---|---|
| RRN, alien and business registration, passport | 100% | 100% | 100% |
| Mobile phone | 100% | 100% | 1.0% |
| Bank account | 100% | 100% | 6.2% |
| Credit card | 100% | 100% | 62.5% |
| Name | 0% | 69.1% | 3.1% |
| Address (fully masked) | 0% | 0% | 0% |

Some rules were changed based on these measurements: adding per-bank account formats raised account recall from 40.6% to 100%, and fixing the card pattern that matched date-shaped order numbers and the bank keywords that matched common words lowered the false-positive rate from 4.8% to 2.0%.

In the evasion test (10 techniques), zero-width characters, full-width digits, changed separators and inserted spaces went from 0% to 100% after normalization. Look-alike characters, numbers written out in Korean, base64 and split messages remain at 0%.

## Limitations

- It does not catch deliberate hiding (look-alike characters, numbers written out in Korean, base64, splitting across messages). It is meant for personal data pasted by mistake.
- It does not handle combinations such as age, gender and district that can identify a person together even though none is personal data alone.
- Addresses are never fully masked: NER finds the city and district but leaves the street and unit number. 13-digit barcodes starting with `880` are sometimes detected as RRNs.
- In `balanced` mode, names, addresses and context are sent to the NER server in Tokyo (the default for new keys, `fast`, does not). Keys with `ner_fail_open` set may send names and addresses unmasked when NER fails.
- Budget costs are price-table estimates, and calls that use the real key directly, bypassing the gateway, are not limited.
- Text inside images and PDFs is not scanned.
- Numbers are from synthetic data, and testing used mock servers rather than live LLM APIs.
