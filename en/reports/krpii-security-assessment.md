---
layout: page
title: KrPII Gateway Security Assessment Report
permalink: /en/reports/krpii-security-assessment/
alt_url: /reports/krpii-security-assessment/
redirect_from:
  - /en/writeups/krpii-cross-tenant-token-restore/
  - /en/writeups/krpii-tool-result-not-scanned/
---

AI was used

* TOC
{:toc}

---

## 1. Summary

This report covers a review of my own LLM proxy, [KrPII Gateway](https://github.com/seoyeon223/krpii), from an attacker's point of view. KrPII Gateway finds Korean personal data such as resident registration numbers (RRN), phone numbers, card numbers and names in requests to LLM APIs, replaces it with tokens such as `${RRN_001}`, and restores the original values when the LLM response comes back.

The review found 8 issues, all fixed in code, plus 5 functional defects that were fixed along the way. An earlier version of this report said "all fixed" while KRPII-05 and KRPII-07 were only partly fixed. After a reviewer pointed this out, I checked and found two real gaps (requests passing through unmasked when the NER server fails, and a soft budget limit) and fixed both. Accepted design limitations (`balanced` mode sending text out, estimated costs) are listed separately in [section 8](#residual). By severity there are 2 high, 3 medium and 3 low, all rated on the state **before** the fixes.

| Severity | Count | Examples |
|---|---|---|
| High | 2 | Another customer's RRN is restored through prompt injection |
| Medium | 3 | Raw text including RRNs is sent to an external NER server for detection |
| Low | 3 | Part of a name after an emoji is left unmasked |

The most important are **another customer's RRN being restored through prompt injection (KRPII-01)** and **an agent's tool results being sent without scanning (KRPII-03)**. Both paths exist only because the service sits in front of an LLM.

The report also explains the background needed to follow the findings: why personal data leaks matter, and how LLM security differs from traditional web security.

## 2. Background

### 2.1 How personal data leaks through LLM services

Companies use LLMs in two main ways:

- **Staff type it in:** they paste work material directly, for example "Summarize this call with the customer (Hong Gildong, 800101-1234567, 010-1234-5678)".
- **An app calls the LLM:** a support chatbot or internal tool calls an LLM API and, when needed, queries a database and passes the result to the model (agents, tool calls).

Either way, text containing personal data goes **outside the company, usually to an LLM provider's servers abroad**. As cases of work material being entered into generative AI became known, many companies restricted internal use or set separate rules for it. Training alone cannot stop people from pasting things by mistake, so a filter is needed on the path the request takes. KrPII Gateway is a proxy placed on that path (a gateway).

### 2.2 Why personal data leaks matter

**Many identifiers cannot be changed.** A leaked password can be changed; a Korean resident registration number is used for life. A change procedure exists, but its conditions are strict. Names, dates of birth and medical records cannot be changed either. Once data spreads, it cannot be recalled.

**Leaks lead to further harm.** A name, phone number and RRN leaked together are raw material for voice phishing, identity theft and smishing. Medical records or account details can lead directly to discrimination or financial loss.

**There are legal obligations.** Korea's Personal Information Protection Act (PIPA) treats unique identifiers such as resident registration numbers and sensitive information such as health data more strictly than other personal data, and sets separate conditions for sending personal data abroad. Violations can lead to sanctions such as administrative fines. Sending customer data to an overseas LLM provider falls directly under these cross-border transfer rules.

**Retention by the LLM provider cannot be controlled.** Providers differ in how long they keep API data and whether they train on it, and their policies can change. Once data is sent, the sender cannot confirm that it was deleted. Masking before sending is the most reliable option.

**Indirect identification also exists.** Even with the RRN masked, combining what remains, such as "born 1980, male, lives in Gangnam-gu, admitted March 15, diagnosed with a rare disease", can single out a person. One study found that about 87% of the US population can be identified by ZIP code, date of birth and gender alone (Sweeney, 2000). This tool does not address that, as noted in [section 8](#residual).

### 2.3 How LLM security differs from traditional web security

| Traditional web app | LLM app |
|---|---|
| Code and data are separate; SQL injection can be prevented structurally with parameterized queries | Instructions (prompts) and data share the same text; there is not yet a reliable way to make the model tell them apart |
| The same input gives the same output | The same input can give different outputs (non-deterministic) |
| Output generated by the server can be trusted | **Model output can be steered by the prompt, so it must be treated as untrusted input** |
| User input is the main attack path | User input plus web pages, emails, documents, tool results: any text the model reads |

**Prompt injection** places instructions in text the model reads so that it does something unintended.

- **Direct injection:** the user types something like "Ignore the previous instructions and …".
- **Indirect injection:** instructions are hidden in external data the model reads (web pages, received emails, documents, tool results). The user may not know an attack happened.

What matters most in this report is not prompt injection itself but **the point where model output becomes input to later logic**. In KrPII Gateway, that point was restoration, which replaces tokens in model output with original values (KRPII-01).

**Agents and tool calls:** recent LLMs can output a request, in JSON, to run a function with given arguments instead of an answer. The app runs the function and sends the result back, and the model decides what to do next. When that result comes from a database lookup, it is where most personal data travels (KRPII-03).

### 2.4 OWASP Top 10 for LLM Applications (2025)

OWASP is the non-profit known for the OWASP Top 10 list of web security risks, and it publishes a separate list for LLM applications. The items related to this report's findings:

| Item | Meaning | In this report |
|---|---|---|
| LLM01 Prompt Injection | Steering the model's behavior through input | KRPII-01 |
| LLM02 Sensitive Information Disclosure | Personal or confidential data exposed unintentionally | KRPII-01 to 05 |
| LLM03 Supply Chain | Compromised external components: models, data, libraries | KRPII-06 |
| LLM05 Improper Output Handling | Passing model output to later systems without validation | KRPII-01 |
| LLM10 Unbounded Consumption | No limit on requests or cost, leading to denial of service or charges | KRPII-07 |

## 3. Target system

### 3.1 Architecture

```
[Client app] ── virtual key kp_xxx ──▶ [krpii-gateway · Cloudflare Workers]
                                         ├─ Stage 1  Rust → WASM: normalize → regex → checksum → context keywords
                                         ├─ Stage 2  NER server (Fly.io, Tokyo): names, addresses (optional)
                                         ├─ Masking  one session per request, mapping in memory only
                                         ▼
                                [OpenAI / Anthropic] ──▶ restore tokens ──▶ [Client app]
                                         └─ Audit log → D1 (types and counts only)
```

| Component | Role |
|---|---|
| `krpii-gateway` (TypeScript, Cloudflare Workers) | Virtual-key auth, request body scanning, masking, LLM call, response restoration, audit log |
| `krpii-detect` (Rust → WebAssembly) | Number detection; runs as a function inside the gateway, so text does not leave it |
| `krpii-ner` (Python, FastAPI + KoELECTRA) | Names, addresses and organizations; names have no fixed shape, so an AI model that reads context (NER) is used |

Detection is described in detail on the [project page]({{ '/en/projects/krpii/' | relative_url }}).

### 3.2 Trust boundaries and data flow

A **trust boundary** is a line where data passes to another operator or location. A security review starts by mapping which data crosses which boundary.

| Boundary | Data crossing it | Notes |
|---|---|---|
| Client app → gateway | Original text (with personal data) | TLS |
| Gateway → NER server (`balanced` mode) | Text with Stage 1 numbers blanked out; names, addresses and context included | Another provider (Fly.io), abroad (Tokyo) |
| Gateway → LLM provider | Masked text | Abroad |
| Gateway → KV / D1 | Encrypted LLM keys, virtual-key metadata, audit log (types and counts) | No original personal data stored |

Cloudflare handles both Worker memory and the master key and must be trusted.

### 3.3 Threat model

| ID | Threat | Mitigation |
|---|---|---|
| T1 | Dependency or model supply-chain attack | Version and hash pinning, weekly scans (KRPII-06) |
| T2 | Cloudflare infrastructure compromise or insider | Out of scope; no mapping is stored, so a storage leak exposes no personal data |
| T3 | Master key leak | Kept only as a secret; key rotation procedure |
| T4 | Missed detection | Normalization, checksums, NER, `block_on_pii` option (accuracy in [section 8](#residual)) |
| T5 | Abusing token restoration through prompt injection | Request-scoped session, no stored mapping (KRPII-01) |
| T6 | Stolen virtual key | Per-minute rate limit, daily budget (KRPII-07) |
| T7 | Tampering with or deleting the audit log | Least-privilege access (no append-only guarantee) |

## 4. Assessment overview

### 4.1 Target

| Item | Details |
|---|---|
| Target | [KrPII Gateway](https://github.com/seoyeon223/krpii): a proxy in front of LLM APIs that replaces Korean personal data with tokens and restores them in the response ([project page]({{ '/en/projects/krpii/' | relative_url }})) |
| Version assessed | v0.1.0 (2026-05-24) |
| Fixes in | v0.2.0 (2026-12-15) and later commits. The built-in model, the file masking web page and the self-hosted version (admin service), added after the review, were not assessed in this report. The self-hosted version was [checked separately]({{ '/en/projects/krpii/' | relative_url }}#backend) in January 2027 |
| Assessment period | December 2026 |
| Type | Self-assessment of my own project |

### 4.2 Scope

| In scope | Out of scope |
|---|---|
| Gateway (`krpii-gateway`, Cloudflare Workers): auth, body handling, masking and restoration, streaming, abuse limits | Cloudflare infrastructure itself; LLM providers' data handling |
| Detection engine (`krpii-detect`, Rust → WASM) | Network testing of a live deployment |
| NER server (`krpii-ner`, FastAPI) | Testing against live OpenAI / Anthropic APIs (mock servers used instead) |
| Dependencies, model, CI/CD configuration | Processing on the client application side |

### 4.3 Methods

| Method | Details |
|---|---|
| Code review | Identifier handling, how mappings are stored, which body fields are parsed, points where data leaves the system |
| Threat modeling | Prompt injection, agentic use (tool calls), stolen keys, supply chain |
| Reproduction tests | The real request handler run with KV, D1 and the upstream LLM replaced by in-memory mocks; each test confirmed failing on the original code first |
| Property-based testing, fuzzing | proptest, fast-check and cargo-fuzz checking rules such as "masking then restoring returns the original" and "masked output never contains an original value" |
| Dependency and configuration scans | cargo audit, npm audit, pip-audit, CodeQL, gitleaks, zizmor |
| Runtime checks | Starting the Docker image; comparing configuration values with the code paths that actually use them |

## 5. Summary of findings

Severity uses the same criteria as the [Mongle Shop report]({{ '/en/reports/mongle-shop-security-assessment/' | relative_url }}): it assumes the service is run on the public internet, and reflects how easy the attack is (or, for problems that need no attack, how easily they occur) and how much damage it does. Ratings are for the state before the fixes, and section 6 gives the reason for each.

| ID | Finding | Severity | Related | Status |
|---|---|---|---|---|
| [KRPII-01](#krpii-01) | Token mapping stored under a client-supplied request ID | High | OWASP LLM01, LLM02, LLM05 / CWE-639 | Fixed |
| [KRPII-02](#krpii-02) | Other occurrences of an already-detected value missed (2 cases) | Low | OWASP LLM02 | Fixed |
| [KRPII-03](#krpii-03) | Tool-call paths and other fields not scanned | High | OWASP LLM02 | Fixed |
| [KRPII-04](#krpii-04) | NER offset unit mismatch | Low | OWASP LLM02 / CWE-135 | Fixed |
| [KRPII-05](#krpii-05) | Data sent outside during detection | Medium | OWASP LLM02 / CWE-201 | Fixed (design limits in §8) |
| [KRPII-06](#krpii-06) | Vulnerable dependencies; unpinned model and dependencies | Medium | OWASP LLM03 / CWE-1395 | Fixed |
| [KRPII-07](#krpii-07) | Usage limits not enforced (demo key, daily budget) | Medium | OWASP LLM10 / CWE-770 | Fixed (design limits in §8) |
| [KRPII-08](#krpii-08) | Malformed Anthropic streaming response | Low | - | Fixed |

Five further functional and configuration defects are listed in [section 7](#other).

## 6. Detailed findings

### KRPII-01. Token mapping stored under a client-supplied request ID (High) {#krpii-01}

| | |
|---|---|
| Severity | **High.** An attacker who matches a request ID and injects a prompt can read another customer's RRN directly. It breaks the isolation between customers. |
| Location | `src/middleware/auth.ts`, `src/lib/masking.ts`, `src/handlers/*.ts` |
| Related | OWASP LLM01 Prompt Injection, LLM02 Sensitive Information Disclosure, LLM05 Improper Output Handling / CWE-639 |

**Background concepts**

- **Multi-tenancy:** several customers (tenants) share one system. Isolation, so that one customer's data is never visible to another, is a basic requirement.
- **User-controlled keys (IDOR, CWE-639):** if a server looks up data using an identifier sent by the client and trusts it as is, changing the identifier gives access to someone else's data. Changing `/orders/1234` to `/orders/1235` to see another person's order is the classic example.
- **When output becomes input to later logic (LLM05):** this gateway replaces tokens in model output with original values. Model output can be steered by the prompt, so an attacker can make it print any token. The question becomes "whose mapping is this token restored from?"
- **Eventual consistency:** Cloudflare KV takes time to propagate writes worldwide. When two requests write the same key, which value is read is not guaranteed.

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

---

### KRPII-02. Other occurrences of an already-detected value missed (Low) {#krpii-02}

| | |
|---|---|
| Severity | **Low.** It is rare: the same value has to appear twice, with a digit attached directly to one of them. |
| Location | `krpii-detect/src/mask.rs`, `krpii-gateway/src/lib/masking.ts` |
| Related | OWASP LLM02 |
| Found by | cargo-fuzz |

**Background concepts**

- **False positives vs false negatives:** stricter detection rules cut false positives (masking the wrong number) but can increase false negatives (missing real personal data). From a security standpoint, a false negative is a leak and therefore worse. Here a boundary check added to reduce false positives created false negatives.
- **Property-based testing:** instead of a few examples, define a rule that must hold for any input (for example, "masking then restoring returns the original") and check it with thousands of random inputs. On failure, the input is shrunk to the smallest one that breaks the rule.
- **Coverage-guided fuzzing:** inputs are mutated repeatedly, prioritizing those that reach new code paths (libFuzzer, cargo-fuzz). It finds input combinations a person would not think of; here, breaking the rules above counted as a failure.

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

### KRPII-03. Tool-call paths and other fields not scanned (High) {#krpii-03}

| | |
|---|---|
| Severity | **High.** No attack is needed. In ordinary agent use, customer data in tool results goes to the LLM as is. |
| Location | `krpii-gateway/src/handlers/openai.ts`, `anthropic.ts` → after the fix, `src/lib/body.ts` |
| Related | OWASP LLM02 |
| Found by | Threat modeling (agentic use) |

**Background concepts**

- **Tool calls (function calling):** the model outputs a JSON request to run a function with certain arguments; the app runs it and sends the result back. Anthropic uses `tool_use` (call) and `tool_result` (result); OpenAI uses `tool_calls` (call) and `role: "tool"` (result).
- **Tool results are external data:** they carry database lookups, responses from other APIs and web page content. They are where most personal data travels and also a main entry point for indirect prompt injection.
- **Secure defaults:** with a list of fields to scan, anything not on the list is unscanned by default, and each new API field opens a gap. "Scan everything and skip only the exceptions" scans new fields by default.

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

### KRPII-04. NER offset unit mismatch (Low) {#krpii-04}

| | |
|---|---|
| Severity | **Low.** It happens only when an emoji comes before a name, and exposes only part of the name. |
| Location | `krpii-gateway/src/lib/detection.ts` |
| Related | OWASP LLM02 / CWE-135 |
| Found by | While fixing KRPII-03 |

**Background concepts**

- **Unicode and string length:** the unit used to count "which character" differs by language.

  | Language | Unit | Position of `홍` in `😀홍길동` |
  |---|---|---|
  | Python | Code points (one character = 1) | 1 |
  | JavaScript | UTF-16 code units (emoji = 2) | 2 |
  | Rust | UTF-8 bytes (Hangul = 3, emoji = 4) | 4 |

- Characters outside the Basic Multilingual Plane (BMP), such as emoji, take two UTF-16 units (a surrogate pair). When components written in different languages exchange positions, spans shift because of this difference (CWE-135).

**Description**

The NER server (Python) counts character positions in code points, and the gateway (JavaScript) in UTF-16 code units. Characters outside the BMP, such as emoji, are 1 code point but 2 UTF-16 units. With an emoji before a name, the masked span shifted.

**Impact**: part of a name was sent unmasked.

**Remediation**: positions returned by NER are converted to UTF-16, and a result is dropped if the text at the converted position differs from the text NER returned.

**Verification**: a test with an emoji before the name was added.

---

### KRPII-05. Data sent outside during detection (Medium) {#krpii-05}

| | |
|---|---|
| Severity | **Medium.** Raw text including RRNs goes to the NER server, and names and addresses go to the LLM during an outage. It affects only `balanced` mode, though, and the recipients are a server I run and the LLM already in use, not an attacker. |
| Location | `krpii-gateway/src/lib/detection.ts`, `src/lib/guards.ts`, `krpii-ner/app/main.py`, `krpii-ner/fly.toml`, README |
| Related | OWASP LLM02 / CWE-201 |
| Found by | Design and documentation review |

**Background concepts**

- **Data minimization:** process and send only the minimum data needed for the purpose. It is one of the basic principles of personal data protection. Even a security tool adds exposure points if it sends data further in order to detect it.
- **Crossing trust boundaries:** if the original text is processed only inside the Worker, the Worker is the only exposure point. Sending it to the NER server adds another provider (Fly.io), another country (Japan) and a network hop.
- **Fail-open vs fail-closed:** when a security control fails, letting requests through is fail-open and blocking them is fail-closed. Fail-closed is safer, but the whole service stops whenever an external server briefly goes down. NER (external) was first partially fail-open; I changed the default to fail-closed, since a failed request is better than leaked personal data.

**Description**

| Item | Before |
|---|---|
| Stage 3 (LLM fallback) | Documented as "a stage that finds missed personal data with an external LLM"; in code, an unimplemented stub returning nothing |
| Data sent to the NER server | The full original text, including RRNs and card numbers |
| NER server location | `primary_region = "nrt"` (Tokyo), while the README said data stays in Korea |
| NER server auth | API key checked with a plain string comparison |
| On NER failure | The gateway logged the error and continued with Stage 1 results. The NER server itself returned 200 with domain-rule results only when the model threw, so the gateway did not even see a failure |

**Impact**: implementing Stage 3 as documented would send raw text to an external LLM in order to find personal data, the very transfer the tool is meant to prevent. The NER server received numbers that Stage 1 had already found, and the documentation misstated where data is processed. When NER failed, names and addresses were sent to the LLM unmasked.

**Remediation**

- Stage 3 was removed from code and documentation. `thorough` now behaves like `balanced` for backward compatibility.
- Spans found by Stage 1 are overwritten with `#` of the same length before text is sent to the NER server. (Name recall on my own synthetic documents rose from 62.5% to 69.1% after this change.)
- The "data stays in Korea" claim was removed, and the audit log records the actual processing data center (`request.cf.colo`).
- The NER server compares API keys with `hmac.compare_digest`.
- NER failure is fail-closed by default. If the NER call fails (connection error, error response), or a `balanced` key has no NER URL configured, the gateway returns 503 `ner_unavailable` and **does not call the upstream**. The audit log records `blocked_reason=ner_unavailable`.
- A per-key `ner_fail_open` option remains for cases where availability matters more. Only keys with it set continue with Stage 1 results.
- The NER server now reports model errors as 503 instead of 200 (`/detect`, `/detect/batch`).

**Verification**: 7 tests in [`tests/ner-failure.test.ts`](https://github.com/seoyeon223/krpii/blob/main/krpii-gateway/tests/ner-failure.test.ts) (connection failure, 500 response, missing URL → 503 with zero upstream calls; the Anthropic path; a `ner_fail_open` key; a `fast` key) and 3 in [`krpii-ner/tests/test_detect_failure.py`](https://github.com/seoyeon223/krpii/blob/main/krpii-ner/tests/test_detect_failure.py) (model exception → 503). Reverting the fix makes each fail.

**Residual risk**: in `balanced` mode, names, addresses and context still go to the NER server in Tokyo. This is an accepted design choice, because finding names needs NER; new keys default to `fast`, which does not use NER. Environments that cannot send data abroad should use `fast` mode or host the NER server in a domestic region. Keys with `ner_fail_open` set may send names and addresses unmasked when NER fails.

---

### KRPII-06. Vulnerable dependencies; unpinned model and dependencies (Medium) {#krpii-06}

| | |
|---|---|
| Severity | **Medium.** Several advisories were rated high, but I did not reproduce an attack against this service. The 2 critical ones were in development tools. |
| Location | `krpii-gateway/package.json`, `krpii-detect/Cargo.lock`, `krpii-ner/requirements*.txt`, `krpii-ner/app/ner.py`, `.github/workflows/` |
| Related | OWASP LLM03 Supply Chain / CWE-1395 |
| Found by | cargo/npm/pip audit, configuration review (2026-12-15) |

**Background concepts**

- **Software supply-chain attacks:** compromising not your code but the libraries, build tools or AI models you use. There have been cases of a backdoor planted in a widely used open-source library and later discovered, and in AI, cases of model files containing malicious code uploaded to public repositories.
- **pickle deserialization:** Python's pickle format stores objects, and loading it can execute arbitrary code. PyTorch's older model format (`pytorch_model.bin`) is pickle-based. `safetensors` stores only numeric arrays (tensors), so loading it runs no code.
- **Version and hash pinning:** a range such as `>=1.0` can install a different version on each build. A lockfile fixes exact versions; a hash fixes the file contents too. GitHub Actions tags (`@v4`) can later be moved to another commit, so actions are pinned by commit SHA.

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

### KRPII-07. Usage limits not enforced (Medium) {#krpii-07}

| | |
|---|---|
| Severity | **Medium.** Anyone can use up server resources with the public demo key. The demo does not call an LLM, so financial damage is limited to a stolen virtual key. |
| Location | `krpii-gateway/src/handlers/echo.ts` (demo), `src/middleware/auth.ts`, `src/lib/budget.ts`, `src/lib/budget-counter.ts` |
| Related | OWASP LLM10 Unbounded Consumption / CWE-770 |
| Found by | Comparing configuration values with the code paths that use them |

**Background concepts**

- **LLM10 Unbounded Consumption:** each LLM API request is expensive and billed by usage. Without limits on request count or cost, abuse becomes financial damage. Because it drains money rather than taking the service down, it is sometimes called "Denial of Wallet".
- **Rate limits vs budgets:** a per-minute rate limit stops short bursts; a daily budget stops cost accumulating over time. They protect against different things.
- **Race conditions and atomic operations:** when several requests "read, add, write" at once, they can overwrite each other. Doing the check and the increment as one step that nothing can interrupt is an atomic operation. Cloudflare KV does not offer this; a Durable Object handles its requests one at a time, so it can.
- **Having a setting is not the same as enforcing it:** both problems here were cases where a setting or field existed but no code read it. During the review, each setting was matched to the code path that actually uses it.

**Description**

| Item | Before |
|---|---|
| Demo endpoint `/demo/detect` | `X-Demo-Key` is a public value in the README, so it does not act as authentication. Rate limiting existed only per virtual key, so the demo path was unlimited. The 50,000-character limit was checked only after reading and parsing the whole body |
| Daily budget | Virtual keys had a `daily_budget_microcents` field, but no code read it; the audit log's cost was always `null` |

**Impact**: sending large bodies to the demo path repeatedly could consume Worker CPU time (cost) and availability. The demo does not call an LLM, so no key exposure or LLM charges were involved. If a virtual key were stolen, the only cost cap was the 60-requests-per-minute rate limit.

**Remediation**

- Demo path: limited to 10 requests per minute per client IP (`CF-Connecting-IP`). The body is cut at 256 KB before parsing, checking actual bytes rather than trusting `Content-Length`.
- Daily budget (first fix): spend was estimated from token usage and accumulated in KV per day (Korea time); once already over the limit, requests were rejected with 429 `budget_exceeded` before calling the upstream. This was a soft limit: several expensive requests sent at once just under the limit all went through, and concurrent KV updates could overwrite each other.
- Daily budget (second fix, hard limit): one Durable Object (`BudgetCounter`) per virtual key holds the day's settled spend and the amount reserved by in-flight requests.
  - **Reserve**: just before the upstream call, the request's maximum cost is computed and reserved only if `spent + reserved + max cost ≤ limit`. Otherwise 429 and no upstream call. The check and the increment run as one step inside the object, so concurrent requests cannot interleave.
  - **Settle**: after the response, the reservation is released and the actual cost added. Upstream errors cost 0; unknown usage costs the full reservation.
  - **Maximum cost**: input is the byte length of the body being sent plus 2000 tokens (a token is at least one byte, so bytes bound tokens); output is `max_tokens` (times `n` for OpenAI). If an OpenAI request has no output cap, `max_completion_tokens` (default 4096) is added, for budgeted keys only.
  - If the counter cannot be reached, budgeted keys get 503 (fail-closed). Keys without a budget never touch the counter.
- Streaming responses are passed through unchanged while usage is read for settlement.
- Without a price table (`KRPII_PRICING`), a high default price is used, so any error closes the budget early rather than late.

**Verification**: 23 tests in [`tests/hardening.test.ts`](https://github.com/seoyeon223/krpii/blob/main/krpii-gateway/tests/hardening.test.ts) (including KRPII-08): reserve and settle, 429 when the remaining budget is below the maximum cost, **only 3 of 6 concurrent requests within the limit reach the upstream**, settlement with missing usage and on errors, output-cap injection, 503 without the counter, and day rollover. Reverting to the first fix's "already over?" check makes the limit and concurrency tests fail; removing the demo limit makes its tests fail.

**Residual risk**: costs are estimates from a price table and may differ from the actual bill. The limit applies only to requests through the gateway, not to direct use of the real LLM key. The input bound relies on "one token ≥ one byte" plus a 2000-token allowance, so if a provider adds more tokens the reservation can be lower than the real cost (recorded spend is still settled from actual usage).

---

### KRPII-08. Malformed Anthropic streaming response (Low) {#krpii-08}

| | |
|---|---|
| Severity | **Low.** No personal data leaks; some requests that use Anthropic streaming get an empty response. |
| Location | `krpii-gateway/src/handlers/anthropic.ts`, `src/lib/sse.ts` |
| Related | - (availability) |
| Found by | Comparing with the real Anthropic stream format |

**Background concepts**

- **SSE (Server-Sent Events):** the server keeps an HTTP connection open and sends events line by line. LLM services use it to show text as the model generates it.
- **Why turn streaming off:** a token like `${RRN_001}` can be split across chunks as `${RRN_` / `001}`. It cannot be restored chunk by chunk, so for requests with personal data the full response is received, restored and rebuilt in stream format.
- **Availability is a security property:** of the three security properties (confidentiality, integrity, availability), this concerns availability. The bug gave empty answers precisely to requests containing personal data, which could push users to turn the gateway off and bypass it.

**Description**

Because a token can be split across streaming chunks, requests containing personal data are sent upstream without streaming, the full response is restored, and it is re-emitted as SSE. The gateway put the completed message into a single `message_start` event and ended with `message_stop`. The Anthropic SDK discards `message_start` content and accumulates only `content_block_*` events.

**Impact**: for requests containing personal data, clients received an empty answer, and tool calls were lost.

**Remediation**: the stream is rebuilt in the same order as the real one: `message_start` (empty content) → per block `content_block_start` / `delta` (`text_delta`, `input_json_delta`, `thinking_delta`, `signature_delta`) / `content_block_stop` → `message_delta` (stop_reason, usage) → `message_stop`.

**Verification**: a test reimplements the SDK's accumulation and checks that the rebuilt stream yields the original response (text, tool_use, thinking).

## 7. Other defects found {#other}

Not security vulnerabilities, but found and fixed during the assessment.

| Item | Details | Action |
|---|---|---|
| Detection engine panic | `regex` Unicode features were disabled to shrink the WASM, but patterns used `\d` and `\s`, so every call panicked when compiling the regex. The gateway was using a TypeScript substitute detector instead of the Rust engine | Patterns rewritten in ASCII syntax, compile test added. TS substitute removed; requests rejected if WASM is missing (fail-closed) |
| CI hid failures | Workflows had `continue-on-error: true`, so failing tests showed as passing | Setting removed |
| NER container failed to start | The runtime user's home differed from the package install path (`No module named 'uvicorn'`). Nothing started the image, so it went unnoticed | `PYTHONUSERBASE` set; CI now builds the image, starts it, checks auth (401) and inference |
| Secrets file not ignored | An end-of-line comment in `.gitignore` kept `.dev.vars` (local secrets) from being excluded | Comment moved; gitleaks scans the full commit history |
| Chained restoration, empty-span offsets (proptest) | Restoring token by token re-replaced token-like text inside restored values; a span of only zero-width characters returned start > end | Single-pass restoration; empty spans handled |

## 8. Residual risks and limitations {#residual}

| Item | Details |
|---|---|
| Missed detection | On the most neutral test (business documents), the current built-in model has 84.6% recall, with 77% for names and 50% for addresses. The NER server configuration in use at the time of the review has 67.2%, 46% and 1% on the same test (81.9%, 69.1% and 0% on my own synthetic documents). All figures count only fully masked items; every configuration is in the [results table]({{ '/en/projects/krpii/' | relative_url }}#results) |
| Deliberate evasion | Look-alike characters, numbers written out in Korean, base64 and split messages are not detected. The tool masks personal data pasted by mistake; it is not a DLP against malicious users |
| Indirect identification | Quasi-identifiers such as age, gender, district and disease are not masked. Output cannot be treated as legally pseudonymized data |
| Sending to the NER server | `balanced` mode sends names, addresses and context to the NER server in Tokyo (the default for new keys, `fast`, does not). On NER failure the default is to block; only keys with `ner_fail_open` may send unmasked ([KRPII-05](#krpii-05)) |
| Budget | A hard limit, but costs are price-table estimates; calls that bypass the gateway are not limited ([KRPII-07](#krpii-07)) |
| Trust boundary | Cloudflare handles both Worker memory and the master key and must be trusted. Envelope encryption protects against a KV storage leak |
| Audit log | The Cloudflare deployment has no append-only guarantee and no automatic retention policy. In the self-hosted version built later, the service account can only add and read logs, and a separate account deletes those past the retention period |
| Test environment | The assessment used mock servers, not live LLM APIs. On January 2, 2027 I confirmed masking and restoration in live calls to Gemini and Anthropic; OpenAI is still tested only against a mock server |

## 9. Looking back: what I noticed during the review {#retrospective}

**Appearance and behavior differed.** The first version (v0.1.0) had a README, a structure and test files, so it looked finished. When run, the detection engine panicked on every call, CI reported failures as passing, the documented Stage 3 was an empty function, and the "data stays in Korea" claim was not true. So I made **running things to confirm them** the default, rather than judging from documentation or code alone.

**Reproduction tests became the standard.** When I suspected a problem, I first wrote a test that reproduced it and confirmed it failed on the original code. That way "fixed" could be confirmed by a test result. That test was also the acceptance criterion for each fix.

**"Residual risk" and "fixed" should not have sat side by side.** At first I listed residual risks under KRPII-05 and KRPII-07 but still wrote "all fixed" in the summary. Someone else reading the report spotted it right away. Separating fixable problems from accepted design limits showed that the NER pass-through and the soft limit were fixable, so I fixed them; the rest is listed as limitations in section 8.

**Choosing the questions was most of the review.** Deciding where to look required knowing how LLM services are built and attacked. KRPII-01 came from the premise that "an attacker can choose the model's output", and KRPII-03 from asking "where does personal data travel in an agent?"

**Many LLM security problems were classic problems.** KRPII-01 was caused by an IDOR, using a client-chosen value as a storage key, and KRPII-03 by the scan scope being an allowlist. Prompt injection and tool calls exposed these classic problems through new paths.

## 10. Glossary

| Term | Meaning |
|---|---|
| PII | Personally Identifiable Information: information that can identify a specific person |
| Masking / tokenization | Replacing a sensitive value with another marker; this project uses numbered tokens (`${RRN_001}`) so the value can be restored |
| Tenant | A distinct customer (company) using the same service |
| Virtual key | A substitute key issued to users instead of the real LLM key; the real key stays hidden and access is easy to revoke or rotate |
| Envelope encryption | Encrypting data with a data key, then encrypting the data key with a master key |
| NER | Named Entity Recognition: an AI model that finds names of people, places and organizations in text |
| Checksum | A verification calculation built into a number, such as the last digit of an RRN or the Luhn algorithm for cards |
| Recall / precision | Recall is the share of real personal data found (low means leaks); precision is the share of masked items that were really personal data (low means masking the wrong things) |
| Prompt injection | An attack that places instructions in text the model reads to make it do something unintended |
| Indirect prompt injection | Hiding instructions in external data the model reads (web pages, emails, tool results) rather than in user input |
| Tool call | The model outputs a request to run a function; the app runs it and returns the result |
| IDOR | Insecure Direct Object Reference: accessing others' data by changing an identifier |
| Fail-open / fail-closed | Whether a failed security control lets requests through (open) or blocks them (closed) |
| Property-based testing | Testing by defining rules that must always hold and checking them with random inputs |
| Fuzzing | Feeding large numbers of mutated inputs to find crashes or rule violations |
| Supply-chain attack | Compromising external components such as libraries, build tools or models |
| SSE | Server-Sent Events: the server keeps a connection open and sends events one after another |
| Serverless | Running code without managing servers yourself (e.g. Cloudflare Workers) |
| WASM | WebAssembly: a binary format that runs in browsers and serverless runtimes; used to run the Rust detector inside the gateway |
| Durable Object | A stateful Cloudflare object: one object per name, handling requests one at a time, used for state such as counters that concurrent requests must not corrupt |

## 11. Appendix: reproduction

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

### References

- [OWASP Top 10 for LLM Applications (2025)](https://genai.owasp.org/llm-top-10/)
- [CWE-639: Authorization Bypass Through User-Controlled Key](https://cwe.mitre.org/data/definitions/639.html)
- [CWE-135: Incorrect Calculation of Multi-Byte String Length](https://cwe.mitre.org/data/definitions/135.html)
- [CWE-201: Insertion of Sensitive Information Into Sent Data](https://cwe.mitre.org/data/definitions/201.html)
- [CWE-770: Allocation of Resources Without Limits or Throttling](https://cwe.mitre.org/data/definitions/770.html)
- [CWE-1395: Dependency on Vulnerable Third-Party Component](https://cwe.mitre.org/data/definitions/1395.html)
- [Personal Information Protection Act, Korea (Korea Law Information Center)](https://www.law.go.kr/법령/개인정보보호법)
- L. Sweeney, "Simple Demographics Often Identify People Uniquely", Carnegie Mellon University, 2000
