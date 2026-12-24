---
title: "I built a testing tool and found 20 vulnerabilities in five of my own projects"
lang: en
permalink: /en/writeups/ruleproof-auditing-my-own-projects/
alt_url: /writeups/ruleproof-auditing-my-own-projects/
---

- Targets: five projects I built myself
- Tool: ruleproof (my own testing tool; the code is private)
- Result: 20 issues confirmed by attack (6 high, 9 medium, 5 low)
- Status: 7 confirmed blocked in a fixed copy. The original projects have not been updated yet
- Tested on: 2026-12-24
- AI was used

> **What this post leaves out**
>
> These issues are not fixed yet, so I only describe their types and what I learned. Which project has which issue, and how to reproduce it, will be added after the fixes.

Contents

* TOC
{:toc}

## Overview

I built ruleproof, a tool that attacks an isolated copy of a web app and reports what needs fixing. Then I used it on five projects I had built earlier.

It confirmed 20 issues in four of the projects and none in the fifth. At least 8 of the 20 were missed by the automatic scan, which sends a fixed set of attacks. They **only appeared when I wrote down a rule that service must keep** and tested it.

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

![Write down the authorized scope, start a copy with no internet access, compare normal use with an attack to reach a verdict, then retest with the same attack after fixing]({{ '/assets/img/ruleproof-flow-en.svg' | relative_url }})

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

## The projects

| Project | What it is |
|---|---|
| [survey-report-generator](https://github.com/seoyeon223/survey-report-generator) | A web app that turns survey results into a report |
| [KrPII Gateway](https://github.com/seoyeon223/krpii) | A proxy that masks personal data before it reaches an LLM |
| [gatsaeng-todo](https://github.com/seoyeon223/gatsaeng-todo) | A to-do and goal tracking app |
| [momo](https://github.com/seoyeon223/momo) | An app that keeps its records only on the device |
| A Shopify app (private code) | An app that collects responses from store visitors |

No issues were found in momo. It has no server or login, so there is little for someone else to attack. This means the attacks I sent did not work, not that the app is guaranteed to be safe.

KrPII Gateway is a project I had [assessed separately, fixing 8 findings]({{ '/en/reports/krpii-security-assessment/' | relative_url }}). Those 8 are not part of the 20 here.

## What I found

| Type | High | Medium | Low | Total |
|---|---|---|---|---|
| Blocked on the screen but not checked on the server | 3 | 2 | 0 | 5 |
| Personal data or secret keys missed or mishandled | 2 | 3 | 1 | 6 |
| Usage limits that can be avoided, or used up for others | 1 | 1 | 0 | 2 |
| User input not treated purely as text | 0 | 3 | 1 | 4 |
| Missing browser security headers | 0 | 0 | 3 | 3 |
| **Total** | **6** | **9** | **5** | **20** |

The tool also found packages with publicly known vulnerabilities. I did not check whether the projects use the vulnerable features, so they are not in these numbers.

I reviewed the automatic results rather than copying them over. For example, I dropped a missing-header finding for momo because it came from the test web server, not from the app.

## What I learned

### Blocking on the screen is not blocking

Hiding a button does not stop anyone from sending the request directly. This was easy to miss while building, because I checked my work by following the screens. The server has to check permissions and state on every request.

### Keep exceptions as narrow as possible

A rule like "skip the check in this case" is added for a reason, but if its condition is slightly too wide, values that should be checked pass as well. When adding an exception, test the values that **must not** pass, not only the ones that should.

### Make sure the work is done before reporting success

If an error is swallowed and the answer says success, both the screen and the logs look fine. The caller does not retry, so the problem quietly stays.

### Limits need to know who is using them

If only total usage is counted, one person can use up everyone's allowance. When setting a limit, it also helps to ask who could use it all up, and how fast.

### Handle a value again at every place it leaves

A value displayed safely on screen is read under different rules once it goes into another file format. Each output format needs its own escaping.

## Attacking again after a fix

ruleproof sends **the same attack to the same place** in the fixed code and compares the results. It says "fixed" only when the attack reached the feature and was blocked. If the app stopped or the attack never got there, it says it cannot tell.

So far I have applied temporary fixes for 7 issues in a copy and confirmed that the same attacks are blocked. The other 13 have not been tested against fixed code.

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

1. Apply fixes to the original projects, starting with the 6 high-severity issues.
2. Retest with the same attacks.
3. Add the cause, reproduction and fix for each resolved issue to this post.

## Use of AI

I used AI to develop the tool, run the tests and write this post.
