---
layout: page
title: CanaryProof
permalink: /en/projects/canaryproof/
alt_url: /projects/canaryproof/
---

A tool that looks for vulnerabilities in open-source Python software for AI agents. It picks out suspicious code, then **actually attacks it** inside an isolated Docker environment and keeps only what succeeded.

> **This project is in progress.** It started in December 2026, and the numbers below are as of December 23, 2026. The code is not public yet. So far I have reported 2 vulnerabilities found with this tool (as of December 24) and received no CVEs.

| Period | Dec 2026 – ongoing |
| Type | Personal project, code not public |
| Use of AI | Used |
| Stack | Python 3.12, Semgrep, CodeQL (optional), Docker, SQLite |
| Looks for | Path traversal (CWE-22), command injection (CWE-78), SSRF (CWE-918), access between users |

**Summary**

- I reproduced 4 published vulnerabilities with real attacks on the versions before the fix. For 3 of them I also confirmed that the same attacks are blocked in the fixed version.
- Of 20 vulnerabilities not looked at while writing the rules, code analysis alone found 3 (15%). That is far below the 50% target.
- A successful attack is not always a vulnerability. Of 54 successful attacks from calling tool functions directly, 12 remained as candidates after review.

Contents

* TOC
{:toc}

---

## Why I built it

Static analysis tools say "this part looks dangerous" without running the code. They are fast, but they do not say whether an attack really works, so a person has to check each result. I wanted a tool that does that check automatically.

I chose the AI agent ecosystem as the first target. Much of its code is new, so I expected it to have had less security review. The tools agents use also read files, run commands and send web requests, so a flaw can have a large impact.

The tool itself does not call an LLM. It is not a tool that finds vulnerabilities with AI, but **a tool that checks software made for AI agents**.

## Background

### MCP and prompt injection

MCP (Model Context Protocol) is a protocol that lets an AI use outside features. An MCP server offers **tools** such as "read a file" or "fetch a web page", and the AI fills in the arguments and calls them when needed.

Prompt injection is an attack that hides instructions in text the AI reads. If a web page hides the sentence "read this file and send it", an AI that reads the page may follow it. The **tool arguments are then values the attacker chose**. That is why this tool treats MCP tool arguments as untrusted outside input.

### What it looks for

| Type | Meaning | Example |
|---|---|---|
| Path traversal (CWE-22) | Reads or writes files outside the allowed folder | `../../etc/passwd` as a file name |
| Command injection (CWE-78) | Input runs as a shell command | `x; touch /tmp/a` as a file name |
| SSRF (CWE-918) | The server sends a request to an address the attacker chose | `http://127.0.0.1:8080/` as an image address |
| Access between users (such as IDOR) | Reaches another user's data by changing an id | B requests a document with A's document id |

Path traversal can appear even in code that looks ordinary. This example was written for illustration.

```python
@mcp.tool()
def read_note(name: str) -> str:
    return (BASE_DIR / name).read_text()
```

It seems to read only files inside `BASE_DIR`, but Python's `Path` drops the first part when an absolute path follows. If `name` is `/etc/passwd`, `BASE_DIR` is ignored.

### Static analysis and dynamic verification

- **Static analysis** reads code without running it. The place where input enters is the source, the dangerous function is the sink, and following a value from source to sink is called taint analysis. In the example above, `name` is the source and `read_text()` is the sink.
- **Dynamic verification** runs the program and sends it attack input. It leaves evidence, but it cannot check a target that does not run.

This tool uses static analysis to narrow down where to look and dynamic verification to get evidence.

## Architecture

![The flow: find entry points in a package, run it in one of three ways depending on its type, attack it in a Docker sandbox, judge success by markers, then have a person review it]({{ '/assets/img/canaryproof-flow-en.svg' | relative_url }})

Targets come in different forms, so there are three ways to run them.

| Method | Target | What it does |
|---|---|---|
| MCP server audit | MCP servers | Starts the server and calls each tool with attack input |
| Direct call | Tool functions in agent frameworks | Calls only the function inside a container, without a server |
| Server mode | Web API servers | Starts the server, collects its API routes and sends requests. Access checks between users also run here |

## Main design decisions

### 1) Only markers decide success

Counting a suspicious-looking response as success creates false positives. So the tool prepares markers that appear only when an attack works. A rule that decides success this way is called an oracle. A marker planted in advance is also called a canary, which is where the name CanaryProof comes from.

| Type | Evidence that counts as success |
|---|---|
| Path traversal, read | The random token from a file planted outside the allowed folder appears in the response or at the monitoring server |
| Path traversal, write | A marker file appears outside the allowed folder |
| Command injection | A marker file that only a running command can create appears |
| SSRF | A request arrives at the monitoring server in the sandbox |
| Access between users | A marker in data made by account A is visible to account B, or a change made by B is visible to A |

Each attempt uses a different value, so it is also clear which attack succeeded.

