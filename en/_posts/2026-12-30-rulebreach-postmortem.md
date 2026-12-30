---
title: "2 out of 40 unseen apps: why rulebreach, my automated vulnerability scanner, failed"
summary: "Scores rose on practice apps but did not carry over to real ones. Six mistakes, and what I will change in the next security tool"
badge: Failure case · Postmortem
badge_quiet: true
lang: en
order: 5
permalink: /en/writeups/rulebreach-postmortem/
alt_url: /writeups/rulebreach-postmortem/
redirect_from:
  - /en/projects/rulebreach/
  - /en/projects/ruleproof/
  - /en/writeups/rulebreach-auditing-my-own-projects/
  - /en/writeups/ruleproof-auditing-my-own-projects/
---

- Subject: rulebreach, a tool I built that attacks an authorized web service inside an isolated copy
- Period: December 2026
- Status: concluded as a failure at finding vulnerabilities in apps it has not seen
- Code: [rulebreach-public](https://github.com/seoyeon223/rulebreach-public) (README in Korean)
- AI was used for development and writing

Contents

* TOC
{:toc}

## Summary

I built rulebreach to send 85 kinds of attacks to a web service automatically and report what to fix. The goal was to **find at least 4 known vulnerabilities in 10 apps it had never seen**. Over four sets of apps, the best result was 1 of 10.

- **It found 2 in 40 unseen apps.** On apps I had studied and fixed the tool for, it found 30 of 40, but that did not carry over to the next app.
- **18 of its 27 serious alerts were wrong.**
- **The biggest cause was an assumption.** I believed that more kinds of attacks would find flaws in new apps. But what counts as wrong differs from app to app, and the tool did not know it.
- **I could have known sooner.** I tested on real apps only after building all 85 attacks, and I had not decided when to stop.

## What I built

![The flow: write down the authorized scope, start a copy with no internet access, compare normal use with attacks to reach a verdict, then retest with the same attacks after the fix]({{ '/assets/img/rulebreach-flow-en.svg' | relative_url }})

The tool copies the app into Docker with no internet access, walks through its screens with a browser to collect addresses and input fields, and then attacks them: SQL injection, XSS, SSRF, opening another user's data and so on. It was designed not to report a suspicious response by itself, but to check for a result that appears only when the attack works.

## Results

### Published vulnerabilities in real apps

I picked open-source apps with published CVEs and set one CVE per app as the answer. I first confirmed that it reproduces only on the vulnerable version, then scanned each app for up to 9 minutes. Each score on unseen apps was measured once. Only after writing it down did I look at the misses and fix the tool, and from the second round of fixes on I picked 10 new apps each time.

| Measurement | Unseen apps | Apps I studied and fixed for |
|---|---|---|
| First run | **0 / 10** | 2 / 10 |
| After the 1st round of fixes | 0 / 10 (same apps as above) | 10 / 10 |
| After the 2nd round | **1 / 10** | 18 / 20 |
| After the 3rd round | **1 / 10** | 24 / 30 |
| After the 4th round | **0 / 10** | 30 / 40 |

The bold numbers cover 40 different apps and add up to 2. The right column includes some apps that I did not rerun, using their earlier results.

### Practice apps

On 11 public apps that are vulnerable on purpose, the tool found 75 of 355 known flaws at first (21%) and 230 after fixes (65%). Judged by this number alone, it seemed to be improving a lot.

### False alarms

From the second to the fourth round of fixes, I checked every alert rated high or above on unseen real apps.

| Measurement | Alerts | Wrong |
|---|---|---|
| After the 2nd round | 12 | 5 |
| After the 3rd round | 4 | 4 |
| After the 4th round | 11 | 9 |
| **Total** | **27** | **18** |

The last 9 all came from one app. Even so, for the person receiving the report, two out of three alerts were wasted work.

## Why it failed

### 1) I believed more attacks would find flaws in new apps

Most flaws in real apps were visible only if you knew that "this must not happen in this app". Here are three apps it missed. All of these CVEs are already public.

| App | What the tool did | What it did not know |
|---|---|---|
| Snipe-IT | Attacked the vulnerable address in several ways | That this user **should not see** that data |
| Dolibarr | Put a script in the vulnerable value | That another value must be sent with it before it appears on the page |
| LobeChat | Learned the vulnerable address | That the request body must be a plain URL |

A person reading the code would notice, "Only admins should use this, but nothing checks." A tool that sends a fixed set of attacks cannot.

This was not news, either. In a [2010 study comparing 11 scanners](https://sites.cs.ucsb.edu/%7Evigna/publications/2010_doupe_cova_vigna_dimva10.pdf), no scanner found 8 of the 16 planted vulnerabilities, and logic flaws were among them. I should have read it before building anything.

### 2) I never fully solved reaching the flaw

Until the third round of fixes, most misses happened because the tool never reached the vulnerable request. After the fourth, when it could read the app's code, it learned the right address in 8 of 10 apps. It still found none. Knowing the address and sending the right attack are separate problems.

Time was not the reason. I scanned three apps for 27 minutes each instead of 9, and it missed all three again.

Narrowing the problem gave a similar result. In a separate trial, I ran the code before and after a change side by side and looked only for **newly opened access control holes**. It caught 7 of 12 in the apps used for development, but 2 of 10 in unseen apps. In 7 of the 8 misses, it had not found the address or the value.

### 3) I took an easy test's score for skill

While the practice app score rose from 21% to 65%, I thought the tool was improving. It was really being fitted to the answers for those apps. There was a sign: after I improved the tool on 3 apps and ran it on 3 others, they went from 18 to 19 of 45, almost no change.

I started testing on real CVEs only after building all 85 attacks. The most important test came last.

### 4) I had no rule for stopping

After the first round of fixes, the result was 10 of 10 on the apps I had fixed for and 0 of 10 on unseen ones. I should have read that as the method being wrong. Instead I repeated it three more times: look at the misses, add rules. I had a goal of 4 in 10, but no rule to stop if I did not reach it within a set number of tries.

For the later before-and-after trial, I wrote down "drop it below 6 of 10" in advance. That trial reached its conclusion in under 3 hours.

### 5) I counted false alarms late

I focused on how many flaws it found and measured how many alerts were right only later. Although the tool was built to confirm results before reporting them, new apps kept producing new kinds of false alarms. The rules for checking evidence were also fitted to the apps I had seen.

### 6) I checked users and existing tools late

I built features before talking to anyone who might pay for the tool. I never compared it with free scanners such as ZAP on the same apps. When I looked later, open-source tools such as [Strix](https://github.com/UseStrix/strix) already had AI read the code, prove flaws by attacking, and check every pull request. My goals were also mixed, between a product to sell, finding CVEs and a portfolio piece, which blurred what I needed to check first.

## What still holds up

- **Proving worked.** For the vulnerabilities in 50 apps, I sent a hand-written attack to the vulnerable and the fixed version, and it told them apart correctly all 100 times. I had picked only apps where the flaw reproduces, so this says nothing about finding. What failed was **finding**; **proving** was usable.
- **The isolated copy was safe.** During testing the tool once clicked "delete selected users" and erased its own account. Because it was a copy, nothing was harmed.
- **The test method was sound.** I wrote the answers first and measured unseen apps only once. That let me reach a conclusion without dressing up a bad result.

## What I will change in the next security tool

1. **Count only the score on unseen apps as skill.** The score on apps I fixed for only confirms that I fixed bugs.
2. **Write the pass and stop criteria before testing.** If the tool misses them, change the method instead of adding features.
3. **Decide first who says what is wrong.** Either pick a narrow problem with a clear rule, or have a person or AI write the rules for each app.
4. **Measure finding and proving separately.** Measured together, they hide which one is weak.
5. **Always report how many alerts are right.** When there are none, say whether the app held or the tool never got there.
6. **Check existing research and tools before building.** Run existing tools on the same test first.
7. **Ask the people who would use it first.**

### Direction

I am dropping the goal of automatically finding every flaw in every app. Instead I want to split the roles.

| Step | Who does it |
|---|---|
| Find what could go wrong | People and AI reading the code |
| Prove that the attack really works | The tool, inside an isolated copy |
| Output | Evidence that anyone can run again |

The first candidate is apps with AI features. "Does the app still hold when the AI is fooled?" is a question with a fairly clear rule. I am still testing it, so I cannot say it works. This time, if it misses the criteria, I stop.

## What this does not show

- **I do not know whether AI would fix it.** I added `--ai`, where AI reads the code and designs attacks, but never scored it with a real model.
- **It does not mean the tool is worse or better than other scanners.** I did not compare them under the same conditions.
- **Only one CVE per app counted as the answer.** Other issues the tool found are not in this score.

## Code

The code is at [rulebreach-public](https://github.com/seoyeon223/rulebreach-public) as an experimental version. The README explains how to run it. Use it only on apps you made or are authorized to test. A scan that finds nothing does not mean the app is safe.
