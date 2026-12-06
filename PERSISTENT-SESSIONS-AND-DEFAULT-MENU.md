# Persistent WhatsApp Sessions + Default Menu

## Keep the WhatsApp session after redeploys

MOONIX already reloads paired credentials automatically at startup. The credentials must live on a persistent volume; a normal container filesystem (including Railway's default ephemeral filesystem) is not enough.

### Railway setup

1. Open the MOONIX service in Railway and add a **Volume**.
2. Set its mount path to `/data`.
3. Add these service variables:
   - `SESSION_ROOT=/data/sessions`
   - `DATA_DIR=/data/data`
4. Redeploy once. The bot will use `/data/sessions/session-1/creds.json` and automatically reconnect with the existing WhatsApp link on later deploys.

Do not delete the volume or the `sessions` directory. Do not pair again unless WhatsApp has actually logged the device out. If the service is deployed without a mounted volume, credentials can disappear when the container is replaced.

For Render, mount a persistent disk and set `SESSION_ROOT` and `DATA_DIR` to directories inside that disk.

## Default menu command

Owner-only commands: `.setdefaultmenu` and `.sdm`. The interactive selector offers:

- **Keep Existing Menu** — leave the current default unchanged.
- **Original Menu (Reset)** — make `.menu` open the original menu.
- **Menu 2**, **Menu 3**, **Menu 4**, **Menu 5** — choose that menu as the default.

After choosing one, `.menu` opens the selected default. The direct commands `.menu2`, `.menu3`, `.menu4`, and `.menu5` remain available. Run `.sdm` again at any time to change or reset the selection. The setting is stored in the session's persistent database.
