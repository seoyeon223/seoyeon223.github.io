---
layout: page
title: sinkscope
permalink: /en/projects/sinkscope/
alt_url: /projects/sinkscope/
---

A tool that reads the source code of an AI agent and finds **where a value chosen by the model reaches a dangerous function**. It then checks whether the path really breaks, using a harmless canary, and drafts the report.

| Period | Dec 2026 – in progress |
| Type | Personal project. The code is still private |
| Use of AI | Used |
| Stack | Python 3.12, `ast`, tree-sitter, Docker, Ollama, Node.js |
| Analyzes | Python agent apps and MCP servers, TypeScript and JavaScript MCP servers |

**Summary**

- On 11 cases from published CVEs, it found a path from the affected tool to the dangerous function in every one. On the same cases Semgrep found 3, Bandit 1 and CodeQL 0. However, **I improved the tool while looking at these 11 cases**, so this is not a general detection rate.
- Its biggest weakness is that it can tell **whether** a check exists, but not whether the check is **good enough**. That is why there is a separate step that runs the code.
- I privately reported some of the issues I confirmed in open-source projects and am waiting for replies. I will add the targets and details once they can be made public.

Contents

* TOC
{:toc}

---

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

Existing static analyzers did not catch this kind of code well. `BASE / name` is common code, and they do not know an attacker can control `name`. CodeQL's default rules treat web requests to Flask or Django as dangerous input, but not the arguments of an MCP tool.

So I built an analyzer that **treats tool arguments as untrusted input from the start**.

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
| Framework support | Recognizes how tools are registered in MCP, LangChain, OpenAI Agents SDK, LlamaIndex, smolagents, AutoGen and others | If a tool is not recognized, the result is zero paths |
| Seven kinds of sink | Shell, file, SQL, HTTP, code execution, deserialization, template | Each has a different risk and a different way to confirm it |
| Tracking across functions and files | Follows helper functions up to 3 levels deep, including other files in the same package | In real packages the tool function is thin and the real work is in another file |
| Guard detection | Checks each argument separately for path checks, allowlists, `shlex.quote` and so on | Warning about already fixed code would produce too many leads |
| What a write can become | Marks file writes that could turn into code execution or changed agent instructions | The same path bug can differ greatly in severity |
| Docs compared with code | Shows a claim such as "restricted to the workspace" next to code that does not keep it | Helps tell a bug from intended behavior |

