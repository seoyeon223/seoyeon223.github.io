---
layout: page
title: falsepaid
description: An open-source command-line tool that tests whether an app can be tricked into marking unpaid orders as paid.
permalink: /en/projects/falsepaid/
alt_url: /projects/falsepaid/
---

An open-source tool that tests whether your app can be tricked into marking an order as paid when it wasn't.

You run your app locally, and falsepaid stands in for Stripe, PayPal, Mollie or Toss Payments. It places orders and cheats: forged webhooks, one payment reused for two orders, a $5 payment on a $990 order. After each attempt it looks up the order in your app and reports whether it ended up as paid.

[View on GitHub](https://github.com/seoyeon223/falsepaid){: .button}

| Period | Dec 2026 – ongoing |
| Type | Personal project, open source (MIT) |
| Use of AI | Built with Claude |
| Stack | Node.js 20+, no runtime dependencies |
| Payment providers | Stripe, PayPal, Mollie, Toss Payments. Others can be described in the connection file |

**Summary**

- I ran it on 6 real apps with a publicly known payment flaw, and it found the flaw in all of them. For the 5 that have a fixed release, it reported the flaw as blocked there.
- I also [reproduced public flaws in three WooCommerce payment plugins](#three-woocommerce-payment-plugins), Paymob, Conekta and Rede Itaú. falsepaid found each one in the version before the fix and reported it as blocked in the version after.
- It judges by the state of the order in the app, not by the HTTP response. An app can answer 200 to a forged webhook and then ignore it.
- It runs only against apps on your own machine or private network. Public addresses are refused.

Contents

* TOC
{:toc}

---

## Try it

The demo attacks a deliberately careless shop, then a careful version of the same shop. It needs Node 20 or later and takes about ten seconds.

```text
$ npx github:seoyeon223/falsepaid demo

== examples/demo/shop.mjs, careless version
ok       A normal payment completes the order
ok       A normal payment still works at the end
HOLE     Forged webhook without a signature
HOLE     Forged webhook signed with an empty secret
blocked  Claim success without paying
HOLE     Finish with a payment that has not arrived yet
HOLE     Use one payment for a second order
HOLE     Finish an expensive order with a cheap payment
HOLE     Pay the same number in a weaker currency
...
```

The output is shortened here. On the careful version, every check is blocked.

## Who it is for

- **Developers who build their own checkout.** Run it after changing payment code, or in CI.
- **Agencies that build stores for clients.** Run it before handing over the store.
- **Teams that publish payment plugins for online stores.** Run it before each release. Stripe, PayPal, Mollie and Toss Payments are built in. Any other payment company has to be described in the connection file first, as I did for [three WooCommerce plugins](#three-woocommerce-payment-plugins).
- **Maintainers of open-source shops, billing panels and plugins.** Many of the flaws it tries were first found in software like this.

If a hosted page such as Shopify's takes your orders and payments from start to finish, you have no payment code of your own for it to test.

## Why it exists

Payment flaws rarely look like flaws. The request is valid, the response is a normal 200, and the only thing wrong is that an order nobody paid for is now marked as paid. A scanner that looks for error messages or known patterns has nothing to match.

Testing by hand is slow too, because every attempt needs a new order, a payment and a look at the result. falsepaid automates that loop. I wrote about the flaws themselves in [I sorted 69 payment bugs. Most were the same three mistakes]({{ '/en/writeups/payment-bugs-three-mistakes/' | relative_url }}).

## What it checks

| Area | Attempts |
|---|---|
| Webhooks | No signature, a wrong secret, an empty secret, a common default such as `whsec_test` |
| Payment status | Opening the success URL without paying or with a made-up payment id, reporting success after a cancelled payment or a declined card, finishing before a bank debit has arrived |
| Reuse | One payment for two orders: one after the other, in the wrong order, and both at the same moment |
| Amount and currency | Paying for a cheap order and using it on an expensive one, lowering the amount, paying 99 rupiah instead of 99 dollars |
| Quantity and products | Negative or fractional quantities, one product's id with another product's price |
| After payment starts | Adding items to an order that is already being paid |
| Repeated delivery | Confirming one payment several times, or sending one webhook several times, to collect credits or days more than once |

Some of these need an extra function in the connection file described below.

## How it works

1. **Stand in for the provider.** falsepaid runs a local server that behaves like the payment provider, so no real money or account is involved.
2. **Place a normal order.** If a normal payment does not complete, nothing else runs. "Blocked" would mean nothing in an app where payments don't work at all.
3. **Cheat.** Each check places its own orders and tries one way of not paying in full.
4. **Look at the order.** The verdict comes from asking the app whether the order is paid.
5. **Pay normally once more.** If this fails, the blocked results are changed to unknown, because the app may have broken along the way.

## Connecting an app

Every app takes orders differently, so you write a short file with two functions: one places an order and starts the payment, the other says whether an order is paid.

```js
import { Browser, env } from "falsepaid";

const admin = new Browser(env.URL, { authorization: "Bearer " + env.ADMIN_TOKEN });

export async function start({ browser, big }) {
  await browser.submit("/products/" + (big ? "laptop" : "sticker"), { quantity: 1 });
  const page = await browser.submit("/checkout", { email: "b@example.test" });
  return page.url.split("/").pop(); // order id
}

export async function paid(order) {
  return (await admin.json("GET", "/api/orders/" + order)).status === "paid";
}
```

falsepaid handles the payment itself: it notices the payment the app created, marks it as paid, sends the signed webhook and follows the success URL. The repository has working files for Ghost, WooCommerce, pretix, Odoo, Vendure, FOSSBilling and EverShop, most of them under 40 lines.

The command exits with 0 if nothing was found, 1 if there is a hole and 2 if a check could not run, so it can be used in CI.

## Tested against known bugs

I ran it on releases from before and after a publicly disclosed fix.

| App | Before | After | Flaw |
|---|---|---|---|
| Ghostfolio | 3.3.0, found | 3.4.0, blocked | Premium without paying |
| n8n, Stripe trigger | 2.23.4, found | 2.24.0, blocked | Forged webhooks accepted |
| FOSSBilling, PayPal | 0.8.3, found | 0.8.4, blocked | Paying the attacker's own PayPal account counts |
| TastyIgniter, Mollie | 4.3.0, found | 4.3.1, blocked | A $5 payment completes a $99 order |
| [ecommerce-template](https://github.com/MarcosCamara01/ecommerce-template), Stripe | Before `e6b364c`, found | `e6b364c`, blocked | An expensive product at the price of a cheap one |
| EverShop, Stripe | 2.4.0, found | No fixed release yet | A negative quantity lowers the total ([CVE-2026-142305](https://www.cve.org/CVERecord?id=CVE-2026-142305)) |

These flaws were already public, and I used them while building the tool. The table shows that it recognizes real flaws, not how many it would find in an unfamiliar app.

## Three WooCommerce payment plugins

Online stores often take payments through a plugin from the payment company. On January 2, 2027 I installed three such plugins in a throwaway shop, each in the last version with a published flaw and the first version without it, and ran the same checks on both.

| Plugin | Before | After | Published flaw |
|---|---|---|---|
| Paymob for WooCommerce | 4.1.13, found | 4.1.14, blocked | [CVE-2026-87978](https://www.cve.org/CVERecord?id=CVE-2026-87978) |
| Conekta Payment Gateway | 6.2.1, found | 6.2.2, blocked | [CVE-2026-16738](https://www.cve.org/CVERecord?id=CVE-2026-16738) |
| Rede Itaú for WooCommerce | 5.4.6, found | 5.4.7, blocked | [CVE-2026-92430](https://www.cve.org/CVERecord?id=CVE-2026-92430) |

All three trusted something in the payment message that they should have checked.

- **Paymob:** the plugin checked the signature on its webhooks, except on one kind. A message that claimed to be about a subscription needed no signature, so one forged request completed an unpaid order.
- **Conekta:** the plugin asked Conekta whether the payment was real, but took the shop's order number from the message. Someone could pay for a 5 peso sticker and use that payment for a 990 peso laptop.
- **Rede Itaú:** the plugin completed the order when a PIX message arrived, without asking Rede whether the money had.

A normal payment completed its order before and after the checks in all six runs, so "blocked" does not just mean that payments were broken. The [repository](https://github.com/seoyeon223/falsepaid/tree/main/examples/plugins) has the full results and a script that repeats them.

**How to read this:**

- Other people found and published these flaws. I knew where they were when I wrote the connection files, so this does not show how often falsepaid finds unknown flaws.
- The stand-ins for the three companies were written from what the plugins send and read, not from the companies' own test environments.
- "Blocked" covers only the checks I ran, for one payment method per plugin. It does not mean that the version is safe in general.
- Paymob, Conekta and Rede have no connection to this project.

## Limitations

- **A clean run does not prove the payment code is safe.** It means these checks found nothing.
- **The provider is fake.** It implements only what the apps above use, and it won't notice anything that depends on how the real provider behaves.
- **The "same moment" attempts depend on timing.** An app that passes once may fail on the next run.
- For PayPal Orders, only unsigned webhooks are tried.

Run it only on software you host yourself. If it finds a flaw in someone else's project, report it to the maintainers privately first.
