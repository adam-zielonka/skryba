#!/usr/bin/env bash
# Wdrożenie na tym samym komputerze. Uruchom jako root po `pnpm check && pnpm build`.
# Wymaga /etc/skryba/skryba.env (wzór: .env.example).
set -euo pipefail
cd "$(dirname "$0")/.."
test -f apps/server/dist/server.mjs
test -f apps/web/dist/index.html
test -f /etc/skryba/skryba.env

id skryba >/dev/null 2>&1 || useradd --system --home-dir /var/lib/skryba --shell /usr/sbin/nologin skryba
install -d -m 755 /opt/skryba /opt/skryba/runtime /opt/skryba/releases
install -d -m 700 -o skryba -g skryba /var/lib/skryba
install -m 755 "$(node -p process.execPath)" /opt/skryba/runtime/node

release="/opt/skryba/releases/$(date -u +%Y%m%dT%H%M%SZ)-v$(node -p "require('./package.json').version")-$(git rev-parse --short HEAD)"
mkdir -p "$release/apps/server" "$release/apps/web"
cp -a apps/server/dist "$release/apps/server/dist"
cp -a apps/web/dist "$release/apps/web/dist"
chown -R root:root "$release"
chmod -R a+rX "$release"

port="$(sed -n 's/^PORT=//p' /etc/skryba/skryba.env | tail -1)"
install -m 644 deploy/skryba.service /etc/systemd/system/skryba.service
ln -s "$release" /opt/skryba/current.new
mv -Tf /opt/skryba/current.new /opt/skryba/current
systemctl daemon-reload
systemctl enable skryba.service
systemctl restart skryba.service
for attempt in {1..30}; do
  if curl --fail --silent "http://127.0.0.1:${port:-3004}/healthz" >/dev/null; then
    echo "Skryba działa: $release"
    exit 0
  fi
  sleep 1
done
systemctl status skryba.service --no-pager
exit 1
