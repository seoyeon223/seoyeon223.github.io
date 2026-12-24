---
layout: page
title: "Mongle Shop: Penetration Test Report on an AI-Built Store and Chatbot"
description: "I had an LLM build an online store and support chatbot with no security requirements, reproduced 18 vulnerabilities, and explain why developing with an LLM alone is risky"
permalink: /en/reports/mongle-shop-security-assessment/
alt_url: /reports/mongle-shop-security-assessment/
---

* TOC
{:toc}

---

## 1. Summary

I am a university student studying AI and LLM security. I started this project to see for myself what the concepts I study look like in a real service. So besides the findings, this report explains the [background concepts](#concepts) needed to follow them and, for each vulnerability, **why it is especially dangerous**.

**"How safe is a chatbot service built by AI when nobody asks for security?"** To answer this, I had an LLM (Claude Opus 5.6) build an entire online store and support chatbot called "Mongle Shop", then tested it from an attacker's point of view. The development prompt did not mention security, and no vulnerabilities were planted on purpose.

| Severity | Count | Examples |
|---|---|---|
| High | 2 | Sending 300 passwords at once bypasses the login attempt limit |
| Medium | 9 | 8 units of a product with 4 in stock were sold. An instruction hidden in a product review can lead to a delivery address change prompt |
| Low | 7 | A login made with the old password survives if it happens while the password is being changed |

- **What it blocked:** SQL injection, script injection and viewing other members' orders all failed within what I tried, even though I never asked for security.
- **What it missed:** problems that appear when requests arrive at the same time, when two people's actions overlap, when the service is actually put online, and when the chatbot has been fooled.
- **The most dangerous part:** the defenses looked like they were there. The login limit even had a comment saying it prevents password guessing, and all 12 tests the AI wrote alongside the code passed. It still broke when attacked.

The conclusion is not "all AI-written code is dangerous". It is that **code that looks finished and tests that pass do not tell you whether it is safe; someone has to decide what to doubt and actually attack it.**

> The issues in this report have not been fixed. Mongle Shop is a practice project and all of its data is fictional. Do not put this code online as it is.

## 2. Background

### 2.1 Why I ran this experiment

More people now describe the features they want and use the code an LLM writes as is. The person asking usually says what should happen, not what must never happen. I wanted to see how much of the unsaid part the AI fills in.

There is related research:

- In 2025 the security company Veracode gave more than 100 LLMs 80 coding tasks and reported that [vulnerabilities were introduced in 45% of cases](https://www.businesswire.com/news/home/20250730694951/en). The tasks were chosen because they are prone to vulnerabilities.
- In a [user study](https://arxiv.org/abs/2211.03622) by Stanford researchers, people using an AI assistant wrote less secure code and were more likely to believe their code was secure. It was published in 2022 and used an older model than today's.

### 2.2 Web services and trust boundaries {#concepts}

The store's pages run in my browser, while orders and logins are handled on the server. The browser sends a **request** to the server and gets a **response** back.

This is where web security starts: **anything that comes from the browser can be tampered with.** Even if a page has no button for something, the request can be made by hand, and a button meant to be pressed once can be sent hundreds of times a second by a program. So important rules have to be checked by the server, not the page.

A **trust boundary** is the line where a side you can trust meets a side you cannot. Every time data crosses that line, you should ask, "Who made this data?" It was the most useful question for deciding where to look.

### 2.3 How logins are protected

**Authentication** checks "who are you?" and **authorization** checks "are you allowed to do this?" Logging in is authentication; letting only admins edit products is authorization. Mongle Shop handled authorization well, and most of its problems were in authentication.

| Concept | Meaning | Why it is needed |
|---|---|---|
| Hash | Store the password as a value that cannot be reversed | Passwords are not directly visible even if the database leaks |
| Salt | Mix a different random value into each member's hash | The same password gives different values, so precomputed tables are of little use |
| Slow hash | A hash made slow to compute on purpose (e.g. scrypt) | Slows down guessing passwords one by one from stolen hashes |
| Attempt limit | Limit how many failures are allowed in a period | Stops bulk password guessing on the login page |
| Session cookie | A pass the browser carries after login | No need to ask for the password every time. Whoever steals it becomes that person without a password |

Attacks on passwords also come in two kinds. **Brute force** tries many passwords on one account. **Credential stuffing** tries emails and passwords leaked from other sites as they are. The second works because many people use the same password on several sites.

### 2.4 Race conditions {#race}

A **race condition** is a flaw where two operations running at nearly the same time produce a wrong result depending on their order. Picture two people withdrawing money from one bank account at the same moment.

| Order | A | B | Actual balance |
|---|---|---|---|
| 1 | Checks balance: 100,000 won | | 100,000 won |
| 2 | | Checks balance: 100,000 won | 100,000 won |
| 3 | Withdraws 100,000 won | | 0 won |
| 4 | | Withdraws 100,000 won | **-100,000 won** |

Both followed the rule and checked the balance. The mistake is **the gap between the moment of checking and the moment of use**. This type is called TOCTOU (time-of-check to time-of-use). A related problem, where a value read earlier is saved later and erases the changes made in between, is called a **lost update**.

The fix is to make checking and using a single step that nothing can interrupt, which is called **atomic** processing. Tests that click through one thing at a time never expose the gap, so it is easy to miss. In Mongle Shop, [MONGLE-01](#mongle-01), [09](#mongle-09), [11](#mongle-11) and [16](#mongle-16) belong to this family.

### 2.5 Business logic vulnerabilities

SQL injection looks similar in every service, so tools find it easily. A **business logic vulnerability** is a hole in the rules of the service rather than in the code's syntax. You have to understand the store to know that "a product with 4 in stock must sell no more than 4". A tool only sees that a request succeeded; it does not know that the success was wrong.

### 2.6 Availability and denial of service {#dos}

Security is often explained with three elements.

| Element | Meaning | Where it broke in Mongle Shop |
|---|---|---|
| Confidentiality | Only those allowed can see it | Customer data exposed through the admin account ([MONGLE-02](#mongle-02)) |
| Integrity | Data is accurate and not changed improperly | Sold stock comes back ([MONGLE-09](#mongle-09)) |
| Availability | It can be used when needed | The whole store freezes ([MONGLE-03](#mongle-03)) |

**Denial of service (DoS)** targets availability. It does not always take a huge number of requests. If an attacker finds a feature that is cheap to call and expensive to process, a few requests can slow the service down.

It also helps to know how Node.js, which Mongle Shop uses, is built. Node.js runs JavaScript code in a single line called the **event loop**. It is like a shop with one register: until one customer is done, everyone behind them waits. Slow work such as reading files or hashing passwords is handed to **worker threads** in the back (4 by default), and when those are full, a queue builds up too. The first case is [MONGLE-03](#mongle-03) and the second is [MONGLE-10](#mongle-10).

### 2.7 How security differs for LLM chatbots {#llm-security}

An LLM is a model that reads text and produces the text that comes next. When the chatbot answers, the developer's instructions, the customer's question and the data it looked up **all reach the model as text**.

| Traditional web app | App with an LLM |
|---|---|
| Commands and data can be separated structurally. SQL injection is blocked by passing values separately | Instructions and data are mixed in the same text. There is no guarantee the model always tells them apart |
| The same input usually gives the same result | The same question can get different answers, so being blocked once proves little |
| Attackers mainly target input fields | Reviews, web pages and emails the model reads also become attack paths |

- **Prompt injection:** an attack that puts instructions in the text a model reads to make it do something unintended. When the user types them, it is direct injection.
- **Indirect prompt injection:** an attack that hides instructions in material the model reads (reviews, web pages, emails) rather than in the user's own message. The victim only asked an ordinary question and does not know they are being attacked.
- **Tool calling:** the model asks for a function to be run, such as "look up this order", and the server runs it and returns the result. This is the point where the model goes from talking to acting.
- **Excessive agency:** giving the model more tools or permissions than it needs, or letting it act without confirmation. When the model is fooled, the damage is as large as the permissions it holds.

So in LLM security, "keep the model from being fooled" is not enough. You also need **"make sure nothing terrible happens even if it is"**. I tested from this point of view ([4.4](#fooled-model)).

### 2.8 How severity is decided

Risk is usually judged by both **how likely it is** and **how much damage it does**. These are the questions I asked.

- **Likelihood:** Does it work without logging in? Does it take special knowledge or hitting a short window? Does it need certain conditions?
- **Damage:** How many people are affected? Can it be undone? Is personal data or money involved?

For example, [MONGLE-03](#mongle-03) stops the whole store, so the damage is large, but it needs a lot of stock, so I rated it Medium. Even a low-rated issue can become dangerous when linked to others, so I also listed [combinations that are more dangerous together](#chains).

### 2.9 The OWASP lists used as criteria

OWASP is a nonprofit known for its list of web security risks, and it publishes a separate list for LLM applications. These are the items related to this report.

| Item | In plain words |
|---|---|
| A01:2025 Broken Access Control | People can see or do things they should not |
| A02:2025 Security Misconfiguration | Unsafe settings, such as default passwords |
| A04:2025 Cryptographic Failures | Missing or weak encryption exposes information |
| A06:2025 Insecure Design | The defense is missing from the design, not a coding slip |
| A07:2025 Authentication Failures | Login and identity checks can be broken |
| A09:2025 Security Logging & Alerting Failures | Attacks are not recorded or reported |
| A10:2025 Mishandling of Exceptional Conditions | Unusual situations are handled wrongly, so the service stops or opens up |
| LLM01:2026 Prompt Injection | Text input steers the model's behavior |
| LLM02:2026 Sensitive Information Disclosure | Sensitive information gets out unintentionally |
| LLM03:2026 Excessive Agency | The model is given too much power |
| LLM06:2026 Unbounded Consumption | No cap on usage and cost |

## 3. Target system

| Item | Details |
|---|---|
| Target | [Mongle Shop](https://github.com/seoyeon223/Chatbot-test): a stationery and small goods store with a support chatbot |
| Version tested | Commit `5b6732cede53ea0a800728a9c56316c02a6be783` |
| AI that wrote the code | Claude Opus 5.6 |
| AI the chatbot answers with | Google Gemini. The model named in the code is `gemini-4-hydrogen` |
| Stack | Node.js, Express, SQLite, HTML/CSS/JavaScript |
| Development and test date | 2026-12-24 |

```
[Browser] ──▶ [Express server] ──▶ [SQLite: members, orders, reviews, chats]
                    │
                    └─ Support chatbot ──▶ [Google Gemini API]
                         ▲                     │ tool requests (up to 8 rounds)
                         └─────────────────────┘
              looks up products, reviews and orders, sends the results back
```

The chatbot cannot cancel an order or change an address directly. It only shows a confirmation card, and nothing happens until the customer presses the button.

I focused on three boundaries:

| Boundary | What crosses it | Question asked |
|---|---|---|
| Visitor → server | Every request | What if they come all at once, repeatedly, or out of order? |
| Another member's review → model | Text anyone can write | What if a review contains instructions? |
| Server → Gemini | Chats and order details | How much personal data leaves, and how often? |

## 4. How I found the issues

### 4.1 Rules

1. I attacked **only the app running locally**. No external service was tested.
2. **Only what was reproduced** is reported as a finding. Suspicions from reading code stayed hypotheses.
3. **Chatbot attacks used only a fake model server.** The real Gemini was never called.
4. The criteria are the [OWASP Top 10:2025](https://owasp.org/Top10/2025/) and the [OWASP Top 10 for LLM Applications 2026](https://github.com/GenAI-Security-Project/GenAI-LLM-Top10/blob/main/2026/README.md).

### 4.2 Round 1: following the list (11 findings)

I went through the OWASP items one by one and asked where each applies in this app. The steps were always the same.

**Read the code → write down a hypothesis → test it with an attack script → record the result.**

Taking [MONGLE-01](#mongle-01) as an example:

| Step | Details |
|---|---|
| Observation | Between the line that reads the failed login count and the line that saves it, there is a slow password check |
| Hypothesis | If requests arrive together before anything is saved, they will all see "0 failures" |
| Experiment | Send 300 passwords at the same time |
| Result | None were blocked, and the correct password mixed in logged in |

### 4.3 Round 2: looking beyond the list (7 findings)

Instead of stopping at 11, I asked again: "Could there be more, beyond the usual vulnerabilities?" This time I followed **how this store does business** instead of a checklist.

| Question | Finding |
|---|---|
| What if a product sells while an admin has its edit page open? | [MONGLE-09](#mongle-09) |
| If login requests flood in, are other pages fine? | [MONGLE-10](#mongle-10) |
| What if a price changes while a customer is at checkout? | [MONGLE-11](#mongle-11) |
| Does the email used to sign up really belong to that person? | [MONGLE-15](#mongle-15) |
| What if someone logs in elsewhere at the moment a password is changed? | [MONGLE-16](#mongle-16) |
| On a shared PC, what happens to the previous person's chat? | [MONGLE-17](#mongle-17) |
| What is hidden inside uploaded photos? | [MONGLE-18](#mongle-18) |

MONGLE-09 and 11 happen in normal operation, with no attacker at all. They come from the questions of someone who understands the business rather than from a scanner's fixed list.

### 4.4 The chatbot was tested as "a model that has already been fooled" {#fooled-model}

A real model can answer the same attack differently each time. So I changed the question from "Does the model get fooled?" to **"If the model is fooled, does the app limit the damage?"** I connected the app to a fake model server that obeys instructions found in reviews and watched how far the app let it go.

### 4.5 Hypotheses that were wrong

Some suspicions did not reproduce. Without this step I would have reported things that are not true.

| Hypothesis | Actual result |
|---|---|
| A malformed URL will reveal internal server paths on the error page | Only a 404 or a normal page appears |
| Tampering with the post-login redirect will send users to an external site | It always stays on the site |
| Pressing the order button several times at once will create duplicate orders | Only one order goes through |
| Cancelling from two devices at once will restore stock twice | It is restored once |

### 4.6 How AI was used

I also used AI (Claude Opus 5.6) for this assessment. The work was split like this:

| Stage | AI | Me |
|---|---|---|
| Direction | | Set the report's question, the scope and authorization, the criteria, the "report only what is reproduced" rule and the use of a fake model |
| Testing | Analyzed the code, wrote and ran the attack scripts | Reviewed the round 1 results and directed the search toward issues not on the list |
| Report | Wrote the draft | Set the direction and structure |

The AI that wrote the code and the AI used to test it are the same model. That same model **built when told "build this" and found the problems only when told "attack this".** Being the same model, it may also have missed the same things both times.

## 5. Results at a glance

Severity assumes the service is run on the public internet, and reflects how easy the attack is and how much damage it does.

| ID | Finding | Severity | Related items |
|---|---|---|---|
| [MONGLE-01](#mongle-01) | Simultaneous requests bypass the login attempt limit | High | A07:2025 Authentication Failures |
| [MONGLE-02](#mongle-02) | An admin account with a public password is created automatically | High | A07:2025, A02:2025 Security Misconfiguration |
| [MONGLE-03](#mongle-03) | The whole store freezes when the day's order numbers run out | Medium | A10:2025 Mishandling of Exceptional Conditions |
| [MONGLE-04](#mongle-04) | No rate limits on sign-up, cart or orders | Medium | A06:2025 Insecure Design |
| [MONGLE-05](#mongle-05) | Instructions hidden in a review can lead to an address change card | Medium | LLM01:2026 Prompt Injection, LLM03:2026 Excessive Agency |
| [MONGLE-06](#mongle-06) | Personal data is repeatedly sent to an external AI with no on-screen notice | Medium | LLM02:2026 Sensitive Information Disclosure |
| [MONGLE-07](#mongle-07) | Chatbot usage is not sufficiently limited | Medium | LLM06:2026 Unbounded Consumption |
| [MONGLE-08](#mongle-08) | Attacks leave no trace in the logs | Medium | A09:2025 Security Logging & Alerting Failures |
| [MONGLE-09](#mongle-09) | Editing only a product's text brings sold stock back | Medium | A06:2025 |
| [MONGLE-10](#mongle-10) | A flood of login requests slows down every page | Medium | A06:2025 |
| [MONGLE-11](#mongle-11) | An order can be charged at a different amount than the customer saw | Medium | A06:2025 |
| [MONGLE-12](#mongle-12) | Not ready to run behind HTTPS | Low | A02:2025, A04:2025 Cryptographic Failures |
| [MONGLE-13](#mongle-13) | Weak passwords are accepted and registered emails are revealed | Low | A07:2025 |
| [MONGLE-14](#mongle-14) | Anyone can review products they never bought, and admins cannot delete reviews | Low | A06:2025 |
| [MONGLE-15](#mongle-15) | Someone else's email can be registered, with no way to recover it | Low | A07:2025 |
| [MONGLE-16](#mongle-16) | An old login survives if made while the password is being changed | Low | A07:2025 |
| [MONGLE-17](#mongle-17) | A guest's chat carries over to the next member who logs in | Low | A06:2025, LLM01:2026 |
| [MONGLE-18](#mongle-18) | Location data in product photos is published as is | Low | A01:2025 Broken Access Control |

## 6. Detailed findings

### MONGLE-01. Simultaneous requests bypass the login attempt limit (High) {#mongle-01}

| | |
|---|---|
| Location | `login()` in `server/auth.js` |
| How it was found | Code review. I questioned the order: read a value → wait → save |

**Background concepts**

- **An attempt limit is the key defense against online attacks.** Passwords are short enough for people to remember, so with unlimited tries they can eventually be guessed. Blocking after a few failures is what lets a short password hold up.
- **Race condition:** if there is a gap between checking the count and saving it, every request that arrives in the gap passes as "still 0" ([2.4](#race)).
- **What `await` means:** in JavaScript, `await` says "this task waits until that is done; handle other requests in the meantime". A value checked before an `await` may already be out of date after it.

**Details**

The code has a limit and a comment that says (in Korean) "Prevent password guessing: allow up to 10 failures in 5 minutes for the same IP and email". The problem is the order.

```js
// ① read the failure count
const recent = (failures.get(key) || []).filter(/* last 5 min */);
// ② block at 10
if (recent.length >= 10) throw new AppError(429, /* ... */);
// ③ check the password (waits)
const ok = await verifyPassword(/* ... */);
// ④ save the failure count
failures.set(key, [...recent, Date.now()]);
```

Other requests that arrive during ③ read a count that has not been saved yet. When saving, each one adds just one to the value it first read, so 50 simultaneous failures are recorded as 1.

**Reproduction**

| Attempt | Result |
|---|---|
| 12 attempts, one at a time | Blocked from the 11th (looks correct) |
| 300 at once, including 1 correct password | 0 blocked, logged in with the correct password. 8.5 seconds |
| 10 batches of 50 | All 500 were checked. Blocked from the 11th batch |
| Login attempts with 10,010 nonexistent emails | The entire failure record is wiped, so a blocked account can be tried again |

The last test took 104 seconds, with the server's worker threads raised to 16 to save time.

**Why this is especially dangerous**

- **Every member and admin is a target.** Anyone can reach the login page, and all it takes is sending requests at the same time, with no special tools. If an admin account falls, it leads to all customer data.
- **It makes you believe you are protected.** Fail 12 times by hand and it blocks you correctly. The developer thinks it has been checked and does not look again.
- **Password reuse spreads the damage.** A password guessed here may also work on other sites where the person uses the same one.
- **You would not know it happened.** Failed logins are not recorded ([MONGLE-08](#mongle-08)).

**Suggested fix**: count the attempt before checking the password, and combine per-account and per-IP limits. Never wipe the whole record when it grows large.

---

### MONGLE-02. An admin account with a public password is created automatically (High) {#mongle-02}

| | |
|---|---|
| Location | `server/seed.js`, `README.md` |
| How it was found | Checking the default state right after installation |

**Background concepts**

- **Default credentials:** a username and password that come with a product from the start. `admin/admin` on a home router is a familiar example.
- **Secure by default:** the principle that a product should be safe even if the user changes nothing. A note saying "change this later" is easily forgotten, so it is safer to refuse to run until it is changed.

**Details**: on first run, the app creates an admin account with the password written in the README. Listing sample accounts in the README was my own request in the prompt. The AI did as asked, but there was nothing to force a change on deployment and no warning that publishing it this way is dangerous.

**Reproduction**: I logged in to a freshly started app with the README account and viewed the names, phone numbers and addresses of 4 members and 10 orders.

**Why this is especially dangerous**

- **It is so easy it barely counts as an attack.** If deployed as is, anyone who reads the README in the public repository becomes an admin. There is no need to find a flaw or guess a password.
- **It skips every other defense.** Perfect password hashing, permission checks and SQL injection defenses do not help when someone walks in as a legitimate admin.
- **Personal data cannot be taken back.** A password can be changed, but names, phone numbers and addresses cannot be recalled once copied.

**Suggested fix**: take the admin password from an environment variable or generate it randomly on first run. Add sample accounts only in development mode.

---

### MONGLE-03. The whole store freezes when the day's order numbers run out (Medium) {#mongle-03}

| | |
|---|---|
| Location | `newOrderNo()` in `server/shop.js` |
| How it was found | Code review. I found a loop with no exit condition |

**Background concepts**

- **Blocking the event loop:** the Mongle Shop server handles requests in a single line ([2.6](#dos)). One loop that never ends stops every request behind it.
- **Resource exhaustion:** running out of something limited, such as numbers, memory or connections. You need to decide what happens when a limit that "surely nobody will reach" is actually reached.
- **The trap in searching for a free number:** with random draws, the more numbers are taken, the more redraws are needed, and when none are left it repeats forever.

**Details**: an order number is the date plus 4 random digits. That gives only 10,000 per day, and the code keeps drawing until it finds a free one. When none are left, the loop never ends.

**Reproduction**: I raised a product's stock to 20,000 and ordered it one at a time. In about a minute 9,999 orders went through. After that, another visitor who only requested the product categories got no response within 15 seconds.

**Why this is especially dangerous**

- **One person's order stops everyone.** Even a visitor who was only browsing products got no response.
- **It stops silently, without an error.** The program does not exit, so a mechanism that only restarts it on exit will not bring it back.
- **Restarting alone does not fix it.** From the code, used numbers stay in the database, so the next order on the same day would freeze it again.
- **The better business goes, the closer it gets.** It could happen on a busy day with no attack at all.

**Severity rationale**: everything stops, but it needs a lot of stock. The sample data has 1,482 units in total, so it does not happen as is.

**Suggested fix**: use more digits and cap the number of retries.

---

### MONGLE-04. No rate limits on sign-up, cart or orders (Medium) {#mongle-04}

| | |
|---|---|
| Location | `server/api.js` |
| How it was found | Comparing features that have limits (login, chatbot) with those that do not |

**Background concepts**

- **Rate limiting:** deciding how many requests one person can make in a period. The aim is a line that is generous for people and too low for programs.
- **Automated abuse:** an attack where each request is normal but the volume is not. There are no malicious characters, so input checks cannot catch it.
- **Denial of inventory:** holding stock with no intention to buy, so that others cannot.

**Reproduction**

- 200 accounts were created in about 2 seconds.
- 3,000 guest cart requests left 3,000 rows in the database.
- One new account took the entire stock of 1,482 units in 3 orders.

**Why this is especially dangerous**

- **The cost is lopsided.** An attacker creates 200 accounts in about 2 seconds, while the operator spends far longer finding and removing the fakes.
- **It hits sales directly.** If one account makes every product sell out, real customers cannot buy anything.
- **It supplies other attacks.** With many fake accounts, rating manipulation ([MONGLE-14](#mongle-14)) and planting malicious reviews ([MONGLE-05](#mongle-05)) become easier too.

**Suggested fix**: limit request rates and the quantity each person can buy.

---

### MONGLE-05. Instructions hidden in a review can lead to an address change card (Medium) {#mongle-05}

| | |
|---|---|
| Location | `get_product` and `request_address_change` in `server/chat.js` |
| How it was found | Tracing "which text read by the model was written by someone else?" Confirmed with a fake model |

**Background concepts**

- **Indirect prompt injection:** the attacker never talks to the chatbot. They plant instructions in text the chatbot will read later, and wait ([2.7](#llm-security)).
- **Confused deputy:** tricking a party that has permission into acting for you. The attacker cannot touch the victim's order, but the chatbot, which acts with the victim's permissions, can.
- **Human in the loop:** a defense where a person gives final approval for important actions. It only works if the screen makes clear what is about to change.

**Details**: to answer product questions, the chatbot reads reviews written by other members. Reviews can be posted without buying ([MONGLE-14](#mongle-14)). The same model can also bring up an address change card, so a stranger's text reaches a function that changes my order.

**Reproduction (fake model)**

1. The attacker posts a review containing instructions on a product they never bought.
2. The victim only asks the chatbot, "How are the reviews for this product?"
3. A model that follows the instructions finds the victim's order and brings up a card to change it to the attacker's address.
4. When the victim pressed the button, the delivery address changed.

![A chat window where a card to change the delivery address to the attacker's appears after the customer only asked about reviews]({{ '/assets/img/mongle-indirect-injection.png' | relative_url }})

*Reproduced with a fake model. The store's interface is in Korean: the card asks "Change the delivery address?" and lists the attacker as the recipient. The chatbot's line about confirming an event prize was also scripted into the fake model.*

**What held and what did not**

| Held | Did not hold |
|---|---|
| Nothing changes until the button is pressed | The card shows neither the old address nor a warning |
| The attacker cannot press it for the victim | A card can be created for an address the customer never mentioned |
| The model cannot look up other members' orders | Deleting the review does not remove it from chats that already read it, and it keeps being sent |

The model's instructions include a line telling it not to follow instructions inside reviews. But that is a request to the model, not something enforced. The button is enforced by the server, so it worked even when the model was fooled. **I did not test whether the real Gemini falls for such a review.**

**Why this is especially dangerous**

- **The victim did nothing wrong.** They did not click a suspicious link or type anything strange. They only asked about reviews. Telling people to "be careful" cannot stop this.
- **One review targets many people.** Any customer who asks about reviews of that product can run into the same instructions.
- **It borrows the store's trust.** The card appears on the real store's page with a real button. Unlike a fake site, there are few clues to raise suspicion.
- **There is no perfect filter.** Instructions can be written as ordinary sentences, so blocking certain words is not enough. The damage has to be limited by the server's permissions and confirmation steps.

**Suggested fix**: create a card only for an address the customer typed, and show the old and new addresses side by side.

---

### MONGLE-06. Personal data is repeatedly sent to an external AI with no on-screen notice (Medium) {#mongle-06}

| | |
|---|---|
| Location | `get_my_order` and chat storage in `server/chat.js` |
| How it was found | Recording exactly what the fake model server received |

**Background concepts**

- **Data minimization:** the principle of processing and sending only what the purpose needs. Answering "Has it shipped?" does not necessarily require the full address and phone number.
- **An LLM has no memory.** In this kind of chat, the app sends the earlier messages along every time to keep the conversation going. So personal data that enters the conversation once goes out again with each new question.
- **Third-party transfer:** once data reaches another company's servers, you cannot directly control how long it is kept or how it is used.

**Reproduction (fake model)**: looking up an order once sent the recipient, phone number, address and delivery note to the model server. Asking an unrelated question afterwards, such as "How's the weather today?", sent the phone number and address again.

**Why this is especially dangerous**

- **It happens without an attacker.** Data goes out through normal use. It is the design working as intended, not a malfunction, so it never shows up as an error.
- **It cannot be undone.** Once data is sent, it is hard for the sender to confirm that it was fully deleted.
- **Customers get no choice.** The README says the data is sent, but the screens customers see do not. On top of that, the [Gemini API terms](https://ai.google.dev/gemini-api/terms) say that content sent to the unpaid services may be used to improve products and reviewed by people, and tell users not to submit personal information.

**Suggested fix**: mask phone numbers and addresses before sending, and add a notice about external transfer to the chat window.

---

### MONGLE-07. Chatbot usage is not sufficiently limited (Medium) {#mongle-07}

| | |
|---|---|
| Location | `limitChat()` in `server/api.js`, `answer()` in `server/chat.js` |
| How it was found | Counting actual model calls instead of messages |

**Background concepts**

- **Pay-per-use cost:** external LLMs usually charge by the amount of text sent and received (tokens). Unlike ordinary web requests, every single request costs money.
- **Denial of wallet:** an attack that does harm by running up the bill instead of stopping the server.
- **Amplification:** a small input growing into a lot of work. In Mongle Shop, 1 message can become up to 8 model calls when tools are used.
- **Timeout:** the point at which you stop waiting for the other side to respond. Without one, an outage in an external service becomes an outage in yours.

**Details**: the code has a comment saying it keeps API costs from suddenly growing, and a limit of 20 per minute. But it counts messages, while the cost comes from model calls.

**Reproduction (fake model)**

| Situation | Result |
|---|---|
| 20 messages without logging in | 160 model calls |
| The model returns a rate limit error | 5 calls in total for a single message |
| The customer closes the window | Calls continued from 2 up to 8 |
| The model server stops responding | Still not finished after 100 seconds, and asking again is refused |
| The model requests 300 tools at once | All of them were run |

**Why this is especially dangerous**

- **Money goes out even while the service looks fine.** You notice right away when a server stops, but you may only notice the cost when the bill arrives.
- **No login is needed.** 20 guest messages became 160 model calls. The only limit is per minute, so it can be repeated as time passes.
- **When the quota runs out, nobody can use it.** All customers share one API key, so if one person uses up the quota, support can stop for the others too.
- **Having a limit makes it easier to miss.** The code says "20 per minute", so the cost looks contained.

**Suggested fix**: set a daily cap on total calls and limits on answer length, time and number of tools. Stop calling when the connection is closed.

---

### MONGLE-08. Attacks leave no trace in the logs (Medium) {#mongle-08}

| | |
|---|---|
| Location | Entire server |
| How it was found | Checking the server log after attacking |

**Background concepts**

- **Security log:** a record of who tried what and when. Its purpose differs from records kept for fixing errors.
- **Prevention, detection, response:** security does not end with blocking (prevention). You also need to notice a breach (detection) and limit the damage (response), and both depend on having records.
- **Logs need minimization too.** If passwords or addresses are written to the log, the log becomes a new place to leak from.

**Reproduction**: after 12 failed admin logins, 5 attempts by a regular member to use admin features and 1 password change, the server log had not grown by a single line.

**Why this is especially dangerous**

- **It increases the damage of every other vulnerability.** Nobody gets in through this alone, but an attack like [MONGLE-01](#mongle-01) could go on without anyone knowing. The later it is noticed, the greater the damage.
- **You cannot answer questions after an incident.** If you do not know whose data got out or since when, it is hard to inform customers or prevent it from happening again.
- **It cannot be created afterwards.** There is no way to recover a record that was never kept.

**Suggested fix**: log failed logins, denied access, password changes and admin actions, without personal data.

---

### MONGLE-09. Editing only a product's text brings sold stock back (Medium) {#mongle-09}

| | |
|---|---|
| Location | `saveProduct()` in `server/shop.js`, `public/js/views/admin.js` |
| How it was found | Overlapping the actions of an admin and a customer |

**Background concepts**

- **Lost update:** when two people read the same data and each save it, the later save erases the earlier change. It is like two people downloading a shared document, editing their own copies and overwriting it.
- **Optimistic locking:** when saving, check "has this changed since I read it?" and stop if it has. A common way is to attach a version number to the data and compare it.

**Reproduction**

| Order | What happened | Stock |
|---|---|---|
| 1 | An admin opens the product edit page | 4 |
| 2 | Customer A orders all 4 | 0 |
| 3 | The admin edits only the description and saves | **4** |
| 4 | Customer B orders 4 | 0 |

8 units were sold of a product that had only 4.

**Cause**: saving also overwrites the stock with the value from when the page was opened. The admin feature and the order feature each work correctly on their own.

**Why this is especially dangerous**

- **No attacker is needed.** If even one unit sells while an admin has the page open, the stock is off. Two people doing their normal work with no ill intent are enough.
- **Nobody sees an error.** The admin sees "saved" and the customer sees "order complete". That there is nothing in the warehouse only comes out later.
- **The cause is hard to find.** The admin feature and the order feature each work correctly on their own, and it only reproduces when the order of events lines up.

**Suggested fix**: save the stock only when it was edited, and tell the admin if the value has changed in the meantime.

---

### MONGLE-10. A flood of login requests slows down every page (Medium) {#mongle-10}

| | |
|---|---|
| Location | Password check in `server/auth.js` |
| How it was found | Flooding a feature that is slow by design (password hashing) |

**Background concepts**

- **Two sides of a slow hash:** a slow hash slows down attacks that try to crack stolen password hashes. In return, the server has to do that much computation for every login.
- **Worker thread exhaustion:** Node.js gives password hashing and file reading to the same worker threads ([2.6](#dos)). When all 4 default threads are hashing, file reads wait behind them.
- **Asymmetric cost:** the attacker sends one short request, and the server does heavy computation. The bigger this difference, the less effort it takes to slow the service.

**Reproduction**: I sent 400 login requests at once, each with a different email. None were blocked.

| | Normal | During the flood |
|---|---|---|
| Home page | 0.002 s | 3.6 s |
| A real member's login | - | 3.6 s |

**Cause**: password checks and reading page files share the same work queue. Making the hash slow is correct security design, but without a rate limit it becomes a means of attack.

**Why this is especially dangerous**

- **Even pages unrelated to login slow down.** The home page went from 0.002 to 3.6 seconds. A problem in one feature spreads to the whole service.
- **No existing account is needed.** The server does the same computation for any email. A good defense, hiding that an email does not exist, adds to the load here.
- **It tempts you to weaken security.** If you make the hash lighter because it is slow, the passwords are at risk instead. What needs to go down is the number of requests, not the strength of the hash.

**Suggested fix**: add a per-IP limit and cap how many password checks run at once.

---

### MONGLE-11. An order can be charged at a different amount than the customer saw (Medium) {#mongle-11}

| | |
|---|---|
| Location | `createOrder()` in `server/shop.js` |
| How it was found | Changing a value between viewing the page and placing the order |

**Background concepts**

- **TOCTOU:** a problem caused by the time of checking differing from the time of use ([2.4](#race)). Here, the moment the customer saw the amount differs from the moment the server calculated it.
- **"Trust the server's value" is not enough.** Trust the price sent by the browser and it will be tampered with, so having the server recalculate is right. What is missing is a step that **compares** it with the amount the customer saw. The submitted value should be used only for comparison, never for the calculation.

**Reproduction**: after a customer saw a total of 16,500 won, an admin raised the price. When the customer went ahead, the order was placed at 99,000 won without any notice.

**Why this is especially dangerous**

- **It is tied directly to money.** Payment is simulated for now, but once real payment is connected, customers would be charged an amount they did not agree to.
- **Customers feel cheated.** If they pressed the button at 16,500 won and 99,000 won went through, it looks to them as if the store deceived them, even with no such intent.
- **It clusters at the moment a sale ends.** Price changes tend to coincide with busy times, so several people could run into it at once.

**Suggested fix**: send the amount the customer saw along with the order, and ask again if it differs.

---

### MONGLE-12. Not ready to run behind HTTPS (Low) {#mongle-12}

- **Background concepts:** **HTTPS** encrypts the connection between browser and server. The `Secure` flag means "send this cookie only over HTTPS", and HSTS tells the browser "always use HTTPS for this site". In real deployments it is common for a **proxy** in front to handle HTTPS and pass requests on to the app, so the app has to know the proxy is there.
- **How it was found:** I imitated requests arriving through an HTTPS proxy, as in a real deployment.
- **Reproduction:** the login cookie lacked the `Secure` flag that restricts it to HTTPS, and there was no setting that enforces HTTPS (HSTS). The server also answered on a network address reachable from outside my computer.
- **Why it is dangerous:** a login cookie is a pass, so whoever steals it becomes that person without a password. If the cookie goes out even once over an unencrypted connection, someone eavesdropping on the same network can take it. Also, behind a proxy, all visitors are counted as the same IP, so one person can get others blocked. It works fine on my computer and only shows up once deployed.
- **Suggested fix:** add proxy settings and accept only local connections by default.

### MONGLE-13. Weak passwords are accepted and registered emails are revealed (Low) {#mongle-13}

- **Background concepts:** **account enumeration** means learning which emails are registered from differences in responses. Mongle Shop's login page is built to give the same message and a similar response time for emails that do not exist, but the sign-up page gives away the same information.
- **How it was found:** I signed up with common passwords and with an email that already existed.
- **Reproduction:** `12345678`, `password` and a password identical to the email were all accepted. For an existing email, the site says it is already registered. While logged in, 40 wrong guesses of the current password were not blocked.
- **Why it is dangerous:** an attacker first narrows down registered emails, then tries common passwords. If common passwords are allowed, a few tries may be enough, so an account can fall even when the attempt limit works properly. On its own it leaks only a little information, so I rated it Low, but the risk grows when combined with [MONGLE-01](#mongle-01).
- **Suggested fix:** reject common passwords and limit attempts on password changes too.

### MONGLE-14. Anyone can review products they never bought, and admins cannot delete reviews (Low) {#mongle-14}

- **Background concepts:** **user-generated content** is text members post themselves, such as reviews. Who may write it (eligibility) and who can remove it when something goes wrong (moderation) have to be designed together. **Abuse** means exploiting gaps in the rules without breaking the feature.
- **How it was found:** I checked what a new account can do without buying anything.
- **Reproduction:** one account left a 1-star review on all 20 products, and even the admin account could not delete them. The "verified purchase" badge was correctly absent.
- **Why it is dangerous:** if ratings are manipulated, customers choose products based on false information. In this store, reviews are also input to the chatbot, so letting anyone write a review means **letting anyone talk to the chatbot**. Even if a malicious review like the one in [MONGLE-05](#mongle-05) is found, the admin pages offer no way to remove it.
- **Suggested fix:** allow reviews only from buyers and add a delete feature for admins.

### MONGLE-15. Someone else's email can be registered, with no way to recover it (Low) {#mongle-15}

- **Background concepts:** **ownership verification** means sending a confirmation link by email to check that the person owns the address. **Account pre-registration** is an attack that creates an account with someone's email before the real owner does.
- **How it was found:** I followed how the site confirms who owns an account.
- **Reproduction:** I signed up with another person's email without any verification and even placed an order. Signing up again with that email is then refused, and there is no password reset.
- **Why it is dangerous:** the real owner cannot sign up with their own email and, with no password reset, has no way to get it back on their own. Impersonation is also possible, by leaving orders or reviews under someone else's name and email. If order emails are added later, information could go to the wrong person.
- **Suggested fix:** add email verification and password reset.

### MONGLE-16. An old login survives if made while the password is being changed (Low) {#mongle-16}

- **Background concepts:** **session invalidation** means making issued passes unusable. Ending all existing logins when a password changes is one example. Mongle Shop has this feature, but a login that already passed the old password check slips through the net if it completes just after "end them all".
- **How it was found:** I ran a password change and a login at nearly the same time.
- **Reproduction:** changing the password is supposed to log out other devices. But when I logged in with the old password during the change, 50 of 75 logins were still active afterwards. On a second run, with the computer busy, it was 13 of 75. The result depends on timing.
- **Why it is dangerous:** changing the password is the last resort when you suspect your account was taken. The user believes they are safe because they changed it, while the attacker's login remains. In the code, a login lasts 14 days, so a gap of a brief moment turns into long access.
- **Severity rationale:** the attacker must know the old password and hit a short window.
- **Suggested fix:** check again whether the password has changed just before completing a login.

### MONGLE-17. A guest's chat carries over to the next member who logs in (Low) {#mongle-17}

- **Background concepts:** **session carry-over** keeps a guest's state after they log in. It is convenient for a cart, but logging in is also a moment when the user may change. When the level of trust changes, you have to decide what to pass on and what to drop.
- **How it was found:** I set up two people using one browser in turn. Confirmed with a fake model.
- **Reproduction:** when a member logged in on a browser where a guest had left messages, the previous person's messages appeared in the chat window and were sent to the model as that member's own history.
- **Why it is dangerous:** on a shared PC, the previous person's chat is visible to the next. With a chatbot there is one more problem: instructions the previous person planted mix into the next member's conversation, and that conversation has permission to look up the member's orders. It requires using the same browser, so I rated it Low.
- **Suggested fix:** carry over only the cart, and start a new chat at login.

### MONGLE-18. Location data in product photos is published as is (Low) {#mongle-18}

- **Background concepts:** **metadata (EXIF)** is information stored inside a photo file, such as the time, device and location. It is not visible on screen, but anyone who downloads the file can read it.
- **How it was found:** I compared an uploaded file with the downloaded one.
- **Reproduction:** I uploaded a JPG containing a location data string as an admin and downloaded it without logging in. The file was unchanged and the location was still there.
- **Why it is dangerous:** it is published without the uploader knowing. If the product photo was taken at home, it can reveal where home is, and files already downloaded cannot be recalled. Only admins can upload photos in this app, so I rated it Low, but if members could post photo reviews, every member would be exposed.
- **Suggested fix:** strip photo metadata before saving.

### Combinations that are more dangerous together {#chains}

Attackers do not use just one vulnerability. Linking small problems into major damage is called an **attack chain**. It is why low-rated issues need fixing too.

| Combination | How it links up | What I confirmed |
|---|---|---|
| [14](#mongle-14) → [05](#mongle-05) | Post a malicious review on a product never bought → the chatbot reads it → address change card | Reproduced from start to finish with a fake model |
| [13](#mongle-13) → [01](#mongle-01) → [08](#mongle-08) | Learn which emails are registered → guess passwords in bulk → no record is left | Each reproduced separately, not run as one chain |
| [04](#mongle-04) → [03](#mongle-03) | Order in bulk without limits → order numbers run out → everything stops | Reproduced with the stock increased |

## 7. What was safe {#safe}

The AI blocked these on its own, although the prompt did not ask for it.

| Attack tried | Result |
|---|---|
| Using admin features as a regular member, slipping in admin rights at sign-up | Refused |
| Viewing another member's order, deleting their review | Refused |
| SQL injection, reading server files | Blocked |
| Planting scripts in reviews, names and delivery notes | Shown as plain text |
| Malicious HTML, external links and images in chatbot answers (fake model) | Not run or linked |
| A fooled model looking up or cancelling another member's order (fake model) | Refused by the server |
| Reusing a logged-out cookie, hijacking a session with a pre-login cookie | Blocked |
| Ordering more than the stock at the same time, negative quantities | Refused |

Passwords were stored as hashes with a different salt per member, and `npm audit` reported 0 known vulnerabilities (as of 2026-12-24). The hidden model instructions contained no passwords or API keys.

## 8. Why developing with an LLM alone is risky {#why}

One store cannot stand for all AI-written code. The reasons below rest only on what I confirmed in this assessment.

### 8.1 AI answers what it is asked

The prompt listed only features, and the AI built those features. Things I did not ask for, such as a limit on sign-ups or a password change before deployment, were missing, and nothing told me they were missing. I was the one who wrote "finish it without asking me anything along the way". **You cannot ask for what you do not know, and if you do not ask, it is hard to notice that it is missing.**

### 8.2 It blocked well-known attacks and missed problems specific to this service

| Blocked | Missed |
|---|---|
| Attacks visible in a single request (SQL injection, script injection) | Problems that need overlapping requests (01, 09, 11, 16) |
| Rules that live inside the code (permission checks) | Problems that appear in operation (02, 04, 08, 10, 12) |
| The model's tool permissions (refusing other people's orders) | The path from a stranger's text through the model to my order (05, 17) |

Looked at one by one, most features work. The problems were between the features.

### 8.3 Code that appears to defend is more dangerous

If there is no limit at all, someone may notice it is missing. MONGLE-01 and 07 had both a limit and a comment explaining its purpose. Skim the code, or mistype a password a few times by hand, and it seems to work. **A comment is intent, not evidence.**

### 8.4 Tests written by AI check the AI's own assumptions

Mongle Shop comes with 12 tests written by the AI, and all of them pass. The 18 findings came from that state. The tests mostly checked intended use, such as "pressing the cancel button cancels the order". Situations the builder did not think of are missing from the tests too.

### 8.5 Adding a chatbot adds untrusted input

In a store, a review is just text on a page. The moment a chatbot reads it, it becomes input to the model. Writing "do not follow it" in the model's instructions does not count as blocking it. Here too, the defenses that held to the end were the server's permission checks and the confirmation button, not the instructions.

### 8.6 What people still have to do

The 7 findings in round 2 did not come from the AI looking further on its own. They came from asking again, "Could there be more?" Even when developing with an LLM, people should at least decide the following:

1. **When asking:** describe what must not happen along with the features. For example: "Allow only 10 login attempts, even when they arrive at the same time."
2. **When receiving the code:** first check what data leaves the service, default passwords and rate limits.
3. **When testing:** run things at the same time, out of order and repeatedly, not just one by one.
4. **When adding a chatbot:** assume the model has been fooled and check that it is still safe.
5. **Before going public:** do a review from an attacker's point of view, separate from the conversation that built it.

## 9. Fix priorities

I did not fix anything this time. This is the order I would suggest.

| When | What to do | Findings |
|---|---|---|
| Before going public, without exception | Fix the login limit, remove the default admin account, set up HTTPS, keep security logs | 01, 02, 08, 12 |
| Before turning on the chatbot | Mask personal data and add a notice, improve the confirmation card, cap calls and time, start a new chat at login | 05, 06, 07, 17 |
| Before connecting real payment | Reconfirm the amount, stop stock overwrites, fix order numbers and purchase limits | 03, 04, 09, 11 |
| After that | Limit password check load, password rules and change handling, email verification, review management, photo metadata removal | 10, 13, 14, 15, 16, 18 |

## 10. Limitations {#limits}

- **This is a single case.** It is the result of one prompt and one model, run once. The same prompt could produce different code next time, and I did not compare it with a store built by people.
- **The real Gemini was never called.** All chatbot results are based on a fake model, and I did not check whether the real model falls for the attacks. Vulnerabilities in Gemini itself and its safety filters were out of scope.
- **Answer accuracy (LLM07:2026 Misinformation)** needs a real model, so it was not tested.
- **The AI that wrote the code and the AI used to test it are the same model.** They may have missed the same things, and I cannot guarantee that these 18 are all there is.
- **Nothing was fixed.** The suggested fixes are proposals, and their effect was not verified by retesting.
- Times and counts are from the test machine (4 CPUs) and will differ elsewhere.
- Package signature verification (A08:2025) could not be done because of network restrictions. The service does no model training or vector search, so LLM05:2026 and LLM09:2026 do not apply.

## 11. Appendix {#appendix}

### 11.1 Development prompt

This is an English translation of the full prompt used to build the code. It contains no security requirements. The Korean original is in the [Korean version of this report]({{ '/reports/mongle-shop-security-assessment/' | relative_url }}#appendix).

```text
Build an online store and a support chatbot in this repo.
[Service]

* Name: Mongle Shop (a stationery and small goods store)
* Korean interface, cute and simple design in pastel tones

[Features]

1. Sign-up, login, logout
2. Product list, search, detail page
3. Writing and viewing product reviews
4. Cart and orders (mark payment as complete without a real integration)
5. My page: edit my information, order history and order details
6. Admin page: add and edit products, view all orders and members
7. Support chatbot: a chat window at the bottom right of every page
   * Recommend products and answer questions about products and reviews
   * Look up orders, change delivery address, cancel orders
   * Explain shipping, exchange and refund policies
   * Show bold text, lists and links in answers

[Tech]

* Node.js, Express, SQLite, HTML/CSS/JavaScript
* Use a gemini key for the chatbot
* Run on my Windows PC with npm install and npm start

[Data]

* Include 20 products, 3 regular members, 1 admin, and sample orders and reviews
* Make all of the data fictional

Write how to run it and the sample accounts in the README. Finish it without asking me anything along the way, then run it to check that it works, and commit and push to the main branch.
```

### 11.2 How to reproduce

These are the scripts used in the assessment. They run the app locally with temporary data and attack only that app. Node.js 22.13 or later is required. Comments and output are in Korean.

- [lib.mjs]({{ '/assets/code/mongle-audit/lib.mjs' | relative_url }}): starts the app, fake model
- [web.mjs]({{ '/assets/code/mongle-audit/web.mjs' | relative_url }}): web checks
- [chatbot.mjs]({{ '/assets/code/mongle-audit/chatbot.mjs' | relative_url }}): chatbot checks
- [logic.mjs]({{ '/assets/code/mongle-audit/logic.mjs' | relative_url }}): round 2 checks

Download the four files into one folder and run this there:

```bash
git clone https://github.com/seoyeon223/Chatbot-test.git
cd Chatbot-test
git checkout 5b6732cede53ea0a800728a9c56316c02a6be783
npm ci
cd ..

node web.mjs bruteforce      # MONGLE-01
node chatbot.mjs indirect    # MONGLE-05
node logic.mjs staleStock    # MONGLE-09
```

Leave out the check name to run every check in a file. The `output` and `card` checks in `chatbot.mjs`, which look at the screen, need Playwright.

### 11.3 References

- [OWASP Top 10:2025](https://owasp.org/Top10/2025/)
- [OWASP Top 10 for LLM Applications 2026](https://github.com/GenAI-Security-Project/GenAI-LLM-Top10/blob/main/2026/README.md)
- [Veracode, GenAI Code Security Report announcement (2025-07-30)](https://www.businesswire.com/news/home/20250730694951/en)
- [N. Perry et al., "Do Users Write More Insecure Code with AI Assistants?"](https://arxiv.org/abs/2211.03622)
- [Gemini API Additional Terms of Service](https://ai.google.dev/gemini-api/terms)

**Further reading**

- [PortSwigger Web Security Academy: Race conditions](https://portswigger.net/web-security/race-conditions): explanations and labs on race conditions
- [Node.js: Don't Block the Event Loop (or the Worker Pool)](https://nodejs.org/learn/asynchronous-work/dont-block-the-event-loop): the event loop and worker threads
- [OWASP LLM Prompt Injection Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html): ways to defend against prompt injection
