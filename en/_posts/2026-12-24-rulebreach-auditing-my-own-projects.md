---
title: "I built a testing tool and found 20 vulnerabilities in five of my own projects"
summary: "Writing down the rules each service must keep, testing them, and finding issues the automatic scan missed"
lang: en
order: 3
permalink: /en/writeups/rulebreach-auditing-my-own-projects/
alt_url: /writeups/rulebreach-auditing-my-own-projects/
redirect_from: /en/writeups/ruleproof-auditing-my-own-projects/
---

- Targets: five projects I built myself
- Tool: rulebreach (my own testing tool; the code is private)
- Result: 20 issues confirmed by attack (6 high, 9 medium, 5 low)
- Status: 13 confirmed blocked in a fixed copy, and all 5 issues in personal project 4 fixed in the live service
- Tested on: 2026-12-24
- AI was used

> **What this post leaves out**
>
> Project names are replaced with numbers and the code is rewritten. Four issues involving other users' data (4-1 to 4-4) are published only after the fix was applied to the live database.

Contents

* TOC
{:toc}

## Overview

I built rulebreach, a tool that attacks an isolated copy of a web app and reports what needs fixing. Then I used it on five projects I had built earlier.

It confirmed 20 issues in four of the projects and none in the fifth. For each one, I explain below why the code was written that way and how it should be fixed. At least 8 of the 20 were missed by the automatic scan, which sends a fixed set of attacks. They **only appeared when I wrote down a rule that service must keep** and tested it.

## Why I built it

A typical scanner looks for problems that look alike in every service, such as SQL injection. Rules like "a coupon can only be used once" or "a deletion request must remove everything" differ from service to service, and a scanner does not know them.

So I put both approaches in one tool.

| | Automatic scan | Rule scenarios |
|---|---|---|
| Question | Do well-known attacks work? | Can this service's rules be broken? |
| Setup | Only how to run the app | Normal use and an attack for each rule |
| Good at finding | Injection, missing settings, common access issues | Business rules, personal data handling, usage limits |

The automatic scan started with 52 attacks and grew to 77 while I was testing the projects.

## How it works

![Write down the authorized scope, start a copy with no internet access, compare normal use with an attack to reach a verdict, then retest with the same attack after fixing]({{ '/assets/img/rulebreach-flow-en.svg' | relative_url }})

### Writing a rule as a scenario

Each scenario tests one rule. The example below was made up for this post and is not one of the issues I found.

```yaml
rule: Only the author can read a note
control:                      # normal use: the author reads their own note
  steps:
    - send: {post: /api/notes, json: {text: hello}, as: User A, keep: {note: id}}
    - send: {get: "/api/notes/{% raw %}{{note}}{% endraw %}", as: User A, name: own note}
  expect: [{answer: {of: own note, status: 200}}]
attack:                       # attack: another user reads the same note
  steps:
    - send: {post: /api/notes, json: {text: hello}, as: User A, keep: {note: id}}
    - send: {get: "/api/notes/{% raw %}{{note}}{% endraw %}", as: User B, name: other's note}
  reached: [{answer: {of: other's note, status: [403, 404]}}]
  broken_when: [{answer: {of: other's note, status: 200}}]
```

### Verdicts without guessing

Looking suspicious is not enough. The attack has to produce a result that normal use does not.

| Verdict | Meaning |
|---|---|
| Broken | The attack produced a result that normal use did not |
| Held | The attack reached the feature but was blocked |
| Not tested | The app did not start, normal use failed, or the attack never reached the feature |

The third verdict matters. An attack also fails when the app is down, so with only two verdicts, **something that was never tested would look safe.** It happened this time too: one scenario could not run because of an environment error. It was reported as "not tested" instead of "held", so I knew to run it again.

### Safeguards

- It does not run unless the authorization and scope are written down.
- It only attacks a local copy with no internet access. No requests were sent to live services.
- Apps that need an external service were connected to a fake server imitating the features they use.
- It does not send delete requests.

## What I found

