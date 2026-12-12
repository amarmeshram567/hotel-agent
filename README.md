# Hotel agent (Node.js)

A small program that runs the hotel day through the hotel API.
Node.js 18 or newer. No npm packages are needed. No AI service is called; every decision is a rule you can read.

## Files
- `config.js`: deadlines, cleaner count, file names. Edit here, not in the logic.
- `api.js`: API client with rate limiting, retries, and clear errors.
- `rules.js`: pure decision logic (room choice, message topics, escalation, reply wording).
- `agent.js`: the main loop. Reads events, places guests, sends cleaners and repair staff, answers messages, watches deadlines.
- `test/rules.test.js`: offline tests for the rules.

## Run
```
export HOTEL_API_KEY=your_key
npm test        # check the rules first
npm start       # run the day
```
Progress is saved to `state.json` after every pass, so a restart does not repeat actions.
Everything is logged to `hotel.log` and the console. Notices are logged as "needs a human check".

If your network uses a custom certificate authority (for example a proxy), set
`NODE_EXTRA_CA_CERTS` to its certificate file before running.

## Design choices
- Startup: rooms that are already dirty are read from `/rooms` and queued for cleaning. Rooms are not missed just because their checkout came before the program started.
- Room choice: free, clean, not being cleaned, big enough, step-free guests on floor 1. Prefer the exact size, then the lowest floor.
- Money: the agent never promises a refund. Refund and safety messages set `escalate: true`.
- Messages are answered as soon as they arrive, well inside the 30 and 120 minute limits.
- Two cleaners are never sent to a room with a guest in it.
- One repair person, one job at a time.
- Notices are not acted on automatically. They are logged for you to read, because each one needs a judgement call.

## Known limits
- Keyword matching reads messages. Unusual wording can be missed, so check `hotel.log` during the run.
- Some response shapes are not confirmed: the booking status values (`arriving`, `waiting`), the status field at the end of the day, and the wrapper around the rooms and events lists. The code accepts a bare list or a wrapped object. Check `hotel.log` on the first practice day.
- Practise with a practice day before the final run.
