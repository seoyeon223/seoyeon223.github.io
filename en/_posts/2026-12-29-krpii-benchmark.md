---
title: "Masking Korean personal data: regex, Presidio, a small LLM and my own 15.5 MB model compared"
summary: "Accuracy, false positives and latency on the same 1,000 documents, where spacing and obfuscation break each tool, and a leak I found and fixed while writing this"
badge: Benchmark · 7 tools
badge_quiet: true
lang: en
order: 4
permalink: /en/writeups/krpii-benchmark/
alt_url: /writeups/krpii-benchmark/
---

- Subject: [KrPII]({{ '/en/projects/krpii/' | relative_url }}), an open source engine I built to find and mask Korean personal data
- Compared with: plain regex, Microsoft Presidio, ko-pii, ko-pii + the Veil model, and a small LLM (Qwen3.5 2B)
- Measured on: 2026-12-29
- Code and raw results: [krpii/benchmark](https://github.com/seoyeon223/krpii/tree/main/benchmark)
- AI was used

Contents

* TOC
{:toc}

## Summary

A tool that masks personal data before text reaches an LLM can fail in two ways. It misses personal data, or it masks text that was fine. On top of that, every request pays its latency. I measured all three under the same conditions.

- **On 1,000 business documents, KrPII scores 98.0% precision, 84.6% recall and an F1 of 0.908.** It masked every phone number, email, resident registration number and bank account, but only **50% of addresses and 77% of names**.
- **KrPII is not the most accurate tool.** ko-pii + Veil, which uses a 143 MB model, leads with an F1 of 0.982. KrPII's advantage is that it is about a ninth of the size (15.5 MB) and runs inside a browser or a Cloudflare Worker.
- **The small LLM took 9.0 seconds per document.** KrPII took 0.11 seconds on the same CPU. Its recall was also lower: 68.2%, against 86.5% for KrPII on the same 120 documents. It did leave all 90 confusable ordinary words alone, such as 대구 used to mean cod.
- **Testing altered input exposed a leak in KrPII.** It masked none of 40 addresses that had invisible characters inserted. After the fix it masks all 40.

![Accuracy and latency per tool. Horizontal axis: latency per document (log scale). Vertical axis: F1]({{ '/assets/img/krpii-benchmark-en.svg' | relative_url }})

## How I measured

**Test data**

| Data | Contents | Keep in mind |
|---|---|---|
| Business documents (headline) | [K-PII-Bench](https://huggingface.co/datasets/woohyun212/k-pii-bench), 1,000 documents, 3,006 items | Synthetic documents from another research team, so the most neutral. Only 49 sentence templates, though |
| Conversations | [KDPII](https://zenodo.org/records/10968609), 4,891 sentences, 629 items | KrPII and Veil were trained on other sentences from the same dataset |
| Names in news and reviews | [KLUE](https://huggingface.co/datasets/klue/klue), 841 sentences with names swapped for ordinary ones, 1,174 items | KrPII and Presidio's Korean model were trained on other sentences from the same dataset |
| Altered input | Sentences made for this post, plus my existing evasion test | Short, made-up sentences. Good for finding weak spots, not for ranking tools overall |

**Scoring**

- **Recall**: the share of personal data masked without leaving a single character. If only the apartment number of an address is left, it counts as a miss.
- **Precision**: the share of masked spans that really were personal data.
- **False positive rate (FPR)**: the share of sentences with no personal data in which something was masked. Every business document contains personal data, so I measured this on 3,183 conversation sentences and 667 news and review sentences.
- The type label is ignored. A name mislabelled as an address is still protected.

**Environment**: 4-core CPU (Xeon 2.1 GHz), no GPU. One document at a time, model loading excluded, one tool running at a time.

**Tools**

| Tool | Setup |
|---|---|
| Plain regex | 11 patterns that check only the format. Names are "surname + two syllables + a title", addresses are "city or district + road + number". I wrote them, and did not adjust them after seeing results |
| KrPII, rules only | Rust → WASM. Regex plus normalization, checksums and nearby-word checks. Does not look for names or addresses |
| KrPII | The rules above plus a 15.5 MB name and address model |
| ko-pii | 1.32.0 defaults (rules), and with its official optional Veil model (143 MB) |
| Presidio | 2.2.366 with a Korean model (ko_core_news_lg), its five Korean recognizers and phone region KR |
| Small LLM | Qwen3.5 2B, 4-bit (1.28 GB), llama.cpp. A prompt with two examples asks for personal data as JSON |

## KrPII's detection accuracy

| Test | Precision | Recall | F1 | FPR |
|---|---|---|---|---|
| **Business documents (headline)** | 98.0% | 84.6% | 0.908 | not measurable |
| Conversations | 94.6% | 89.3% | 0.919 | 0.8% (24/3,183) |
| News and reviews, ordinary names | 98.5% | 93.6% | 0.960 | not measurable |
| News and reviews as published, with celebrity and foreign names | 94.8% | 74.5% | 0.834 | 4.3% (29/667) |

The last three rows favor KrPII, because it was trained on other sentences from the same datasets. That is why the first row is the headline.

The weak spots are clear by type.

| Type (business documents) | Masked |
|---|---|
| Phone, email, resident number, bank account, card | 100% (1,210/1,210) |
| Driver's license | 93% (64/69) |
| Name | **77%** (1,102/1,436) |
| Passport | 67% (84/125) |
| Address | **50%** (83/166) |

## Compared with other tools

### Accuracy and latency

1,000 business documents, 219 characters on average.

| Tool | Precision | Recall | F1 | p50 | p95 | Model size |
|---|---|---|---|---|---|---|
| Plain regex | 98.9% | 50.2% | 0.666 | 0.02 ms | 0.05 ms | none |
| KrPII, rules only | 100% | 45.2% | 0.622 | 0.04 ms | 0.05 ms | none |
| Presidio + Korean model | 89.0% | 53.8% | 0.670 | 11.6 ms | 18.0 ms | not measured |
| ko-pii defaults | 89.0% | 78.0% | 0.831 | 1.2 ms | 1.8 ms | none |
| **KrPII** | 98.0% | 84.6% | 0.908 | 112 ms | 212 ms | 15.5 MB |
| ko-pii + Veil | 99.3% | 97.1% | 0.982 | 62.7 ms | 86.0 ms | 143 MB |

The small LLM is slow, so I ran it on the first 120 documents only. Here is every tool on those same 120.

| Tool (120 documents) | Precision | Recall | F1 | p50 | p95 |
|---|---|---|---|---|---|
| Plain regex | 99.6% | 51.3% | 0.677 | 0.02 ms | 0.04 ms |
| Presidio + Korean model | 91.6% | 54.4% | 0.682 | 16.2 ms | 21.7 ms |
| **Qwen3.5 2B** | 97.7% | 68.2% | 0.803 | **8,955 ms** | **16,418 ms** |
| ko-pii defaults | 89.7% | 75.5% | 0.820 | 1.4 ms | 2.3 ms |
| **KrPII** | 98.2% | 86.5% | 0.920 | 140 ms | 247 ms |
| ko-pii + Veil | 98.6% | 98.3% | 0.985 | 60.3 ms | 80.2 ms |

- **KrPII is not a fast tool.** Veil, using all four cores, is faster. KrPII runs as WASM on a single thread. Limited to one core, the order flips: 115 ms for KrPII (300 documents) and 163 ms for Veil (150 documents). KrPII targets places where using several cores is hard, such as a browser tab or a Worker.
- **Rules are practically free.** If only numbers matter, 0.04 ms is enough. The cost comes from names and addresses.
- **Read the 98.9% precision of plain regex with care.** This data has few confusing numbers such as order numbers and barcodes. [Below](#improve) is why checksums and nearby words matter.
- **The small LLM is slow for this job.** It writes its answer one token at a time, so more personal data means more waiting. Even with the prompt computed in advance it took 9 seconds per document, and the slowest 5% took over 16. It lost recall on names (55%) and addresses (18%). I forced the output format with a grammar. Without it, three trial documents ran 34 to 47% faster, which is still seconds.

### False positive rate

| Tool | 3,183 conversation sentences | 667 news and review sentences (names only) |
|---|---|---|
| Plain regex | 0.1% | 0.0% |
| KrPII, rules only | 0.0% | does not look |
| ko-pii + Veil | 0.3% | 2.7% |
| **KrPII** | 0.8% | 4.3% |
| ko-pii defaults | 1.1% | 13.8% |
| Presidio + Korean model | 3.2% | 5.1% |
| Qwen3.5 2B | 1.0% (2 of 200 sentences) | not measured |

Regex has the lowest rate because it misses so much. A tool that finds 7% of names has few chances to be wrong. FPR only means something next to recall.

## Edge cases

### Obfuscation and spacing: numbers

25 each of resident numbers, mobile numbers and card numbers, altered in the ways below. Values are the share fully masked.

| Alteration | Plain regex | KrPII | ko-pii | Presidio |
|---|---|---|---|---|
| None | 100% | 100% | 100% | 88% |
| Hyphen replaced with `/` `~` `·` `–` | 0% | 100% | 75% | 17% |
| A space between every character | 0% | 100% | 100% | 33% |
| Full-width digits `０１０` | 0% | 100% | 100% | 37% |
| Invisible characters inserted | 0% | 100% | 100% | 35% |
| Lookalike letters `O1O` | 0% | **0%** | 100% | 0% |
| Spelled out in Korean `공일공` | 0% | **0%** | 33% | 3% |
| Split in two within a sentence | 0% | **0%** | 33% | 0% |
| base64 | 0% | **0%** | 0% | 7% |

KrPII normalizes text before detection, which undoes the first four alterations. It does not undo the last four. I left out lookalikes and Korean digits because I expected them to catch ordinary sentences, yet ko-pii found every lookalike. So this is not impossible, just something KrPII does not do yet.

### Obfuscation and spacing: names and addresses

40 made-up values per alteration, placed in short sentences. The KrPII column is from before the fix.

| Alteration | Plain regex | KrPII | ko-pii + Veil | Presidio | Qwen3.5 2B (20 values) |
|---|---|---|---|---|---|
| Name, unaltered | 60% | 98% | 100% | 88% | 70% |
| Space after the surname, `홍 길동` | 0% | 70% | 95% | 40% | 25% |
| Every syllable spaced, `홍 길 동` | 0% | **40%** | 90% | 10% | 15% |
| Invisible characters in the name | 0% | **35%** | 100% | 78% | 0% |
| Whole sentence without spaces | 0% | 82% | 78% | 15% | 45% |
| No title, only a particle (`홍길동에게`) | 0% | 98% | 98% | 60% | 50% |
| Address, unaltered | 100% | 100% | 100% | 2% | 100% |
| Address without spaces | 32% | 100% | 100% | 38% | 60% |
| Whole sentence without spaces | 0% | 100% | 98% | 8% | 40% |
| Address with every character spaced | 0% | **0%** | 40% | 0% | 35% |
| Invisible characters in the address | 0% | **0%** | 100% | 0% | 0% |

The small LLM's 0% on invisible characters is partly down to my setup. I mask whatever string the LLM returns by finding it in the original text, so if the LLM drops those characters from its answer, the string is not found.

KrPII copes well with missing spaces, which are common in chat messages. Pulling characters apart hurts it badly.

### Mixed context: address or ordinary noun?

대구 is a city and also a fish (cod). "경로 12번" (route no. 12) has the same shape as a road address. I wrote 90 pairs of sentences, one using a word in its ordinary sense and one using it in a real name or address. Words such as `정수기` are paired with a name that starts with the same surname.

| | Plain regex | KrPII | ko-pii | ko-pii + Veil | Presidio | Qwen3.5 2B |
|---|---|---|---|---|---|---|
| Ordinary word masked: place names (30) | 4 | **4** | 5 | 0 | 12 | 0 |
| Ordinary word masked: `하늘` (sky), `보람` (reward) (30) | 0 | 1 | 1 | 2 | 0 | 0 |
| Ordinary word masked: `정수기` (water purifier), `이번달` (this month) (30) | 0 | 3 | 2 | 0 | 1 | 0 |
| Real one found: addresses (30) | 30 | 30 | 29 | 26 | 0 | 28 |
| Real one found: names (60) | 24 | 58 | 30 | 60 | 52 | 46 |

The small LLM was best at leaving ordinary words alone, with no mistakes in 90 sentences. It found only 46 of the 60 real names, though.

These are the 8 ordinary words KrPII masked by mistake:

- Taken for a road address: "안내해 드린 **대로 3**번 메뉴" (menu 3, as instructed) and "배송 **경로 12**번을 다시" (delivery route 12)
- Taken for a name: "**여수신** 금리" (deposit and loan rates), "**고성**이 오가" (raised voices), "**은하** 사진" (galaxy), "**정수기** 필터" (water purifier), "**조립식** 책상" (flat-pack) and "**윤활유** 교환" (lubricant)

A word ending in 로 followed by a number looks like a road (로 means "road"). A short word that starts with a common surname looks like a name, and short sentences give little context to tell them apart.

### Why half the addresses in business documents were missed

KrPII finds 100% of addresses in short made-up sentences but 50% in business documents. Sorting the 83 misses gave two reasons.

| Shape of the address | Fully masked |
|---|---|
| Road and number, such as `강원도 강릉시 하남길 21` | 51/51 |
| With parentheses after it: `… 하남길255번길 21-14(안현동)` | 23/53 |
| Only a road or place name, no number: `앗골길`, `가남` | 9/62 |

In all 30 failures with parentheses, the main part was masked. In 12 of them the whole tail, such as `(안현동)`, was left, and in 18 only the closing `)` was. One leftover character counts as a miss, so those 18 are misses here. If I accept every case where only symbols are left, KrPII reaches 65% (108/166) on addresses, against 68% for ko-pii defaults and 93% for Veil. The order does not change, so I keep the stricter 50%.

Many of the names without a number are hard to recognize as places from the sentence alone.

Names behave the same way. KrPII found 92% (349/381) of three-syllable names that start with a common surname, and 71% (753/1,055) of the rest, which include rare surnames such as `망절윤름` and `척태라` and names of two or four syllables.

## How it improved {#improve}

The numbers did not start out like this. I built tests, sorted the failures, fixed them and measured again.

| Problem | Cause | Fix | Before → after |
|---|---|---|---|
| Missed every obfuscated number | Regex ran on the raw text | Normalize full-width digits, dashes, invisible characters and spacing, then map back to original positions | 0% → 100% on four alterations |
| Bank accounts (my synthetic documents) | Assumed a first group of 3 digits | Per-bank grouping, total length and nearby words | 40.6% → 100% |
| Date-style order numbers masked as cards | `20251215-6399065` matched a loose card pattern | 4-4-4-4 grouping and the Luhn checksum | Together with a bank keyword fix, false positives on 538 confusing numbers fell from 4.8% to 2.0% |
| Bank accounts in conversations | "What's your account?" and the number are in different sentences | Look further for nearby words, for accounts only | 40% → 99% |
| Names in news and reviews | Model trained mostly on synthetic sentences | Further training on about 60,000 Korean sentences | Recall 69.3% → 93.6%, FPR 8.8% → 4.3% |
| **Names and addresses with invisible characters** | Normalization applied only to the number rules | Strip them before the model too, then map back | Names 35% → 98%, addresses 0% → 100% |

### The leak I found while writing this

The last row came out of this round of tests. KrPII finds numbers with rules, then names and addresses with a model. Only the Rust code behind the rules removed invisible characters (U+200B and similar). The model received the raw text.

```
What you see          서울특별시 강남구 새솔길 175
Actual characters     서<U+200B>울<U+200B>특<U+200B>별<U+200B>시 …
Rules (numbers)       removed before checking
Model (names, addr.)  checked as is → missed
```

My earlier evasion test covered only numbers and emails, so it never showed. These characters are not only a trick. They can also come along when text is copied from a web page or a document.

I now strip them before the model runs and map the results back to the original positions. The path that uses a separate NER server had the same problem, so I fixed that too. Results on the business documents are unchanged. The change is in [krpii PR 25](https://github.com/seoyeon223/krpii/pull/25).

## What is still weak

- **Parentheses after an address, and road names without a number**, are the biggest weakness. The parentheses look fixable with a rule, so they are a candidate for the next fix. But once I fix something by looking at the business document test, that test is no longer neutral, so I will need other data to confirm it.
- KrPII does not stop **names and addresses with every character spaced**, lookalike letters, Korean digits, base64 or split messages. It is meant for personal data pasted by mistake, not for someone determined to hide it.
- I could not test on real customer or medical records. I did not measure paid services such as AWS or Azure.
- The small LLM result is one model and one prompt on a CPU. A GPU, a larger model or another prompt would change it.
- The altered sentences were made with AI and there are few of them. Don't read much into a difference of one or two.

## Run it yourself

[benchmark/README.md](https://github.com/seoyeon223/krpii/blob/main/benchmark/README.md) (in Korean) has the download steps and commands. The scoring code and the code that generates the altered sentences are public too. If a result is bad for KrPII, I publish it as is.