I use numbers instead of project names. The code is rewritten with different names and keeps only what is needed to show the cause.

| Project | What it is | High | Medium | Low | Total |
|---|---|---|---|---|---|
| Personal project 1 | A web app that turns an uploaded file into a report | 1 | 2 | 2 | 5 |
| Personal project 2 | A store app shared by many shops | 1 | 3 | 1 | 5 |
| Personal project 3 | A gateway in front of LLM APIs | 2 | 2 | 1 | 5 |
| Personal project 4 | An app that stores data on a server | 2 | 2 | 1 | 5 |
| Personal project 5 | An app that stores data only on the device | 0 | 0 | 0 | 0 |
| **Total** | | **6** | **9** | **5** | **20** |

The tool also found packages with publicly known vulnerabilities. I did not check whether the projects use the vulnerable features, so they are not in these numbers. I also reviewed the automatic results and dropped one that came from the test web server, not from the app.

## Personal project 1: report generator

A Python app that analyzes an uploaded CSV and shows the result on screen and as a PDF.

### 1-1. Paid features open without paying (high)

CWE-602 · fix confirmed in a copy. The original code stays as it is, because the app does not take real payments

**What was wrong.** A query value in the URL decided whether paid features were open. Visitors can change the URL however they like.

```python
unlocked = request_query.get("unlocked") == "1"
if unlocked:
    show_uploader()
```

**Why it happened.** The code treated a value in the URL as proof of payment. That value can say which screen to show, but the server never checked that a payment had been made.

**How to fix it.** Look up the order with the payment provider from the server, and check its status, its amount and whether it was already used. Store the result on the server and have the screen read only that.

```python
payment = payment_api.get(order_id)          # the server asks the provider directly
if payment.status == "paid" and payment.amount == PRICE and not is_used(order_id):
    save_entitlement(user_id, order_id)
unlocked = has_entitlement(user_id)
```

### 1-2. A value in the uploaded file puts a server image into the PDF (medium)

CWE-73 · fix confirmed in a copy

**What was wrong.** `Paragraph` in the PDF library ReportLab does not simply print text. It interprets tags such as `<b>` and `<img>`. Values from the file were passed in as they were, so an image tag inside a value read a file path on the server.

```python
story.append(Paragraph(f"Most common answer: {top_answer}", style))   # parsed as markup
```

**Why it happened.** Free-text answers already went through `escape()`. Question titles and the most common answer did not, although they come from the same uploaded file. They look like fixed choices, which makes them easy to overlook.

**How to fix it.** Escape every value from the file right before it goes into `Paragraph`, whatever kind it is. Put this in one function so that no caller has to remember it.

```python
from xml.sax.saxutils import escape

def text_paragraph(value, style):
    return Paragraph(escape(str(value)), style)
```

### 1-3. One answer with special characters stops the PDF (low)

CWE-116 · fix confirmed in a copy

**What was wrong.** The cause is the same as 1-2. If a value contains an unclosed angle bracket, `Paragraph` raises an exception while parsing it. An ordinary answer with no bad intent can trigger this.

**How to fix it.** The escaping in 1-2 solves this too. The app should also catch the exception and show a message in case the PDF fails for another reason.

### 1-4. Formulas can run in the downloaded table (medium)

CWE-1236 · not fixed yet

**What was wrong.** When a value starts with `=`, `+`, `-` or `@`, Excel reads it as a formula instead of text. Values from the uploaded file stayed unchanged in the downloaded CSV.

**Why it happened.** The app has no CSV export code of its own. The component that draws the table comes with a download button, so values could leave through a path that does not appear in the app's code.

**How to fix it.** Turn off the built-in button and provide a download that puts an apostrophe in front of values starting with a risky character. Apply it only to text, so that negative numbers in numeric columns are not changed.

```python
def csv_safe(value):
    if isinstance(value, str) and value.startswith(("=", "+", "-", "@", "\t", "\r")):
        return "'" + value
    return value
```

### 1-5. Missing browser security headers (low)

