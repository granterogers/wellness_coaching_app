# Addresses

Every part of the coach's area has its own address, so a message can say "open this, do that" and
the page opens at that part, its heading focused (DECISIONS 2026-12-28). Production is
`https://app.grantrogerswellness.com`; staging previews use the same paths.

## Coach (desktop)

| Address                              | Opens at                                                |
| ------------------------------------ | ------------------------------------------------------- |
| `/coach`                             | Clients: the roster, needing attention first            |
| `/coach/members`                     | App members (clients who keep the app without coaching) |
| `/coach/past`                        | Past clients                                            |
| `/coach/invite`                      | Invite a client                                         |
| `/coach/clients/<client>`            | A client's page, from the top                           |
| `/coach/clients/<client>/practice`   | Their last 12 weeks of practice                         |
| `/coach/clients/<client>/feelings`   | Their feelings over time                                |
| `/coach/clients/<client>/completion` | Completion of each practice                             |
| `/coach/clients/<client>/points`     | Points and streak                                       |
| `/coach/clients/<client>/sent`       | What they sent: voice and video notes, reflections      |
| `/coach/clients/<client>/health`     | Their health answers                                    |
| `/coach/clients/<client>/sessions`   | Sessions with them                                      |
| `/coach/clients/<client>/messages`   | Your messages with them, and a reply                    |
| `/coach/clients/<client>/notes`      | Your private notes on them                              |
| `/coach/clients/<client>/checkin`    | Weekly questions and their answers                      |
| `/coach/clients/<client>/manage`     | Pause, resume, end, app membership                      |
| `/coach/clients/<client>/brief`      | The one-page brief before a session                     |
| `/coach/clients/<client>/programme`  | Their programme editor                                  |
| `/coach/library`                     | Your practice library                                   |
| `/coach/library/new`                 | A new practice                                          |
| `/coach/library/starter`             | Starter techniques to add                               |
| `/coach/library/supplements`         | Your supplements                                        |
| `/coach/library/<practice>`          | One practice in the editor                              |
| `/coach/bookings`                    | Calendly bookings                                       |
| `/coach/notifications`               | Email updates: where they go, which are on, a test      |
| `/coach/usage`                       | Usage against the free plans                            |

`<client>` and `<practice>` are ids: open the client or practice once from `/coach` or
`/coach/library` and the address bar shows it. A part the coach can't see (no health-data consent,
nothing yet) opens the page from the top. An unknown part is the "wandered off" page.

## Client (one app, a tab each)

| Address              | Opens at                                   |
| -------------------- | ------------------------------------------ |
| `/today`             | Today: the orbit and today's practices     |
| `/week`              | The week                                   |
| `/sessions`          | Sessions with the coach, and Book          |
| `/sessions/messages` | Messages with the coach (under Sessions)   |
| `/me`                | Me: settings, privacy, download and delete |
