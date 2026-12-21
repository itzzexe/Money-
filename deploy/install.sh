#!/usr/bin/env bash
# Installs or updates Agentville on an Ubuntu/Debian server, as a systemd service.
#
#   curl -fsSL https://raw.githubusercontent.com/itzzexe/Money-/claude/dreamy-davinci-80odu5/deploy/install.sh | sudo bash
#   # with your own domain (HTTPS through Caddy):
#   curl -fsSL ...install.sh | sudo DOMAIN=town.example.com bash
#
# Safe to run again: it pulls the latest code and restarts, and keeps the town and settings.

set -euo pipefail

REPO="${REPO:-https://github.com/itzzexe/Money-.git}"
BRANCH="${BRANCH:-claude/dreamy-davinci-80odu5}"
DOMAIN="${DOMAIN:-}"
APP_DIR=/opt/agentville
DATA_DIR=/var/lib/agentville
ENV_FILE=/etc/agentville.env
SVC_USER=agentville
PORT="${PORT:-3000}"

say() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }
[ "$(id -u)" -eq 0 ] || { echo "Run as root (sudo)." >&2; exit 1; }
export DEBIAN_FRONTEND=noninteractive

say "Packages"
apt-get update -qq
apt-get install -y -qq curl git ca-certificates openssl sudo iproute2 >/dev/null

need_node=1
if command -v node >/dev/null; then
  v=$(node -p 'process.versions.node.split(".").map(Number).reduce((a,b,i)=>i<2?a*1000+b:a,0)')
  [ "$v" -ge 22018 ] && need_node=0   # 22.18 or newer
fi
if [ "$need_node" -eq 1 ]; then
  say "Node.js 22"
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null
  apt-get install -y -qq nodejs >/dev/null
fi
node --version

say "Claude Code (for your Claude subscription)"
npm install -g --silent @anthropic-ai/claude-code >/dev/null
claude --version || true

say "User and folders"
id "$SVC_USER" >/dev/null 2>&1 || useradd --system --create-home --home-dir /home/$SVC_USER --shell /bin/bash "$SVC_USER"
mkdir -p "$DATA_DIR"
chown "$SVC_USER:$SVC_USER" "$DATA_DIR"
chmod 700 "$DATA_DIR"

say "Code ($BRANCH)"
as_app() { sudo -u "$SVC_USER" -H "$@"; }
if [ ! -d "$APP_DIR/.git" ]; then
  mkdir -p "$APP_DIR"
  chown "$SVC_USER:$SVC_USER" "$APP_DIR"
  as_app git clone -q --branch "$BRANCH" "$REPO" "$APP_DIR"
else
  chown -R "$SVC_USER:$SVC_USER" "$APP_DIR"
  as_app git -C "$APP_DIR" fetch -q origin "$BRANCH"
  as_app git -C "$APP_DIR" checkout -q -B "$BRANCH" "origin/$BRANCH"
fi
sudo -u "$SVC_USER" bash -c "cd '$APP_DIR' && npm ci --omit=dev --silent"

# Decide how the town is reached.
ports_busy=0
if command -v ss >/dev/null && ss -ltn '( sport = :80 or sport = :443 )' | grep -q LISTEN; then ports_busy=1; fi
if [ -n "$DOMAIN" ]; then
  LISTEN_HOST=127.0.0.1
  PUBLIC="https://$DOMAIN"
else
  LISTEN_HOST=0.0.0.0
  PUBLIC="http://$(curl -fsS4 --max-time 5 https://api.ipify.org 2>/dev/null || hostname -I | awk '{print $1}'):$PORT"
fi

say "Settings ($ENV_FILE)"
if [ ! -f "$ENV_FILE" ]; then
  umask 077
  cat > "$ENV_FILE" <<EOF
# Agentville settings. Edit, then: systemctl restart agentville
AGENTVILLE_PASSWORD=$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-20)
HOST=$LISTEN_HOST
PORT=$PORT
AGENTVILLE_DB=$DATA_DIR/agentville.db
PUBLIC_URL=$PUBLIC

