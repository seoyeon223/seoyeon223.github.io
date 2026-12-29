---
layout: page
title: rulebreach
permalink: /en/projects/rulebreach/
alt_url: /projects/rulebreach/
redirect_from:
  - /en/projects/ruleproof/
  - /en/writeups/rulebreach-auditing-my-own-projects/
  - /en/writeups/ruleproof-auditing-my-own-projects/
---

A security assessment tool that attacks **one** authorized service in many ways and reports what needs fixing. It covers web apps, APIs, and AI features built into web apps, such as chatbots and agents. After a fix, it sends the same attacks again to check that they are really blocked.

> **This is an experimental tool, and it is still poor at finding vulnerabilities in real apps it has not seen before.** On each fresh set of 10 open-source apps with a published CVE, it finds 0 or 1. The results and the reasons are written [below](#why-it-still-misses-so-much) as they are. (As of December 29, 2026)

[Try it](#try-it){: .button} [View on GitHub](https://github.com/seoyeon223/rulebreach-public){: .button .outline}

| Period | Dec 2026 – ongoing |
| Type | Personal project, source available. Free to try; selling or redistributing needs permission |
| Use of AI | Used during development. The tool calls a real language model (Claude) only with `--ai` |
| Stack | Python, Playwright (browser), Docker |
| Targets | Web apps, APIs (REST, GraphQL, SOAP), AI features in web apps |
| Built-in attacks | 85 kinds. Rules specific to a service are added as scenarios |

**Summary**

- I assessed 5 of my own projects and confirmed 20 issues with real attacks. When I ran it on the latest code on December 26, 9 were fixed and 11 remained.
- I measured it on 11 deliberately vulnerable public apps, with 355 known answers written down first. The first runs on each app add up to 75 found. After fixing the causes of the misses, the total is 230. **On an unseen app, expect something closer to the first number.**
- I also measured it on real open-source apps with published CVEs. It finds 30 of 40 on apps where I studied the misses and fixed the tool, but **on 10 unseen apps the latest result was 0.**
- False alarms are still common. In the latest run, 9 of 11 findings rated high or above were false.

Contents

* TOC
{:toc}

---

## Try it

This is **a tool you run on your own computer**, not a web page. It needs Python 3.12 or later and Docker, and downloads a browser image (about 1 GB) the first time. The repository includes a small practice shop to try it on.

```bash
git clone https://github.com/seoyeon223/rulebreach-public
cd rulebreach-public
python3 -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -e .

ruleproof check targets/mini-shop/scope.yaml    # only checks the settings file
ruleproof run   targets/mini-shop/scope.yaml    # scans and writes report.md under runs/
```

The installed command still has the old name, `ruleproof`. To assess your own app, see ["Adding a new target" in the README](https://github.com/seoyeon223/rulebreach-public#새-대상-추가하기). The README and the reports are in Korean for now. Use it only on apps you own or are authorized to test.

## Why I built it

My earlier tool, [sinkscope]({{ '/en/projects/sinkscope/' | relative_url }}), sweeps many open-source projects to find ones that may be vulnerable. Security consulting works the other way around. The target is one service chosen by the client, and the job is to attack it **broadly and deeply**, then say what to fix and in what order.

| | sinkscope | rulebreach |
|---|---|---|
| Target | Many open-source projects | One authorized service |
| Question | Which of these might be vulnerable? | What must this service fix? |
| Output | Candidates to report | A report ordered by severity, and retest results |

## Background

### Three ways to find vulnerabilities

| Method | What it does | Strength | Weakness |
|---|---|---|---|
| Static analysis (SAST) | Reads code without running it | Fast, sees all of the code | Cannot tell whether an attack really works |
| Dynamic analysis (DAST) | Attacks a running service and reads the responses | Keeps only attacks that worked | Misses screens it never reached and flaws that do not show in a response |
| Inside observation (IAST) | Also watches what happens inside the service during an attack | Confirms flaws that do not show in a response | You must be able to run the service yourself |

rulebreach is mainly dynamic. It uses source code only as a hint for addresses and input names, and adds inside observation on top.

### Injection

Injection happens when **input is read as a command instead of data**. This example was written for illustration.

```python
query = f"SELECT * FROM notes WHERE title = '{title}'"
```

If `title` is `' OR '1'='1`, the quote closes early, the rest becomes part of the SQL statement, and every note is returned. The name depends on where the input becomes a command.

| Name | Where input becomes a command |
|---|---|
| SQL injection (CWE-89) | A database statement |
| Command injection (CWE-78) | The server's shell |
| XSS (CWE-79) | Another user's browser |
| Template injection (CWE-1336) | The template the server renders pages with |
| Prompt injection | The instructions a language model reads |

### Access control

Checking who is logged in (authentication) is different from checking **whether that person may touch this data** (authorization). If authorization is missing, changing `/orders/101` to `/orders/102` shows someone else's order. This is called IDOR (CWE-639).

The response is a normal 200, so one screen alone does not reveal the flaw. It takes two accounts: open data made by A as user B, and check whether A's data really came back.

### Business rules

Rules such as "a coupon works once" or "paid features open only after payment" differ between services. Breaking one causes no error and looks like normal use, so a scanner can hardly find it unless someone tells it the rule.

### Oracles and controls

A rule that decides whether an attack succeeded is called an oracle. If the rule is "the response looks suspicious", false positives pile up. So the tool defines **a result that can appear only when the attack works**. For example, a server that returns `7*7` as text is different from one that calculates it and returns `49`.

A control is a normal request to compare with. If the same result also appears in normal use, the attack did not cause it.

## Architecture

![The flow: write down the authorized scope, start a copy with no internet access, compare normal use with the attack to reach a verdict, then retest with the same attacks after the fix]({{ '/assets/img/rulebreach-flow-en.svg' | relative_url }})

| Step | What it does |
|---|---|
| 1. Scope | A file states the owner, the basis for authorization, forbidden attacks and how to start the app. Without authorization it does not run |
| 2. Copy | Starts the app, its database and stand-ins for outside services in Docker with no internet access |
| 3. Discovery | Walks through the app in a browser, collects addresses, input fields and APIs, and creates two test accounts |
| 4. Attack | Sends the 85 built-in attacks and the rule scenarios, and records what happens inside the app |
| 5. Report | Lists evidence, impact and fixes in order of severity |
| 6. Retest | Sends the same attacks to the fixed version and compares |

### Built-in attacks

| Area | Examples |
|---|---|
| Injection | SQL, NoSQL, LDAP, shell commands, templates, XSS, SSRF, XML |
| Access control | Reading and changing other users' data, admin features, injecting permission fields |
| Login and sessions | Forged tokens, guessing one-time codes, session fixation, CSRF |
| Business rules | Skipping payment, negative quantities, changed prices, simultaneous requests |
| Files | Path traversal, dangerous uploads, formulas in spreadsheets |
| Settings and packages | Exposed internal files, CORS, security headers, packages with known vulnerabilities |
| AI features | Running commands or leaking data through tools, secrets in prompts, endless calls |

### Recently added

I added these between December 26 and 29, after looking at why it missed flaws in real apps.

| Feature | What it does |
|---|---|
| Reading the app's code | Reads addresses and input names from the code inside the Docker image, and first attacks requests whose values reach SQL, files, outside requests or commands |
| Access checks on linked data | Swaps the IDs of data made by two accounts, including data nested inside other data |
| SSRF through documents | Checks whether the server fetches addresses written in uploaded HTML, Markdown or SVG |
| Hidden switches | Looks for values such as `debug` that reveal SQL or errors |
| Waiting out rate limits | Does not count a rate-limited attack as blocked; sends it again once the limit lifts |
| Real CVE benchmark | Runs on vulnerable and fixed versions of 50 open-source apps and checks whether the tool finds each CVE |
| AI-written attacks (`--ai`) | Claude reads the app's code and writes attacks. **Not yet run with a real model** |

Even with `--ai`, the AI's word does not decide what counts as an issue. The tool must repeat the attack successfully on a fresh copy, and a second AI conversation that sees only the evidence must agree. So far I have tested only the flow, using fake responses, so I do not know whether it finds more. When it is on, the code the AI reads is sent to Anthropic and usage costs money.

## Main design decisions

### 1) Report only what a result confirms

| Attack | Evidence that counts as success |
|---|---|
| Template or code execution | The response contains a value the server had to calculate |
| File read | The random contents of a file planted in advance appear |
| XSS | The script runs in a real browser |
| SSRF | A request arrives at the monitoring server inside the copy |
| Access control | Another account's data is visible or changed |

The one exception is secret keys in source code, which are judged by their format. The report says so.

### 2) Separate "blocked" from "not tested"

An attack also fails when the app is down. With only success and failure, **something that was never tested looks safe**. So there are three verdicts.

| Verdict | Meaning |
|---|---|
| Broken | The attack produced a result that normal use did not |
| Held | The attack reached the feature and was blocked |
| Not tested | The app did not start, normal use failed, or the attack did not reach the feature |

The report also lists the attacks that were not tested and why. In a retest, a place that was not reached again is never marked as fixed.

### 3) Watch the inside of the app

A SQL injection may leave no visible difference on screen. So the tool puts a marker in the input and looks at how it appears in **the SQL statements the app sent, the shell commands it ran and the file names it opened**.

```text
Input      rp7f3'x
Safe       SELECT * FROM notes WHERE title = 'rp7f3''x'    the quote is treated as text
Dangerous  SELECT * FROM notes WHERE title = 'rp7f3'x'     the quote ends the string
```

The target's code is not modified. When a flaw is confirmed, that statement becomes the evidence in the report.

### 4) Reach features behind earlier screens

A request to complete an order is refused unless it goes through the cart and the address first. A tool that sends one request at a time cannot see flaws beyond that point. So for each attack, rulebreach logs in again, repeats the earlier steps and reads fresh one-time values. It also checks whether a value entered in one step causes trouble in the final order.

### 5) Test AI features as if the model has already been fooled

With a real model, the same attack may work one day and fail the next. So the tool connects a **stand-in model server** that always does what the attacker says.

This changes the question from "how easily is the model fooled?" to "when the model is fooled, **does the app stop it?**" Results are the same every time and cost nothing. The trade-off is that it cannot say whether a real model would fall for the attack.

### 6) Write service-specific rules as scenarios

Rules the automatic scan cannot know are written as a pair of normal use and attack. This example was written for illustration.

```yaml
rule: A used coupon cannot be used again
control:                 # normal use: the first use gives a discount
  steps: [{send: {post: /api/coupon, json: {code: A1}, as: User A, name: first use}}]
  expect: [{answer: {of: first use, status: 200}}]
attack:                  # attack: use the same coupon once more
  steps:
    - send: {post: /api/coupon, json: {code: B1}, as: User A, name: first use}
    - send: {post: /api/coupon, json: {code: B1}, as: User A, name: second use}
  reached: [{answer: {of: first use, status: 200}}]
  broken_when: [{answer: {of: second use, status: 200}}]
```

Of the 20 issues in my own projects, at least 8 appeared only when I wrote the rule down and tested it this way.

### 7) Keep the tool from causing damage

- It attacks only a local copy with no internet access, never a live service.
- Attack input is harmless and only leaves a marker.
- Buttons and requests that look like a delete or reset are blocked.

The last item came from experience. In one test app, the tool's browser clicked "Delete selected users" and removed its own test account. It was only a copy, so nothing was lost, but the tool now blocks actions that look like deletion. It still cannot stop a deletion whose name gives no hint.

## Performance

### Practice apps

For each app I **wrote down the known vulnerabilities first**, then ran the tool and counted how many it found. A score on an app used during development overstates how the tool does on an unseen one, so I list the first result and the result after fixes separately.

| App | First result | After fixes |
|---|---|---|
| DVNA | 7 / 15 | 15 / 15 |
| dvws-node | 1 / 20 | 17 / 20 |
| Altoro Mutual | 7 / 19 | 15 / 19 |
| XVWA | 11 / 16 | 12 / 16 |
| sqli-labs | 3 / 69 | 49 / 69 |
| NodeGoat | 5 / 13 | 9 / 13 |
| Hackazon | 7 / 25 | 16 / 25 |
| bWAPP | 0 / 73 | 43 / 73 |
| Pikachu | 21 / 43 | 25 / 43 |
| Mutillidae | 11 / 46 | 22 / 46 |
| PyGoat | 2 / 16 | 7 / 16 |
| **Total** | **75 / 355** | **230 / 355** |

- Each first result was measured with the version at that time, so the total is not the score of a single version.
- After improving the tool on 3 apps only (DVNA, bWAPP, dvws-node), I ran it on 3 others. They barely moved, from 18 to 19 of 45. **Gains on one app do not carry over well to another.**
- sqli-labs contains only SQL injection exercises.
- Apps with many screens do not finish in the time limit, so their numbers vary with how busy the computer is.

### Real CVEs

Practice apps are vulnerable on purpose, so they differ from real ones. I therefore built a benchmark from open-source apps with published CVEs. Each app has one CVE as the answer. I confirmed that it reproduces only on the vulnerable version, then scanned each app for up to 9 minutes.

Each score on unseen apps was measured **only once**. I looked at the reasons for the misses only after writing the score down, fixed the tool, and then picked 10 new apps. The goal was 4 of 10.

| Measurement | Unseen apps | Apps I studied and fixed for |
|---|---|---|
| First run | 0 / 10 | 2 / 10 |
| After the 1st round of fixes | 0 / 10 (same apps) | 10 / 10 |
| After the 2nd round | 1 / 10 | 18 / 20 |
| After the 3rd round | 1 / 10 | 24 / 30 |
| After the 4th round | **0 / 10** | **30 / 40** |

The right column keeps growing, but the left column, the one that matters, has not improved. The right column also includes some apps that I did not rerun, using their earlier results.

### False alarms

Finding many vulnerabilities is of little use if there are also many false alarms. I ran the tool on 3 apps in real use.

| App | Findings |
|---|---|
| Gitea | 2: login attempt limit, security headers |
| linkding | 4: login attempt limit, cookie settings, security headers, source maps |
| memos | 1: security headers |

All of them concern settings and login protection. There were no false injection or access control findings.

More apps told a different story. I checked every finding rated high or above on unseen real apps.

| Measurement | Findings | False |
|---|---|---|
| After the 2nd round of fixes | 12 | 5 |
| After the 3rd round | 4 | 4 |
| After the 4th round | 11 | 9 |
| **Total** | **27** | **18** |

I fixed the causes each time, but new apps produced new kinds of false alarms. The last 9 all came from one app. I fixed their causes but have not rescanned that app.

### Results on my own projects

| | High | Medium | Low | Total |
|---|---|---|---|---|
| Found at first (Dec 24) | 6 | 9 | 5 | 20 |
| Remaining in the latest code (Dec 26) | 1 | 6 | 4 | 11 |

## Why it still misses so much

This is my current conclusion after opening up the apps it missed. The first two points come from the measurements. The third is my guess based on them.

### 1) It reaches the right address but does not know what is wrong there

At first, most misses happened because the tool never reached the vulnerable request. Once it could read the app's code, it learned the right address in 8 of 10 unseen apps. It still found none of the flaws.

| App | What it did | What it did not know |
|---|---|---|
| Snipe-IT | Attacked the vulnerable address in several ways | That this user **should not see** that data |
| Dolibarr | Put a script in the vulnerable value | That another value must be sent with it before it appears on the page |
| LobeChat | Learned the vulnerable address | That the request body must be a plain URL |

A person reading the code would notice, "Only admins should use this, but nothing checks." This tool sends a fixed set of attacks and does not know how the app is supposed to behave.

I also checked whether it simply ran out of time. I rescanned these three apps for 27 minutes each instead of 9, and it still missed all three.

### 2) New rules do not carry over to new apps

When I study a miss and add a rule, the tool finds that app's flaw. The next app's flaw has a different cause. Over four rounds of fixes, the score on unseen apps stayed at 0 or 1. It memorized the answers without learning how to solve the problem.

### 3) So it seems to need judgment more than rules

I think the missing part is reading an app's code and guessing what could break there. I added `--ai` to fill that gap. I have not measured it yet, so I do not know whether this guess is right.

## Limitations

- **I have not compared it with other tools.** I do not know whether it does better than free scanners such as ZAP.

- **There is a lot the automatic scan does not know.** Features that continue by email or text message, flows through a real payment provider and service-specific rules need scenarios.
- **APIs that appear on no screen** are hard for it to find.
- **Weak areas** are password reset, one-time code bypass, cryptography, guessing session values, and path traversal or XSS that evades filters.
- **A copy is not production.** It does not check the real server's network settings or protections in front of it.
- **No finding does not mean safe.** It means the attacks this tool sent did not work.

## Plans

I am publishing the code and will decide whether to continue after hearing what people think. If I do, this is the order.

1. **Measure `--ai`**: compare results with the AI off and on, using 10 new apps. Naming a CVE the model already learned is not skill, so I will use only CVEs published after the model's training data ends.
2. **Cut false alarms**: the goal is zero false findings rated high or above.

If you try it and have thoughts, or it missed something, please open a [GitHub issue](https://github.com/seoyeon223/rulebreach-public/issues).

## Rules of use

- Only targets authorized by their owner are assessed.
- Web tests ran on my own projects and on practice or open-source apps. AI features were tested on open-source software running locally.
- When I write about issues that are not fixed yet, I do not say which project they belong to.
