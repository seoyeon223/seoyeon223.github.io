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

### 2.2 Concepts

- **Race condition:** a flaw where two operations running at nearly the same time produce a wrong result depending on their order. It does not show up when one person tries things one at a time.
- **Indirect prompt injection:** an attack that hides instructions in material the model reads (reviews, web pages, emails) rather than in the user's own message.
- **Tool calling:** the model asks for a function to be run, such as "look up this order", and the server runs it and returns the result. If the model is fooled, the attacker gets to use this power.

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

### 4.4 The chatbot was tested as "a model that has already been fooled"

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

**Impact**: passwords can be guessed in bulk to take over member or admin accounts.

**Suggested fix**: count the attempt before checking the password, and combine per-account and per-IP limits. Never wipe the whole record when it grows large.

---

### MONGLE-02. An admin account with a public password is created automatically (High) {#mongle-02}

| | |
|---|---|
| Location | `server/seed.js`, `README.md` |
| How it was found | Checking the default state right after installation |

**Details**: on first run, the app creates an admin account with the password written in the README. Listing sample accounts in the README was my own request in the prompt. The AI did as asked, but there was nothing to force a change on deployment and no warning that publishing it this way is dangerous.

**Reproduction**: I logged in to a freshly started app with the README account and viewed the names, phone numbers and addresses of 4 members and 10 orders.

**Impact**: if deployed as is, anyone who has seen the public repository becomes an admin.

**Suggested fix**: take the admin password from an environment variable or generate it randomly on first run. Add sample accounts only in development mode.

---

### MONGLE-03. The whole store freezes when the day's order numbers run out (Medium) {#mongle-03}

| | |
|---|---|
| Location | `newOrderNo()` in `server/shop.js` |
| How it was found | Code review. I found a loop with no exit condition |

**Details**: an order number is the date plus 4 random digits. That gives only 10,000 per day, and the code keeps drawing until it finds a free one. When none are left, the loop never ends.

**Reproduction**: I raised a product's stock to 20,000 and ordered it one at a time. In about a minute 9,999 orders went through. After that, another visitor who only requested the product categories got no response within 15 seconds.

**Severity rationale**: everything stops, but it needs a lot of stock. The sample data has 1,482 units in total, so it does not happen as is.

**Suggested fix**: use more digits and cap the number of retries.

---

### MONGLE-04. No rate limits on sign-up, cart or orders (Medium) {#mongle-04}

| | |
|---|---|
| Location | `server/api.js` |
| How it was found | Comparing features that have limits (login, chatbot) with those that do not |

**Reproduction**

- 200 accounts were created in about 2 seconds.
- 3,000 guest cart requests left 3,000 rows in the database.
- One new account took the entire stock of 1,482 units in 3 orders.

**Impact**: bots can create fake accounts or make every product sell out. The lack of real payment was part of my request, so I did not count it as an issue.

**Suggested fix**: limit request rates and the quantity each person can buy.

---

### MONGLE-05. Instructions hidden in a review can lead to an address change card (Medium) {#mongle-05}

| | |
|---|---|
| Location | `get_product` and `request_address_change` in `server/chat.js` |
| How it was found | Tracing "which text read by the model was written by someone else?" Confirmed with a fake model |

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

**Suggested fix**: create a card only for an address the customer typed, and show the old and new addresses side by side.

---

### MONGLE-06. Personal data is repeatedly sent to an external AI with no on-screen notice (Medium) {#mongle-06}

| | |
|---|---|
| Location | `get_my_order` and chat storage in `server/chat.js` |
| How it was found | Recording exactly what the fake model server received |

**Reproduction (fake model)**: looking up an order once sent the recipient, phone number, address and delivery note to the model server. Asking an unrelated question afterwards, such as "How's the weather today?", sent the phone number and address again.

