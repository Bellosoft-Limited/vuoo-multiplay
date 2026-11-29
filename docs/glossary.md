# Glossary

| Term | Meaning |
|---|---|
| **Room** | A place where one game is played. Created by a signed-in user for one experience, public (listed on the game page) or private (reachable only by link or QR Code). An open room always runs its game; closing it ends it. |
| **Public code** | The short code that identifies a room in the join link and QR Code (`/?code=`). It is not a credential: knowing it lets you ask to join, never to control the room. |
| **Experience / game** | A plug-in game under `experiences/<game>`, built on the Experience SDK. The core knows nothing about its rules. |
| **Manifest** | The experience's declaration: key, version, catalog entry (title, icon, players), supported locales, presentation (big screen, creator's screen), commands, events, host actions and configuration schema. |
| **Creator** | The signed-in user who created the room. Sees the screen the game declares (`presentation.creator`) and controls the room from its settings. |
| **Host** | The role a connection has when it may run host actions — game controls such as starting a round, declared by the game as commands with the `host` role. The creator connects as host. |
| **Player / participant** | Anyone who joins a room with a nickname, from a phone, without an account. Their data is deleted as soon as they leave. |
| **Display (big screen)** | The shared screen that shows the room and the game's `display` view: the creator's own computer, or a separate screen (`apps/display`) paired with a one-time code. |
| **Controller (phone)** | The game's `controller` view on a player's phone, inside the web app's player screen. |
| **Runtime** | The Experience Runtime: runs one experience instance per room session, validates commands and events, contains failures and timeouts. |
| **LiveRoom** | The in-memory realtime state of one open room session on the server: connections, presence, sequence and snapshot. |
| **RoomSession** | One run of a room, from opening to closing or restart. Every connection and credential belongs to exactly one RoomSession. |
| **Snapshot** | The full current state sent to a client on connection, reconnection or request, filtered for its audience (Display, phone or host). |
| **Credential** | A high-entropy token, stored only as a hash, that the server resolves into client type, room and session. Participant credentials stay in the tab; the creator's realtime credential is single-use. |
| **Locale** | The language of a room (`pt-BR` or `en-GB`), chosen at creation among the locales the game supports. Every user-facing text goes through `@vuoo/i18n`. |