CWE-693, CWE-1021 · not fixed yet

**What was wrong.** Responses had no `Content-Security-Policy` or `X-Content-Type-Options`. Another site could embed the page invisibly, and any script injection would do more damage. The framework does not add these headers by default, and nothing else set them.

**How to fix it.** Add them to every response in the front server or the deployment settings. Personal projects 2 and 4 had the same issue, and the fix is the same.

```text
Content-Security-Policy: default-src 'self'; frame-ancestors 'none'
X-Content-Type-Options: nosniff
```

This is the simplest example. A real policy has to allow the scripts and external addresses the app uses, and an app shown inside another service needs that service's address in `frame-ancestors`.

## Personal project 2: store app

A TypeScript app that collects responses and emails from store visitors and shows them to the shop owner.

### 2-1. One visitor can use up a shop's monthly limit (high)

CWE-799 · fix confirmed in a copy

**What was wrong.** Free shops can receive a fixed number of responses per month. The code counted only the shop's total and never looked at who was sending. If one person fills the limit in a short time, other visitors' responses are not saved.

```ts
const used = await countThisMonth(shop);
if (used >= FREE_LIMIT) return json({ ok: true, limited: true });
await saveResponse(shop, body);
```

**Why it happened.** The limit was written as a pricing feature. Visitors who are not logged in can also raise this number, so it can be used as an attack.

**How I fixed it.** I added a separate limit on how many responses one visitor can save in 24 hours. The checks and the save run inside a per-shop lock, so requests sent at the same time cannot all pass.

```ts
await db.transaction(async (tx) => {
  await tx.lock(shop);
  if ((await tx.countLast24h(shop, visitorKey)) >= VISITOR_LIMIT) return null;
  if ((await tx.countThisMonth(shop)) >= FREE_LIMIT) return null;
  return tx.saveResponse(shop, visitorKey, body);
});
```

There is no login, so visitors are told apart by IP. The IP itself is not stored, only a hash that differs per shop. If the proxy in front overwrites the visitor's IP, everyone looks like one person, so check the value that actually arrives first. This does not stop an attack that uses many IPs.

### 2-2. A formula in the email field stays in the CSV (medium)

CWE-1236 · fix confirmed in a copy

**What was wrong.** The email check only looked for an `@` and a dot, so values starting with `=` passed. The function that builds the CSV handled only commas, quotes and line breaks.

```ts
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function csvCell(value: string) {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}
```

**Why it happened.** Producing valid CSV and producing CSV that is safe in Excel are different jobs, and only the first was done. Excel still reads a quoted value as a formula. A visitor enters the value and the shop owner opens the file, so the harm falls on someone else.

**How to fix it.** As in 1-4, put an apostrophe in front of risky values, then apply the CSV quoting.

```ts
function csvCell(raw: string) {
  const value = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}
```

### 2-3. Personal data is not deleted if the email's letter case differs (medium)

CWE-178 · fix confirmed in a copy

**What was wrong.** The email was stored exactly as the visitor typed it, and deletion looked for an exact match. If the stored value has capital letters and the deletion request arrives in lowercase, zero rows are deleted.

```ts
await db.response.deleteMany({ where: { shop, email } });   // the case has to match too
```

**Why it happened.** The stored value comes from the visitor and the value in the deletion request comes from the store platform, but the code assumed both look the same. Deleting zero rows is not an error, so nothing revealed it.

**How to fix it.** Normalize the email with the same function when storing and when searching, and convert the values already stored. Do the same for data access requests.

```ts
const normalizeEmail = (s: string) => s.trim().toLowerCase();
```

In the copy, I confirmed the fix with a case-insensitive search.

### 2-4. A failed deletion is reported as a success (medium)

CWE-755 · fix confirmed in a copy

**What was wrong.** If a database error occurred while handling a deletion request, the app still answered 200. The store platform then considers the request done and does not send it again.

```ts
try {
  await deleteCustomerData(payload);
} catch (err) {
  console.error(err);
}
return new Response();   // 200 even after a failure
```