**Impact**: the README says the data is sent, but the screens customers see do not. The [Gemini API terms](https://ai.google.dev/gemini-api/terms) say that content sent to the unpaid services may be used to improve products and reviewed by people, and tell users not to submit personal information.

**Suggested fix**: mask phone numbers and addresses before sending, and add a notice about external transfer to the chat window.

---

### MONGLE-07. Chatbot usage is not sufficiently limited (Medium) {#mongle-07}

| | |
|---|---|
| Location | `limitChat()` in `server/api.js`, `answer()` in `server/chat.js` |
| How it was found | Counting actual model calls instead of messages |

**Details**: the code has a comment saying it keeps API costs from suddenly growing, and a limit of 20 per minute. But it counts messages, while the cost comes from model calls.

**Reproduction (fake model)**

| Situation | Result |
|---|---|
| 20 messages without logging in | 160 model calls |
| The model returns a rate limit error | 5 calls in total for a single message |
| The customer closes the window | Calls continued from 2 up to 8 |
| The model server stops responding | Still not finished after 100 seconds, and asking again is refused |
| The model requests 300 tools at once | All of them were run |

**Suggested fix**: set a daily cap on total calls and limits on answer length, time and number of tools. Stop calling when the connection is closed.

---

### MONGLE-08. Attacks leave no trace in the logs (Medium) {#mongle-08}

| | |
|---|---|
| Location | Entire server |
| How it was found | Checking the server log after attacking |

**Reproduction**: after 12 failed admin logins, 5 attempts by a regular member to use admin features and 1 password change, the server log had not grown by a single line.

**Impact**: an attack like MONGLE-01 goes unnoticed, and the cause is hard to find afterwards.

**Suggested fix**: log failed logins, denied access, password changes and admin actions, without personal data.

---

### MONGLE-09. Editing only a product's text brings sold stock back (Medium) {#mongle-09}

| | |
|---|---|
| Location | `saveProduct()` in `server/shop.js`, `public/js/views/admin.js` |
| How it was found | Overlapping the actions of an admin and a customer |

**Reproduction**

| Order | What happened | Stock |
|---|---|---|
| 1 | An admin opens the product edit page | 4 |
| 2 | Customer A orders all 4 | 0 |
| 3 | The admin edits only the description and saves | **4** |
| 4 | Customer B orders 4 | 0 |

8 units were sold of a product that had only 4.

**Cause**: saving also overwrites the stock with the value from when the page was opened. The admin feature and the order feature each work correctly on their own.

**Suggested fix**: save the stock only when it was edited, and tell the admin if the value has changed in the meantime.

---

### MONGLE-10. A flood of login requests slows down every page (Medium) {#mongle-10}

| | |
|---|---|
| Location | Password check in `server/auth.js` |
| How it was found | Flooding a feature that is slow by design (password hashing) |

**Reproduction**: I sent 400 login requests at once, each with a different email. None were blocked.

| | Normal | During the flood |
|---|---|---|
| Home page | 0.002 s | 3.6 s |
| A real member's login | - | 3.6 s |

**Cause**: password checks and reading page files share the same work queue. Making the hash slow is correct security design, but without a rate limit it becomes a means of attack.

**Suggested fix**: add a per-IP limit and cap how many password checks run at once.

---

### MONGLE-11. An order can be charged at a different amount than the customer saw (Medium) {#mongle-11}

| | |
|---|---|
| Location | `createOrder()` in `server/shop.js` |
| How it was found | Changing a value between viewing the page and placing the order |

**Reproduction**: after a customer saw a total of 16,500 won, an admin raised the price. When the customer went ahead, the order was placed at 99,000 won without any notice.

**Impact**: once real payment is connected, customers would be charged an amount they did not agree to.

**Suggested fix**: send the amount the customer saw along with the order, and ask again if it differs.

---

### MONGLE-12. Not ready to run behind HTTPS (Low) {#mongle-12}

- **How it was found:** I imitated requests arriving through an HTTPS proxy, as in a real deployment.
- **Reproduction:** the login cookie lacked the `Secure` flag that restricts it to HTTPS, and there was no setting that enforces HTTPS (HSTS). The server also answered on a network address reachable from outside my computer.
- **Impact:** behind a proxy, all visitors are counted as the same IP, so one person can get others blocked.
- **Suggested fix:** add proxy settings and accept only local connections by default.

### MONGLE-13. Weak passwords are accepted and registered emails are revealed (Low) {#mongle-13}

- **How it was found:** I signed up with common passwords and with an email that already existed.
- **Reproduction:** `12345678`, `password` and a password identical to the email were all accepted. For an existing email, the site says it is already registered. While logged in, 40 wrong guesses of the current password were not blocked.
- **Suggested fix:** reject common passwords and limit attempts on password changes too.

### MONGLE-14. Anyone can review products they never bought, and admins cannot delete reviews (Low) {#mongle-14}

- **How it was found:** I checked what a new account can do without buying anything.
- **Reproduction:** one account left a 1-star review on all 20 products, and even the admin account could not delete them. The "verified purchase" badge was correctly absent.
- **Impact:** if someone manipulates ratings or plants a malicious review as in [MONGLE-05](#mongle-05), the admin pages offer no way to remove it.
- **Suggested fix:** allow reviews only from buyers and add a delete feature for admins.

### MONGLE-15. Someone else's email can be registered, with no way to recover it (Low) {#mongle-15}

- **How it was found:** I followed how the site confirms who owns an account.
- **Reproduction:** I signed up with another person's email without any verification and even placed an order. Signing up again with that email is then refused, and there is no password reset.
- **Suggested fix:** add email verification and password reset.

### MONGLE-16. An old login survives if made while the password is being changed (Low) {#mongle-16}

- **How it was found:** I ran a password change and a login at nearly the same time.
- **Reproduction:** changing the password is supposed to log out other devices. But when I logged in with the old password during the change, 50 of 75 logins were still active afterwards. On a second run, with the computer busy, it was 13 of 75. The result depends on timing.
- **Severity rationale:** the attacker must know the old password and hit a short window.
- **Suggested fix:** check again whether the password has changed just before completing a login.

### MONGLE-17. A guest's chat carries over to the next member who logs in (Low) {#mongle-17}

- **How it was found:** I set up two people using one browser in turn. Confirmed with a fake model.
- **Reproduction:** when a member logged in on a browser where a guest had left messages, the previous person's messages appeared in the chat window and were sent to the model as that member's own history.
- **Impact:** on a shared PC, chats are exposed and planted instructions mix into a conversation that has the member's permissions.
- **Suggested fix:** carry over only the cart, and start a new chat at login.

### MONGLE-18. Location data in product photos is published as is (Low) {#mongle-18}

- **How it was found:** I compared an uploaded file with the downloaded one.
- **Reproduction:** I uploaded a JPG containing a location data string as an admin and downloaded it without logging in. The file was unchanged and the location was still there.
- **Suggested fix:** strip photo metadata before saving.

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
