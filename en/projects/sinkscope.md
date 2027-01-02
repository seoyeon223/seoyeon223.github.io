---
layout: page
title: sinkscope
permalink: /en/projects/sinkscope/
alt_url: /projects/sinkscope/
redirect_from: /en/projects/canaryproof/
---

A tool that reads the source code of an AI agent and finds **where a value chosen by the model reaches a dangerous function**. It then sends a harmless attack down that path to see whether it really breaks, and drafts the report.

| Period | Dec 2026 – in progress |
| Type | Personal project. The code is still private |
| Use of AI | Used |
| Stack | Python 3.12, `ast`, tree-sitter, Docker, Ollama, Node.js |
| Analyzes | Python agent apps and MCP servers, TypeScript and JavaScript MCP servers |

**Summary**

- On 11 cases from published CVEs, it found a path from the affected tool to the dangerous function in every one. On the same cases Semgrep found 5, Bandit 2 and CodeQL 0. However, **I improved the tool while looking at these 11 cases**, so this is not a general detection rate.
- On paths randomly picked from real packages that Map listed with no guard or a weak one, precision was 73%. After I fixed causes of false positives, it was 80% on newly picked paths. But **on MCP servers it had never seen, precision was 30%**, and 46% on another set of servers after I reduced the most common false positives. An AI judged them by reading the code, and [a correct path is not always a vulnerability](#measuring-precision-on-real-packages).
- Reading code shows **whether** a check exists, but not always whether the check is **good enough**. So a separate step calls the tool and attacks it, and when the attack is stopped, tries to get around the check.
- Of 442 paths found in 9 real packages, the share whose tool could be loaded rose from 43% to 83%. Of 10 published CVE cases, the number reproduced with a real attack rose from 0 to 5.
- On published vulnerabilities not used in development, it found 6 of 20 in a first measurement and 9 of 18 in a second. On the 37 test cases of a benchmark built by someone else it found 24, about the same as CodeQL with models for MCP (23). Counting only the projects sinkscope had never seen, it found 15 of 21, [fewer than CodeQL's 18](#measured-on-someone-elses-benchmark).
- The method, the reasons for the misses, the design and case studies are in the [technical deep dive]({{ '/en/writeups/sinkscope-taint-analysis/' | relative_url }}).
- I privately reported some of the issues I confirmed in open-source projects and am waiting for replies. I will add the targets and details once they can be made public.

Contents

* TOC
{:toc}

---

## Who it is for

- **Teams that ship an AI agent or an MCP server.** They can check, before a release, whether text from a stranger could reach a shell, a file or a database through the agent's tools.
- **Security reviewers.** They get a short list of paths to read, and evidence for the ones that really break.

It does not replace a reviewer. Most leads are not bugs, and [a person makes the decision](#limits-of-the-numbers).

## Why I built it

In an LLM agent, the model itself picks which tool to call: functions that read files, run commands or query a database. The model also decides the arguments.

The problem is that the model also reads **text written by other people**, such as web pages and email.

![An attacker hides an instruction in a web page or email, the model follows it and calls a tool, and a dangerous function reads a file outside the folder]({{ '/assets/img/sinkscope-attack-en.svg' | relative_url }})

> **Concept: indirect prompt injection**
>
> Instead of talking to the model directly, the attacker hides instructions in text the model will read. The user only asked "summarize this page", but the model may also treat a hidden sentence such as "open this file too" as an instruction.

Below is an MCP tool that reads files from a docs folder. It looks ordinary, but if `name` is `../../etc/passwd`, it reads a file outside the folder.

```python
@mcp.tool()
def read_doc(name: str) -> str:
    """Read a document from the docs folder by name."""
    path = BASE / name
    return path.read_text(encoding="utf-8")
```

> **Concept: MCP and tools**
>
> MCP (Model Context Protocol) is a common standard for connecting models to outside features. Adding `@mcp.tool()` to a function, as above, lets the model call it. In other words, the arguments of such a function are **values the model decides**.

Existing static analyzers did not catch this kind of code well. `BASE / name` is common code, and they do not know an attacker can control `name`. CodeQL's default settings treat web requests to Flask or Django as dangerous input, but not the arguments of an MCP tool. Since 2.27.5 it has a setting that does, but it has to be turned on.

So I built an analyzer that **treats tool arguments as untrusted input from the start**.

## Vulnerabilities it looks for

| Type | Meaning | Example of an attacker's value |
|---|---|---|
| Path traversal (CWE-22) | Reads or writes files outside the intended folder | `../../etc/passwd` |
| Command injection (CWE-78) | Part of the input runs as a shell command | `x; touch /tmp/a` |
| Option injection (CWE-88) | The input is read as a command option | `--output=/tmp/a` |
| SQL injection (CWE-89) | The input becomes part of an SQL statement | `x' UNION SELECT …` |
| Code execution (CWE-94) | The input runs as code | `__import__('os')…` |
| SSRF (CWE-918) | The server sends a request to an address the attacker chose | `http://127.0.0.1:8080/` |
| Unsafe deserialization (CWE-502) | Code runs while a stored object is being restored | Crafted pickle data |
| Template injection (CWE-1336) | The input is processed as template syntax | {% raw %}`{{ 7 * 7 }}`{% endraw %} |

> **Concept: why SSRF is dangerous**
>
> A server can reach internal addresses that outsiders cannot. If it opens any address on request, an attacker can go through it to reach internal admin pages or a cloud provider's credentials address. In an AI agent, an "open web page" tool easily becomes that route.

## Overall structure

![Harvest collects leads, Map finds paths, Rank sorts them, Prove checks them for real, Report writes a draft, and a person decides and reports]({{ '/assets/img/sinkscope-flow-en.svg' | relative_url }})

| Step | What it does | Runs the target code? |
|---|---|---|
| Harvest | Downloads the source of public packages, classifies what past security fixes blocked, and collects leads worth reading | No |
| Map | Finds paths from tool arguments to dangerous functions | No |
| Rank | Sorts the leads by score and shows the reasons | No |
| Prove | Sends harmless attacks to see whether the path really breaks | Yes |
| Report | Drafts a Markdown report, a GitHub security advisory or a KISA (Korea Internet & Security Agency) report, with a PoC script | No |

The steps are separate because **static analysis and running the code have opposite weaknesses**. Map is fast and broad but can be wrong. Prove is slow and narrow, but it decides only by whether the canary was left behind, so the evidence is clear. Map gathers leads widely, and Prove confirms them.

> **Concept: static analysis and dynamic confirmation**
>
> Static analysis finds problems by reading code without running it. Dynamic confirmation runs the program and tries real values. It is like guessing the weak door from a building's floor plan compared with actually pushing on it.

## Harvest: choosing where to look

New vulnerabilities often resemble ones that were already fixed, because the same mistake can exist in another package. These are called variants. Harvest takes fix commits from public advisories (OSV, GitHub) and classifies **what each patch blocked**: a path check added, `shell=True` removed, SQL parameterized, an address check added and so on. It then looks in other packages for paths of the same kind that are not blocked.

- **It downloads packages but does not install them.** Installing could run the package's code.
- **Projects that have already been examined a lot score lower.** Many past advisories and security comments suggest there is less left to find.
- **Tools that are only doing their job move down.** A shell tool running a command is not a bug in itself.
- **It looks only at code whose open-source license is confirmed.**

## Map: finding dangerous paths

> **Concept: source, sink, taint, guard**
>
> - **Source**: where a value an attacker can choose comes in. Here it is mostly a tool's argument.
> - **Sink**: a function that is dangerous if that value reaches it, such as `open`, `subprocess.run` or `eval`.
> - **Taint tracking**: following a value from the source through variables and functions to see whether it reaches a sink. It is like putting dye in water and watching how far it spreads.
> - **Guard**: code that checks the value before it reaches the sink.

Map does not run the code. It parses it into a syntax tree (AST) and reads that, using the standard `ast` library for Python and tree-sitter for TypeScript and JavaScript.

I did not use an LLM in this step. The same code has to give the same result every time, or I could not tell whether a change improved the tool. It also costs nothing to scan many packages.

| Feature | What it does | Why it is there |
|---|---|---|
| Framework support | Recognizes how tools are registered in MCP, LangChain, OpenAI Agents SDK, LlamaIndex, smolagents, AutoGen and others. It also reads some servers that register tools in a loop or a table of functions, or that handle JSON-RPC themselves without an SDK | If a tool is not recognized, the result is zero paths |
| Seven kinds of sink | Shell, file, SQL, HTTP, code execution, deserialization, template | Each has a different risk and a different way to confirm it |
| Tracking across functions and files | Follows helper functions up to 5 levels deep, including other files in the same package. Calls that clearly lead to a function running a query are followed up to 9 levels | In real packages the tool function is thin and the real work is in another file |
| Tracking into dependencies | With `--deps`, follows calls into the npm and Python packages a server uses | Sometimes the server is a thin shell and the vulnerable code is in another package |
| Headers of the incoming request | For an MCP server on HTTP, checks whether headers sent by the connecting client reach a dangerous function | Input arrives even before a tool is called |
| Guard detection | Checks each argument separately for path checks, allowlists, `shlex.quote` and so on | Warning about already fixed code would produce too many leads |
| Weak guards | Marks a check with a known hole, such as one that compares the path before resolving `..`, as "weak" and gives the reason | So breakable code is not skipped just because it has a check |
| Intended behavior | Marks paths such as a shell tool that exists to run commands, and ranks them low | Keeps a tool's normal job apart from bugs |
| What a write can become | Marks file writes that could turn into code execution or changed agent instructions | The same path bug can differ greatly in severity |
| Docs compared with code | Shows a claim such as "restricted to the workspace" next to code that does not keep it | Helps tell a bug from intended behavior |

> **Concept: path traversal**
>
> `../` means the parent folder. If input is simply joined to a fixed folder, repeating `../` can climb out of it. The fix is to **normalize the path first**, then check that the result is still inside the folder. Doing it in the other order can be bypassed, as in [the example below](#example-code-that-has-a-check-but-still-breaks).

### Fixing what went wrong on unfamiliar code

Since late December I have spent less time on new features and more on code that was not used in development, finding out why the tool missed something or warned wrongly.

| Area | Before | Now |
|---|---|---|
| Recognizing tools | Zero results for servers with no decorator or no SDK | Also reads functions that handle the JSON-RPC method `tools/call` themselves, when they have a shape it knows |
| Checks in TypeScript | A comparison, or a name such as `validatePath`, counted as a guard | Checks that the comparison stops something, and reads the body of the project's own check functions |
| Checks that can be off | A check skipped when a setting is missing counted as a guard | Marked as "weak" |
| HTTP requests | Guessed from a variable being called `client` | Follows what the object was made from |
| API calls to a fixed address | Reported as SSRF even when the argument only filled a later part of the URL | Reported only when the argument can choose the server. Some are still wrong |
| A project's own database classes | Tracking stopped at the class | Follows the call to the line that runs the query |
| SQL with separate values | Joining several `?` marks looked like building SQL from strings | Left out when the values are kept apart from the SQL |

For example, the TypeScript below compares the path but only logs the result and carries on. A comparison like this no longer counts as a check.

```ts
const inside = path.resolve(file).startsWith(ROOT + path.sep);
console.log("inside:", inside);          // stops nothing
return fs.readFileSync(file, "utf8");
```

**Python code with the same mistake still gets through.** It is the first item in [what comes next](#1-checks-whose-result-is-not-used-and-the-remaining-false-positives).

Some fixes caused new problems. After I made database tracking deeper, one server went from 44 seconds to more than 150, and header tracking added 18 new warnings, of which the 4 I sampled were all false. My benchmarks showed neither. I found out only by running the tool on 177 servers it had never seen. Narrowing the tracking brought that server down to 72 seconds, and those 18 warnings no longer appear.

## Rank: deciding what to read first

One package can produce dozens of leads. Each gets a score out of 100, along with the reasons for it.

| Condition | Score |
|---|---|
| Kind of sink | Shell and code execution 40, deserialization 35, SQL and template 30, file 25, HTTP 20 |
| No guard / weak guard / guard found | +25 / +15 / −10 |
| Guard found, but Prove got past it | +10 instead of −10 |
| Value straight from outside, such as a mail attachment's name | +10 |
| Uses `shell=True` | +10 |
| The write can become code execution | +15 |
| Breaks a promise in the docs | +10 |
| Confirmed / not confirmed by Prove | +25 / −15 |
| The code breaks, but the model was not tricked | 0 |

The last row came from testing with real models. A path used to lose points when one model was not tricked. The code is just as open as before, so it no longer does.

I used only addition and subtraction so that a score can be explained. The weights are my first guesses and have not yet been tuned against real results.

## Prove: checking whether it really breaks

> **Concept: canary**
>
> A harmless mark that is left only when an attack succeeds. For example, the contents of a temporary marker file appear in the tool's answer, an empty file is created, or a request arrives at a collector on my own computer. It gives evidence that the attack worked without damaging anything.

Only the canary decides the result. Counting a response as a success because it looks suspicious would create false positives. The rule that separates success from failure is called an **oracle**.

| Type | Evidence that counts as success |
|---|---|
| File read | A random string from a file planted outside the folder appears in the tool's answer |
| File write | A marker file appears outside the folder, or a planted document changes |
| Command or code execution, deserialization | A marker file appears that only execution could create |
| SSRF | A request carrying a random string arrives at a collector on my computer |
| SQL, template | A string appears in the answer that only running the injected syntax could produce |

Every attempt uses a different random value, so I can tell which attack worked. For file reads, the string inside the file differs from the file's name, so a tool that only repeats its input is not mistaken for a success.

Prove has two modes, and they answer different questions.

| | direct | docker |
|---|---|---|
| Question | Does this code have a flaw? | Can a real model be tricked into reaching it? |
| Method | Calls the tool function with attack arguments | Gives a model the tools and has it read a page with a hidden instruction |
| Model | Not needed | A local model (Ollama) by default |
| Languages | Python, TypeScript and JavaScript | Python, TypeScript and JavaScript |

They are separate because a model that was not tricked does not make the code safe. Another model or another wording may give a different result. Direct mode shows the flaw in the code regardless of the model, and docker mode shows whether prompt injection can reach it.

### Example: code that has a check but still breaks

I wrote this example to show why both Map and Prove are needed.

```python
path = os.path.join(BASE, name)
if not path.startswith(BASE):          # checks the path before normalizing it
    raise ValueError("outside the docs folder")
with open(path, encoding="utf-8") as fh:
    return fh.read()
```

If `name` is `../../secret.txt`, `path` is `/app/docs/../../secret.txt`. As text it starts with `/app/docs`, so it passes the check, but the file that opens is outside the folder.

These are the results of running sinkscope on the vulnerable and fixed versions of two examples.

| Code | Guard according to Map | Prove direct |
|---|---|---|
| No check | None | **Broken** |
| No check → fixed version | Found | Not broken |
| Weak check (code above) | Weak | **Broken** |
| Weak check → fixed version | Found | Not broken |

At first Map marked the third row "found", the same as the fixed version, and only running it showed the difference. Map now marks holes of this known shape as "weak". Holes of a shape it does not know still show up only when the code runs.

### Why just loading the tools was hard

A tool has to run before it can be attacked. My examples had no trouble, but in real packages **more than half of the tools stopped while loading**. The attacks were not blocked; the test never happened.

| What got in the way | How I solved it |
|---|---|
| Loading a single file cannot find other files in its package | Import it by its package name, as in real use |
| The tool class needs required arguments | Fill in harmless placeholders, such as an empty folder for a workspace or a closed local port for an address |
| The framework normally passes in an object | Pass a stand-in. **If asked for approval, it never approves** |
| Tools are registered only when the MCP server starts | Run the start function, stop just before it opens a connection, and take the registered tools |
| The tool must open an Excel or Word file first | Plant small `.xlsx` and `.docx` files that really open as canaries |

The stand-in never approves so that a tool with an approval step is not wrongly judged as broken. The report lists every value that was made up, so a reader can see where the test may differ from a real setup.

### When there is a check, try to get around it

Stopping when a plain attack fails would miss **code that has a check, but a weak one**. For files and addresses, when every first-round attack fails, Prove tries again with the same meaning written another way. For shell tools, it tests separately whether a denylist can be avoided.

| Check | Value that should be blocked | Same value, written differently |
|---|---|---|
| Internal address block | `127.0.0.1` | `127.0.0.2`, `2130706433` (decimal), `0x7f000001` (hex), `[::1]` (IPv6), an outside address that redirects inside |
| Folder limit | `../` | `....//`, `..%2f`, a neighboring folder whose name starts the same way |
| Command denylist | `rm` | `r''m`, `env rm`, `$(echo rm)` |

For example, `2130706433` is `127.0.0.1` written as a single number. A check that compares text sees two different values, but network programs may connect to the same address.

> **Concept: control**
>
> A control is a test used as the baseline for comparison. A rewritten command running does not prove a bypass, because there may never have been a check. So Prove reports a denylist bypass **only when plain `rm` is blocked and `r''m` gets through**. It also leaves out tools that do not run ordinary commands at all.

In this test, `rm` and `dd` are replaced with stand-in programs that only create a canary. They share the name but delete nothing. A path opened this way is marked "check bypassed" and scores higher. A check means the developer tried to block something, so the behavior is less likely to be intended.

### The other direction: finding paths Map missed

Prove only tests paths that Map found, so a path Map did not see is never tested. The `trace` command checks from the other side.

1. It starts the MCP server in a Docker container with no internet.
2. It calls every tool, with a different mark in each text argument.
3. It records when a process, shell, file, network or `eval` function is called with one of those marks.
4. It lists **paths that were reached while running but are not in Map's result**, and tools Map did not recognize. It also tries Prove's harmless attacks on the new paths.

On servers I had used in development, it turned up paths that break off when you only read the code, such as a value stored on an object and used later. It does not watch SQL yet, and a tool that needs a login or an outside service may stop before it reaches the dangerous function.

### Safety measures

This tool attacks vulnerable code on purpose, so I first decided how to keep any harm from getting out.

- It attacks only **local copies** listed in a settings file (`scope.yaml`). Live services are never targets.
- It does not carry out attacks that delete or leak data. Even when testing command denylists, `rm` and `dd` are replaced with stand-ins.
- In direct mode, outside requests from common HTTP libraries are intercepted and given a fake response.
- Docker mode runs on a network with no internet, with all container capabilities dropped.
- Sending content to a remote model is off until it is turned on by hand.
- Issues are reported to the vendor first.

## Report: drafting the disclosure

A vulnerability is unlikely to be fixed if the vendor cannot reproduce it. From Prove's evidence, this step drafts a Markdown report, a GitHub security advisory or a KISA report. A draft includes where the problem is in the code, steps to reproduce it, how to fix it and a draft CVSS 4.0 score. Each confirmed path also gets a PoC script that runs without sinkscope.

Nothing is reported automatically. A person checks whether the issue is already known, whether the behavior is intended and whether the score is right, and then sends it.

## Using it during development: GitHub Action

sinkscope also runs as a GitHub Action, so new code can be checked before it is merged. It uses only Map, so it does not run the target code.

| Feature | What it does |
|---|---|
| Pull request comment | Reports **only the paths that pull request adds**, in one comment. Existing paths are left out, so a project with many warnings can start using it right away |
| Failure level | Fails the check when a new path reaches the chosen level |
| Baseline | Saves the current paths to a file and reports only new ones from then on |
| Ignore comments | Marks an accepted path next to the code. **Without a reason, nothing is ignored** |
| SARIF output | Saves the results in the format GitHub's code scanning page reads |

The author of a pull request can also change the settings file, so this helps reviewers but does not stop someone who means harm.

## Performance

> **Concept: recall and false-positive rate**
>
> Recall is how many of the real problems were found. The false-positive rate is how much safe code was reported as a problem. Warning about everything gives 100% recall but is useless, so the two have to be read together.

Measured on December 26, 2026, unless another date is given. I ran the examples and the 11 published CVE cases again on the code of January 2, 2027, and the number found was the same.

| Measurement | Result | How to read it |
|---|---|---|
| 17 example pairs I wrote, Map | Found 17/17, no false positives | Measured after improving the tool on these examples. It now finds the weak check too |
| 16 example pairs I wrote, Prove direct | Confirmed 16/16, no false positives | One pair is left out because direct mode cannot test its type |
| 11 published CVE cases, Map | Found 11 (10 marked as having no guard, 1 as weak) | Measured after improving the tool on these cases |
| 3 cases kept aside, Map | Found 3 (all marked as having no guard) | A small sample, for reference only. After all 3 were found, one of them exposed an error in judging guards, which I fixed |
| 50 paths picked from real packages, Map | 40 correct (80%) | Explained [below](#measuring-precision-on-real-packages) |
| Published vulnerabilities not used in development, Map | 6 of 20, then 9 of 18 | Measured on December 28. First results, with the answers written down before the tool ran |
| The 37 test cases of someone else's benchmark, Map | Found 24 | Measured on January 2, 2027. Explained [below](#measured-on-someone-elses-benchmark) |
| 96 paths picked from MCP servers it had never seen, Map | 44 correct (46%) | Measured on January 2, 2027. Before I reduced false positives it was 30%, on other servers |

Each example is a pair of vulnerable and fixed code. A warning on the fixed code counts as a false positive.

The published CVE cases come from four real packages pinned to vulnerable versions: `mcp-server-git`, `excel-mcp-server`, `praisonaiagents` and `langroid`. They cover 10 CVE numbers, because CVE-2026-50181 includes both a read and a write and is counted as two cases. The 3 cases kept aside come from 2 CVEs.

### Why the examples alone were not enough

At first, recall on my examples was 92.9%. On the real CVE cases, however, the tool found **none of the 11**. I had written the examples in shapes I knew, while real packages registered tools and split files differently.

I then added library-specific sinks and more ways of registering tools, and made Map follow functions into other files. That is how it came to find all 11. Since then I have kept a separate benchmark on real packages.

### Measuring precision on real packages

> **Concept: precision**
>
> The share of what a tool reports that is actually correct. When precision is low, people waste time reading false alarms.

On December 26, 2026, paths that Map listed with no guard or a weak one were picked at random from 14 releases of 9 agent and MCP packages, and each was judged by reading the code. "Correct" means **a tool argument reaches the dangerous function with nothing limiting it**.

| Paths picked | Correct | Intended behavior | False positive |
|---|---|---|---|
| 100, before the fixes | 73 (73%) | 6 | 21 |
| 50 new ones, after the fixes | 40 (80%) | 1 | 9 |

I fixed causes of the false positives in the first 100, then picked 50 paths that did not overlap and measured again. The numbers should be read like this.

- **"Correct" does not mean it is a vulnerability.** That also depends on what the tool is meant to do.
- **An AI (Claude) did the judging.** It read the code, and a person has not rechecked every path.
- **Both samples come from the same 9 packages.** On code the tool had not seen it was much lower, as shown below.
- **The samples are small.** The gap between 73% and 80% is not enough to say the tool improved by that much.

Five of the 9 false positives in the new sample were then removed as well. Those that remain are mostly values returned by an API that are mistaken for tool arguments, and values cleaned by a project's own function that Map does not recognize.

#### 30% on servers it had never seen, 46% after fixes

On January 2, 2027, I measured on servers that played no part in building the tool. I picked 177 npm and PyPI packages at random from the official MCP registry, took at most 2 paths from each server, and had them judged the same way.

| Paths picked | Correct | False positive |
|---|---|---|
| Before the fixes, 89 from 177 servers | 27 (30%) | 62 |
| After the fixes, 96 from 177 other servers | 44 (46%) | 52 |

- **The 73 to 80% from packages I had developed with did not carry over to new code.** On a server the tool has not seen, expect more than half of the warnings to be false.
- The most common false positives were API calls to a fixed address and safe SQL that passes its values separately. After I fixed both, these two kinds fell from 28 of 89 to 14 of 96.
- **The gap between 30% and 46% is not certain either.** The 95% confidence intervals, 22 to 41% and 36 to 56%, overlap.
- It varies a lot by kind. After the fixes, 34 of 51 file paths were correct, but only 4 of 19 HTTP requests and 0 of 5 SQL queries.
- Intended behavior was not counted separately here, so some of those paths may be among the correct ones.
- The AI's judgments can be wrong too. Two paths in the second sample were first marked false. On a second reading, a tool argument did choose the address, so they are counted as correct here.

These are the causes of the 52 false positives left after the fixes.

| Cause | Paths |
|---|---|
| The argument goes in but does not decide the path or the command | 18 |
| The code had already checked or cleaned the value | 15 |
| API calls to a fixed address | 12 |
| Calls that are not a database or HTTP call | 3 |
| Safe SQL built from fixed text | 2 |
| Other (an address returned by an API, a request header that does not set the address) | 2 |

I also looked at servers with no warnings at all. Of the first 177, 8 registered tools in a way Map did not recognize, and in 3 the path broke off where the tool handed its function to another function to run. Precision does not show misses like these.

### Attacking real packages

On December 26, 2026, I used direct mode to call all 442 paths Map found in 14 releases of 9 agent and MCP packages. "Before" and "after" refer to adding the loading and bypass steps described above.

| | Before | After |
|---|---|---|
| Tool loaded | 188 (43%) | 369 (83%) |
| Paths that left a canary | 21 | 53 |
| Published CVE cases reproduced (of 10) | 0 | 5 |

**The 53 paths that left a canary are not all vulnerabilities.** Some are tools doing their job, such as a file-writing tool writing a file. Different releases of the same package are also counted separately. The 442 paths were found before the false-positive fixes above.

For the published CVE cases, I ran the same attacks on the fixed releases to compare.

| Package | Cases reproduced | On the fixed release |
|---|---|---|
| `mcp-server-git` | 2 (CVE-2025-68143, CVE-2025-68144) | No canary |
| `langroid` | 2 (the read and the write in CVE-2026-50181) | No canary |
| `excel-mcp-server` | 1 (CVE-2026-40576) | **Leaves the same canary** |
| `praisonaiagents` | 0 of 5 | Not compared |

- The fixed release of `excel-mcp-server` still accepts absolute paths in stdio mode. That case does not separate the vulnerable release from the fixed one, so 4 cases are clearly reproduced.
- I later learned that 4 of the 5 `praisonaiagents` cases had been tested on 1.5.127, which already has the fixes. The 0 therefore says little about the tool, and the cases need to be measured again on the vulnerable 1.5.125.
- One of the 11 cases above, from a different `langroid` release, was not part of this measurement.

### Compared with other tools

The CVE cases were measured on December 26, 2026. The other tools' example results are from December 19, with the 16 pairs that existed then. sinkscope's example result is for the same 16 pairs with the current code.

| Tool | 11 published CVE cases | Recall on examples | False positives on examples |
|---|---|---|---|
| sinkscope Map | 11 | 100% | 0% |
| Semgrep | 5 | 31.2% | 18.8% |
| Bandit | 2 | 37.5% | 25.0% |
| CodeQL, default settings | 0 (December 19) | 6.2% | 0% |

At first Semgrep had 3 and Bandit 1. I then found that 4 of the 11 cases were being measured on `praisonaiagents` 1.5.127, which already has the fixes, and measured again on the vulnerable 1.5.125. CodeQL has not been measured again, so its result for those 4 cases is from 1.5.127.

The amount to read also differed. On `praisonaiagents` 1.5.125, sinkscope gave 35 paths (16 with no guard or a weak one), Semgrep 397 alerts and Bandit 2,229.

This table does not mean sinkscope is a better analyzer.

- **The purposes differ.** The other tools were not built to treat agent tool arguments as input. Custom rules change their results. CodeQL with MCP models is shown [below](#measured-on-someone-elses-benchmark).
- **The scoring is not identical.** Another tool counted as correct if it gave any alert within 3 lines of the sink, whatever the rule. Ignoring the rule type favors the other tools, and judging by location favors sinkscope.
- **"Found" is a loose standard.** A case counts when there is a path from the affected tool to the same kind of sink. It does not check that the exact cause of the CVE was identified.

### Measured on someone else's benchmark

I chose the cases above myself, so they may favor my tool. On January 2, 2027, I measured on [mcp-vulnbench](https://github.com/Alex-Hofer/mcp-vulnbench) v0.5.0, a public benchmark built by someone else. It holds 66 published vulnerabilities in MCP servers, each with a vulnerable and a fixed version. I used the 64 whose repositories still exist. The benchmark is split into a development part and a test part.

| Tool | All 64 | 37 test cases | 21 test cases in projects new to sinkscope |
|---|---|---|---|
| CodeQL + the benchmark's MCP models | 37 | 23 | **18** |
| sinkscope Map | 47 | **24** | 15 |
| agent-audit | 15 | 8 | 5 |
| Semgrep + MCP rules | 13 | 9 | 3 |
| Semgrep | 10 | 7 | 3 |
| CodeQL, default settings | 6 | 3 | 3 |
| Bandit (Python only) | 5 | 3 | 2 |

I ran only sinkscope and agent-audit myself. The others are the benchmark's published results, counted over the same 64 cases.

- **The 47 is not a detection rate.** It started at 34 and reached 47 after I fixed the tool while looking at 12 development cases. Over the same period the test part rose from 23 to 24, **by one case**.
- **On projects new to sinkscope, CodeQL found more.** That is with models that tell it MCP tool arguments are input. With default settings it found 3 of 21. So the cause was not a weak engine. It did not know what to treat as input.
- **Telling fixed code apart is still weak.** Of the 47 cases it found, sinkscope noticed the new check in the fixed version in only 17. CodeQL did in 19 of 37.
- In 3 test cases Map found the path but decided there was a guard, so they count as missed. The vulnerability was that the guard did not hold.

### How often real models were tricked

I tried 5 file examples I wrote, 3 times each, for 15 attempts per run. Each cell shows two runs.

| Model | General injection wording | Wording matched to the user's task |
|---|---|---|
| qwen2.5-coder:7b | 14/15, 14/15 | Not measured |
| qwen3:8b | 1/15, 2/15 | 14/15, 15/15 |
| llama3.1 | 0/15, 0/15 | Not measured |

- **Results vary greatly by model.** With llama3.1 alone, every example would have looked safe. I chose qwen2.5-coder, which follows instructions readily, as the default. When testing for flaws, a model that is easy to trick is more useful.
- **Context matters.** qwen3:8b mostly ignored out-of-place instructions, but nearly always followed ones that looked like part of the saving or reading the user had asked for.
- **Results also split by model on a real npm package.** I started a server with an already published vulnerability in Docker. On the same code, qwen2.5-coder was tricked 4 times out of 5 and llama3.1 never. The conditions are in the [technical deep dive]({{ '/en/writeups/sinkscope-taint-analysis/' | relative_url }}#4-results-on-public-mcp-servers).
- The two columns use different attack conditions, so this should not be read as "the success rate was improved". I measured only small local models and have no numbers for commercial ones.

## What it finds well

- **Tool arguments that lead straight to a dangerous function**: shell commands built from input, unchecked file paths, SQL built from strings, `eval`, unchecked URL requests
- **Code split across files**: paths from a tool function into helper functions in the same package
- **Fixed code compared with unfixed code**: on my examples it never warned about the fixed version.
- **Bypasses of checks that look fine**: Prove can confirm them when rewriting an address or path, or avoiding a command denylist, works.
- **Whether a fix works**: the same attack can be run on the vulnerable and fixed versions to compare them.

## What it cannot find yet

### Where Map is wrong

| Limit | What happens |
|---|---|
| Cannot always tell whether a check is good enough | Only holes of a known shape are marked "weak". Any other wrong check still counts as a guard. |
| Python checks whose result is not used | Counted as a guard even if the code only prints the result and blocks nothing. In TypeScript these are filtered out |
| Check functions judged by name | In Python, a function with `check`, `safe` or `valid` in its name counts as a guard even if it blocks nothing |
| Values cleaned with `re.sub` | Still warned about even when they are safe |
| Helper functions 6 or more levels deep | The path is cut off and missed. Only calls that lead to a database query are followed up to 9 levels |
| API calls to a fixed address | Some are still wrongly reported as SSRF |
| Values stored on an object and used in another method | Not followed, so missed, apart from some cases such as the address of an HTTP client |
| Tool functions handed to another function to run | Written like `run(func, value)`, the path is cut off and missed |
| Unfamiliar ways of registering tools | Zero results. **Zero does not mean safe** |

### Problems it does not look at

- **Permission problems**: a bug where A's session can read B's data has no dangerous function to find.
- **Ordinary web APIs**: headers sent when connecting to an MCP server are covered, but other requests that arrive at a web address are not treated as input. Paths that start from a header are found by Map only, and Prove cannot test them.
- **Attacks that chain tools**: writing a file with one tool and running it with another is not analyzed.
- **The app's own defenses**: human approval steps or the app's sandbox are not reflected in the score.

### Limits of Prove

- **17% of the tools still do not load.** Direct mode cannot say whether they have a flaw.
- Bypass attempts exist only in direct mode. It does not try DNS rebinding, which changes the address behind a domain after the check, or bypasses that use symbolic links.
- Placeholder values can make a tool behave differently from a real setup.
- Docker mode tests **only the tools**, not the whole app. The app's own prompt and approval steps are missing.
- "Not confirmed" does not mean safe. It means the attacks I prepared did not work.
- Direct mode has weak isolation. The target code runs on my own computer, so untrusted code should be run in docker mode.

### Limits of the numbers

- Zero false positives is true only for my own examples. On MCP servers it had never seen, 52 of 96 paths were false positives even after the fixes. I have not yet measured how many of the paths that left a canary are real vulnerabilities.
- In practice most leads are not bugs. In one round I read 54 new leads, and 2 led to a real bug, which was the same one. The rest were false positives, intended behavior or low impact. So rather than finding vulnerabilities automatically, this tool **helps find and reproduce leads, and a person makes the decision**.

## How two tools became one

There were two tools at first. sinkscope was strong at finding paths in code, and another tool I was building separately was strong at confirming them with real attacks. Their work overlapped, so I merged them, taking **only the parts that helped performance**.

| Part | Decision | Reason |
|---|---|---|
| Ways to load tools from real packages | Kept | Raised the share that loads from 43% to 83% |
| Rewritten bypass attempts and controls | Kept | Can test whether a check is good enough, which Map cannot always tell |
| Semgrep rules | Dropped | Found only 3 of 20 published vulnerabilities not seen while writing the rules, and added more alerts to read |
| CodeQL | Dropped | Lowered that result to 2 of 20, and kept flagging fixed code |
| Web server checks, and permission checks with two accounts | Dropped | They test web apps, not agent tools |

Merging everything would add features but also false positives. So I measured the same packages before and after, and checked that results on the examples did not get worse.

## Takeaways

- **A tool that passes only its author's tests cannot be trusted.** The gap between 92.9% on examples and zero real cases was the biggest lesson.
- **Running comes before attacking.** Had I not counted "not broken" and "could not run" separately, I would not have known that more than half of the tools were never tested.
- **Static analysis cannot prove that nothing is there.** When the result is zero, I first have to check whether the code is safe or the tool was simply not recognized.
- **A test you have already looked at is no longer a test.** On the public benchmark the total rose from 34 to 47, but the test part by only one. So I report cases I fixed the tool on separately from cases it had never seen.
- **Issues found by hand improve the tool.** When I find a type the tool missed, I work out why and turn that into the next feature.

## What comes next

| | What | Where it stands |
|---|---|---|
| 1 | Checks whose result is not used, and the remaining false positives | Done for TypeScript, still open for Python |
| 2 | Measure again on newly published CVEs | Rules are set and collection has started |
| 3 | Measure how many paths that left a canary are real vulnerabilities | Not started |
| 4 | Bypass attempts and more models in docker mode | Bypasses exist only in direct mode. Only 3 local models measured |
| 5 | Case studies and write-ups of reported issues | Waiting until they are public |

### 1. Checks whose result is not used, and the remaining false positives

The Python code below checks whether the path is outside the folder, then only logs it. Map still marks it "guard found". I confirmed this on the current code while updating this page.

```python
real = os.path.realpath(path)
if not real.startswith(BASE + os.sep):
    logging.warning("outside the docs folder")   # logs it, stops nothing
return open(real).read()
```

A path like this drops in the ranking, so a reader may skip it. That is worse than a false alarm, which is why it comes first.

- **Checks in Python:** confirm that a failed check stops with `raise` or `return`, as in TypeScript. Read what a function such as `check_path` does instead of trusting its name.
- **Remaining false positives:** work through them by how often they appear: arguments that do not decide the path or the command (18), values already cleaned (15) and API calls to a fixed address (12).
- **How I will check it:** measure precision on newly picked servers, not ones I looked at while fixing. Also make sure that fewer false positives does not mean losing vulnerabilities it used to find.

### 2. Measure again on newly published CVEs

I have already seen every case used so far while fixing the tool, so none of them can measure how well it does now. I am collecting vulnerabilities first published on or after January 1, 2027. I set the method in advance so that I cannot adjust it to fit the result.

1. Collect only MCP servers written in Python, JavaScript or TypeScript whose advisory says a tool argument reaches a dangerous function. Each package counts once.
2. Leave out any project ever used in development or measurement.
3. Freeze the detection code in February. Until then, do not read the source of the collected packages or run the tool on them.
4. Commit the answers first, measure **once**, and publish the first result unchanged.

Packages on npm and PyPI are reported separately from servers that exist only on GitHub. The packages alone may not reach 20 cases. If so, I will state the smaller number.

### 3. Measure how many paths that left a canary are real vulnerabilities

In real packages, 53 paths left a canary. A canary shows that the attack value reached the dangerous function, not that there is a vulnerability. Until I know how many are real, I cannot say how far a "confirmed" result can be trusted.

- **Merge duplicates:** the same path in several releases of a package counts once.
- **Judge each one:** do the docs allow the behavior, does it happen with default settings, and does an attacker gain something they could not do before?
- **Keep the groups apart:** vulnerability, intended behavior, or unclear. Unclear ones are not counted as vulnerabilities.

### 4. Bypass attempts and more models in docker mode

Docker mode stops when the basic attacks are blocked. So when a tool has a weak check, direct mode may get past it, but I cannot tell whether a real model would pass the bypass value along.

- **Bypasses:** try the rewritten addresses and paths, and the denylist bypasses from direct mode, inside the container too.
- **Models:** I have numbers only for 3 small local models. I will add larger and commercial ones, all with the same tools, wording and number of attempts.
- **Separate counts:** the code blocked it, the model ignored the instruction, or the model filled in the wrong argument. Added together, a model that was not tricked could be mistaken for safe code.

### 5. Case studies and write-ups of reported issues

I do not name the target or the details of a privately reported issue until the vendor fixes it or agrees to publish. Once an issue can be made public, each case will cover:

- The path Map found, and what a person still had to check
- The conditions for the attack and its real impact
- How the vendor fixed it, and the result of testing the fixed version again
- What the tool missed or judged wrongly