**Why it happened.** The code always answered 200 so that requests already handled would not be sent again. Failed requests were counted as handled too.

**How to fix it.** Answer 500 on failure so that the request is sent again. Receiving the same request twice is harmless as long as the result is the same, and deletion already works that way.

```ts
} catch (err) {
  console.error(err);
  return new Response(null, { status: 500 });
}
```

### 2-5. Missing browser security headers (low)

CWE-693, CWE-1021 · not fixed yet. The cause and the fix are the same as in 1-5.

## Personal project 3: LLM gateway

A TypeScript server that finds personal data in requests to an LLM, replaces it with tokens, and restores the original values in the answer. All five issues were found by rule scenarios, not by the automatic scan.

### 3-1. Messages starting with certain characters are skipped entirely (high)

CWE-184 · fix confirmed in a copy

**What was wrong.** Binary content such as images does not need scanning, so `data:` URLs are skipped. But the code only checked whether a value **starts with** `data:`. Ordinary text starting that way was sent without being scanned, and it also passed the setting that blocks requests containing personal data.

```ts
if (value.startsWith("data:")) {
  skipped.add("data-url");
  return;                       // this string is not scanned
}
```

**Why it happened.** The condition should have been "is this binary?" but was written as "does this start like binary?". The blocking setting relies on how much personal data was found, so personal data in text that was never scanned counted as zero.

**How I fixed it.** A value is skipped only in the specific fields that hold data URLs, and only when the whole value is a base64 data URL. All other text is scanned even if it starts with `data:`, so the blocking setting works as intended.

```ts
const DATA_URL_FIELDS = new Set(["url", "image_url", "file_data"]);
const DATA_URL = /^data:[\w.+-]+\/[\w.+-]+;base64,[A-Za-z0-9+/]*={0,2}$/;

if (DATA_URL_FIELDS.has(key) && DATA_URL.test(value)) { /* skip */ }
```

### 3-2. Scanning is skipped based on the field name alone (high)

CWE-200 · fix confirmed in a copy

**What was wrong.** Fields defined by the LLM API, such as `id`, `role` and `index`, are not personal data, so they are skipped. This list was applied at **every depth** of the request body. App developers choose the argument names for tool calls, so if an argument happened to be called `id`, even a resident registration number inside it was not masked.

```ts
const SKIP_KEYS = new Set(["id", "role", "type", "index", "detail" /* ... */]);

function visit(key: string, value: unknown) {
  if (SKIP_KEYS.has(key)) return;   // ignores where the key is
  // ...
}
```

**Why it happened.** The code walks the whole body so that new fields are not missed, and the exception list was applied to the whole body along with it. The same name can mean different things in different places.

**How I fixed it.** Names are skipped only in the places the API defines. Inside tool arguments, `metadata` and other places where users choose the names, the exceptions are off and every value is scanned.

```ts
const FREE_FORM_KEYS = new Set(["input", "arguments", "metadata"]);

function visit(key: string, value: unknown, freeForm: boolean) {
  if (!freeForm && SKIP_KEYS.has(key)) return;
  const inner = freeForm || FREE_FORM_KEYS.has(key);
  // pass `inner` on to the nested values
}
```

### 3-3. One company's API key is sent to another company (medium)

CWE-522 · not fixed yet

**What was wrong.** The gateway keeps the real keys for LLM companies and gives users substitute keys. The chat route checked which company a key belongs to, but the model list route did not. Requesting the list with a key for company A sent company A's real key to company B.

```ts
router.post("/chat", (c) => {
  if (c.key.provider !== "B") return badRequest();
  return callProviderB(c.realKey);
});
router.get("/models", (c) => callProviderB(c.realKey));   // no check
```

**Why it happened.** The check was written separately in each route. The model list only passes data through, so a missing check there is easy to overlook.

**How to fix it.** Move the check to the authentication step so that it covers every route to that company, including ones added later.

```ts
router.use("*", authenticate, requireProvider("B"));
```

