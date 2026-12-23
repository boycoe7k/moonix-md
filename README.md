<div align="center">
  <img src="public/moonix.jpg" alt="MOONIX MD menu logo" width="220" />
  <br />
  <img src="assets/moonix-live-banner.svg" alt="MOONIX MD — WhatsApp Automation" width="100%" />
  <br /><br />
  <a href="https://github.com/boyco7k/moonix-md"><img src="https://img.shields.io/badge/Project-MOONIX%20MD-64fbd2?style=for-the-badge&logo=whatsapp&logoColor=07131c" alt="MOONIX MD" /></a>
  <img src="https://img.shields.io/badge/Runtime-Node.js%2020%2B-43853d?style=for-the-badge&logo=nodedotjs&logoColor=white" alt="Node.js 20+" />
  <img src="https://img.shields.io/badge/Platform-WhatsApp-25D366?style=for-the-badge&logo=whatsapp&logoColor=white" alt="WhatsApp" />
  <br />
  <b>A modular, multi-session WhatsApp assistant.</b>
  <br />
  <sub>Connect · Automate · Create · Manage</sub>
</div>

---

## About

**MOONIX MD** is a feature-rich WhatsApp assistant built with Node.js and the Baileys library. It brings messaging utilities, group tools, media workflows, AI features and interactive menus together in one modular project.

## Features

- **Multi-session support** — connect and manage multiple WhatsApp accounts.
- **Interactive menus** — category menus, quick actions and swipeable menu cards.
- **AI tools** — chat, writing assistance, translation, image generation and voice workflows through Caimex AI.
- **Media tools** — local image editing with Sharp and video/audio processing with FFmpeg.
- **Downloads** — supported media downloads handled with yt-dlp on the host machine.
- **Sports** — live match information, fixtures, league data and sports news through supported providers.
- **Group management** — moderation, member utilities, anti-link and other group settings.
- **Channels and status** — channel utilities and status-related features.
- **Games and fun** — browser-based mini-games and chat entertainment.
- **Web pairing portal** — link devices and monitor session status from a browser.

## Requirements

- Node.js **20 or newer**
- npm
- FFmpeg available on the host for media conversion and editing
- A persistent writable directory for session credentials and application data

> Keep the bot's session directory private. Anyone with access to linked-device credentials may be able to control that WhatsApp account.

## Quick start

```bash
git clone https://github.com/boyco7k/moonix-md.git
cd moonix-md
npm install
```

Create a `.env` file in the project root:

```env
PORT=3000
PREFIX=.
OWNER_NUMBER=YOUR_NUMBER_WITH_COUNTRY_CODE
DASHBOARD_TOKEN=CREATE_A_LONG_RANDOM_SECRET
CAIMEX_API_KEY=YOUR_CAIMEX_API_KEY
SESSION_ROOT=./sessions
DATA_DIR=./data
```

Start the application:

```bash
npm start
```

Open the deployment URL in a browser to access the pairing portal. Enter the WhatsApp number with its country code, request a pairing code, then complete linking from **WhatsApp → Linked devices**.

## Configuration

| Variable | Purpose |
| --- | --- |
| `PORT` | HTTP server port (default: `3000`) |
| `PREFIX` | Command prefix (default: `.`) |
| `OWNER_NUMBER` | Bot owner's number, digits with country code |
| `DASHBOARD_TOKEN` | Secret used to protect dashboard/admin endpoints |
| `CAIMEX_API_KEY` | Enables supported Caimex AI features |
| `CAIMEX_MODEL` | Default AI model (default: `caimex/auto`) |
| `SESSION_ROOT` | Persistent location for WhatsApp session data |
| `DATA_DIR` | Location for bot data and per-chat storage |
| `MAX_FILE_SIZE_MB` | Maximum media download size |
| `DL_CONCURRENCY` | Maximum concurrent download jobs |
| `FFMPEG_PATH` | Optional path to an FFmpeg executable |
| `YTDLP_PATH` | Optional path to a yt-dlp executable |
| `YTDLP_COOKIES` | Optional cookie file for supported sites that require sign-in |
| `YTDLP_PROXY` | Optional proxy for yt-dlp |
| `APIMOVIE_KEY` | Optional key for the Runflix sports provider |
| `IMGBB_API_KEY` | Optional image-hosting integration key |
| `REMOVEBG_KEY` | Optional background-removal integration key |
| `UNSPLASH_KEY` | Optional Unsplash integration key |

Never put API keys, passwords, pairing codes or session files in source control. Add secrets through your hosting provider's environment-variable settings.

## Commands

The default prefix is `.`. Send `.menu` in WhatsApp to view the live command list and interactive category menus. Available commands depend on enabled integrations and the permissions of the connected account.

A few examples:

```text
.menu
.ping
.ai What can you help me with?
.fx football
.slive
.imgstudio
.videostudio
```

Group administration commands require the appropriate WhatsApp group permissions. Owner commands are restricted to the configured bot owner.

## Deployment

MOONIX MD can run on a Node.js host or in a container. For production deployments:

1. Use Node.js 20 or newer.
2. Install FFmpeg on the server (the included Dockerfile installs it).
3. Configure all required environment variables as deployment secrets.
4. Attach persistent storage and point `SESSION_ROOT` and `DATA_DIR` to it.
5. Restrict access to the pairing portal and admin endpoints.
6. Monitor memory, CPU, network usage and WhatsApp connection stability as you add sessions.

The included `Dockerfile` and `render.yaml` provide starting points; adapt storage and secret settings to your hosting provider.

## Project structure

```text
commands/   Command modules grouped by feature
lib/        Shared bot services and integrations
public/     Pairing portal assets and browser games
src/        Supporting runtime modules
web/        Web portal source
index.js    Bot runtime and message handling
server.js   HTTP server and portal routes
```

## Contributing

Issues and pull requests are welcome. Keep changes focused, avoid committing credentials or session data, and test command handling before submitting a pull request.

## License

This project is distributed under the MIT License. See the `LICENSE` file if included in the repository.

<div align="center">
  <sub>MOONIX MD · Built by Boycoe × Prime</sub>
  <br />
  <img src="https://capsule-render.vercel.app/api?type=rect&color=0:64fbd2,100:9a7cff&height=3&section=footer" width="100%" alt="" />
</div>

## About

Moonix MD is a multi-session WhatsApp bot built with Node.js, Express, and Baileys. It combines session management, pairing, media tools, group utilities, games, AI integrations, sports updates, and a private web portal in one extensible project.

The project is designed to keep each WhatsApp session isolated while providing a simple interface for pairing accounts, viewing connection status, managing preferences, and recovering archived sessions. Contributions and improvements are welcome.

## Animations

The Moonix web portal includes lightweight animations to make the interface feel responsive without distracting from the workflow:

- The pairing artwork gently floats while its surrounding rings orbit continuously.
- Decorative sparks pulse at different timings to create a subtle ambient effect.
- Loading states use animated spinners so network activity is visible.
- Buttons and interactive controls lift slightly on hover with smooth color and shadow transitions.
- Selected avatars and form controls use animated-feeling focus and elevation states to make interactions clear.

Animations are implemented with CSS transitions and keyframes, keeping them dependency-free and performant across desktop and mobile browsers.

## Live Animation

![Animated Moonix MD banner](assets/moonix-live-banner.svg)
