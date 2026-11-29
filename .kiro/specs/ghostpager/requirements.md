# GhostPager Requirements

GhostPager is a retro LCD pager on the web. Messages do not arrive live. They queue and arrive in daily batches. Kiroween 2026 entry, Resurrection category.

Notation: EARS style. "Pager" means one GhostPager instance identified by its public link. "Batch time" means one of the pager's scheduled daily delivery times in the pager's local timezone. "Sender" is anyone holding the pager link.

Spec artifacts for this feature:

- Design: `.kiro/specs/ghostpager/design.md`
- Tasks: `.kiro/specs/ghostpager/tasks.md`
- Custom digest agent: `.kiro/agents/digest-triage.json` (implementation sessions MUST use it for the digest feature)

## R1: Create a pager, no accounts

**User story:** As anyone, I want to create a pager and get a public link, so that friends can message me without anyone signing up.

Acceptance criteria:

1. WHEN a visitor submits the create form, THE system SHALL create a pager and return a public link containing an unguessable pager ID.
2. THE system SHALL NOT require an account, login, password, email, or any personal data to create or use a pager.
3. THE pager link SHALL be the pager's only identity; anyone holding the link has the same access.
4. WHEN a pager is created without options, THE system SHALL use batch times 08:00, 13:00, 18:00 and the timezone supplied by the browser.
5. WHEN a pager is created with a timezone or batch times, THE system SHALL validate them (IANA timezone, 1 to 6 unique HH:MM times) and WHEN invalid THE system SHALL reject the request with HTTP 400 and a field-level error.
6. THE pager ID SHALL contain at least 80 bits of randomness from a cryptographic source.

## R2: Send a message

**User story:** As a friend with the link, I want to send a short message to the pager.

Acceptance criteria:

1. WHEN a sender posts a message of 1 to 500 characters to an existing pager, THE system SHALL accept it and respond with HTTP 202 and the batch it is queued for.
2. IF the pager does not exist, THEN THE system SHALL respond with HTTP 404 and SHALL NOT store anything.
3. IF the message is empty or whitespace only, THEN THE system SHALL reject it with HTTP 400.
4. IF the message is longer than 500 characters, THEN THE system SHALL reject it with HTTP 400.
5. THE system SHALL treat message text as plain text and SHALL escape it on render.
6. THE system SHALL NOT require the sender to identify themselves.

## R3: Batch-only delivery

**User story:** As a pager owner, I want messages to arrive only at set times, so that I am not interrupted all day.

Acceptance criteria:

1. WHEN a message is sent, THE system SHALL queue it and SHALL NOT show its text on the pager.
2. THE system SHALL deliver queued messages only at the pager's batch times (default 08:00, 13:00, 18:00 in the pager's timezone).
3. THE system SHALL NOT deliver any message before its batch time, except an accepted urgent message (R4).
4. THE system SHALL compute batch times in the pager's local timezone, including daylight saving changes.
5. WHILE messages are queued, THE pager SHALL show only the queued count and the next batch time, never the text.
6. WHEN a batch time passes, THE system SHALL deliver all messages queued for that batch, even if the server was briefly down at the batch moment and later catches up.

## R4: Urgent rule

**User story:** As a sender, I get one urgent message per day per pager for real emergencies.

Acceptance criteria:

1. WHEN a sender marks a message urgent AND urgent has not been used for that pager on the current pager-local day, THE system SHALL deliver it immediately and SHALL set urgent-used for that pager for that day.
2. WHEN a sender marks a message urgent AND urgent has already been used for that pager on the current pager-local day, THE system SHALL queue it like a normal message and SHALL tell the sender it was queued.
3. THE urgent-used flag SHALL reset at the start of the next pager-local day.
4. WHEN two urgent messages arrive at the same time, THE system SHALL deliver exactly one immediately.
5. THE system SHALL show the urgent state (available or used today) to senders.

## R5: Delivery guarantees

**User story:** As a user, I want every message to arrive once and in order.

Acceptance criteria:

1. THE system SHALL deliver every accepted message exactly once.
2. THE system SHALL deliver messages in send order within a batch.
3. THE system SHALL deliver a queued message at the first batch time strictly after the time it was sent.
4. WHEN the batch trigger runs more than once for the same batch, THE system SHALL NOT redeliver or duplicate any message.
5. WHEN the server restarts, THE system SHALL keep queued and delivered messages in the store (subject to R8) and SHALL continue without duplicates.

## R6: Daily digest

**User story:** As a pager owner, I want a digest of each batch.

Acceptance criteria:

1. WHEN a batch is delivered, THE system SHALL create a digest listing its messages in order, with send time, delivery time, and the message count.
2. THE digest SHALL show per-day totals and the number of urgent messages.
3. THE digest SHALL be composed from delivered messages only and SHALL NOT contain any message that was not sent.
4. WHEN a batch time passes with no queued messages, THE system SHALL NOT write a digest for it and SHALL NOT invent content. (Changed in session 3: an empty digest saying "0 messages" was noise.)
5. THE digest feature SHALL be built using the custom agent `.kiro/agents/digest-triage.json`.

## R7: Retro LCD pager UI

**User story:** As a user, I want the app to feel like a real pager.

Acceptance criteria:

1. THE frontend SHALL render a pager body with a small LCD screen, chunky buttons, and a GhostPager wordmark.
2. WHEN a batch time is reached while the page is open, THE frontend SHALL play a beep and show the new messages on the LCD.
3. THE frontend SHALL provide light and dark themes, default to the OS preference, and let the user switch.
4. THE frontend SHALL be a single-page app usable with keyboard and screen readers (labels, focus order, contrast).
5. THE frontend SHALL show times in the pager's timezone ("pager time").
6. THE beep SHALL start only after a user gesture, to satisfy browser autoplay rules, and SHALL be mutable.

## R8: Persistence

**User story:** As the maintainer, I want simple storage with no database.

Acceptance criteria:

1. THE system SHALL persist data through a store interface with a file store as the current implementation.
2. THE file store SHALL write atomically (write temp file, then rename).
3. THE store interface SHALL allow a different implementation without changes to the batching logic.
4. THE README SHALL state plainly that the free-tier store resets on a host restart, and that data may be lost then.

## R9: Stack

Acceptance criteria:

1. THE project SHALL use TypeScript, Vite, and Vitest.
2. THE backend SHALL be a Node HTTP server built on the Node standard library, with no framework required.
3. THE frontend SHALL be a single-page app.
4. THE project SHALL NOT use a database, API keys, or paid services.
5. THE batching logic SHALL be covered by property-based tests (fast-check).

## R10: Free hosting until judging ends

Acceptance criteria:

1. THE app SHALL stay publicly available free of charge until the judging period ends on 29 Jan 2027.
2. THE repo SHALL contain a deploy config `render.yaml` targeting a free web service.
3. THE deploy SHALL NOT need any secret or paid add-on.
4. THE README SHALL link the live URL once deployed.
