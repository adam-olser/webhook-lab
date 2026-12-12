#!/usr/bin/env bash
# What is the server short of? Run on the VM while it is slow, from /opt/webhook-lab:
#   ./diagnose.sh
# Prints memory, swap, load, disk, what each container uses, restarts and out-of-memory kills.
# It prints no environment variables and no logs, so the output is safe to paste.
set -uo pipefail
cd "${DEPLOY_DIR:-/opt/webhook-lab}" || exit 1
section() { printf '\n== %s\n' "$1"; }

section 'time, load, uptime'
date -u +%FT%TZ
uptime
section 'memory and swap (MB)'
free -m
swapon --show 2>/dev/null || echo 'no swap'
section 'disk'
df -h / /var/lib/docker 2>/dev/null
section 'containers: memory and cpu'
docker stats --no-stream --format 'table {{.Name}}\t{{.MemUsage}}\t{{.MemPerc}}\t{{.CPUPerc}}' 2>&1
section 'containers: restarts and out-of-memory kills'
for id in $(docker ps -aq); do
  docker inspect -f '{{.Name}} restarts={{.RestartCount}} oom_killed={{.State.OOMKilled}} status={{.State.Status}} started={{.State.StartedAt}}' "$id"
done
section 'kernel: processes killed for memory (needs root to read)'
dmesg 2>/dev/null | grep -i -E 'out of memory|killed process' | tail -5 || true
sudo -n dmesg 2>/dev/null | grep -i -E 'out of memory|killed process' | tail -5 || true
section 'top memory users'
ps -eo pid,rss,comm --sort=-rss | head -8
