---
layout: page
title: falsepaid
description: 돈을 내지 않은 주문을 앱이 결제 완료로 처리하는지 시험하는 오픈소스 명령줄 도구입니다.
permalink: /projects/falsepaid/
alt_url: /en/projects/falsepaid/
---

돈을 내지 않은 주문을 앱이 결제 완료로 처리하는지 시험하는 오픈소스 도구입니다.

앱을 로컬에서 띄우면 falsepaid가 Stripe, PayPal, Mollie, 토스페이먼츠 역할을 대신합니다. 그리고 주문을 넣으면서 속임수를 씁니다. 웹훅을 위조하고, 결제 하나를 두 주문에 쓰고, 5달러 결제로 990달러 주문을 끝내려고 합니다. 시도할 때마다 앱에서 그 주문을 조회해 결제 완료가 됐는지 알려 줍니다.

[GitHub에서 보기](https://github.com/seoyeon223/falsepaid){: .button}

| 기간 | 2026.12 ~ 진행 중 |
| 형태 | 개인 프로젝트, 오픈소스 (MIT) |
| AI 활용 | Claude로 개발함 |
| 스택 | Node.js 20 이상, 외부 패키지 의존성 없음 |
| 지원 결제사 | Stripe, PayPal, Mollie, 토스페이먼츠. 다른 결제사는 연결 파일에 적어 쓸 수 있음 |

**요약**

- 결제 취약점이 공개된 실제 앱 6개에서 돌려 모두 찾아냈습니다. 수정 버전이 있는 5개에서는 고친 뒤에 막혔다고 판정했습니다.
- [WooCommerce 결제 플러그인 3개의 공개된 취약점](#woo-plugins)도 재현했습니다(Paymob, Conekta, Rede Itaú). 세 플러그인 모두 수정 전 버전에서는 취약점을 찾았고, 수정 후 버전에서는 막혔다고 판정했습니다.
- HTTP 응답이 아니라 앱에 남은 주문 상태로 판정합니다. 위조 웹훅에 200으로 답하고 실제로는 무시하는 앱도 있기 때문입니다.
- 내 컴퓨터나 사설망에 있는 앱만 시험합니다. 공개 주소는 거부합니다.

목차

* TOC
{:toc}

---

## 써 보기

데모는 일부러 허술하게 만든 가게를 공격한 뒤, 같은 가게의 안전한 버전을 공격합니다. Node 20 이상이 필요하고 10초쯤 걸립니다.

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

출력은 줄여서 실었습니다. 안전한 버전에서는 모든 검사가 막힙니다.

## 필요한 사람

- **결제 기능을 직접 만드는 개발자.** 결제 코드를 바꾼 뒤나 CI에서 돌립니다.
- **고객사의 쇼핑몰을 만드는 개발사.** 완성한 쇼핑몰을 넘기기 전에 돌립니다.
- **쇼핑몰용 결제 플러그인을 내는 팀.** 새 버전을 내기 전에 돌립니다. Stripe, PayPal, Mollie, 토스페이먼츠는 바로 쓸 수 있습니다. 다른 결제사는 [WooCommerce 플러그인 3개](#woo-plugins)에서 한 것처럼 연결 파일에 먼저 동작을 적어야 합니다.
- **오픈소스 쇼핑몰, 청구 시스템, 플러그인 개발자.** 여기서 시도하는 취약점 중 많은 수가 이런 소프트웨어에서 먼저 발견됐습니다.

Shopify처럼 주문과 결제를 처음부터 끝까지 맡아 주는 서비스를 쓴다면, 시험할 결제 코드가 따로 없습니다.

## 만든 이유

결제 취약점은 겉으로 잘 드러나지 않습니다. 요청은 올바르고 응답도 정상적인 200인데, 아무도 돈을 내지 않은 주문이 결제 완료로 바뀌어 있을 뿐입니다. 오류 메시지나 알려진 패턴을 찾는 스캐너는 걸러 낼 단서가 없습니다.

손으로 시험하기도 번거롭습니다. 시도할 때마다 새 주문과 결제를 만들고 결과를 확인해야 합니다. falsepaid는 이 과정을 자동화합니다. 취약점 자체는 [결제 취약점 69건을 분류해 보니 대부분 같은 세 가지 실수였다]({{ '/writeups/payment-bugs-three-mistakes/' | relative_url }})에서 다뤘습니다.

## 검사 항목

| 영역 | 시도하는 것 |
|---|---|
| 웹훅 | 서명 없음, 틀린 비밀 키, 빈 비밀 키, `whsec_test` 같은 흔한 기본값 |
| 결제 상태 | 결제하지 않거나 지어낸 결제 ID로 성공 URL 열기, 결제를 취소하거나 카드가 거절된 뒤 성공으로 알리기, 계좌 이체 금액이 도착하기 전에 끝내기 |
| 재사용 | 결제 하나를 두 주문에 쓰기: 차례로, 순서를 바꿔서, 동시에 |
| 금액과 통화 | 싼 주문의 결제를 비싼 주문에 쓰기, 금액 낮추기, 99달러 대신 99루피아 내기 |
| 수량과 상품 | 음수나 소수 수량, 한 상품의 ID에 다른 상품의 가격 붙이기 |
| 결제 시작 뒤 | 이미 결제 중인 주문에 상품 추가하기 |
| 반복 전달 | 결제 하나를 여러 번 확인시키거나 웹훅 하나를 여러 번 보내 크레딧이나 이용 기간을 중복으로 받기 |

일부 검사는 아래에서 설명하는 연결 파일에 함수를 더 써야 합니다.

## 동작 방식

1. **결제사를 대신합니다.** 결제사처럼 동작하는 서버를 로컬에 띄우므로 실제 돈이나 계정을 쓰지 않습니다.
2. **정상 주문을 넣습니다.** 정상 결제가 끝나지 않으면 나머지를 실행하지 않습니다. 결제가 아예 안 되는 앱에서는 "막힘"이 의미가 없기 때문입니다.
3. **속임수를 씁니다.** 검사마다 주문을 새로 넣고, 제값을 내지 않는 방법을 하나씩 시도합니다.
4. **주문을 확인합니다.** 앱에 그 주문이 결제됐는지 물어 판정합니다.
5. **정상 결제를 한 번 더 합니다.** 이때 실패하면 중간에 앱이 고장 났을 수 있으므로 "막힘"을 "알 수 없음"으로 바꿉니다.

## 앱 연결하기

앱마다 주문을 받는 방식이 달라서, 함수 두 개가 든 짧은 파일을 써야 합니다. 하나는 주문을 넣고 결제를 시작하고, 다른 하나는 주문이 결제됐는지 알려 줍니다.

```js
import { Browser, env } from "falsepaid";

const admin = new Browser(env.URL, { authorization: "Bearer " + env.ADMIN_TOKEN });

export async function start({ browser, big }) {
  await browser.submit("/products/" + (big ? "laptop" : "sticker"), { quantity: 1 });
  const page = await browser.submit("/checkout", { email: "b@example.test" });
  return page.url.split("/").pop(); // 주문 ID
}

export async function paid(order) {
  return (await admin.json("GET", "/api/orders/" + order)).status === "paid";
}
```

결제는 falsepaid가 처리합니다. 앱이 만든 결제를 알아채 결제 완료로 바꾸고, 서명한 웹훅을 보내고, 성공 URL로 이동합니다. 저장소에는 Ghost, WooCommerce, pretix, Odoo, Vendure, FOSSBilling, EverShop용 연결 파일이 있고 대부분 40줄이 안 됩니다.

명령은 찾은 것이 없으면 0, 구멍이 있으면 1, 실행하지 못한 검사가 있으면 2로 끝나므로 CI에서도 쓸 수 있습니다.

## 알려진 취약점으로 확인

이미 공개된 취약점의 수정 전 버전과 수정 후 버전에서 돌렸습니다.

| 앱 | 수정 전 | 수정 후 | 취약점 |
|---|---|---|---|
| Ghostfolio | 3.3.0, 찾음 | 3.4.0, 막힘 | 결제하지 않고 프리미엄 이용 |
| n8n, Stripe 트리거 | 2.23.4, 찾음 | 2.24.0, 막힘 | 위조 웹훅을 받아들임 |
| FOSSBilling, PayPal | 0.8.3, 찾음 | 0.8.4, 막힘 | 공격자 자신의 PayPal 계정에 낸 돈을 인정 |
| TastyIgniter, Mollie | 4.3.0, 찾음 | 4.3.1, 막힘 | 5달러 결제로 99달러 주문 완료 |
| [ecommerce-template](https://github.com/MarcosCamara01/ecommerce-template), Stripe | `e6b364c` 이전, 찾음 | `e6b364c`, 막힘 | 비싼 상품을 싼 상품 가격으로 구매 |
| EverShop, Stripe | 2.4.0, 찾음 | 수정 버전 없음 | 음수 수량으로 총액을 낮춤 ([CVE-2026-142305](https://www.cve.org/CVERecord?id=CVE-2026-142305)) |

모두 이미 공개된 취약점이고, 도구를 만들면서 참고했습니다. 이 표는 실제 취약점을 알아본다는 뜻이지, 처음 보는 앱에서 얼마나 찾는지를 나타내지는 않습니다.

## WooCommerce 결제 플러그인 3개 {#woo-plugins}

온라인 쇼핑몰은 결제사가 만든 플러그인으로 결제를 받는 경우가 많습니다. 2027년 1월 2일, 이런 플러그인 3개를 시험용 가게에 설치했습니다. 각각 공개된 취약점이 있는 마지막 버전과 고쳐진 첫 버전에서 같은 검사를 돌렸습니다.

| 플러그인 | 수정 전 | 수정 후 | 공개된 취약점 |
|---|---|---|---|
| Paymob for WooCommerce | 4.1.13, 찾음 | 4.1.14, 막힘 | [CVE-2026-87978](https://www.cve.org/CVERecord?id=CVE-2026-87978) |
| Conekta Payment Gateway | 6.2.1, 찾음 | 6.2.2, 막힘 | [CVE-2026-16738](https://www.cve.org/CVERecord?id=CVE-2026-16738) |
| Rede Itaú for WooCommerce | 5.4.6, 찾음 | 5.4.7, 막힘 | [CVE-2026-92430](https://www.cve.org/CVERecord?id=CVE-2026-92430) |

셋 다 결제 알림에서 확인해야 할 내용을 그대로 믿었습니다.

- **Paymob:** 웹훅의 서명을 확인했지만 한 종류는 빠져 있었습니다. 구독 결제라고 주장하는 알림은 서명이 없어도 통과해서, 위조 요청 하나로 돈을 내지 않은 주문이 완료됐습니다.
- **Conekta:** 진짜 결제인지는 Conekta에 물어봤지만, 어느 주문의 결제인지는 알림에 적힌 번호를 믿었습니다. 5페소짜리 스티커를 결제하고 그 결제를 990페소짜리 노트북 주문에 쓸 수 있었습니다.
- **Rede Itaú:** PIX 알림이 오면 돈이 실제로 들어왔는지 Rede에 묻지 않고 주문을 완료했습니다.

여섯 번 모두 검사 전후에 정상 결제가 완료됐습니다. 그러니 "막힘"은 결제가 고장 나서 나온 결과가 아닙니다. 전체 결과와 다시 돌려 볼 수 있는 스크립트는 [저장소](https://github.com/seoyeon223/falsepaid/tree/main/examples/plugins)에 있습니다.

**이렇게 읽어야 합니다.**

- 이 취약점들은 다른 사람이 찾아 공개한 것입니다. 저는 위치를 알고 연결 파일을 썼습니다. 모르는 취약점을 얼마나 찾는지를 보여 주지는 않습니다.
- 세 결제사를 흉내 내는 부분은 플러그인이 보내고 읽는 내용을 보고 만들었습니다. 결제사의 시험 환경을 쓴 것이 아닙니다.
- "막힘"은 플러그인마다 결제 수단 하나로, 제가 돌린 검사에서만 확인한 결과입니다. 그 버전이 전체적으로 안전하다는 뜻은 아닙니다.
- Paymob, Conekta, Rede는 이 프로젝트와 관련이 없습니다.

## 한계

- **찾은 것이 없다고 결제 코드가 안전하다는 뜻은 아닙니다.** 이 검사들로는 찾지 못했다는 뜻입니다.
- **결제사는 가짜입니다.** 위 앱들이 쓰는 기능만 구현했고, 실제 결제사의 동작에 달린 문제는 알 수 없습니다.
- **동시에 보내는 시도는 타이밍에 영향을 받습니다.** 한 번 통과한 앱이 다음에는 뚫릴 수 있습니다.
- PayPal Orders에서는 서명 없는 웹훅만 시도합니다.

직접 운영하는 소프트웨어에만 쓰세요. 다른 사람의 프로젝트에서 취약점을 찾았다면 관리자에게 먼저 비공개로 알려야 합니다.
