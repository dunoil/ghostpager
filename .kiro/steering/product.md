---
inclusion: always
---

# GhostPager Product

## The 60-second moment

You send a message to a friend's pager. Nothing happens. The pager shows "1 queued, next batch 13:00". Then at batch time the pager beeps and the message arrives on the LCD, on pager time. That wait, then beep, is the whole product.

## Audience

- Hackathon judges who have 60 seconds.
- People who want fewer interruptions and like retro hardware.
- Friends of a pager owner who just have a link.

## In scope

- Create a pager, get a public link, no accounts.
- Send 1 to 500 character messages to a pager link.
- Batch-only delivery at daily times (default 08:00, 13:00, 18:00, pager timezone).
- One urgent message per pager per day, delivered immediately.
- Daily digest per batch.
- Retro LCD UI with beep, light and dark themes.
- File-based storage behind a store interface.
- Free public hosting until 29 Jan 2027.

## Out of scope

- Accounts, logins, passwords, email, phone numbers.
- Live chat, push notifications, replies, read receipts.
- Databases, API keys, paid services, AI services at runtime.
- Native mobile apps.
- Moderation tooling beyond rate limits and length limits.

## Tone

Plain, short, a little nostalgic. Text on the LCD is uppercase pixel font. No jokes in error messages that hide the cause.
