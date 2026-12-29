---
title: "결제 취약점 69건을 분류해 보니 대부분 같은 세 가지 실수였다"
summary: "아무도 돈을 내지 않은 주문이 배송되는 이유, 안전한 결제 코드의 모습, 내 앱에서 해 볼 시험 여섯 가지"
badge: 리서치 · CVE 69건
badge_quiet: true
lang: ko
order: 3
permalink: /writeups/payment-bugs-three-mistakes/
alt_url: /en/writeups/payment-bugs-three-mistakes/
---

아무도 돈을 내지 않은 주문이 어떻게 배송까지 되는지 궁금했습니다. 그래서 [OSV](https://osv.dev) 데이터베이스에서 2025년과 2026년에 공개된 결제 취약점을 검색하고, 결제 과정과 상관없는 것을 뺐더니 CVE 69건이 남았습니다. 쇼핑몰, 청구 관리 도구, 워드프레스 플러그인, 사진 갤러리, 데이팅 CMS까지 종류도 다양합니다.

무엇이 잘못됐는지에 따라 나눠 봤습니다.

| 무엇이 잘못됐나 | CVE 수 |
|---|---|
| 가짜 "결제됐습니다" 알림을 믿음 | 30 |
| 금액이나 수량을 바꿀 수 있음 | 11 |
| 진짜 결제를 다른 주문에, 또는 두 번 인정함 | 11 |
| 동시에 보낸 두 요청이 모두 통과함 | 3 |
| 그 밖의 문제 | 14 |

위의 세 줄이 69건 중 52건입니다. 설명만 보면 훔친 키나 기발한 기술이 필요한 것은 거의 없습니다. 결제사는 할 일을 했습니다. 앱이 결제사에 제대로 묻지 않았을 뿐입니다.

목차

* TOC
{:toc}

## 1. 알림을 그대로 믿기

누군가 결제하면 결제사가 앱의 URL을 호출합니다. 이 URL은 공개되어 있어서 누구나 호출할 수 있습니다. 진짜와 가짜를 가르는 것은 서명이고, 서명을 확인해야 한다는 것은 누구나 압니다.

놀라운 점은 확인하는 코드가 있는데도 소용없는 경우가 많았다는 것입니다.

- TastyIgniter에서는 Stripe 웹훅 비밀 키가 선택 항목이었습니다. 가게 주인이 비워 두면 [모든 웹훅을 받아들였습니다](https://www.cve.org/CVERecord?id=CVE-2026-69180).
- Hyperswitch는 비밀 키가 없으면 기본값을 썼습니다. 그 값은 [`default_secret`](https://www.cve.org/CVERecord?id=CVE-2026-137583)이었고, 소스 코드에 그대로 있었습니다.
- pretix의 Adyen 플러그인은 특정 설정에서 [빈 문자열로 만든 키](https://www.cve.org/CVERecord?id=CVE-2026-154259)로 서명을 확인했습니다.
- ToolJet은 서명을 직접 계산한 뒤, Stripe가 보낸 서명이 아니라 [자기가 계산한 서명과 웹훅을 비교했습니다](https://www.cve.org/CVERecord?id=CVE-2026-137059).
- Easy Digital Downloads는 요청에 [`verification_override=1`](https://www.cve.org/CVERecord?id=CVE-2025-11271)이 있으면 확인을 건너뛰었습니다.

앞의 세 건은 설정이 빠졌을 때만 드러납니다. 비밀 키를 제대로 넣은 테스트는 통과합니다. 코드 리뷰에서도 검증 함수를 부르는 줄이 보이니 그냥 넘어갑니다.

그래서 시험해 볼 것은 설정하지 않은 상태입니다. 비밀 키를 지우고, 빈 문자열로 서명한 웹훅을 보내 보세요. 앱은 아예 시작하지 않거나, 적어도 그 웹훅을 거부해야 합니다.

## 2. 브라우저가 가격을 정하게 두기

가장 단순한 형태는 숨은 입력란에 든 가격입니다. 지금도 나옵니다. Frappe LMS는 2.52.1 이전까지 클라이언트가 [강의 가격을 보낼 수 있었습니다](https://www.cve.org/CVERecord?id=CVE-2026-61803).

눈에 덜 띄는 형태가 더 재미있습니다.

**상품 하나에 ID 두 개.** 한 쇼핑몰 템플릿은 `variantId`(배송할 상품)와 `stripeId`(청구할 가격)를 같은 요청에서 받았습니다. 둘이 같은 상품의 것인지는 아무도 확인하지 않았습니다. [코트의 variant에 모자의 가격 ID를 붙여 보내면](https://www.cve.org/CVERecord?id=CVE-2026-115450) 모자 값으로 코트를 삽니다. 시스템 안의 금액은 모두 정확했습니다. 다른 상품의 금액이었을 뿐입니다.

**음수 수량.** EverShop에서는 [담은 상품의 수량을 음수로 바꿀 수 있었습니다](https://www.cve.org/CVERecord?id=CVE-2026-142305). 노트북 한 대에 스티커 마이너스 스무 장을 담으면 노트북이 싸집니다.

**결제한 뒤 장바구니 늘리기.** Sylius는 [본체](https://www.cve.org/CVERecord?id=CVE-2026-100872)와 [PayPal 플러그인](https://www.cve.org/CVERecord?id=CVE-2025-30152)에 모두 이 문제가 있었습니다. 작은 장바구니로 결제를 시작하고, 상품을 더 담고, 결제를 끝냅니다. 그러면 커진 주문이 결제 완료가 됩니다.

고치는 방법은 모두 평범합니다. 브라우저에서는 ID와 1 이상의 정수 수량만 받고, 나머지는 서버에서 직접 조회합니다. 결제가 돌아오면 낸 금액을 그 주문의 *지금* 금액과 비교합니다.

## 3. 진짜 결제지만 다른 주문의 것

제가 가장 흥미롭게 본 유형입니다. 앱이 결제사에 확인하기는 하기 때문입니다. "이 결제가 됐나요?"라고 묻고, 정직한 "네"를 듣고, 거기서 멈춥니다.

Craft Commerce의 Mollie 연동은 [값 두 개](https://www.cve.org/CVERecord?id=CVE-2026-115937)를 받았습니다. 어떤 거래를 완료할지, 어떤 Mollie 결제를 확인할지입니다. 결제된 것이기만 하면 아무 결제나 아무 거래에 붙일 수 있었습니다. TastyIgniter에도 [같은 문제](https://www.cve.org/CVERecord?id=CVE-2026-134021)가 있어서 싼 주문의 결제로 비싼 주문을 끝낼 수 있었습니다.

Readest는 [결제된 세션 ID를 보낸 사람이면 누구에게나](https://www.cve.org/CVERecord?id=CVE-2026-57562) 유료 요금제를 줬습니다. 한 번 사서 친구 모두를 업그레이드할 수 있습니다.

Ghostfolio는 성공 페이지에서 결제 세션을 조회했지만 [결제 상태는 읽지 않았습니다](https://www.cve.org/CVERecord?id=CVE-2026-47127). 결제창을 연 뒤 바로 성공 URL로 가면 1년 프리미엄을 받았습니다.

"결제됐나?"는 여러 질문 중 하나일 뿐입니다. *이* 주문의 결제인가, 금액과 통화가 맞는가, 전에 쓴 결제는 아닌가도 물어야 합니다.

## 안전한 코드의 모습

Stripe Checkout을 예로 든 스케치입니다. 웹훅과 성공 페이지가 모두 이 함수를 부르고, 둘 다 세션 ID 말고는 아무것도 믿지 않습니다.

```js
async function fulfill(sessionId) {
  const session = await stripe.checkout.sessions.retrieve(sessionId);
  if (session.payment_status !== "paid") return;

  await db.transaction(async (tx) => {
    // 요청에 든 값이 아니라, 세션을 만들 때 저장한 ID로 찾는다.
    // 이 행은 계속 잠겨 있다
    const order = await tx.lockOrderBySession(session.id);
    if (!order || order.paid) return;

    if (session.amount_total !== order.total || session.currency !== order.currency)
      return tx.flagForReview(order, session.id);

    await tx.markPaid(order);
  });
}
```

놓치기 쉬운 점이 두 가지 있습니다.

`checkout.session.completed`는 돈이 들어왔다는 뜻이 아닙니다. 계좌 자동 이체는 고객이 결제 절차를 먼저 끝내고, 돈은 나중에 들어오거나 끝내 들어오지 않습니다. 그래서 위 코드는 `payment_status`를 읽습니다. (100% 할인을 제공한다면 `no_payment_required`도 처리해야 합니다.)

행을 잠그는 것은 "동시에" 유형 때문입니다. AVideo는 PayPal 알림을 전에 썼는지 확인하기는 했습니다. 하지만 [확인을 먼저 하고 저장을 나중에 해서](https://www.cve.org/CVERecord?id=CVE-2026-123486), 같은 알림 두 개를 함께 보내면 둘 다 통과했습니다. Stripe의 [주문 처리 안내서](https://docs.stripe.com/checkout/fulfillment)도 이 함수가 여러 번, 어쩌면 동시에 불릴 수 있다고 설명합니다.

## 내 앱에서 해 볼 여섯 가지

시험용 복사본에서 테스트 키로 해 보세요.

1. 서명 없는 웹훅을 보내고, 빈 비밀 키로 서명한 웹훅도 보냅니다. 비밀 키 설정을 지우고 한 번 더 합니다.
2. 결제를 시작한 뒤 돈을 내지 않고 성공 URL을 엽니다.
3. 주문 A를 결제하고, 그 결제 ID를 주문 B에 씁니다.
4. 수량을 -1로, 그리고 0.01로 주문합니다.
5. 결제를 시작하고, 다른 탭에서 상품을 더 담은 뒤 끝냅니다.
6. 올바른 웹훅 하나를 동시에 다섯 번 보냅니다.

매번 HTTP 상태 코드가 아니라 주문을 확인하세요. 웹훅에 200으로 답하고 무시하는 앱도 있어서, 상태 코드만으로는 알 수 있는 것이 거의 없습니다.

코드를 바꿀 때마다 이걸 손으로 하기는 번거로워서 [falsepaid]({{ '/projects/falsepaid/' | relative_url }})를 만들었습니다. Stripe, PayPal, Mollie, 토스페이먼츠를 흉내 내며 로컬 앱에 주문을 넣고, 속임수를 쓰고, 어떤 주문이 결제 완료가 됐는지 알려 줍니다. [오픈소스](https://github.com/seoyeon223/falsepaid)이고, 내 컴퓨터나 내부망의 앱에서만 동작합니다. 앱이 주문을 받는 방식을 알려 주는 짧은 파일은 직접 써야 합니다.

## 숫자에 대해

CVE는 키워드로 검색해 찾았고, 분류와 초안 작성에 AI의 도움을 받았습니다. 패치 69건을 모두 읽은 것이 아니라 제목과 설명을 보고 나눴으므로, 몇 건은 다른 줄에 들어가야 할 수도 있습니다. OSV는 주로 오픈소스를 다루기 때문에 비공개 쇼핑몰에 대해서는 알 수 없습니다. falsepaid로는 이 가운데 5건을 취약한 버전에서 재현했고, 나머지는 설명으로만 확인했습니다.

잘못 분류한 것이 있거나 어디에도 맞지 않는 결제 취약점을 본 적이 있다면 알려 주세요. "그 밖의 문제" 14건은 더 깊이 이해해 보고 싶은 것들입니다.