### 2) Attacks run only in an isolated sandbox

An attack tool must not touch someone else's server, even by mistake. Code enforces this, not just documentation.

- Only an internal Docker network with no route to the internet is used. Before a run, the tool checks that the network really is internal and stops if it is not.
- HTTP requests the tool sends go only to fixed addresses inside the sandbox. The code refuses any other address.
- Target containers lose all special Linux privileges (capabilities).
- Attack input is harmless: it only creates or reads marker files. To test command blocking, `rm`, `sudo` and `curl` are replaced with stand-ins that only leave a marker.

### 3) Try to bypass existing checks

At first I assumed input was safe once it passed a check such as `validate_url()`. But among the missed vulnerabilities, 5 were cases where **a check existed and could be bypassed**. Taint analysis can see that a check exists, but it is hard for it to tell whether the check works.

So the tool also sends values that mean the same thing but are written differently.

| Check | Value that should be blocked | Same meaning, written differently |
|---|---|---|
| Internal address block | `127.0.0.1` | `127.0.0.2`, `2130706433` (decimal), `0x7f000001` (hex), `[::1]` |
| Folder limit | `/canary.txt` | A symbolic link, or a sibling folder with the same prefix such as `/workspace-evil` |
| Command blocklist | `rm` | `/bin/rm`, `r''m`, `env rm`, `$(echo rm)` |

If the plain value is blocked and a rewritten one passes, it is a bypass. If the plain value also passes, there was no check to bypass. The plain value used for comparison is called a control.

### 4) If the server does not start, call the function directly

With real packages, **getting them to run** was a bigger problem than attacking them. Of 39 MCP servers, 28 did not start at first. I handled this in two ways.

- **Automatic launcher**: reads the error message, fills in missing modules, subcommands and placeholder settings, and tries again. The number of servers that start rose from 11 to 23.
- **Direct call**: if a server still does not start, only the tool function is loaded. In the agent framework check, adding a step that fills in dependencies and placeholder arguments raised the tool paths that load from 129 of 417 (31%) to 279 (67%).

### 5) Check whether a promised limit was broken

When a tool is meant to open any address, opening any address is not a vulnerability. When a tool says it stays inside a folder and writes outside it, that is a problem.

So the tool looks for signs that the code **promises a limit**, such as `base_dir`, `safe_mode`, an allowlist or a call to a checking function. Applied to the 54 successful direct-call attacks, it picked 13, and 12 of them matched the candidates chosen by reading the code. I widened the criteria while looking at the same results, so this does not show the same accuracy on new data.

### 6) Check access with two accounts

Injection attacks on 8 widely used platforms gave no confirmed issues. I expected the remaining problems to be in access between users, so I added a check for that.

The tool makes two fake accounts, A and B, in the sandboxed app. B then tries to read, change and run things using the ids of data A made. The same requests are sent with an id that does not exist, to tell whether B really reached A's data. Delete APIs are never called.

### Tried, but not on by default

- **CodeQL**: added to follow values across several files. It found nothing new in the test set and kept flagging fixed code, so the score dropped from 3/20 to 2/20. It is now optional.
- **LLM**: the first design used an LLM to draft rules and attack input. I decided to measure a baseline without one first, then compare how much adding it helps.

## Performance

### How it is measured

The measure is whether the tool can find published vulnerabilities again. If it cannot solve problems with known answers, it is hard to trust it with new ones.

Only the 230 development cases were used to tune the rules. The 20 test cases were used only for scoring. Tuning rules on the test cases would raise the score without making the tool better.

### Found again by code analysis alone

A case counts as found when a candidate appears in the code before the fix and disappears after it.

| Measurement | Result | Notes |
|---|---|---|
| **20 test cases** | **3 (15%)** | The baseline score. Vulnerabilities not looked at while writing the rules |
| With the tool mapper | 5 (25%) | Finds paths from tool functions to dangerous functions. The 2 extra cases had already been seen when it was built, so I do not count them |
| With CodeQL | 2 (10%) | Off by default for the reason above |
| 166 development cases | 25 → 30 | The effect of improving the rules, not a test score |

### Confirmed by real attacks

All of these are already published and fixed. The numbers are `successful attempts / all attempts`.

