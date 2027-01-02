---
layout: page
title: KrPII
description: An open-source project that uses one small engine for finding Korean personal data in two ways, a file masking web page and an LLM gateway.
permalink: /en/projects/krpii/
alt_url: /projects/krpii/
---

**One detection engine, two ways to use it.** KrPII is an open-source engine that finds and masks names, addresses, phone numbers, resident registration numbers (RRN) and other personal data in Korean text. Its name and address model is 15.5 MB, about one ninth the size of the most accurate alternative I tested, ko-pii with the Veil model (143 MB). That lets it **run inside the browser, without sending your file anywhere.**

| Use | What it does | Where the engine runs |
|---|---|---|
| **File masking** (web page) | Produces a masked copy of an Excel, CSV or KakaoTalk chat file | Your browser |
| **LLM gateway** (proxy) | Replaces personal data in prompts with tokens such as `${RRN_001}` and restores it in responses. Existing OpenAI/Anthropic SDKs only need a new `base_url` | Your server (Docker) or a Cloudflare Worker |

[Try file masking](https://seoyeon223.github.io/krpii/){: .button} (the page is in Korean)

The gateway can be installed on your own server with Docker Compose. Each team chooses to allow, mask or block each type of personal data, and the logs show who sent a request under which policy without keeping the original text. Its database permissions, failure handling, concurrency and performance are described in [Self-hosted backend](#backend).

> **Accuracy and limits:** on the most neutral test (business documents), KrPII fully masked 84.6% of personal data. It masked every phone number and RRN, but only **50% of addresses and 77% of names**, so check the result yourself before using it. If accuracy is all that matters, ko-pii with the Veil model (97.1%) is the better choice. [Full results table](#results)

![The file masking web page. In a made-up order list, the customer, phone and address columns are replaced with labels such as [이름1] (name 1), and each value found can be switched on or off on the right]({{ '/assets/img/krpii-web.png' | relative_url }})

- GitHub: [seoyeon223/krpii](https://github.com/seoyeon223/krpii)
- Security assessment report: [KrPII Gateway Security Assessment Report]({{ '/en/reports/krpii-security-assessment/' | relative_url }})
- Original review notes: [SECURITY.md](https://github.com/seoyeon223/krpii/blob/main/SECURITY.md) (Korean)
- Benchmark: [comparison with regex, Presidio and a small LLM]({{ '/en/writeups/krpii-benchmark/' | relative_url }}), [code and results](https://github.com/seoyeon223/krpii/tree/main/benchmark)

| Period | May 2026 – Jan 2027 |
| Type | Personal project, open source (code MIT, built-in model CC BY-SA 4.0) |
| Use of AI | Used |
| Stack | Rust (WebAssembly), TypeScript (Hono, Node.js, Cloudflare Workers · KV · D1, Vite), Python (FastAPI, psycopg, Alembic, PyTorch, ONNX), PostgreSQL, HTMX, Docker Compose |
| Testing tools | pytest, Playwright, proptest, cargo-fuzz, fast-check, CodeQL, gitleaks, zizmor, cargo/npm/pip audit |

Contents

* TOC
{:toc}

---

## Who it is for

- **People who share Korean spreadsheets or chat logs.** The web page makes a masked copy without uploading the file.
- **Developers whose app sends Korean text to an LLM.** The gateway masks the prompt and restores the values in the answer.
- **People who manage LLM use across teams.** Each team has its own policy and keys, and the logs show what happened.

It lowers the risk but does not remove it. It is not a compliance product, and names and addresses in particular need a check by eye.

## Why I built it

People sometimes paste text containing customer names, resident registration numbers or phone numbers straight into an LLM at work. I wanted to build a tool that masks that data before it is sent.

Existing tools fell short in two ways. Even with a Korean model and its Korean recognizers enabled, Microsoft Presidio found only 47% of names in business documents and almost no bank account numbers (1%). And uploading a file to another server in order to mask it causes the very transfer the masking is meant to prevent. So the goal was an engine small enough to do all the work inside a browser or a proxy.

## My role

- **Ideas and review direction**: deciding what to build and which parts to question and check.
- **Verification**: for each suspected problem, I first wrote a reproduction test to confirm it, then fixed it. I measured detection accuracy with a benchmark.

## Architecture

| Component | Language / runtime | Role |
|---|---|---|
| `krpii-detect` | Rust → WASM | Stage 1 detector: normalization, regex, checksums, context keywords |
| `krpii-gateway` | TypeScript (Hono) / Node (Docker) or Cloudflare Workers | Auth, body scanning, policy, masking, upstream call, restoration, audit log |
| `krpii-admin` | Python (FastAPI), PostgreSQL / Docker | Admin pages and API for the self-hosted version: login, roles, team policies, virtual keys, logs |
| `krpii-ner-ko` | ONNX (15.5 MB) / gateway and browser | Stage 2: fine-tuned built-in model for names and addresses |
| `krpii-web` | TypeScript (Vite) / browser | File masking web page, using the gateway's detection code as is |
| `krpii-ner` | Python (FastAPI + KoELECTRA) / Fly.io Tokyo | Alternative Stage 2: a server that detects names, addresses and organizations |
| `benchmark` | Python, Node | Synthetic dataset, comparison with ko-pii and Presidio, evasion tests |

The web page and the gateway share their detection code. The page imports the gateway's `detection.ts` directly, so a change to a rule or the model reaches both at the next build.

## File masking web page

### Detection inside the browser

- The rule engine (Rust, WASM), the model inference engine (WASM), the model and the tokenizer are downloaded once, about 17 MB in total. After that the page works offline.
- Detection runs in Web Workers: one fewer than the number of CPU cores, up to 4, each taking batches of about 600 characters. WASM is compiled once on the main thread and the compiled module is passed to the workers.
- Cells with the same content and header are checked only once.
- If any worker fails, the whole job fails, so nobody downloads a file that was only partly checked.

### Keeping the file from leaving

The code sends nothing, and the browser is also told to block any attempt.

- The CSP uses `default-src 'none'` and `connect-src 'self'`, so the page cannot send requests to other servers. It uses no external fonts, analytics or CDN.
- GitHub Pages does not allow custom response headers, so a worker started from a separate file would not get the page's CSP. Workers are created from a blob instead, which makes them inherit it.
- The downloadable single-file version uses `connect-src 'none'` and allows scripts and styles only by SHA-256 hash.
- File contents are only ever inserted as text; `innerHTML` is not used.

### Building context for tables

A table cell often holds only a value such as `110-123-456789`, which suits neither rules nor models that rely on the surrounding sentence.

- Columns with headers such as "customer", "contact" or "delivery address" are masked as a whole, without relying on the model.
- In other columns the header is prepended before checking (`refund account: 110-…`), because account numbers need nearby words to be recognized.
- Even when the header says nothing, a column with 5 or more values is treated as one type if at least 70% of its cells are entirely that type.
- A name of three or more characters from a name column is also masked when it appears again in notes or comments. Names that are only the model's guess are not propagated, since a mistake would spread.
- `010-1234-5678`, `01012345678` and `1012345678` (Excel dropped the leading zero) count as the same number and get the same label.

### Editing Excel files

Reading and rewriting a workbook with an Excel library tends to lose formatting and charts, so the page unzips the `.xlsx` and edits the XML directly. Original values remain in many places even after a cell is changed, so these are handled too.

| Action | Where |
|---|---|
| Found and masked | Cells, text in formulas, comments and their authors, drop-down lists, filter criteria, links, headers and footers, shapes, charts |
| Emptied | Shared strings no cell uses (where deleted values remain); author, company and title in document properties |
| Removed | Pivot caches, external workbook caches, custom XML |
| Reported only | Sheet names (renaming breaks formulas), images, embedded objects |

The finished file is opened again and all of its XML is searched for the masked values (3 or more characters; 8 or more digits for numbers). If any remain, the page shows a warning.

## LLM gateway

![Terminal demo: resident registration, phone and card numbers in a prompt are replaced with tokens before reaching the LLM, then restored in the response]({{ '/assets/img/krpii-demo.svg' | relative_url }})

### Lifecycle of one request

```
1. Auth          look up the virtual key (kp_...) by its SHA-256 hash; the key itself is never stored
2. Limits        per-key rate limit
3. Request ID    generated on the server with crypto.randomUUID() (client header is ignored)
4. Names         the model value and forwarded headers must be well formed and free of personal data, else 400
5. Body scan     walk the whole request JSON and collect strings and numbers to check
6. Detection     Stage 1 (WASM) → Stage 2 (built-in model or NER server, balanced mode only; 503 if it fails)
7. Masking       one MaskingSession per request issues tokens
8. Policy        403 if any type the team blocks is present; nothing is sent to the LLM
9. Budget        budgeted keys on Cloudflare only: reserve the maximum cost, 429 if over
10. Upstream     only the masked body goes to OpenAI / Anthropic / Gemini
11. Restore      replace only tokens issued by this session
12. Audit log    PII types and counts only, never the values; settle the budget with the actual cost
```

### Detection modes

| Mode | Behavior | Does text leave the gateway during detection? |
|---|---|---|
| `fast` | Stage 1 only | No |
| `balanced` + built-in model | Stage 1 + krpii-ner-ko | No |
| `balanced` + NER server | Stage 1 + KoELECTRA | Text with Stage 1 numbers blanked out goes to the NER server |
| `thorough` | Same as `balanced` | Used to be Stage 3 (detection by an external LLM); removed, see below |

## Self-hosted backend {#backend}

At first the gateway ran only on Cloudflare Workers, and keys were issued from the command line. Applying different rules to each team, and seeing who changed what, needs a management service and a database, so I built a version that installs on your own server.

![Self-hosted setup. Requests from an app pass through the gateway, and only the masked body reaches the LLM. The gateway fetches policies from and sends logs to an internal API. Administrators use the admin pages. Only the two services and the purge job connect to PostgreSQL]({{ '/assets/img/krpii-backend-en.svg' | relative_url }})

The gateway that handles requests is separate from the service that manages policies. The gateway has no connection to the database, and the admin service never holds the real LLM keys. The admin pages and the internal API used by the gateway also run as separate processes on separate ports, so someone signed in to the pages cannot call the internal API.

![Team policy page, in Korean. Each type is set to block (차단), mask (마스킹) or allow (허용). A new team blocks resident registration, alien registration and card numbers and masks the rest]({{ '/assets/img/krpii-admin-policy.png' | relative_url }})

### Data model

Nine PostgreSQL tables are managed with Alembic migrations. Where possible, rules live in database constraints, so a mistake in application code cannot leave inconsistent data.

| Rule | How the database enforces it |
|---|---|
| Only team managers belong to a team | `CHECK ((role = 'team_manager') = (team_id IS NOT NULL))` |
| A log entry's team is the team of its key | Composite foreign key on `(virtual_key_id, team_id)` |
| Raw keys and passwords are never stored by mistake | Values that do not look like a hash (`^[0-9a-f]{64}$`, `$argon2id$`) are rejected |
| Request logs hold no original personal data | The model name, block reason and per-type counts (JSONB) accept only a fixed format |
| A misspelled policy is not silently ignored | `CHECK` limits policies to 24 types; a test confirms the list matches the detectors |
| New teams block high-risk types by default | A trigger adds block policies for resident registration, alien registration and card numbers |

### An audit log the service cannot change

To keep an attacker who takes over the admin pages from erasing their tracks, the service itself has no permission to change logs. There are three database accounts.

| Account | Used by | What it can do to the log tables |
|---|---|---|
| `krpii_owner` | Migrations | Everything; never given to a running service |
| `krpii_app` | Admin pages, internal API | Insert and read only; it cannot set the recorded time |
| `krpii_retention` | Retention job | Only run the function that deletes expired logs |

- The purge function runs with the owner's rights (`SECURITY DEFINER`) and takes no period as an argument. A `CHECK` keeps the retention setting at 30 days or more, so the app cannot set it to 0 and delete everything. The number of deleted rows is written to the change log.
- Foreign keys from the log tables do not use `CASCADE`. Cascades run with the table owner's rights, so the app account could otherwise delete logs by deleting a parent row.
- On startup the service checks whether its own account can modify logs, and refuses to start if it can.
- Policy changes, key issuing, logins and similar actions share a transaction with their change log entry. If logging fails, the change is rolled back.

![Change log page, in Korean. It shows who changed the resident registration number policy from block to mask, and when]({{ '/assets/img/krpii-admin-changes.png' | relative_url }})

Whoever owns the server can still delete logs as the database superuser. An attacker who takes over the app account can still add fake entries or shorten retention to 30 days. What this design prevents is using that account to edit existing entries or pick ones to delete.

### Getting policies to the gateway

Asking the admin service on every request would add latency, and LLM calls would stop whenever that service did. Instead, the gateway fetches all keys and policies every 10 seconds and keeps them in memory.

- If nothing changed, an `ETag` reduces the exchange to a 304.
- Keys and policies are read in a single SQL statement. Reading them separately could, for a moment, deliver a new team's key without its block policies.
- The copy is replaced only if the whole response is valid. Accepting part of it would weaken a team with missing policies to the default, masking.
- If the connection is lost, the gateway uses the last copy for up to 5 minutes and then blocks every request with 503, so that keys revoked in the meantime do not keep working. The time is measured with a monotonic clock, from when the request was sent rather than when the response arrived.

In CI, with both services actually running, issuing a key, changing a policy and revoking a key each took effect in about 10 seconds.

### Losing no logs and storing each one once

Sending logs straight to the database could lose them in an outage, or store them twice on a retry. So the gateway has an outbox.

1. The log entry is written to disk first. If that fails, the request returns 500; there is no response without a log.
2. Every second the file is renamed to separate it from new entries, then sent in batches of 500.
3. The admin service stores each entry once, using a unique constraint on `request_id` and `ON CONFLICT DO NOTHING`.
4. The file is deleted only after the service confirms it was stored. Without an answer, the same batch is sent again.

Malformed entries are set aside one by one, so a single bad entry does not hold up the rest. The team and LLM provider are looked up from the key rather than taken from the gateway. A test stops the admin service, sends requests, kills the gateway with `SIGKILL`, and confirms that after a restart each entry arrives exactly once.

### Login and permissions

| Task | Administrator | Team manager | Auditor |
|---|---|---|---|
| Change policies, issue and revoke keys | All teams | Own team | No |
| Read request and change logs | All teams | Own team | All teams |
| Manage teams, users and retention | Yes | No | No |

- A team manager who requests another team gets 404, not 403, so the response does not reveal whether that team exists.
- Passwords are hashed with Argon2id. Each computation uses 64 MiB, so at most 4 run at once. Unknown accounts are checked against a dummy hash, which makes it hard to tell from response times whether an account exists.
- Session cookies are `HttpOnly` and `SameSite=Strict`, and the database holds only their hashes. Roles are read again on every request, so a disabled account is rejected from its next request. Changes require a CSRF token.
- The three roles and a signed-out visitor are tested against each of 56 API and page calls. Adding a route without adding it to that table makes the tests fail.

### Concurrent requests

| Situation | Handling |
|---|---|
| Two people change the same policy | 409 if the version differs from the one on screen; nothing is overwritten |
| Two administrators disable each other at the same time | Active administrator rows are locked in a fixed order with `FOR UPDATE`, so only one succeeds and one administrator always remains |
| Many password guesses sent at once | Each attempt is recorded and committed before the password is checked. Counting afterwards would let simultaneous guesses all through |
| Batches of logs arrive together | Key rows are locked in ID order to avoid deadlocks |

Each of the four has a test that sends concurrent requests.

Log pages continue from the last `id` seen instead of using `OFFSET`. I first indexed logs by time, but entries that arrive in one batch share the same timestamp, so time could not define an order. A later migration replaced that index with `(team_id, id DESC)`.

### The same code on Workers and Node

The gateway called KV and D1 directly, so it could not move to another server. I split storage into five interfaces (`KeyStore`, `UpstreamKeys`, `AuditSink`, `BudgetStore`, `RateLimiter`) with separate Cloudflare and Node implementations. Detection, policy, masking and restoration are shared by both.

Moving to Node brought a new problem. Model inference is synchronous work whose CPU time grows with text length, so checking one long text (about 6 seconds for 10,000 characters) stopped every other request. I moved inference to a pool of worker threads. The queue is limited to 100; if it overflows or a thread dies, the request is blocked. A dead thread is restarted only when the next job arrives, so a repeated failure does not cause an endless restart loop.

### Installation and isolation

`./init-secrets.sh && docker compose up -d --wait` starts everything. Each service waits until the database is ready and the migrations have finished.

- Only the gateway and admin pages open ports, bound to `127.0.0.1` by default. The database and internal API sit only on internal networks with no route outside.
- The containers I built run as a non-root user with a read-only file system and all Linux capabilities dropped. Each receives only the secrets it needs.
- The gateway image contains the bundle and the model, without `node_modules`.
- On every run, CI installs the whole stack from scratch and uses a browser to go from login to key revocation. It then recreates the containers and checks that logs are still there and that container output holds no secrets.

### Added latency

This is the time added by going through the gateway, compared with sending the same document straight to a mock LLM. The LLM's own response time is not included.

| Mode | Text length | Concurrent requests | p50 | p95 |
|---|---|---|---|---|
| `fast` (rules only) | 61 characters on average | 1 | 0.8 ms | **1.6 ms** |
| `fast` | 61 on average | 10 | 5.5 ms | 9.8 ms |
| `fast` | about 1,000 | 1 | 1.0 ms | 2.9 ms |
| `balanced` (name and address model) | 61 on average | 1 | 35.4 ms | **45.1 ms** |
| `balanced` | 61 on average | 10 | 102.4 ms | 125.1 ms |
| `balanced` | about 1,000 | 1 | 618 ms | 667 ms |

Measured on January 2, 2027 on an Apple M1 with the container image used for installation: 1,000 requests per row for the short texts and 50 for the 1,000-character ones. The biggest weakness is that `balanced` slows down as text gets longer.

### Attacking my own installation

I attacked a running installation as three people: a team manager after another team's data, someone with a revoked key or ended session, and an employee with a virtual key. All 44 attempts to reach another team, reuse of revoked keys and expired sessions, SQL injection and XSS were blocked. I did find and fix 3 ways personal data could leak.

| Issue | Effect | Fix |
|---|---|---|
| Headers such as `anthropic-beta` were forwarded to the LLM unchecked | A resident registration number in a header got through even when policy blocked it, and the log showed a normal request | Malformed headers or ones with personal data are rejected with 400 and logged as blocked |
| Request paths were logged as is | Personal data in a mistyped address such as `/v1/800101-1000008` stayed in the logs | Only known paths and IDs are logged; the rest is removed |
| The 404 response echoed the requested path | If the calling app logs error messages, the data stays there | A fixed message is returned |

A separate test checks that no original text is left behind. It sends 235 requests with 13 types of numbers under allow, mask and block policies and in different parts of the body, then searches every table and service log for the originals. It finds none. These checks were done by the builder; nobody outside has reviewed the system. Full results are in [SECURITY.md, check 9](https://github.com/seoyeon223/krpii/blob/main/SECURITY.md) (Korean).

## Stage 1: number detection (Rust → WASM)

Numbers with a fixed shape and validation rules are detected with rules. The engine is written in Rust, compiled to WASM and runs in the same process as the gateway, so in `fast` mode no text leaves it. Detection itself, for a 61-character average input, took 0.026 ms at p50 and 0.185 ms at p99.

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
| Bank account | Digit groups joined by hyphens or spaces, or 10–14 digits | 10–14 digits total + a context keyword or an adjacent bank name required | Grouping differs by bank (KB 6-2-6, Woori 4-3-6, KakaoBank 4-2-7 …) |
| Driver's license | `11-21-123456-89`, or the old format `서울 99-123456-01` | No keyword needed for 12 hyphenated digits (region code 11–28) or a leading region name; otherwise required | These two groupings are unusual and rarely overlap with other numbers |
| Health insurance | Format | Context keyword required | Format alone cannot tell it from other numbers |
| Passport | Old `M12345678`, new `M123A4567` | No alphanumeric before or after; keyword raises confidence | |
| Mobile, landline, email, IPv4 | Format | Format only | Landline: 02, area codes 031–064, 070 |

- **Context keywords** are searched within 30 bytes (UTF-8, about 10 Hangul characters) on each side of the candidate. In conversations the number often comes a sentence or two after "what is your account number?", so for accounts only the window widens to 120 bytes before and 60 after, unless another label such as "order number" comes right before it. Together with support for spaced formats, this raised account recall in dialogue (KDPII test) from 40% to 99%. Bank short names like "우리" (also "we"), "하나" (also "one") and "국민" were removed from the keyword list because they matched ordinary words.
- **Confidence**: 0.70 for format only, 0.75 for a failed checksum, 0.95 for a passed checksum, 0.99 with a keyword.
- **Overlaps**: if one span matches several types, only the highest-priority one is kept (RRN > ARN > corporate > card > business > … > IP).
- **Offset units**: Rust counts UTF-8 bytes and JavaScript counts UTF-16 code units. Hangul is 3 bytes in UTF-8, so positions are converted to UTF-16 at the WASM boundary.
- If the WASM module is not initialized, the request is rejected (fail-closed). There is deliberately no TypeScript fallback detector, so no path sends unscanned text.

## Stage 2: names and addresses

### Why NER

Names have no fixed shape and no checksum. A rule like "one-character surname + two characters" would also match ordinary words such as "이번 주" (this week), "정말" (really) or "김치찌개" (kimchi stew). A named-entity recognition (NER) model judges from context instead. Stage 1 alone does not find names. On the business document test the NER server masked 46% of names and the current built-in model 77%.

### Built-in model: krpii-ner-ko

At first NER ran only as a separate server, which meant text had to leave for that server. To avoid this I added a small model that runs inside the Worker and the browser. It is the public newmean-ai/pii large model (Apache-2.0), fine-tuned for 3 epochs on about 60,000 Korean sentences. It is 15.5 MB, and training took about 50 minutes on 4 CPU cores.

- **Quantization-aware training**: the shipped model stores weights in 4 bits, in blocks of 32. Training also rounds the weights to 4 bits on every forward pass, and passes gradients through as if there had been no rounding (a straight-through estimator). This is meant to reduce the accuracy lost when a model is quantized only after training. The embeddings were frozen.
- **Keeping existing abilities (knowledge distillation)**: the original model separates many types besides names and addresses. Labeled tokens are trained toward the label, and the rest toward the original model's predicted probabilities, so that it keeps its judgment on the other types.
- **Name swapping**: news sentences (KLUE-NER) contain many famous names. Copies with the names replaced were added so that the model does not memorize particular names.
- **Same input as in deployment**: the gateway covers numbers found by Stage 1 with `#` before calling the model. Numbers were covered the same way in 85% of the dialogue and synthetic training sentences.
- **Context-dependent threshold**: a name is accepted based on the gap between its name score and its "not a name" score. The gap must be at least 0 when a label such as "name:" comes before it or an honorific after it, 1 when it looks like a surname plus two characters, and 2 otherwise. These values were chosen on held-out sentences, not on the test data.
- **Not checking the same text twice**: chat clients resend the whole conversation every time, so the total amount checked would grow with the square of its length. The gateway keeps results in memory for a while, storing only an HMAC-SHA256 value and positions, never the text. Each virtual key has its own entries; sharing them would let response times reveal whether another user had sent the same text.
- **Cost**: about 0.85 ms of CPU time per character, or 0.9 seconds per 1,000. In `balanced` mode the gateway accepts up to 24,000 characters per request, and deploying it to Cloudflare needs a paid Workers plan.

Compared with the previous built-in model (newmean small), name recall on news and review sentences (KLUE) rose from 69.3% to 93.6%, and the share of sentences without names that were wrongly masked fell from 8.8% to 4.3%. The new model was trained on other sentences from the same dataset, so this test favors it. Results on the other tests are in the [results table](#results).

### NER server: KoELECTRA

- Model: `Leo97/KoELECTRA-small-v3-modu-ner` (tag set of the National Institute of Korean Language's Modu corpus).
- Only `PS` (person) → `PERSON`, `LC` (location) → `ADDRESS` and `OG` (organization) → `ORGANIZATION` are used; dates, quantities and other labels are ignored.
- Minimum confidence per type: names 0.75, addresses 0.80, organizations 0.85, higher for types that overlap more with common nouns.
- Because of the 512-token input limit, long text is split into 1,400-character chunks with a 50-character overlap and deduplicated afterwards.
- The server is FastAPI with a `/detect` endpoint. Requests are authenticated with `X-API-Key`, compared in constant time with `hmac.compare_digest`.
- The model is pinned to a Hugging Face commit hash and loaded from `safetensors` only; pickle (`pytorch_model.bin`) can run code on load.
- Regex-based domain rules run alongside: patient IDs, prescription numbers, clinical trial IDs (NCT, KCT), diagnosis codes (only near medical keywords), loan numbers and crypto wallet addresses.

### What using the NER server costs

Workers have a 128 MB memory limit and cannot run the Python and PyTorch this model needs, so KoELECTRA runs separately on Fly.io. With the NER server, text therefore leaves the gateway for a server in Tokyo. This is handled as follows:

- **Data minimization**: numbers already found by Stage 1 are overwritten with `#` of the same length before sending. Because the length is unchanged, offsets returned by NER apply directly to the original. (Blanking them also raised this server's name recall on my own synthetic documents from 62.5% to 69.1%.)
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
- **Nothing is stored**: the mapping lives only in gateway memory and is never written to a database or log. Restoration finishes within the same request, so there is no reason to store it. (The first version did store it, which caused issue 1 below.)

## Scanning the whole request body

In agentic use, more personal data travels in tool results (`tool_result`, database lookups) than in what the user types. At first only text in `messages[].content` was scanned, so this path was missed. Now the gateway **walks the entire request JSON** instead of picking fields, so that new API fields are scanned by default.

| Target | Handling |
|---|---|
| Strings under `messages` and `system` | Stage 1 + NER |
| Other strings (`metadata`, `tools[].description` …) | Stage 1 only (NER on tool descriptions only adds false positives) |
| Numeric values | Checked as strings; replaced by a token string if masked (`{"card": 4532015112830366}` → `"${CREDIT_CARD_001}"`) |
| `tool_calls[].function.arguments` (a JSON string) | Parsed, inner values checked with the same rules, then re-serialized |
| `model` | Masking it would break the call, so the request is rejected with 400 if it is not a well-formed model name or contains personal data |
| Protocol keys such as `type`, `role`, `id`, `signature`; tool names; JSON key names | Not scanned |
| base64 images, PDFs, audio, `data:` URLs, `thinking` blocks | Cannot be scanned; reported in the `X-KrPII-Unscanned` response header |

On the response side, tokens inside tool-call arguments generated by the LLM are restored too, so that tools such as "send an SMS to this number" receive the real value.

## Streaming

A token such as `${RRN_001}` can be split across streaming chunks, which makes chunk-by-chunk restoration unreliable. So when a request contains PII and asks for streaming, the gateway calls the upstream without streaming, restores the full response, and re-emits it to the client as SSE. Requests without PII are streamed through unchanged.

For Anthropic, the first version sent only the completed message, and the official SDK received an empty answer. It now rebuilds the same event sequence as the real stream (`message_start` → per block `content_block_start` / `delta` / `stop` → `message_delta` → `message_stop`).

## Key management and audit log

- Users get a virtual key (`kp_...`) instead of the real LLM key. It is shown once, when issued, and only its SHA-256 hash is stored. Logs use a separate ID (`vk_...`) unrelated to the hash. At first the raw key was used as the KV entry name and written to the audit log, so anyone able to read that storage could have sent requests with it.
- Virtual keys are random values that, unlike passwords, cannot be guessed, so they need no slow hash or salt.
- Where the real LLM key lives depends on the deployment. On Cloudflare it is stored with envelope encryption: a fresh data key encrypts it with AES-256-GCM, and the data key is encrypted with a master key that exists only as a Workers secret. The self-hosted version uses a Docker secret file that only the gateway can read. That file is plain text, protected by directory permissions on the server.
- The audit log keeps values such as counts per PII type, the model, status code and latency, never the original data. Streams that the client drops or the LLM fails midway are logged too.
- Each virtual key has a per-minute rate limit and, on Cloudflare, a daily budget. The budget is held by one Durable Object per key: just before the LLM call, the request's maximum cost (from body size and `max_tokens`) is reserved, and the request is rejected with 429 if that would exceed the limit. After the response, the reservation is settled with the actual token counts. Because the check and the reservation happen in one step, concurrent requests cannot push spend past the limit. Without a price table, a deliberately high price is used so that any error closes the budget early rather than late.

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

Reproduction, remediation and verification for all 8 are in the [security assessment report]({{ '/en/reports/krpii-security-assessment/' | relative_url }}).

I found and fixed more after writing the report: storing raw virtual keys, personal data passing through in the `model` value, missed names and addresses containing zero-width characters, and the [3 issues found by attacking the installation](#backend).

## Tests

| Area | Contents |
|---|---|
| Rust | 42 unit tests, 10 property-based tests (proptest), 2 doc tests |
| Gateway | 294: isolation, tool paths and body traversal, property-based (fast-check), masking, team policies, abuse limits/stream/budget, NER failure and thread pool, Node server, Gemini, key issuing |
| Admin service | 439, on a real PostgreSQL: every combination of role and route, database account permissions, constraints, concurrent requests, logs and retention |
| Integration | 9, with both services running as real processes: policy updates, outages and forced kills, searching for original text, browser use, attack attempts |
| Web page | 23, including masking Excel, CSV and text files with the real model |
| NER server | 16 |
| Fuzzing | 2 cargo-fuzz targets; after the fixes, 700k–950k executions per target with no findings. Failing inputs are kept as seeds and run first |
| CI | 16 GitHub Actions checks, including a fresh Docker Compose installation; cargo/npm/pip audit, CodeQL, gitleaks and zizmor also run weekly |

Property-based tests check rules such as "masking then restoring returns the original", "masked output never contains an original value" and "detected positions always fall inside the text".

## Results {#results}

All configurations are in one table. Values are **recall / precision**; a single value is recall. Recall is the share of personal data masked without leaving a single character; precision is the share of masked text that really was personal data.

| Tool and configuration | Name/address model | **Business documents (headline)** | Names in business documents | Addresses in business documents | Dialogue | Names in news and reviews | Own synthetic documents |
|---|---|---|---|---|---|---|---|
| **KrPII built-in model** (web page, gateway) | 15.5 MB | **84.6% / 98.0%** | 77% | 50% | 89.3% / 94.6% | 93.6% / 98.5% | 97.4% / 99.2% |
| KrPII NER server (gateway) | Separate server | 67.2% / 97.9% | 46% | 1% | 88.9% / 95.9% | 81.0% / 97.9% | 81.9% / 97.7% |
| KrPII rules only (gateway `fast`) | None | 45.2% / 100% | Not detected | Not detected | 54.1% / 100% | Not detected | 57.8% / 98.6% |
| ko-pii default | None (rules) | 78.0% / 89.0% | 61% | 68% | 61.4% / 87.6% | 33.7% / 73.3% | 89.9% / 93.1% |
| ko-pii + Veil model | 143 MB | 97.1% / 99.3% | 98% | 92% | 94.4% / 98.2% | 95.1% / 99.3% | 99.5% / 99.6% |
| Presidio + Korean model | – | 53.8% / 89.0% | 47% | 13% | 67.4% / 81.4% | 79.9% / 96.2% | 70.2% / 96.3% |

The other tools are [ko-pii](https://github.com/Marker-Inc-Korea/ko-pii) and Microsoft Presidio. Each test favors different tools, so the source of the data matters.

| Test | Data | Who it favors |
|---|---|---|
| **Business documents (headline)** | K-PII-Bench, 1,000 synthetic documents by another research team | The most neutral, though built from only 49 templates |
| Dialogue | KDPII, 4,891 sentences | The KrPII built-in model and Veil were trained on other sentences from the same dataset |
| Names in news and reviews | KLUE, 841 sentences with names replaced by ordinary names | The KrPII built-in model and Presidio's Korean model were trained on the same dataset |
| Own synthetic documents | 600 documents I generated | KrPII, because its rules were tuned on this data |

- **The headline figure is 84.6%.** The 97.4% was measured on my own data, so I do not use it as the headline.
- **The 81.9% and 0% for addresses in the security report belong to a different configuration.** The built-in model did not exist at the time of the review, so I measured the NER server configuration on my own synthetic documents: the last cell of the second row. On that data the NER server fully masked 0% of addresses and the built-in model 100%, but on the neutral business documents even the built-in model reached only 50%.
- **ko-pii with the Veil model is the most accurate.** KrPII finds more and wrongly masks less than the ko-pii default, but it finds fewer addresses than even that default (68%).
- I originally measured Presidio with an English model and published low figures (3.1% for names), then measured again with a Korean model and replaced them.

On my own synthetic documents I also checked 538 numbers that look like personal data, such as order numbers. All three KrPII configurations wrongly masked 2.0% of them.

Some rules were changed based on these measurements: adding per-bank account formats raised account recall from 40.6% to 100%, and fixing the card pattern that matched date-shaped order numbers and the bank keywords that matched common words lowered the false-positive rate from 4.8% to 2.0%.

### Evasion test

In the evasion test (10 techniques), zero-width characters, full-width digits, changed separators and inserted spaces went from 0% to 100% after normalization. Look-alike characters, numbers written out in Korean, base64 and split messages remain at 0%. This test covers only numbers and emails.

I tested names and addresses separately, and found and fixed a leak where names and addresses with zero-width characters were missed. The [benchmark post]({{ '/en/writeups/krpii-benchmark/' | relative_url }}) has those results, along with false positive rates, latency, spacing changes and addresses that look like ordinary nouns.

## Limitations

- It does not catch deliberate hiding (look-alike characters, numbers written out in Korean, base64, splitting across messages). It is meant for personal data pasted by mistake.
- It does not handle combinations such as age, gender and district that can identify a person together even though none is personal data alone.
- Even the built-in model fully masked only 50% of addresses in the neutral business document test, and it sometimes takes foreign place names or brands for personal names. The NER server finds the city and district but leaves the street and unit number. 13-digit barcodes starting with `880` are sometimes detected as RRNs.
- In `balanced` mode with the NER server, names, addresses and context are sent to the NER server in Tokyo (the default for new keys, `fast`, does not). Keys with `ner_fail_open` set may send names and addresses unmasked when NER fails.
- The self-hosted version has no daily budget yet. With several gateways, each counts the per-minute limit separately.
- Policy changes and key revocations usually take effect after 10 seconds. If the admin service is down, the old policy and revoked keys keep working for up to 5 minutes.
- The admin pages use HTTP and open only on the local machine by default. Using them from another computer needs an HTTPS proxy in front.
- Personal data in tool call IDs, tool names or JSON key names goes out even under a block policy.
- Budget costs are price-table estimates, and calls that use the real key directly, bypassing the gateway, are not limited.
- Text inside images and PDFs is not scanned. The web page also cannot process `.xls`, `.xlsm` or password-protected files.
- The accuracy of the web page with its table rules included has not been measured yet.
- I have not been able to measure on real customer documents.
- I confirmed live LLM calls with Gemini (`gemini-3.5-flash-lite`) and Anthropic (`claude-haiku-5-5`): fake personal data was masked on the way out and restored in the answer, with and without streaming. OpenAI has been tested only against a mock server.
