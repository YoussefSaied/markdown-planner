# Markdown Planner

Keep a Markdown file on your laptop and use it on your phone. A line like `13h Coop` above a checklist opens a shopping list. A `## gym` section tracks lifts and visits. Other headings are ordinary notes.

<img src="docs/planner-notes.png" width="30%" alt="Notes"> <img src="docs/planner-shopping.png" width="30%" alt="Shopping checklist"> <img src="docs/planner-gym.png" width="30%" alt="Gym log">

## Try it locally

Use Node.js 24 and npm.

```sh
npm ci
npm run demo
```

Open [127.0.0.1:4175](http://127.0.0.1:4175) and use the temporary password printed in the terminal. The demo reads [example.md](example.md), keeps changes in memory and makes no GitHub requests. Restart to reset it. The screenshots use fictional data.

## Use your own file

The single-user server reads and writes a separate **private** GitHub repository. Put a UTF-8 file named `daily_planner.md` (up to 128 KiB) on its `main` branch. It can start as a copy of the example. History and archives live alongside it. Calendar days use UTC.

Set these environment variables on the server only. Keep secrets outside the checkout.

| Variable | Value |
| --- | --- |
| `PLANNER_REPO` | `OWNER/PRIVATE-REPO` |
| `PLANNER_GITHUB_TOKEN` | Fine-grained token with Contents read and write access to that repository only |
| `PLANNER_SESSION_KEY` | 32 random bytes in lowercase hex, e.g. the output of `openssl rand -hex 32` |
| `PLANNER_PASSWORD_HASH` | Lowercase SHA-256 hex digest of a long, randomly generated login secret, without a trailing newline |
| `PLANNER_ORIGIN` | Exact HTTPS origin for the phone, without a trailing slash. Defaults to the local address above. |

Run `npm run build` and `npm start`. The server checks repository visibility on startup and listens on loopback. For phone access, use a private HTTPS reverse proxy and limit login attempts. Sessions last until the login secret or session key changes. Keep the data repository private, including its Git history.

## Sync the laptop

The optional Linux sync tool uses Python 3, Git and Node.js 24. Start with identical local and remote files. Check that Git can fetch and push to the private repository without a prompt.

```sh
python3 sync/planner-sync.py \
  --file "$HOME/Planner/daily_planner.md" \
  --state "$HOME/.local/state/markdown-planner" \
  --remote git@github.com:OWNER/PRIVATE-REPO.git \
  --date-normalizer "$(command -v node)" "$PWD/sync/normalize-planner.mjs" \
  --gym-file "$HOME/Planner/gym.csv" \
  --visits-file "$HOME/Planner/gym-visits.csv"
```

For automatic sync, copy the three systemd units in [sync](sync) to `~/.config/systemd/user/`, removing the `.example` suffix. Adjust the paths, Node binary and remote. Run `systemctl --user daemon-reload` and `systemctl --user enable --now planner-sync.path planner-sync.timer`.

Overlapping edits pause sync. Review the copies in the state directory’s `conflict/` folder, edit the laptop file, then repeat the command with `--resolve`.

Run `npm run typecheck` and `npm test` to check the code and demo.
