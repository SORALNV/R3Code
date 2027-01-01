#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
umask 077
dir="$HOME/.r3code-studio"
label=local.r3code.studio
plist="$HOME/Library/LaunchAgents/$label.plist"
scope="gui/$(id -u)"
mkdir -p "$dir" "$HOME/Library/LaunchAgents"
chmod 700 "$dir"
target="http://127.0.0.1:18994"
port=8454
if [[ ${1:-} == uninstall ]]; then
  if tailscale serve status --json | python3 -c 'import sys,json
config=json.load(sys.stdin)
sys.exit(not any(host.endswith(":"+sys.argv[1]) and web.get("Handlers",{}).get("/",{}).get("Proxy")==sys.argv[2] for host,web in config.get("Web",{}).items()))' "$port" "$target"; then
    tailscale serve --https=$port off
  fi
  launchctl bootout "$scope/$label" 2>/dev/null || true
  rm -f "$plist"
  echo "Stopped. Private counts retained in $dir"
  exit
fi
test -r "$HOME/.t3/userdata/statev2.sqlite"
python3 - "$dir" "$plist" "$label" "$target" "$port" <<'PY'
import json,subprocess,sys,pathlib,plistlib
if sys.version_info < (3,11): sys.exit("Python 3.11+ required")
root,plist,label,target,port=sys.argv[1:]
root=pathlib.Path(root)
def ts(*args):
    return json.loads(subprocess.check_output(["tailscale",*args,"--json"]))
s=ts("status")
login=s["User"][str(s["Self"]["UserID"])]["LoginName"]
host=s["Self"]["DNSName"].rstrip(".")+":"+port
config=ts("serve","status")
if port in config.get("TCP",{}) and config.get("Web",{}).get(host,{}).get("Handlers",{}).get("/",{}).get("Proxy")!=target:
    sys.exit("Port in use. No changes made.")
if config.get("AllowFunnel",{}).get(host):
    sys.exit("Funnel must be off")
if not login or not s["Self"]["Online"]: sys.exit("Sign in to Tailscale first")
(root/"login").write_text(login)
(root/"url").write_text("https://"+host+"/\n")
path=str(root/"service.log")
pathlib.Path(plist).write_bytes(plistlib.dumps(dict(Label=label,ProgramArguments=[sys.executable,"-B",str(root/"studio.py")],RunAtLoad=True,KeepAlive=True,StandardErrorPath=path,StandardOutPath=path)))
PY
python3 -B access.py init "$(command -v tailscale)"
cp access.py studio.py speed.py context_breakdown.py usage_summary.py insights.py vibe_quota.py nexus_quota.py app.js style.css index.html "$dir/"
if launchctl bootout "$scope/$label" 2>/dev/null; then sleep 2; fi
launchctl bootstrap "$scope" "$plist" || { sleep 2; launchctl bootstrap "$scope" "$plist"; }
for _ in {1..20}; do
  if [[ $(curl -s -o /dev/null -w '%{http_code}' "$target/" || true) == 403 ]]; then break; fi
  sleep .25
done
launchctl print "$scope/$label" | grep 'state = running' >/dev/null
[[ $(curl -s -o /dev/null -w '%{http_code}' "$target/") == 403 ]]
tailscale serve --yes --bg --https=$port "$target"
cat "$dir/url"