### 3-4. Usage is not recorded when the client disconnects mid-answer (medium)

CWE-770 · not fixed yet

**What was wrong.** Usage of a streamed answer was recorded in `flush()`, which runs when the stream ends normally. If the client disconnects first, `flush()` does not run and nothing is counted against the daily budget. The answer generated so far is still billed.

```ts
new TransformStream({
  transform(chunk, controller) { controller.enqueue(chunk); readUsage(chunk); },
  async flush() { await recordUsage(); },   // runs only if the stream finishes
});
```

**Why it happened.** Usage arrives at the end of the stream, so recording it afterwards seems natural. The case where the stream is cut off was not handled separately.

**How to fix it.** Reserve the maximum possible cost from the budget before sending the request, then replace it with the real cost at the end. If the client disconnects, the reservation stays, so the budget cannot be avoided.

```ts
const hold = await budget.reserve(keyId, maxCost(model, inputTokens, maxTokens));
if (!hold.ok) return tooManyRequests();
// when the stream finishes normally
await budget.settle(hold.id, actualCost);
```

### 3-5. Restored personal data can end up in an external URL (low)

CWE-201 · not fixed yet

**What was wrong.** Tokens in the answer were all restored, wherever they appeared. If the model is tricked by instructions hidden in a document and puts a token into an image URL, the gateway fills that spot with real personal data. If the app receiving the answer displays images automatically, the value is sent to the server in that URL.

```ts
text.replace(TOKEN, (t) => mapping[t] ?? t);   // restores inside URLs too
```

**Why it happened.** The code assumed that only the user sees the answer. An answer containing a URL can trigger an outside request the moment it is displayed. I rated this low because the model has to be tricked and the app has to load images automatically.

**How to fix it.** Do not restore tokens inside URLs.

```ts
const URL_OR_TOKEN = /https?:\/\/[^\s)"'<>]+|\$\{[A-Z0-9_]+_\d{3,}\}/g;
text.replace(URL_OR_TOKEN, (m) => (m.startsWith("http") ? m : mapping[m] ?? m));
```

## Personal project 4: an app that stores data on a server

An app for sharing items by link, without logging in. It had no server code of its own: the screen read and wrote a Supabase table directly. Issues 4-1 to 4-4 all came from **row level security (RLS) policies that allowed every row**. I am publishing these details after applying the fix to the live database.

### 4-1. Anyone can read everyone's data without a link (high)

CWE-863 · fix applied to the live database

**What was wrong.** Only people who received a link were meant to see an item, but the read policy allowed every row. With the public key found in the page's code, anyone could query the whole table. The result included the secret value that identifies each item's owner.

```sql
create policy "read" on items for select using (true);
```

**Why it happened.** The ID in the link is a random UUID, so the design assumed that only someone who knew the ID could see the item. The screen always asked for one row by ID, but that condition existed only in the screen's code, not in the policy. Even with RLS turned on, a condition of `true` opens every row.

**How I fixed it.** I removed every policy and permission that gave direct access to the table. A function now takes an ID and returns that one row, without the secret value.

```sql
revoke all on table items from public, anon, authenticated;

create function get_item(p_id uuid)
returns table (id uuid, title text, note text)
language sql stable security definer set search_path = ''
as $$ select i.id, i.title, i.note from public.items i where i.id = p_id $$;
```

A `security definer` function runs with its creator's permissions, so keep its columns and conditions narrow and fix its `search_path`.

### 4-2. One request can change everyone's data (high)

CWE-862 · fix applied to the live database

**What was wrong.** The update policy allowed every row as well. Sending a broad condition instead of an ID changed several people's rows at once.

```sql
create policy "update" on items for update using (true) with check (true);
```

**Why it happened.** The same reason as 4-1. The screen decided which row to change, and the database did not check.

**How I fixed it.** Removing the table permissions in 4-1 also closed direct updates. Changes now go only through functions, one for each allowed action, as in 4-3 and 4-4.

### 4-3. Someone else can change a value that was already set (medium)