# Selling (see README, "Selling for real"):
# STRIPE_SECRET_KEY=rk_live_...

# Marketing on your own accounts (see README, "Marketing"):
# BLUESKY_HANDLE=yourtown.bsky.social
# BLUESKY_APP_PASSWORD=xxxx-xxxx-xxxx-xxxx
# MASTODON_URL=https://mastodon.social
# MASTODON_TOKEN=...
# TELEGRAM_BOT_TOKEN=...
# TELEGRAM_CHAT_ID=@yourchannel
EOF
  chmod 600 "$ENV_FILE"
else
  echo "Keeping the existing settings."
fi

say "Service"
cat > /etc/systemd/system/agentville.service <<EOF
[Unit]
Description=Agentville, a town of AI residents
After=network-online.target
Wants=network-online.target

[Service]
User=$SVC_USER
Group=$SVC_USER
WorkingDirectory=$APP_DIR
EnvironmentFile=$ENV_FILE
Environment=HOME=/home/$SVC_USER
Environment=NODE_ENV=production
ExecStart=$(command -v node) --experimental-strip-types --disable-warning=ExperimentalWarning src/server.ts
Restart=always
RestartSec=5
NoNewPrivileges=true
ProtectSystem=full
PrivateTmp=true

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable -q agentville
systemctl restart agentville

if [ -n "$DOMAIN" ]; then
  if [ "$ports_busy" -eq 1 ] && ! systemctl is-active -q caddy; then
    say "Ports 80/443 are already used by another web server"
    echo "Point it at Agentville instead of installing Caddy. For nginx, add a server block:"
    echo "  server { server_name $DOMAIN; location / { proxy_pass http://127.0.0.1:$PORT; proxy_set_header Host \$host; proxy_set_header X-Forwarded-For \$remote_addr; } }"
    echo "then: certbot --nginx -d $DOMAIN"
  else
    say "HTTPS for $DOMAIN (Caddy)"
    if ! command -v caddy >/dev/null; then
      apt-get install -y -qq debian-keyring debian-archive-keyring apt-transport-https gnupg >/dev/null
      curl -fsSL 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --batch --yes --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
      curl -fsSL 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
      apt-get update -qq && apt-get install -y -qq caddy >/dev/null
    fi
    if ! grep -q "^$DOMAIN " /etc/caddy/Caddyfile 2>/dev/null; then
      grep -q 'localhost:80\|^:80' /etc/caddy/Caddyfile 2>/dev/null && : > /etc/caddy/Caddyfile
      printf '%s {\n  encode gzip\n  reverse_proxy 127.0.0.1:%s\n}\n' "$DOMAIN" "$PORT" >> /etc/caddy/Caddyfile
    fi
    systemctl reload caddy || systemctl restart caddy
  fi
fi

if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then
  if [ -n "$DOMAIN" ]; then ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; else ufw allow "$PORT"/tcp >/dev/null; fi
fi

sleep 3
say "Done"
systemctl is-active -q agentville && echo "Agentville is running." || { echo "It did not start. Logs:"; journalctl -u agentville -n 30 --no-pager; exit 1; }
cat <<EOF

  Open:      $(grep '^PUBLIC_URL=' "$ENV_FILE" | cut -d= -f2-)
  Login:     any user name, password: $(grep '^AGENTVILLE_PASSWORD=' "$ENV_FILE" | cut -d= -f2-)
  Settings:  $ENV_FILE   (then: systemctl restart agentville)
  Logs:      journalctl -u agentville -f
  Update:    run this script again

  To use your Claude subscription, log in once as the service user:
      sudo -u $SVC_USER -i claude
  (type /login, follow the link, then /exit), and then:
      systemctl restart agentville
  Until then its calls to Claude fail (the error shows in Settings).
  To try the town meanwhile, choose "Offline" under Settings → Mind engine.
EOF