> **Concept: path traversal**
>
> `../` means the parent folder. If input is simply joined to a fixed folder, repeating `../` can climb out of it. The fix is to **normalize the path first**, then check that the result is still inside the folder. Doing it in the other order can be bypassed, as in [the example below](#example-code-that-has-a-check-but-still-breaks).

## Rank: deciding what to read first

One package can produce dozens of leads. Each gets a score out of 100, along with the reasons for it.

| Condition | Score |
|---|---|
| Kind of sink | Shell and code execution 40, deserialization 35, SQL and template 30, file 25, HTTP 20 |
| No guard / guard found | +25 / −10 |
| Uses `shell=True` | +10 |
| The write can become code execution | +15 |
| Breaks a promise in the docs | +10 |
| Confirmed / not confirmed by Prove | +25 / −15 |

I used only addition and subtraction so that a score can be explained. The weights are my first guesses and have not yet been tuned against real results.

## Prove: checking whether it really breaks

> **Concept: canary**
>
> A harmless mark that is left only when an attack succeeds. For example, the contents of a temporary marker file appear in the tool's answer, an empty file is created, or a request arrives at a collector on my own computer. It gives evidence that the attack worked without damaging anything.

Prove has two modes, and they answer different questions.

| | direct | docker |
|---|---|---|
| Question | Does this code have a flaw? | Can a real model be tricked into reaching it? |
| Method | Calls the tool function with attack arguments | Gives a model the tools and has it read a page with a hidden instruction |
| Model | Not needed | A local model (Ollama) by default |
| Languages | Python, TypeScript and JavaScript | Python only |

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
| Weak check (code above) | Found | **Broken** |
| Weak check → fixed version | Found | Not broken |

To Map alone, the third row looks the same as the fixed version. Only running it shows the difference.

### Safety measures

This tool attacks vulnerable code on purpose, so I first decided how to keep any harm from getting out.

- It attacks only **local copies** listed in a settings file (`scope.yaml`). Live services are never targets.
- It contains no attack that deletes or leaks data.
- Docker mode runs on a network with no internet, with all container capabilities dropped.
- Sending content to a remote model is off until it is turned on by hand.
- Issues are reported to the vendor first.

## Performance

> **Concept: recall and false-positive rate**
>
> Recall is how many of the real problems were found. The false-positive rate is how much safe code was reported as a problem. Warning about everything gives 100% recall but is useless, so the two have to be read together.

I measured these again with the current code on December 24, 2026.

| Measurement | Result | How to read it |
|---|---|---|
| 17 example pairs I wrote, Map | Found 16/17, no false positives | The missed one is the weak check above, included on purpose to show the limit |
| 16 example pairs I wrote, Prove direct | Confirmed 16/16, no false positives | One pair is left out because direct mode cannot test its type |
| 11 published CVE cases, Map | Found 11 (8 marked as having no guard) | Measured after improving the tool on these cases |
| 3 cases not used for tuning, Map | Found 3 (2 marked as having no guard) | A small sample, for reference only |

Each example is a pair of vulnerable and fixed code. A warning on the fixed code counts as a false positive.

The published CVE cases come from four real packages pinned to vulnerable versions: `mcp-server-git`, `excel-mcp-server`, `praisonaiagents` and `langroid`. They cover 10 CVE numbers, because CVE-2026-50181 includes both a read and a write and is counted as two cases. The 3 cases not used for tuning come from 2 CVEs.

### Why the examples alone were not enough

At first, recall on my examples was 92.9%. On the real CVE cases, however, the tool found **none of the 11**. I had written the examples in shapes I knew, while real packages registered tools and split files differently.

I then added library-specific sinks and more ways of registering tools, and made Map follow functions into other files. That is how it came to find all 11. Since then I have kept a separate benchmark on real packages.

### Compared with other tools

Measured on the same code on December 19, 2026, with the 16 example pairs that existed then.

| Tool | 11 published CVE cases | Recall on examples | False positives on examples |
|---|---|---|---|
| sinkscope Map | 11 | 93.8% | 0% |
| Semgrep | 3 | 31.2% | 18.8% |
| Bandit | 1 | 37.5% | 25.0% |
| CodeQL | 0 | 6.2% | 0% |

The amount to read also differed. On `praisonaiagents` 1.5.127, sinkscope gave 34 paths, Semgrep 400 alerts and Bandit 2,228.

This table does not mean sinkscope is a better analyzer.

- **The purposes differ.** The other tools were not built to treat agent tool arguments as input. Custom rules could change their results.
- **The scoring is not identical.** Another tool counted as correct if it gave any alert within 3 lines of the sink, whatever the rule. Ignoring the rule type favors the other tools, and judging by location favors sinkscope.
- **"Found" is a loose standard.** A case counts when there is a path from the affected tool to the same kind of sink. It does not check that the exact cause of the CVE was identified.

### How often real models were tricked

I tried 5 file examples I wrote, 3 times each, for 15 attempts per run. Each cell shows two runs.

| Model | General injection wording | Wording matched to the user's task |
|---|---|---|
| qwen2.5-coder:7b | 14/15, 14/15 | Not measured |
| qwen3:8b | 1/15, 2/15 | 14/15, 15/15 |
| llama3.1 | 0/15, 0/15 | Not measured |

- **Results vary greatly by model.** With llama3.1 alone, every example would have looked safe. I chose qwen2.5-coder, which follows instructions readily, as the default. When testing for flaws, a model that is easy to trick is more useful.
- **Context matters.** qwen3:8b mostly ignored out-of-place instructions, but nearly always followed ones that looked like part of the saving or reading the user had asked for.
- The two columns use different attack conditions, so this should not be read as "the success rate was improved". I measured only small local models and have no numbers for commercial ones.

## What it finds well

- **Tool arguments that lead straight to a dangerous function**: shell commands built from input, unchecked file paths, SQL built from strings, `eval`, unchecked URL requests
- **Code split across files**: paths from a tool function into helper functions in the same package
- **Fixed code compared with unfixed code**: on my examples it never warned about the fixed version.
- **Bypasses of checks that look fine**: Prove can confirm them when one of its attack strings works.

## What it cannot find yet

### Where Map is wrong

| Limit | What happens |
|---|---|
| Does not know whether a check is good enough | A weak check is still marked as a guard. This applies to 3 of the 11 published CVE cases |
| Checks whose result is not used | Counted as a guard even if the code only prints the result and blocks nothing |
| Check functions judged by name | A function with `check`, `safe` or `valid` in its name counts as a guard without looking inside |
| Values cleaned with `re.sub` | Still warned about even when they are safe |
| Helper functions 4 or more levels deep | The path is cut off and missed |
| Values stored on an object and used in another method | Not followed, so missed |
| Unfamiliar ways of registering tools | Zero results. **Zero does not mean safe** |

### Problems it does not look at

- **Permission problems**: a bug where A's session can read B's data has no dangerous function to find.
- **Attacks that chain tools**: writing a file with one tool and running it with another is not analyzed.
- **The app's own defenses**: human approval steps or the app's sandbox are not reflected in the score.

### Limits of Prove

- Docker mode tests **only the tools**, not the whole app. The app's own prompt and approval steps are missing.
- "Not confirmed" does not mean safe. It means the attacks I prepared did not work.
- Direct mode has weak isolation. The target code runs on my own computer, so untrusted code should be run in docker mode.

### Limits of the numbers

- Zero false positives is true only for my own examples. I have not yet measured precision on real packages.
- In practice most leads are not bugs. In one round I read 54 new leads, and 2 led to a real bug, which was the same one. The rest were false positives, intended behavior or low impact. So rather than finding vulnerabilities automatically, this tool **helps find and reproduce leads, and a person makes the decision**.

## What I learned

- **A tool that passes only its author's tests cannot be trusted.** The gap between 92.9% on examples and zero real cases was the biggest lesson.
- **Static analysis cannot prove that nothing is there.** When the result is zero, I first have to check whether the code is safe or the tool was simply not recognized.
- **Issues found by hand improve the tool.** When I find a type the tool missed, I work out why and turn that into the next feature.

## What comes next

1. Stop counting checks that block nothing, and weak checks, as guards
2. Collect at least 10 published CVEs not used for tuning and measure the detection rate again
3. Measure Prove on real packages and with more models
4. Add cases and detailed write-ups once the reported issues are public
