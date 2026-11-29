# Security

## Reporting a vulnerability

Do not open a public issue. Report it privately to the repository maintainers through a GitHub private
security advisory (Security → Advisories → Report a vulnerability) with steps to reproduce.

## Rules for contributors

- Never commit secrets, `.env` files, tokens or database dumps. Only the `*.example` files are versioned.
- Tokens and credentials never appear in URLs, logs or error responses, and are stored only as hashes.
- Room access always comes from a server-resolved credential, never from an ID sent by the client.
- Participant data is deleted when the participant leaves (LGPD).
- Changes to authentication, rooms, realtime or game authority go through the
  [isolation and security checklist](docs/review/isolation.md) before review.
