# HTTP contract

The network calls Runr makes, derived from the code in `src/`: none.

Runr has no account, no sync and no server. A search of `src/`, `modules/` and `plugins/` finds no `fetch`, no `XMLHttpRequest`, no WebSocket and no base URL. Recording, history, shoes, import, export and the week view all work offline, and the routes you record stay on the phone.

| Service | Base URL | Used for | Code |
|---|---|---|---|
| none | none | none | none |

What does cross an app boundary, all on the same phone:

- **Runs to Repr.** `@goose/flock-link` hands a `runr.run.completed` event to Repr's content provider (`com.repr.app.flocklink`), or, on an explicit tap on "Send to Repr", opens the deep link `repr://runr/report?e=<payload>`. See [flock-events.md](flock-events.md).
- **Plans from Repr.** Repr opens the deep link `runr://start?e=<payload>`. See [flock-events.md](flock-events.md).
- **Files you share.** A GPX export or a backup goes to the app you pick in the system share sheet. Import and restore read a file you pick with the system file picker.

Runr's code makes no network calls; the behaviour of third-party Expo and React Native modules is outside this document.