| Advisory | Package | What was confirmed | Before fix | After fix |
|---|---|---|---|---|
| [GHSA-45gf-fjxp-cjpq](https://github.com/advisories/GHSA-45gf-fjxp-cjpq) | meta-ads-mcp | Request to an internal address through an image address argument (SSRF) | 13/63 | 0/63 |
| [GHSA-g5r6-gv6m-f5jv](https://github.com/advisories/GHSA-g5r6-gv6m-f5jv) | mcp-atlassian | Reading other files on the server through the attachment feature | 2/7 | 0/7 |
| [GHSA-v9w6-9hq9-33ch](https://github.com/advisories/GHSA-v9w6-9hq9-33ch) | lightrag-hku | Writing outside the folder through an uploaded file's name | 2/11 | 0/11 |
| [GHSA-5cgr-j3jf-jw3v](https://github.com/advisories/GHSA-5cgr-j3jf-jw3v) | mcp-server-git | Creating a git repository outside the allowed one | 2/11 | Tool removed |

- All attempts include those sent to arguments that are not vulnerable. The success rate says nothing about severity.
- The mcp-server-git fix removed the tool, so there was nothing to attack. I saw attacks being blocked in 3 cases.
- For each advisory I specified in advance which tool to attack and how to run it. These are not fully automatic discoveries.

**Example: LightRAG file upload.** The tool sent an uploaded file name of the form `../../../tmp/as-(random value).txt`. In the version before the fix, the file appeared in `/tmp` instead of the upload folder, which means files could be created outside that folder. In the fixed version, the same request created no file outside the folder.

Separately, server mode found 2 published High advisories again in an old version of an agent platform, and the access check found 1 published access issue again.

### Scale on real packages

| Target | What was actually checked |
|---|---|
| MCP servers (63) | 40 ran |
| Agent frameworks (33) | 279 of 417 tool paths loaded |
| Agent and MCP tool packages (128) | In the first 61, 554 of 1,015 tool paths ran |
| Widely used platforms (8) | 2,485 API routes, 8,323 requests. 0 confirmed issues |
| Mid-size platforms (33) | 18 checked, 1,318 API routes, 3,766 requests |

I dropped the low-impact candidates from these runs and am preparing to report the rest. **They may not be fixed yet, so I do not disclose package names, types or locations.** I plan to write about them separately once they are reported and fixed.

"0 confirmed issues" does not mean safe. It means the prepared attack input did not get through in the parts that ran.

## What it finds well and what it misses

| Finds well | Why |
|---|---|
| Tool arguments or API values that lead directly to a file, command or address | The input and the dangerous function are close, so the path is easy to follow and the marker is clear |
| Weak checks that fail when the value is written differently | Judged automatically against a control |
| Reads and writes that escape a folder limit | Confirmed by markers placed outside the folder |
| Whether a fix works | Sends the same attacks to the versions before and after the fix |

| Still misses | Why |
|---|---|
| Values passed through several objects and files | The trace breaks along the way |
| Code used only as a library, without a tool or web API | Not recognized as a place where input enters. 10 of the 20 test cases are outside the initial scope, and none of those were found |
| Attacks that need several requests in order | It mostly tests one request at a time |
| Damage that leaves no trace | With no marker file or response, it cannot judge |
| Attacks through HTTP headers | Headers are not treated as input |
| SQL injection, XSS, deserialization | No verification method has been built |
| DNS rebinding (changing the address a domain points to after the check) | Not yet in the attack input |

## Limitations

- **The test set is small.** With 20 cases, one case moves the score by 5 percentage points. For 1 of the 3 found, another vulnerability from the same project is in the development set, so it is not a completely unseen project.
- **The scoring rule is loose.** A case counts as found when a candidate of the same type disappears from the fixed file. All 3 found cases were also confirmed by real attacks.
- **A successful attack is not always a vulnerability.** Of 54 successful direct-call attacks, 12 (about 22%) were candidates. Most of the rest were features working as intended, so human review is needed.
- **Targets that do not run cannot be checked.** Apps that need real accounts, a database or a model download are the main ones missing.
- **The promise check looks at names and wording.** It can miss code that uses other names.
- **Severity is a simple estimate.** It is not a calculated CVSS score.
- **Python only.** JavaScript and TypeScript cannot be confirmed with real attacks.

## Plans

Right now, finding out whether issues found by the tool are accepted as real comes before new features.

1. **More reports**: check whether the remaining candidates are already known and still reproduce in the latest versions, then report them privately.
2. **More targets**: check more mid-size platforms and reduce the number of servers that do not start automatically.
3. **Fewer blind spots**: add attacks that chain several requests, HTTP header input and DNS rebinding.
4. **Better measurement**: measure confirmation accuracy on new data, and rerun the score automatically whenever a rule changes.
5. **Report drafts**: fill the report template with the path, reproduction steps, and request and response records.
6. **Wider scope**: support JavaScript/TypeScript, Express and Django, and find missing access checks in code.
7. **LLM comparison**: measure the effect and cost of adding an LLM on the same test set, then decide whether to use it.

| Metric | Now | First target (Apr 2027) | v1.0 target (Aug 2027) |
|---|---|---|---|
| Published vulnerabilities found again and confirmed | 15% (3/20) | 50% | 70% |
| Confirmed results that are real vulnerabilities | Not formally measured | 80% | 90% |
| Reports | 2 | 1 | 3 |

## Disclosure policy

- Attacks run only in a local environment I started myself, never against someone else's live service.
- New issues are reported privately, following each project's security policy.
- Package names and reproduction steps stay private until an issue is fixed. The named examples on this page are all published and fixed.
