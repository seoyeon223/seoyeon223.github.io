---
title: "SSRF in taOS link previews: the address checked was not the address connected to"
lang: en
permalink: /en/writeups/taos-canvas-unfurl-ssrf/
alt_url: /writeups/taos-canvas-unfurl-ssrf/
---

- Target: [taOS](https://github.com/jaylfc/taOS) (an open-source, self-hosted platform for running AI agents)
- Affected versions: 1.0.0-beta.62 and earlier
- Related: CWE-918 (SSRF), CWE-367 (TOCTOU)
- Status: fixed in 1.0.0-beta.63
- Public advisory: [GHSA-24p3-9rhr-5qmg](https://github.com/jaylfc/taOS/security/advisories/GHSA-24p3-9rhr-5qmg) (the maintainer has requested a CVE)
- AI was used

Contents

* TOC
{:toc}

## Overview

When you add a link to a taOS canvas, the server opens the page and fetches its title and description. It is the same kind of preview a messenger shows when you send a link.

There was a check meant to stop the server from connecting to internal addresses, but it could be bypassed in two ways.

1. **DNS rebinding**: the domain's IP was looked up once for the check and again for the connection, so the IP could change in between.
2. **Missing IP ranges**: `100.64.0.0/10` and `fec0::/10` were not covered by the block conditions. A plain IP such as `http://100.64.0.1/` passed.

As a result, even an agent holding a single permission, canvas write, could use the server to read the title of an internal service's page.

## Background

### SSRF

SSRF (Server-Side Request Forgery) is a vulnerability that **makes a server send requests to an address the attacker chose**.

Internal admin pages usually cannot be reached from outside. The server can reach them, because it sits inside that network. If an attacker can tell the server "open this URL", the server becomes a bridge between the outside and the internal network.

Link previews are prone to SSRF because opening user-supplied URLs is their whole job. The feature cannot simply be removed, so the server has to check **where it is connecting**.

### Addresses to block

| Range | Use |
|---|---|
| `127.0.0.0/8`, `::1` | Loopback: the server itself |
| `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16` | Private networks at home or at work |
| `169.254.0.0/16` | Link-local, including the cloud metadata server (`169.254.169.254`) |
| `100.64.0.0/10` | CGNAT: shared by ISPs, also used by VPNs such as Tailscale |
| `fec0::/10` | IPv6 site-local addresses, now deprecated |

The last two rows are the ranges that were missing here.

### DNS and TTL

To connect to `example.com`, a client first asks DNS for its IP. The domain's nameserver decides the answer. **An attacker who runs the nameserver for their own domain can give a different IP every time it is asked.**

A DNS response carries a TTL, the time it may be cached. With a TTL of 0, the client asks again next time.

### TOCTOU

TOCTOU (Time Of Check to Time Of Use) is a problem where **the thing being checked changes between the check and the use**. It is like checking someone's ID at the door while a different person walks in.

### DNS rebinding

This is TOCTOU in DNS. For the same domain, the attacker answers the first lookup with a public IP and the next with an internal IP. The check sees the public IP and passes, but the connection goes inside.

## How it was found

taOS already had shared code to prevent SSRF, `routes/desktop_browser/ssrf.py`. So the question for every piece of code that sends outbound requests was: "does anything open a user-supplied URL **without** this shared code?"

A comment in the shared code says:

> Any client that fetches a user-supplied URL must come from `guarded_async_client`; a bare `httpx.AsyncClient` re-resolves the name and reopens the hole.

The browser proxy and knowledge ingestion followed this rule. `projects/canvas/unfurl.py`, which handles canvas link previews, had its own separate check.

## Cause

These are the relevant parts of the code before the fix.

```python
async def _check_ssrf_safe(host: str) -> None:
    infos = await loop.getaddrinfo(host, None)          # lookup 1: for the check
    for _family, _type, _proto, _canon, sockaddr in infos:
        ip = ipaddress.ip_address(sockaddr[0])
        if (
            ip.is_private or ip.is_loopback or ip.is_link_local
            or ip.is_multicast or ip.is_reserved or ip.is_unspecified
        ):
            raise ValueError(...)

async def _http_get(url: str):
    await _check_ssrf_safe(parsed.hostname)
    async with httpx.AsyncClient(follow_redirects=False, ...) as client:
        async with client.stream("GET", url) as r:      # lookup 2: for the connection
            ...
```

### Problem 1. The name is resolved twice

`_check_ssrf_safe()` checks the IP but does not return it. `httpx` receives the original URL, so it **resolves the domain again** when connecting. Nothing checks the second answer.

![The attacker's DNS answers the server's check with the public IP 1.1.1.1, then answers the connection's lookup with 127.0.0.1, so the server connects to the internal service]({{ '/assets/img/taos-rebinding-en.svg' | relative_url }})

`follow_redirects=False` stops a bypass where a public page redirects to an internal address. Rebinding uses no redirect; the very first connection goes inside, so this setting does not stop it.

### Problem 2. Ranges that `is_private` does not cover

The check relied only on attributes of Python's `ipaddress`, and neither range matches any of the six conditions. Results on Python 3.13:

| Address | `is_private` | Other 5 conditions | Result |
|---|---|---|---|
| `127.0.0.1` | True | `is_loopback` True | Blocked |
| `169.254.169.254` | True | `is_link_local` True | Blocked |
| `100.64.0.1` | False | all False | **Passed** |
| `fec0::1` | False | all False | **Passed** |

`100.64.0.0/10` is not public, but Python does not count it as private either. `is_private` being False does not mean an address is external.

The shared code accounts for this and lists both ranges separately in `_BLOCKED_NETWORKS`. Its comment also notes that taOS's own agent-to-agent (A2A) bus lives in the CGNAT range.

## Reproduction

Everything ran only against a fresh taOS install in WSL2 (Ubuntu 24.04) on my own PC. A test page titled `INTERNAL-SECRET-123` stood in for an internal service.

```bash
echo '<html><head><title>INTERNAL-SECRET-123</title></head></html>' > index.html
python3 -m http.server 18081 --bind 127.0.0.1
```

Every request used the same API with a different URL.

```text
POST /api/projects/<project_id>/canvas/elements
{"kind":"link","x":0,"y":0,"w":300,"h":100,"payload":{"url":"<URL>"}}
```

If the fetch fails, taOS puts the URL itself in the title. The `title` in the response therefore shows whether the internal page was read.

### Baseline: an internal address as is

```text
URL        http://127.0.0.1:18081/
Response   "title":"http://127.0.0.1:18081/"
```

The check blocked it as intended.

### A. DNS rebinding

I ran a small DNS server that alternates between two IPs for `rebind.test`, and pointed WSL2 at it. In a real attack, the nameserver of the attacker's domain plays this role.

```python
count += 1
ip = "1.1.1.1" if count % 2 == 1 else "127.0.0.1"   # TTL is 0
```

```text
URL        http://rebind.test:18081/
Response   "title":"INTERNAL-SECRET-123"
DNS log    A #1 rebind.test -> 1.1.1.1      (check)
           A #2 rebind.test -> 127.0.0.1    (connection)
```

This is the same page that was blocked in the baseline.

### B. A CGNAT address as is

I added `100.64.0.1` to the loopback interface and served the same page there. DNS was left alone.

```text
URL          http://100.64.0.1:18082/
Response     "title":"INTERNAL-SECRET-123"
Server log   100.64.0.1 - - "GET / HTTP/1.1" 200 -
```

### C. With a least-privilege agent

A and B used an administrator account. Administrators already have broad access, so it mattered whether a narrower account could do the same.

1. The agent requests a single permission, `canvas_write`.
2. The project owner approves it for that one project.
3. The agent sends requests with the token it receives.

| Request with the same token | Result |
|---|---|
| `GET /api/projects` (list projects) | `401`, confirming the token is narrow |
| Add a link to `http://100.64.0.1:18083/` on the canvas | `"title":"INTERNAL-SECRET-123"` |

A token that could not even list projects read a page from an internal service.

## Impact

A user or agent able to add canvas links could make the server send GET requests to:

- via rebinding: the server's own loopback services, the local network, and link-local addresses
- via a plain IP: the A2A bus or Tailscale devices in the CGNAT range

**An AI agent platform adds one more concern.** Agents read outside web pages and documents. If an agent follows instructions hidden in them (prompt injection), then even without any malice of its own, an instruction like "add this link to the canvas" could turn it into a window onto the internal network. I did not reproduce this scenario; it is inferred from the permissions in reproduction C.

There are limits.

- Only GET requests can be sent.
- The full response body is not returned, only `<title>`, meta tags such as the description and OpenGraph, and the icon URL. JSON or plain-text responses without a title or meta tags do not return their contents.
- Responses other than 2xx are discarded.
- An agent first needs the owner to approve `canvas_write`.

## Fix

The maintainer removed the separate check and switched to the shared `guarded_async_client` ([commit `88ac34a`](https://github.com/jaylfc/taOS/commit/88ac34ad509aac4797bb74e0fc4e82762a77c56f)). This matches the direction suggested in the report.

```python
from tinyagentos.routes.desktop_browser.ssrf import guarded_async_client

async with guarded_async_client(follow_redirects=False, timeout=_TIMEOUT, ...) as client:
    async with client.stream("GET", url) as r:
        ...
```

The shared client resolves the name **once**, at the point of opening the socket, checks that answer, and connects **to the IP it checked**.

| | Before | After |
|---|---|---|
| DNS lookups | One for the check, one for the connection | One, at connection time |
| IP connected to | The second answer, unchecked | The checked IP |
| `100.64.0.0/10`, `fec0::/10` | Passed | Blocked |
| Internal names such as `.local`, `.internal` | Judged by IP only | Blocked by name |

The domain in the URL is left alone, so HTTPS certificate checks still run against the original name.

## Verification

The fix commit includes regression tests. The same test file was run against both versions of `unfurl.py`.

| Test | beta.62 code | beta.63 code |
|---|---|---|
| Does not connect to `http://100.64.0.1/` | Fail | Pass |
| Does not connect to `http://[fec0::1]/` | Fail | Pass |
| Does not connect when the second lookup returns `127.0.0.1` | Fail | Pass |
| Still connects to a public address | Pass | Pass |
| 4 existing preview tests | Pass | Pass |

`fec0::/10` was confirmed only through the code and this test, not over a real network. Test code: [`tests/projects/test_canvas_unfurl.py`](https://github.com/jaylfc/taOS/blob/v1.0.0-beta.63/tests/projects/test_canvas_unfurl.py)

## Timeline

Dates are in Korean time.

| Date | Event |
|---|---|
| 2026-12-12 | Found during code review |
| 2026-12-13 | Reproduced locally and reported privately through GitHub |
| 2026-12-16 | Fix released in 1.0.0-beta.63, advisory published, CVE requested by the maintainer |
| 2026-12-24 | This write-up published |

Thanks to the maintainer, Jay, for the quick fix and for the reporter credit.

## Takeaways

- **The value checked must be the value used.** If a URL is checked, the connection has to go to the IP obtained in that check.
- **Keep the blocklist in one place.** The shared code already solved both problems; one file did not use it.
- **Do not rely on `is_private` alone.** Not being private is different from being external.
- In a project that has safe shared code, looking for the places that do not use it was a good starting point.

## Use of AI

I used AI (Claude) in this work.

- **What the AI did**: found the candidate in the code and analyzed the cause, wrote the reproduction steps and the DNS server script, drafted the report, ran the regression tests on both versions, and drafted this write-up
- **What I did**: set up an isolated environment on my PC, ran the reproduction commands and checked the results myself, and submitted the report

I did not report it on the AI's code analysis alone. I reported it after running it and confirming that the internal page's title came back.
