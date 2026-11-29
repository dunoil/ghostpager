# Demo notes

The demo video is made separately by the owner. This file is the story to tell and the setup to do before recording.

## Setup

Create the pager with a batch time a minute or two ahead of the current clock time in the pager's time zone, so the wait on camera is short. Example: if it is 14:03, use `14:05` and `18:00`. Run the server with a short `TICK_MS` (for example `2000`) so delivery is prompt. Open the pager in a browser tab with sound allowed.

## Story (about 60 seconds)

1. **Create a pager.** Open the app, enter a name, pick a time zone and the near-term batch times. Create it and copy the pager link.
2. **Send a message.** Open the link in a second tab, type a short message and send. The sender sees which batch it is queued for.
3. **Nothing arrives.** Go back to the pager. The LCD shows the countdown to the next batch and the queued count, but no message text. This is the point: no live stream.
4. **Optional urgent.** Send one urgent message. It is delivered at once. A second urgent message the same day is queued like a normal one.
5. **The beep.** When the batch time passes, the pager beeps and the queued messages appear together on the LCD.
6. **The digest.** Open the digest for the batch, then the daily totals.
7. **Close.** Say that it was built spec first with Kiro, and that the free-tier store resets on host restart.

## Notes

- Browsers block audio until the page has had a user interaction, so click the page once before the batch time.
- Do not claim hooks or MCP were used in the build. See [KIRO_USAGE.md](KIRO_USAGE.md).
