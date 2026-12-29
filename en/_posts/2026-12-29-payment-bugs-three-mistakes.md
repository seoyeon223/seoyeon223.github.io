---
title: "I sorted 69 payment bugs. Most were the same three mistakes"
summary: "How apps end up shipping orders nobody paid for, what careful payment code looks like, and six tests to run on your own app"
badge: Research · 69 CVEs
badge_quiet: true
lang: en
order: 2
permalink: /en/writeups/payment-bugs-three-mistakes/
alt_url: /writeups/payment-bugs-three-mistakes/
---

I wanted to know how apps end up shipping orders nobody paid for. So I searched the [OSV](https://osv.dev) database for payment flaws published in 2025 and 2026, threw out everything that had nothing to do with the payment flow, and ended up with 69 CVEs. Shops, billing panels, WordPress plugins, a photo gallery, a dating CMS.

Then I sorted them by what went wrong:

| What went wrong | CVEs |
|---|---|
| The app believed a fake "you got paid" message | 30 |
| The amount or the quantity could be changed | 11 |
| A real payment was accepted for the wrong order, or twice | 11 |
| Two requests at the same moment both won | 3 |
| Something else | 14 |

The first three rows are 52 of the 69. Going by the descriptions, hardly any of them needs a stolen key or anything clever. The payment provider did its job. The app just didn't ask it the right question.

Contents

* TOC
{:toc}

## 1. Believing the messenger

When somebody pays, the provider calls a URL in your app. That URL is public, so anyone can call it. The signature is what tells the two apart, and everybody knows you have to check it.

What surprised me is how often the check was there and still didn't count:

- TastyIgniter had an optional field for the Stripe webhook secret. If the shop owner left it empty, [every webhook was accepted](https://www.cve.org/CVERecord?id=CVE-2026-69180).
- Hyperswitch fell back to a secret when none was set. The secret was [`default_secret`](https://www.cve.org/CVERecord?id=CVE-2026-137583), and it was in the source code.
- pretix's Adyen plugin, in one particular setup, checked the signature [against a key made from an empty string](https://www.cve.org/CVERecord?id=CVE-2026-154259).
- ToolJet computed a signature itself and [compared the webhook with that](https://www.cve.org/CVERecord?id=CVE-2026-137059), not with the one Stripe had sent.
- Easy Digital Downloads skipped the check if the request said [`verification_override=1`](https://www.cve.org/CVERecord?id=CVE-2025-11271).

The first three only show up when a setting is missing. A test with a proper secret passes. A code review sees a call to the verify function and moves on.

So the case worth testing is the unconfigured one. Unset the secret, send a webhook signed with an empty string, and see what happens. The app should refuse to start, or at least refuse the webhook.

## 2. Letting the browser name the price

The plain version is a price in a hidden form field. It still happens: before version 2.52.1, Frappe LMS let the client [send the price of a course](https://www.cve.org/CVERecord?id=CVE-2026-61803).

The less obvious versions are more fun.

**Two ids for one product.** An e-commerce template took a `variantId` (what gets shipped) and a `stripeId` (what gets charged) from the same request. Nobody checked that they belonged together. [Send the coat's variant with the cap's price id](https://www.cve.org/CVERecord?id=CVE-2026-115450) and you get a coat for the price of a cap. Every amount in that system was correct. It was just the amount of another product.

**Negative quantities.** In EverShop you could [change an item's quantity to a negative number](https://www.cve.org/CVERecord?id=CVE-2026-142305). One laptop and minus twenty stickers is a cheaper laptop.

**Growing the cart after paying.** Sylius had this one [in the core](https://www.cve.org/CVERecord?id=CVE-2026-100872) and [in its PayPal plugin](https://www.cve.org/CVERecord?id=CVE-2025-30152). Start paying for a small cart, add things, finish. The shop marks the big order as paid.

The fix for all of them is dull. Take ids and whole positive quantities from the browser, and look up everything else yourself. When the payment comes back, compare what was paid with what the order costs *now*.

## 3. A real payment, for something else

This is my favorite group, because the app does check with the provider. It asks "was this payment made?", gets an honest yes, and stops there.

The Mollie integration of Craft Commerce took [two parameters](https://www.cve.org/CVERecord?id=CVE-2026-115937): which transaction to complete, and which Mollie payment to look at. You could pick any paid payment for any transaction. TastyIgniter had [the same problem](https://www.cve.org/CVERecord?id=CVE-2026-134021), so a cheap order could pay for an expensive one.

Readest gave the paid plan to [whoever sent in a paid session id](https://www.cve.org/CVERecord?id=CVE-2026-57562). Buy once, upgrade all your friends.

Ghostfolio looked up the checkout session on the success page and [never read its payment status](https://www.cve.org/CVERecord?id=CVE-2026-47127). Opening the checkout and going straight to the success URL was enough for a year of premium.

"Is it paid?" is only one of the questions. The others are: is it for *this* order, is it the right amount in the right currency, and have I used it before?

## What a careful version looks like

This is a sketch for Stripe Checkout. The webhook and the success page both call it, and neither trusts anything except the session id.

```js
async function fulfill(sessionId) {
  const session = await stripe.checkout.sessions.retrieve(sessionId);
  if (session.payment_status !== "paid") return;

  await db.transaction(async (tx) => {
    // Found through the id we stored when we created the session,
    // not through anything in the request. The row stays locked
    const order = await tx.lockOrderBySession(session.id);
    if (!order || order.paid) return;

    if (session.amount_total !== order.total || session.currency !== order.currency)
      return tx.flagForReview(order, session.id);

    await tx.markPaid(order);
  });
}
```

Two details are easy to miss.

`checkout.session.completed` doesn't mean the money is there. With a bank debit, the customer finishes the checkout first and the money comes later, or doesn't. That's why the sketch reads `payment_status`. (If you hand out 100% discounts, you also need to handle `no_payment_required`.)

The row lock is for the "same moment" group. AVideo did check whether a PayPal notification had been used before. It [checked first and saved afterwards](https://www.cve.org/CVERecord?id=CVE-2026-123486), so two copies sent together both got through. Stripe's own [fulfillment guide](https://docs.stripe.com/checkout/fulfillment) says your function may be called several times, possibly at once.

## Six things to try on your own app

On a test copy, with test keys:

1. Post a webhook with no signature, then one signed with an empty secret. Do it again with the secret unset.
2. Start a checkout, don't pay, open the success URL.
3. Pay for order A, then use that payment id on order B.
4. Order something with quantity -1, and with 0.01.
5. Start paying, add an item in another tab, finish.
6. Send the same valid webhook five times at once.

After each one, look at the order and not at the HTTP status. An app can answer 200 to a webhook and then ignore it, so the status tells you very little.

Doing all of this by hand after every change is no fun, so I wrote [falsepaid]({{ '/en/projects/falsepaid/' | relative_url }}). It pretends to be Stripe, PayPal, Mollie or Toss Payments, places orders in your local app, cheats, and tells you which orders ended up paid. It's [open source](https://github.com/seoyeon223/falsepaid), and it only runs against apps on your own machine or network. You have to write a small file that tells it how your app takes an order.

## About the numbers

I found the CVEs with keyword searches and used AI to help sort them and to draft this post. The groups come from titles and descriptions, not from reading all 69 patches, so a few could belong in another row. OSV mostly covers open source, so this says nothing about closed shops. falsepaid has reproduced five of them on the affected versions. The rest I only know from their descriptions.

If you think I put one in the wrong row, or you've seen a payment bug that fits none of them, tell me. The 14 in "something else" are the ones I'd like to understand better.
