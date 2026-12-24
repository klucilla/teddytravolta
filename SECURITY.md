# Security Policy

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub's
**[private vulnerability reporting](https://github.com/klucilla/teddytravolta/security/advisories/new)**
("Report a vulnerability" button on the repository's Security tab).

Do not open public issues for security problems.

## Scope notes

- This project is designed to run **locally** on the streamer's machine.
  The overlay server binds to `127.0.0.1` by default and should not be exposed
  to the internet.
- Never expose the OBS WebSocket (port 4455) beyond your local machine.
- Keep your `.env` file private — it contains your OBS WebSocket password.
- The optional **operator panel** (`PAINEL_ENABLED`) always listens on `127.0.0.1` only and
  requires a password (a new random one per run unless `PAINEL_TOKEN` is set). The console
  prints its address with the password once: don't show that window on stream.
- Local data (viewer memory, clip highlights, rehearsal reports) lives in
  `%LOCALAPPDATA%\TeddyTravolta` (or `TEDDY_DADOS_DIR`), outside the project folder. The
  viewer memory's secret key (`memoria.chave`) is what makes the stored ids pseudonymous:
  keep it private, and don't copy it to cloud backups.
