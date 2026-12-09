# Product

What VUOO Multiplay is, who uses it and what it must guarantee. How it is built is in
[architecture.md](architecture.md).

## 1. Product vision

A web platform for running interactive multiplayer games at events, brand activations, trade fairs and corporate
environments.

Players join from their own phones through a QR Code or a shared link, with no app to install and no account, while
the game is shown on a shared big screen.

The platform is independent of the games. Each game is a plug-in experience built on the Experience SDK; adding a
game never changes the core components for rooms, participants and realtime communication.

## 2. Scope

The platform provides the multiplayer infrastructure — sign-in, game menu, rooms, joining, big screen, phones,
realtime core and the Experience SDK — and the games that run on it. New games are added by developers under
`experiences/` ([experience-sdk.md](experience-sdk.md) §19).

## 3. Actors

- **Creator (host):** a signed-in user who creates a room for a game and controls it from the room settings.
- **Player (participant):** anyone who joins a room from a phone with a nickname. No account is needed.
- **Big screen (Display):** a monitor or TV showing the room and the game, either the creator's own computer or a
  separate screen paired with a one-time code.
- **Operator:** a signed-in user with the operator flag; it does not grant access to other users' rooms.

## 4. Functional scope

### 4.1. Sign-in

- Sign-in with a local account (e-mail and password) or through `api.ciatec.org`.
- Signing in opens the game menu; joining a room through a link or QR Code never needs an account.

### 4.2. Game menu and game page

- The menu lists the listed games with localized title, description, icon and player count.
- Each game page lists its public rooms; the user joins one as a player or creates a room.

### 4.3. Rooms

- A room is created for one game, public or private, with a unique public code, a join link and a QR Code.
- An open room always runs its game; gathering players is the game's own phase.
- The creator sees the screen the game declares (big screen or phone) and controls the room from its settings: join
  link and QR Code, Display pairing, visibility, the game's host actions, restart and close. On the big screen, Game
  controls also offer the game's host actions, so the host starts a round without leaving it. An action may offer a
  list of the room's options, such as its levels, and runs the one the host picks.
- Closing a room ends it: its code no longer leads anywhere and it frees its place in the creator's limit.
- Participants, events and state are isolated between rooms.

### 4.4. Joining and participants

- Entry through QR Code, link or the public room list, without installing an app.
- A nickname is asked, without registration; duplicates get an automatic suffix.
- Temporary disconnections are tolerated and the player resumes with the same identity.
- A participant's data is deleted as soon as they leave.

### 4.5. Big screen

- Layout suitable for monitors and TVs.
- Shows the room, the join QR Code, the participants and the game's view, updated in real time.

### 4.6. Phone

- Responsive web interface for the game's controller.
- Sends the player's actions as commands and shows the relevant state.
- Indicates waiting, connected, running and closed situations.

### 4.7. Multiplayer core

- Manages rooms, sessions and participants.
- Distributes realtime events among the clients of the same room.
- Keeps the server as the authority over the shared state and validates every command.
- Handles disconnection, reconnection and session closure.
- Prevents communication or state changes between different rooms.

### 4.8. Games

- Each game declares in its manifest how it is played: whether it needs a big screen, which screen its creator sees,
  its host actions, its configuration and the locales it supports.
- Games run on the Experience Runtime and speak only through the SDK.

## 5. Non-functional requirements

- Responsive web application for modern browsers.
- Realtime communication.
- Logical isolation between rooms.
- Reconnection after temporary network interruptions.
- Security of sessions and room operations.
- Minimal collection of personal data, compatible with LGPD.
- Every user-facing text localized in `pt-BR` and `en-GB` ([localization.md](localization.md)).
- Capacity of 100 participants per room, proven by tests ([testing.md](testing.md)).
- Minimal observability to diagnose connection and synchronization failures.

## 6. Out of scope

- Game editor or authoring tool.
- Native mobile application.
- Full event management.
- SaaS management of organizations, plans and subscriptions.
- Billing and payments.
- Awards, campaigns and CRM.

MCP is never used as a substitute for the realtime protocol.
