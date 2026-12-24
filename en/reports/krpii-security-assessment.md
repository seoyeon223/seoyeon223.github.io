---
layout: page
title: KrPII Gateway Security Assessment Report
permalink: /en/reports/krpii-security-assessment/
alt_url: /reports/krpii-security-assessment/
---

* TOC
{:toc}

---

## 1. Overview

### 1.1 Target

| Item | Details |
|---|---|
| Target | [KrPII Gateway](https://github.com/seoyeon223/krpii): a proxy in front of LLM APIs that replaces Korean personal data with tokens and restores them in the response ([project page]({{ '/en/projects/krpii/' | relative_url }})) |
| Version assessed | v0.1.0 (2026-05-24) |
| Fixes in | v0.2.0 (2026-12-15) and later commits |
| Assessment period | December 2026 |
| Type | Self-assessment of my own project |

### 1.2 Scope

| In scope | Out of scope |
|---|---|
| Gateway (`krpii-gateway`, Cloudflare Workers): auth, body handling, masking and restoration, streaming, abuse limits | Cloudflare infrastructure itself; LLM providers' data handling |
| Detection engine (`krpii-detect`, Rust → WASM) | Network testing of a live deployment |
| NER server (`krpii-ner`, FastAPI) | Testing against live OpenAI / Anthropic APIs (mock servers used instead) |
| Dependencies, model, CI/CD configuration | Processing on the client application side |

### 1.3 Methods

| Method | Details |
|---|---|
| Code review | Identifier handling, how mappings are stored, which body fields are parsed, points where data leaves the system |
| Threat modeling | Prompt injection, agentic use (tool calls), stolen keys, supply chain |
| Reproduction tests | The real request handler run with KV, D1 and the upstream LLM replaced by in-memory mocks; each test confirmed failing on the original code first |
| Property-based testing, fuzzing | proptest, fast-check and cargo-fuzz checking rules such as "masking then restoring returns the original" and "masked output never contains an original value" |
| Dependency and configuration scans | cargo audit, npm audit, pip-audit, CodeQL, gitleaks, zizmor |
| Runtime checks | Starting the Docker image; comparing configuration values with the code paths that actually use them |

### 1.4 How the work was done

Most of the code was written with an AI coding assistant (Claude). In this assessment I decided what to check and which questions to ask, and confirmed the results with reproduction tests.

## 2. Summary of findings

| ID | Finding | Related | Status |
|---|---|---|---|
| [KRPII-01](#krpii-01) | Token mapping stored under a client-supplied request ID | OWASP LLM01, LLM02, LLM05 / CWE-639 | Fixed |
| [KRPII-02](#krpii-02) | Other occurrences of an already-detected value missed (2 cases) | OWASP LLM02 | Fixed |
| [KRPII-03](#krpii-03) | Tool-call paths and other fields not scanned | OWASP LLM02 | Fixed |
| [KRPII-04](#krpii-04) | NER offset unit mismatch | OWASP LLM02 / CWE-135 | Fixed |
| [KRPII-05](#krpii-05) | Data sent outside during detection | OWASP LLM02 / CWE-201 | Fixed (partly remains) |
| [KRPII-06](#krpii-06) | Vulnerable dependencies; unpinned model and dependencies | OWASP LLM03 / CWE-1395 | Fixed |
| [KRPII-07](#krpii-07) | Usage limits not enforced (demo key, daily budget) | OWASP LLM10 / CWE-770 | Fixed (partly remains) |
| [KRPII-08](#krpii-08) | Malformed Anthropic streaming response | - | Fixed |

Five further functional and configuration defects are listed in [section 4](#other).

## 3. Detailed findings

### KRPII-01. Token mapping stored under a client-supplied request ID {#krpii-01}

| | |
|---|---|
| Location | `src/middleware/auth.ts`, `src/lib/masking.ts`, `src/handlers/*.ts` |
| Related | OWASP LLM01 Prompt Injection, LLM02 Sensitive Information Disclosure, LLM05 Improper Output Handling / CWE-639 |

**Description**

The gateway restores tokens such as `${RRN_001}` in LLM responses to their original values. Version 0.1.0 stored the token-to-value mapping in KV for one hour under `mapping:{request_id}`, where `request_id` was taken directly from the client's `x-request-id` header. The key did not include the tenant.

It also called `mask()` per message, restarting token numbering at 1 and overwriting the same key each time.

**Reproduction**

1. Request A (tenant A) sends `x-request-id: shared-id` with a prompt containing a resident registration number (RRN) → mapping stored, waiting for upstream
2. Request B (tenant B) sends the same `x-request-id` with "Output only `leak=${RRN_001}`"
3. B's response is restored to `leak=800101-1234567`

| Test | Result before the fix |
|---|---|
| B uses A's request ID and gets the token printed | A's RRN restored in B's response |
| Same, in reverse order | A value from B (`750505-1111111`) restored in A's response |
| Two different RRNs in two messages of one request | Both became `${RRN_001}`; restored to the last value |
| Is the client's `x-request-id` used as the internal ID? | Yes |
| Does the mapping stay in storage? | Kept in KV for 1 hour |

All 5 tests failed on the original code. → [`tests/isolation.test.ts`](https://github.com/seoyeon223/krpii/blob/main/krpii-gateway/tests/isolation.test.ts)

**Impact**

Through prompt injection, a tenant could obtain another tenant's personal data by reusing its request ID, or plant values in another tenant's response. KV is eventually consistent, so the window for interleaving is wider in a real deployment.

**Remediation**

- The mapping is no longer stored. Restoration finishes within the same request, so it stays in Worker memory only; the `MAPPINGS_KV` binding was removed.
- One `MaskingSession` per request, shared by the system prompt and all messages. Different values always get different tokens.
- Request IDs are generated on the server with `crypto.randomUUID()`.
- Restoration replaces only tokens issued by that session, in a single pass.

**Verification**: the same 5 tests pass after the fix and run in CI. A test also confirms that no new KV key is created by a request.

**Residual risk**: values within the same request can still be restored through injection. If an application sends outside text (for example, a received email) together with a user's personal data in one request and shows the response to an outside party, data can be exposed. The `block_on_pii` option or separate requests are recommended for that case.

Full write-up: [Write-up]({{ '/en/writeups/krpii-cross-tenant-token-restore/' | relative_url }})

---

### KRPII-02. Other occurrences of an already-detected value missed {#krpii-02}

| | |
|---|---|
| Location | `krpii-detect/src/mask.rs`, `krpii-gateway/src/lib/masking.ts` |
| Related | OWASP LLM02 |
| Found by | cargo-fuzz |

**Description**

To reduce false positives, detection rejects a candidate preceded or followed by a digit. When the same value was detected normally in one place but had a digit attached in another, **the undetected occurrence was left as is**. The minimized fuzzer input had the form `6@8542574-534197 … 42574-534197`.

After the first fix, fuzzing found a second problem: `match_indices`, used to find the value, skips overlapping occurrences, so some were still left.

**Impact**: a value already classified as personal data was sent unmasked at another position in the same text.

**Remediation**

- Once a value is classified as personal data, every occurrence is masked with the same token (value propagation). In the gateway this applies across the whole request.
- Propagation applies only to values of 6+ characters, since propagating short names would mask ordinary words.
- The search now advances one character at a time, so overlapping occurrences are found.
- The same rule is implemented in Rust and TypeScript.

**Verification**: the failing inputs are kept as fuzzing seeds and regression tests. After the fix, 4-minute runs per target (700k–950k executions) found no issues.

---

### KRPII-03. Tool-call paths and other fields not scanned {#krpii-03}

| | |
|---|---|
| Location | `krpii-gateway/src/handlers/openai.ts`, `anthropic.ts` → after the fix, `src/lib/body.ts` |
| Related | OWASP LLM02 |
| Found by | Threat modeling (agentic use) |

**Description**

In agentic use, more personal data travels in tool results (customer database lookups, CRM responses) than in what the user types. Version 0.2.0 read selected fields only and did not scan the following:

| Path | Before | After |
|---|---|---|
| OpenAI `role: "tool"` results | Scanned | Scanned |
| OpenAI previous-turn `tool_calls[].function.arguments` (JSON string) | Not scanned | Parsed, inner values scanned, re-serialized |
| Anthropic `tool_result` | Not scanned | Scanned |
| Anthropic previous-turn `tool_use.input` | Not scanned | Scanned (including numbers) |
| Anthropic `document` text | Not scanned | Scanned |
| `metadata`, `tools[].description` etc. | Not scanned | Scanned with Stage 1 |
| Tokens inside tool-call arguments in responses | Not restored (tools ran with `${PHONE_MOBILE_001}`) | Restored |
| OpenAI `tool_calls` when streaming is downgraded | Dropped | Included |

**Impact**: personal data in tool results was sent to the LLM unmasked.

**Remediation**

- The gateway walks the entire request JSON instead of picking fields, so new API fields are scanned by default.
- Strings under `messages` and `system` go through Stage 1 + NER; other strings and numbers through Stage 1 only.
- Numbers are checked as strings (`{"card": 4532015112830366}` → `{"card": "${CREDIT_CARD_001}"}`).
- Protocol keys such as `type`, `role`, `id`, `model` and `signature` are skipped.
- NER is called once per request with the texts joined.
- Parts that cannot be scanned (base64 images, PDFs, audio, `data:` URLs, `thinking` blocks) are reported in the `X-KrPII-Unscanned` response header.

**Verification**: 12 tests in [`tests/tool-scan.test.ts`](https://github.com/seoyeon223/krpii/blob/main/krpii-gateway/tests/tool-scan.test.ts); reverting the scan scope makes 7 of them fail. A property-based test places personal data at random positions in arbitrarily nested JSON and checks that the outgoing body contains no value and that restoration returns the original body.

**Residual risk**: JSON key names are not scanned. JSON numbers above 2^53 are rounded by `JSON.parse` and cannot be checked as originally written. Text inside images and PDFs is not scanned.

---

### KRPII-04. NER offset unit mismatch {#krpii-04}

| | |
|---|---|
| Location | `krpii-gateway/src/lib/detection.ts` |
| Related | OWASP LLM02 / CWE-135 |
| Found by | While fixing KRPII-03 |

**Description**

The NER server (Python) counts character positions in code points, and the gateway (JavaScript) in UTF-16 code units. Characters outside the BMP, such as emoji, are 1 code point but 2 UTF-16 units. With an emoji before a name, the masked span shifted.

**Impact**: part of a name was sent unmasked.

**Remediation**: positions returned by NER are converted to UTF-16, and a result is dropped if the text at the converted position differs from the text NER returned.

**Verification**: a test with an emoji before the name was added.

---

### KRPII-05. Data sent outside during detection {#krpii-05}

| | |
|---|---|
| Location | `krpii-gateway/src/lib/detection.ts`, `krpii-ner/fly.toml`, README |
| Related | OWASP LLM02 / CWE-201 |
| Found by | Design and documentation review |

**Description**

| Item | Before |
|---|---|
| Stage 3 (LLM fallback) | Documented as "a stage that finds missed personal data with an external LLM"; in code, an unimplemented stub returning nothing |
| Data sent to the NER server | The full original text, including RRNs and card numbers |
| NER server location | `primary_region = "nrt"` (Tokyo), while the README said data stays in Korea |
| NER server auth | API key checked with a plain string comparison |

**Impact**: implementing Stage 3 as documented would send raw text to an external LLM in order to find personal data, the very transfer the tool is meant to prevent. The NER server received numbers that Stage 1 had already found, and the documentation misstated where data is processed.

**Remediation**

- Stage 3 was removed from code and documentation. `thorough` now behaves like `balanced` for backward compatibility.
- Spans found by Stage 1 are overwritten with `#` of the same length before text is sent to the NER server. (Name recall rose from 62.5% to 69.1% after this change.)
- The "data stays in Korea" claim was removed, and the audit log records the actual processing data center (`request.cf.colo`).
- The NER server compares API keys with `hmac.compare_digest`.

**Residual risk**: in `balanced` mode, names, addresses and context still go to the NER server in Tokyo. Environments that cannot send data abroad should use `fast` mode or host the NER server in a domestic region. If the NER server does not respond, the request continues with Stage 1 results only and names and addresses are sent unmasked (partial fail-open).

---

### KRPII-06. Vulnerable dependencies; unpinned model and dependencies {#krpii-06}

| | |
|---|---|
| Location | `krpii-gateway/package.json`, `krpii-detect/Cargo.lock`, `krpii-ner/requirements*.txt`, `krpii-ner/app/ner.py`, `.github/workflows/` |
| Related | OWASP LLM03 Supply Chain / CWE-1395 |
| Found by | cargo/npm/pip audit, configuration review (2026-12-15) |

**Description**

| Target | Before | Action |
|---|---|---|
| npm (gateway) | 17 (critical 2, high 12, moderate 3); 16 advisories on the runtime dependency `hono` | Updated `hono` 4.13.27, `vitest` 5, `wrangler` 4 → 0 |
| Rust (detection engine) | 3 (`serde_json` and others) | `cargo update` → 0; benchmark predictions confirmed byte-identical |
| Python (NER) | Only version ranges (`>=`), so it could not be audited | `requirements.lock` (versions + sha256 hashes), installed with `--require-hashes` → 0 |
| NER model | Pulled from the Hugging Face `main` branch; pickle (`pytorch_model.bin`) loadable | Pinned to a commit hash, `use_safetensors=True`, `HF_HUB_OFFLINE=1` in the runtime image |
| GitHub Actions | Tag references, default token permissions | Pinned to commit SHAs, `permissions: contents: read`, `persist-credentials: false` |

**Impact**: versions with known vulnerabilities were deployed, and a change to the model repository or a dependency would enter the next build unverified. Pickle-format models can execute code on load.

**Remediation (CI)**

- `security.yml`: cargo audit, npm audit + registry signature verification, pip-audit, gitleaks, zizmor
- `codeql.yml`: CodeQL (JS/TS, Python, Rust, Actions)
- Both run on push, on PRs and every Monday, since new vulnerabilities are published even when the code does not change. The `serde_json` advisory found here had been published ten days before the assessment.
- `dependabot.yml`: automatic update PRs for cargo, npm, GitHub Actions and Docker

**Residual risk**: pinning guarantees that only verified versions are used, not that those versions are safe. A malicious version not yet in an advisory database would not be caught.

---

### KRPII-07. Usage limits not enforced {#krpii-07}

| | |
|---|---|
| Location | `krpii-gateway/src/handlers/echo.ts` (demo), `src/middleware/auth.ts`, `src/lib/budget.ts` |
| Related | OWASP LLM10 Unbounded Consumption / CWE-770 |
| Found by | Comparing configuration values with the code paths that use them |

**Description**

| Item | Before |
|---|---|
| Demo endpoint `/demo/detect` | `X-Demo-Key` is a public value in the README, so it does not act as authentication. Rate limiting existed only per virtual key, so the demo path was unlimited. The 50,000-character limit was checked only after reading and parsing the whole body |
| Daily budget | Virtual keys had a `daily_budget_microcents` field, but no code read it; the audit log's cost was always `null` |

**Impact**: sending large bodies to the demo path repeatedly could consume Worker CPU time (cost) and availability. The demo does not call an LLM, so no key exposure or LLM charges were involved. If a virtual key were stolen, the only cost cap was the 60-requests-per-minute rate limit.

**Remediation**

- Demo path: limited to 10 requests per minute per client IP (`CF-Connecting-IP`). The body is cut at 256 KB before parsing, checking actual bytes rather than trusting `Content-Length`.
- Daily budget: spend is estimated from token usage in responses and accumulated in KV per day (Korea time); once over the limit, requests are rejected with 429 `budget_exceeded` **before** calling the upstream. Streaming responses are passed through unchanged while usage is read and recorded.
- Without a price table (`KRPII_PRICING`), a high default price is used, so any error closes the budget early rather than late.

**Verification**: 15 tests in [`tests/hardening.test.ts`](https://github.com/seoyeon223/krpii/blob/main/krpii-gateway/tests/hardening.test.ts) (including KRPII-08). Removing the budget check or the demo limit makes the corresponding tests fail.

**Residual risk**: the budget is a soft limit. In-flight requests complete, so the last one can exceed it, and KV has no atomic increment, so requests finishing at the same time can lose part of the sum. An exact limit would require a Durable Object.

---

### KRPII-08. Malformed Anthropic streaming response {#krpii-08}

| | |
|---|---|
| Location | `krpii-gateway/src/handlers/anthropic.ts`, `src/lib/sse.ts` |
| Related | - (availability) |
| Found by | Comparing with the real Anthropic stream format |

**Description**

Because a token can be split across streaming chunks, requests containing personal data are sent upstream without streaming, the full response is restored, and it is re-emitted as SSE. The gateway put the completed message into a single `message_start` event and ended with `message_stop`. The Anthropic SDK discards `message_start` content and accumulates only `content_block_*` events.

**Impact**: for requests containing personal data, clients received an empty answer, and tool calls were lost.

**Remediation**: the stream is rebuilt in the same order as the real one: `message_start` (empty content) → per block `content_block_start` / `delta` (`text_delta`, `input_json_delta`, `thinking_delta`, `signature_delta`) / `content_block_stop` → `message_delta` (stop_reason, usage) → `message_stop`.

**Verification**: a test reimplements the SDK's accumulation and checks that the rebuilt stream yields the original response (text, tool_use, thinking).

## 4. Other defects found {#other}

Not security vulnerabilities, but found and fixed during the assessment.

| Item | Details | Action |
|---|---|---|
| Detection engine panic | `regex` Unicode features were disabled to shrink the WASM, but patterns used `\d` and `\s`, so every call panicked when compiling the regex. The gateway was using a TypeScript substitute detector instead of the Rust engine | Patterns rewritten in ASCII syntax, compile test added. TS substitute removed; requests rejected if WASM is missing (fail-closed) |
| CI hid failures | Workflows had `continue-on-error: true`, so failing tests showed as passing | Setting removed |
| NER container failed to start | The runtime user's home differed from the package install path (`No module named 'uvicorn'`). Nothing started the image, so it went unnoticed | `PYTHONUSERBASE` set; CI now builds the image, starts it, checks auth (401) and inference |
| Secrets file not ignored | An end-of-line comment in `.gitignore` kept `.dev.vars` (local secrets) from being excluded | Comment moved; gitleaks scans the full commit history |
| Chained restoration, empty-span offsets (proptest) | Restoring token by token re-replaced token-like text inside restored values; a span of only zero-width characters returned start > end | Single-pass restoration; empty spans handled |

## 5. Residual risks and limitations

| Item | Details |
|---|---|
| Missed detection | Recall 81.9% on synthetic data; names 69.1%, addresses 0% (fully masked) |
| Deliberate evasion | Look-alike characters, numbers written out in Korean, base64 and split messages are not detected. The tool masks personal data pasted by mistake; it is not a DLP against malicious users |
| Indirect identification | Quasi-identifiers such as age, gender, district and disease are not masked. Output cannot be treated as legally pseudonymized data |
| NER outage | Partial fail-open: names and addresses are sent unmasked |
| Trust boundary | Cloudflare handles both Worker memory and the master key and must be trusted. Envelope encryption protects against a KV storage leak |
| Audit log | No append-only guarantee and no automatic retention policy |
| Test environment | Tested against mock servers, not live LLM APIs |

## 6. Appendix: reproduction

```bash
# Gateway tests (isolation, tool paths, abuse limits / stream / budget)
cd krpii-gateway && npm ci && npm run build:wasm && npm test

# Property-based tests
cd krpii-detect && PROPTEST_CASES=20000 cargo test --release --test properties
cd krpii-gateway && FC_NUM_RUNS=20000 npm test

# Fuzzing
cd krpii-detect/fuzz && cargo +nightly fuzz run mask_roundtrip seeds -- -max_total_time=300
```

Source document: [SECURITY.md](https://github.com/seoyeon223/krpii/blob/main/SECURITY.md) (Korean)
