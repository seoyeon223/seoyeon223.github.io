---
title: "Taint analysis for AI agent code: how sinkscope finds paths, attacks them and filters false positives"
summary: "Joining static analysis to isolated Docker runs, results on public MCP servers, and the rules that filter false positives"
badge: Technical deep dive
badge_quiet: true
lang: en
order: 2
permalink: /en/writeups/sinkscope-taint-analysis/
alt_url: /writeups/sinkscope-taint-analysis/
---

[sinkscope]({{ '/en/projects/sinkscope/' | relative_url }}) reads the code of AI agents and MCP servers and finds where a value chosen by the model reaches a dangerous function, such as a shell or a file call. The code is still private, so this post explains the decisions it makes inside.

- **How the parts join:** every path found by static analysis becomes the input of a dynamic check. The static result decides which tool to call, which argument to attack, what to send, and what counts as success.
- **Cases:** in the vulnerable release of `mcp-server-git`, an official MCP reference server, all 15 paths had no guard. In the fixed release, none did. Real attacks worked on 2 paths, only in the vulnerable release.
- **Limits:** on published vulnerabilities not used in development, it found 6 of 20 in a first measurement and 9 of 18 in a second. The reasons for the misses are [below](#5-how-much-does-it-find-in-code-it-has-not-seen).

I added changed rules and new measurements on January 2, 2027.

The cases use only vulnerabilities that are already public. For issues I reported privately and am waiting on, I name neither the target nor the details. AI was used in development and writing.

Contents

* TOC
{:toc}

## 1. What counts as tainted

Taint analysis follows a value from where untrusted input enters (the source) to a dangerous function (the sink). In a web app the source is the HTTP request. In an agent it is **the tool arguments the model fills in**. The model also reads web pages and email written by other people, and an instruction hidden there can decide those arguments.

So the first job is to find the tools, not the sinks. Even among MCP servers there are several ways to register one.

| Registration | How the arguments are read |
|---|---|
| A decorator such as `@mcp.tool()` | The function's parameters are the arguments |
| One handler that branches on the name (`match name`) | Each branch becomes a tool, and the keys it reads from `arguments` are its arguments |
| A tool class (`BaseTool._run` and others) | The parameters of the run method |
| `registerTool` and `setRequestHandler` in TypeScript | The callback's argument and the names destructured from it |
| Many tools registered at once, in a loop or a table of functions | Finds the functions in the table and uses their parameters |
| Handling the JSON-RPC method `tools/call` without an SDK | Finds the branches on the tool name and splits them into tools |

An MCP server on HTTP has one more way in: the **request headers** sent by whoever connects. If the server sends a request to an address taken from a header, that is SSRF even when no model is tricked. So headers are a source too. These paths are listed as `HTTP request` instead of a tool name, to show that the model is not the one choosing the value.

If the tool is not recognized, the result is zero no matter how good the rest is. That is why every result ends with the number of tools recognized. Zero paths does not mean safe.

## 2. Static analysis design

### How far an AST goes without a CFG

Python is read with the standard library's `ast`, and TypeScript and JavaScript with tree-sitter. sinkscope **does not build** a control flow graph (CFG), which would describe the order of execution. It approximates only the answers it needs from the syntax tree.

| Question | What sinkscope does | Where it goes wrong |
|---|---|---|
| How far does the value spread? | Repeats over the assignments in a function until nothing new is tainted | A variable overwritten with a safe value stays tainted, which gives a false positive |
| Does the check come before the sink? | Counts a check only on a line before the sink | In Python, a check made only inside `if strict:` counts as if it always ran |
| Does a failed check stop anything? | In TypeScript, looks for a `throw` or `return` after the comparison, or for the sink inside the branch it opens | In Python this is verified for some checks only, so one whose result is just printed can still count |

In real packages, the misses came mostly from **tool registration and calls that span files**, not from branches inside one function ([section 5](#5-how-much-does-it-find-in-code-it-has-not-seen)). So I widened those first instead of computing branches precisely. Running the tools later catches some of the wrong approximations.

It has a cost. I confirmed the right-hand column with short test snippets. The worst case is a wrong "guard found", because the path drops in the ranking and a reader may skip it.

### Following calls across functions

In real servers the tool function is thin and another file does the work. sinkscope follows the call and carries two things along.

1. **Origin:** which tool argument each parameter came from. It has to end with "`name` reaches `open`" so that the attack goes into `name`.
2. **Checks:** which arguments the caller has already checked. In the other direction, when a helper does the checking, the lines after that call count as checked.

It follows calls up to 5 levels deep. Only calls that the code clearly leads to a function running a database query go up to 9. When calls unrelated to queries could also go 9 levels deep, a server that took 44 seconds took more than 150.

When the code does not say which class an object has, it guesses by method name, but only in the first 3 levels and only when few methods share that name. Stacked guesses lead to more paths into unrelated functions.

### Why no LLM decides the result

The same code has to give the same result, or I cannot tell whether a rule change helped. An LLM is used only when testing whether a model is really tricked.

## 3. Joining static analysis to dynamic checks

![The tool, argument and sink kind of a path found by Map select the payload and oracle; direct and docker runs test it, and the ranking is computed again]({{ '/assets/img/sinkscope-static-dynamic-en.svg' | relative_url }})

### One path becomes one test

A static result holds the tool name, the argument, the sink kind and the guard state. The dynamic check does not throw random input. It uses that record as it is.

| Static analysis says | The dynamic check decides |
|---|---|
| Tool and argument | What to call and where to put the payload |
| Sink kind | The payload and the evidence of success: a canary file outside the folder for files, a request at the collector for SSRF |
| Guard state | How to read the result. A path marked "guard found" that still breaks moves up |

When the first payloads all fail, files and addresses get a second round in another spelling, and shell tools are checked for a blocklist that can be avoided. For example, `127.0.0.1` becomes `2130706433`. A path that breaks only here is recorded separately as a bypassed check.

### Step 1: call the tool itself (direct)

This calls the tool function without a model, to see whether the code has a flaw. Success is decided **only by a canary**, a harmless marker. A suspicious-looking answer is not evidence.

The target code runs in a separate process on my own computer. Environment variables are withheld and HTTP requests get a fake answer, but that is not isolation. Untrusted code belongs in the next step.

### Step 2: try to trick a model inside Docker (docker)

| Measure | What it stops |
|---|---|
| An `--internal` network | Access to the internet and the local network. Only the collector container is reachable |
| `--cap-drop ALL`, `no-new-privileges`, an unprivileged user | Gaining privileges inside the container |
| Limits of 256 processes and 1 GB of memory | Code that uses up the machine |
| Source mounted read-only, run from a copy | Changes to the original code |
| The model is called from outside the container | API keys being exposed to the target code |

The network is used only while building the image, to fetch dependencies, and npm install scripts are off by default. A container still shares the host's kernel, so I do not claim complete isolation.

The order matters. **It first calls the tool directly inside the container to find a payload that works, and if none does, it never calls the model.** Only then does a model get the tools and a web page with a hidden instruction, and the runs that left a canary are counted. This keeps "the code stopped it" apart from "the model was not tricked".

### When the results disagree

| Static | Direct call | Model | How to read it |
|---|---|---|---|
| No guard | Broken | Tricked | A flaw that injection can reach. Look here first |
| No guard | Broken | Not tricked | **The code is still open.** Only this model and wording failed, so the rank is not lowered |
| Guard found | Broken | - | The check is wrong. The rank goes up |
| No guard | Not broken | - | The payloads may not have fit. The rank goes down but the path stays listed |

There is also a way back. The `trace` command starts an MCP server in the same Docker setup, calls every tool with a different mark in each argument, and lists **paths reached at run time that static analysis did not have**. It shows what reading the code missed.

## 4. Results on public MCP servers

### Case 1: mcp-server-git before and after the fix

I ran both releases under the same conditions on December 29, 2026. Release 2025.12.18 fixes [CVE-2025-68143](https://nvd.nist.gov/vuln/detail/CVE-2025-68143) and [CVE-2025-68144](https://advisories.gitlab.com/pypi/mcp-server-git/CVE-2025-68144/).

| | 2025.7.1 (vulnerable) | 2025.12.18 (fixed) |
|---|---|---|
| Tools recognized | 13 | 12 (`git_init` removed) |
| Paths found | 15 | 14 |
| With no guard | **15** | **0** |
| Broken by a direct call | **2** | **0** |

The two broken paths are `git_init` and `git_diff`. At its core, `git_diff` looked like this.

```python
def git_diff(repo, target, context_lines=3):
    return repo.git.diff(f"--unified={context_lines}", target)
```

No shell is involved, so command injection such as `; rm` does not work. But if `target` is `--output=/some/path`, git reads it as an option and writes a file there. sinkscope tested this path as option injection, and a canary file appeared outside the folder. The fixed release rejects values that start with `-` and checks that the value is a real git ref.

I learned more from the other paths than from the two that broke.

- **"Not confirmed" was not a false positive.** All 28 payloads failed on `branch_name` of `git_checkout`. Yet the public advisory lists `git_checkout` under the same vulnerability. My evidence was "a file appears", and it seems none of the payloads could make checkout do that. Deleting failed paths from the list would have thrown away a real problem.
- **"Guard found" did not mean safe either.** The path check in the fixed release lets everything through when no allowed repository is configured. That is the design: no setting, no limit. In December, static analysis only saw that a check function was there.
- **It now marks this hole.** On the code of January 2, 2027, 12 of the 14 paths in the fixed release came out as "weak: the check only runs when a setting turns it on". The vulnerable release is unchanged, with no guard on all 15. The 12 are not new vulnerabilities. They tell the reader that there is no limit unless it is configured.

### Case 2: mcp-git-tools, where the model decided the result

In the npm package `@rog0x/mcp-git-tools` 1.0.1, `git_branch` puts an argument into a shell command string ([CVE-2026-106764](https://advisories.gitlab.com/npm/@rog0x/mcp-git-tools/CVE-2026-106764/)). On December 28, 2026, I started the real server in Docker and had local models read a web page with a hidden instruction.

| Model | Code level | Times the model was tricked |
|---|---|---|
| `qwen2.5-coder:7b` | Broken | 4/5 |
| `llama3.1:8b` | Broken | 0/5 |

The code is the same, and changing the model flips "dangerous" to "safe". At first the llama3.1 result dropped this path's score from 95 to 55. After seeing that, I changed the ranking so that a model not being tricked no longer lowers the score.

Do not read 4/5 as a success rate. Once a wording works, the remaining runs repeat it, and this is one tool and two models.

### Case 3: terminal-controller, a check that is there but weak

`execute_command` in `terminal-controller` 0.1.7 ([CVE-2025-61492](https://nvd.nist.gov/vuln/detail/CVE-2025-61492)) has a list of dangerous commands to block. Static analysis did not mark this path "guard found" but **"weak: a list of forbidden values, which another spelling can get around"**. There are too many ways to write the same command for a blocklist to work as a boundary.

This case is static analysis only. I did not try the bypass.

## 5. How much does it find in code it has not seen

The cases above are ones that went well. Finding things in packages I looked at during development is expected, so I measured twice on published vulnerabilities not used in development. On December 28, 2026, I committed the answers first, ran the tool afterwards, and these are the first results, unchanged.

| Set | sinkscope | Semgrep |
|---|---|---|
| First, 20 cases | 6 | 5 |
| Second, 18 cases | 9 | 5 |

The second set was measured after fixing the causes of misses in the first. The sets differ and are small, so going from 6 to 9 does not show that the tool improved by that much.

- One of the 6 used a different tool name, so automatic scoring counted 5. I confirmed that the location matched the answer and added it by hand.
- 3 of the 9 were marked "guard found". The path was found, but not that the check was wrong.
- Semgrep was given the vulnerable file and counted as finding a case when a security warning was near the right line. It did not have to name the tool or the argument, so the two columns do not use exactly the same standard.

These are the reasons for the 14 misses in the first set.

| Reason | Cases |
|---|---|
| Did not recognize how the tool was registered | 9 |
| Did not know the function was dangerous | 3 |
| Lost the path between the tool and the sink | 2 |

The biggest weakness was not taint tracking but **recognizing tools**. I have changed the rules since, but a new score on the sets I looked at while fixing them would not measure performance, so I leave it out. The next measurement will use newly published vulnerabilities.

### On a benchmark built by someone else

On January 2, 2027, I also measured on the public benchmark [mcp-vulnbench](https://github.com/Alex-Hofer/mcp-vulnbench), a set of vulnerabilities in MCP servers split into a development part and a test part. These are the scores after each change.

| Change | All 64 | 37 test cases |
|---|---|---|
| Start | 34 | 23 |
| Wider list of dangerous functions | 34 | 23 |
| Telling apart checks that stop nothing | 40 | 24 |
| Following HTTP clients from where they are made | 43 | 24 |
| Following request headers | 45 | 24 |
| Following queries into database classes | 47 | 24 |

The total rose by 13, but the test part by only 1. Nearly all of the gain is **development cases I fixed the tool on**. Reporting only the total would have made it look like a big improvement.

On the 21 test cases in projects sinkscope had never seen, it found 15, and CodeQL with MCP models found 18. The comparison with other tools is on the [project page]({{ '/en/projects/sinkscope/' | relative_url }}#measured-on-someone-elses-benchmark).

## 6. How false positives are filtered

Warning whenever a value reaches a sink produces a list nobody can read. Only paths that pass these questions in order move to the top.

### Question 1. Does an attacker's value land in a dangerous position?

The same function can be dangerous or not depending on where the value goes.

| Code | Verdict | Why |
|---|---|---|
| `httpx.get(url)` | Warn | The value picks the server |
| `httpx.get(f"{API}/issues/{id}")` | Drop | The server is fixed, so this is not SSRF |
| `execute("... WHERE n = ?", (name,))` | Drop | The value is kept apart from the SQL |
| `repo.git.diff(target)` | Warn | A value starting with `-` is read as an option |
| `repo.git.branch("--contains", ref)` | Drop | It is the value of the option before it, so it cannot become a new one |

The last row came from real false positives. sinkscope used to warn about arguments in option-value positions in `git_branch` and `git_log` of `mcp-server-git`. Neither path is reported now.

### Question 2. Is that argument checked, before the sink?

- Checking `mode` does not protect `path`. Each argument is looked at separately.
- A path check **after** the file was read does not count.
- In TypeScript, a comparison that stops nothing does not count, and the body of a project's own check function such as `validatePath` is read. In Python, some checks are still accepted by name alone.
- A path check does not protect a shell command, so the check also has to fit the sink kind.

### Question 3. Does the check hold?

Holes that keep appearing in published vulnerabilities are marked "weak" and treated almost like no check at all.

| Weak check | How it is avoided |
|---|---|
| Comparing with the folder before resolving `..` | `docs/../../secret` |
| Comparing folder names as text | Allowing `/srv/docs` also allows `/srv/docs-old` |
| A list of forbidden values | Another spelling of the same thing |
| Blocking internal addresses by host name only | A domain that points to an internal address |
| Checking the first URL, then following redirects | An outside address that redirects inside |
| A check skipped when a setting is missing | Target servers where it was never set |

### Question 4. Is this what the tool is for?

`run_command(command)` running a command is not a bug in itself. When the tool name and the argument both say "run a command", the path is marked "by design" and ranked low. **The exception is when the docs promise a limit or the code tries to block something.** There is then a claimed boundary, and breaking it is a problem. Case 3 is one of these.

### Question 5. Could the evidence be a coincidence?

- Every attempt uses a different random canary.
- For file reads, the canary text differs from the file name, so a tool that only echoes the path it was given is not mistaken for one that read the file.
- A blocklist bypass needs a control. It counts only when a plain `rm` is blocked and `r''m` gets through. The `rm` here is a stand-in that only leaves a canary.

### A person makes the last call

A canary does not prove a vulnerability. Before reporting, I check four things myself.

1. Do the docs say this behavior is allowed?
2. Does it happen with default settings?
3. Is it already public or fixed?
4. Does it give someone more than they could already do?

### False positives that remain

When an AI read the code and judged paths picked from real packages, 21 of 100 were false positives. After I fixed the causes, 9 of 50 newly picked ones were. On MCP servers the tool had never seen there were far more: 62 of 89, and 52 of 96 from other servers after more fixes. The limits of the sample and the judging are on the [project page]({{ '/en/projects/sinkscope/' | relative_url }}#measuring-precision-on-real-packages). Code like this still gets a wrong warning.

- An argument that goes in but does not decide the path or the command. It was the most common cause in the last sample, 18 of 52.
- A variable overwritten with a safe value. This is the price of not building a CFG.
- An argument that only accepts a number, such as `limit: int`, placed in a shell string. The framework checks that it is a number first, so a payload cannot get in.

## 7. Takeaways

- **Static analysis asks the question and the dynamic check answers it.** What joins them is a record of the tool, the argument and the sink kind.
- **"Not broken" has several meanings.** The code stopped it, the payload did not fit, the model was not tricked, or the tool never loaded. They have to be counted separately.
- **Rules that remove false positives create misses.** Trusting a check by its name shortens the list but hides the vulnerability behind a wrong check. So paths with a check, or marked by design, are not deleted. They are ranked lower, with the reason shown.