CWE-639 · fix applied to the live database

**What was wrong.** The person who received the link was meant to set a value only once, but a request sent directly could change it again.

**Why it happened.** The "only once" rule existed only on the screen. The input was hidden after the value was set, but the database knew nothing about the rule.

**How I fixed it.** The function changes only rows where the value has not been set. The check and the update are one statement, so only one of two simultaneous requests succeeds.

```sql
update public.items set note = p_note, submitted_at = now()
where id = p_id and submitted_at is null;
```

### 4-4. People other than the owner can change the content and completion status (medium)

CWE-639 · fix applied to the live database

**What was wrong.** Someone who received the link could change the title or mark the item as complete.

**Why it happened.** A secret value identifying the owner was stored but never checked on updates. The policy also did not reflect that different people may change different columns.

**How I fixed it.** An item can be marked complete only when the secret value matches. There is no function for changing the title after creation.

```sql
update public.items set completed_at = now()
where id = p_id and owner_token = p_owner_token and completed_at is null;
```

### 4-5. Missing browser security headers (low)

CWE-693, CWE-1021 · fix deployed to the live site. The cause and the fix are the same as in 1-5.

## Personal project 5: an app that stores data only on the device

No issues were found. It has no server or login, so there is little for someone else to attack. This means the attacks I sent did not work, not that the app is guaranteed to be safe.

## What I learned

- **A value the visitor can change is not proof.** Check payments and permissions against records the server holds. (1-1)
- **The database does not know the screen's rules.** The database or server has to check who can change which rows and columns. (4-1 to 4-4)
- **Keep exceptions as narrow as possible.** When adding a rule that skips something, also test the values it must not skip. (3-1, 3-2)
- **Handle a value again at every place it leaves.** A value that is safe on screen is read differently in a PDF, in Excel or in a URL. (1-2, 1-4, 2-2, 3-5)
- **Keep checks in one place.** If every caller has to write the check, one will eventually miss it. (1-2, 3-3)
- **Failing and disconnecting are flows too.** Some of the code was correct only when everything finished normally. (2-4, 3-4)

## Attacking again after a fix

rulebreach sends **the same attack to the same place** in the fixed code and compares the results. It says "fixed" only when the attack reached the feature and was blocked. If the app stopped or the attack never got there, it says it cannot tell.

So far I have fixed 13 issues (1-1 to 1-3, 2-1 to 2-4, 3-1, 3-2 and 4-1 to 4-4) in a copy and confirmed that the same attacks are blocked. The fixes for 4-1 to 4-4 are also applied to the live database, where I confirmed that reading the table with the public key is refused. The fix for 4-5 is deployed, and I confirmed that the live site sends the headers. The other 6 have not been retested yet. Any fix shown for them is a proposal that I have not put into the app.

## How well does the tool detect issues?

I also measured it on public apps that are vulnerable on purpose. These are the results from December 24, 2026.

| App | First run | After improving the tool |
|---|---|---|
| DVWA (14 challenges) | 3 | 9 |
| crAPI (15 web challenges) | 0 | 10 |

**The numbers on the right were measured after I improved the tool based on the first results**, so they are not the detection rate to expect on an unfamiliar app. The numbers on the left are closer to that.

To see how many false alarms it raises, I ran it on Gitea, an app in real-world use. Over about 16,000 requests it reported only two things, no limit on login attempts and missing security headers. It raised no false injection or access control findings.

## Limitations

- It is still weak at finding problems in password resets, one-time code bypasses, cryptography and deserialization.
- This round did not test race conditions, real payment flows, email and text messages, or server and network configuration.
- External services were imitated, so their real rate limits and bot protection are not reflected.
- Scenarios only test the rules that were written down. A rule I did not think of is not tested.

## Next steps

1. Deploy the fixes for the high-severity issues 2-1, 3-1 and 3-2 first, then fix the rest.
2. Retest with the same attacks.
3. Update this post with the retest results.

## Use of AI

I used AI to develop the tool, run the tests and write this post.
