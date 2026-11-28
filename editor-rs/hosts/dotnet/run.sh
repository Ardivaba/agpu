#!/bin/sh
# Starts the .NET extension host (hosts.json runs this). Finds dotnet, builds the host on first use or after its
# sources changed (build output goes to stderr, which the editor shows), then becomes the host process.
# The usual path (host built, nothing changed) starts no other process: every millisecond here is start-up time.
case $0 in /*) here=${0%/*} ;; *) here=$PWD/${0%/*} ;; esac

dotnet=${AGPU_DOTNET:-}
if [ -z "$dotnet" ] && [ -n "${DOTNET_ROOT:-}" ] && [ -x "$DOTNET_ROOT/dotnet" ]; then dotnet=$DOTNET_ROOT/dotnet; fi
if [ -z "$dotnet" ] && command -v dotnet >/dev/null 2>&1; then dotnet=dotnet; fi
if [ -z "$dotnet" ] && [ -x "$HOME/.dotnet/dotnet" ]; then dotnet=$HOME/.dotnet/dotnet; fi
if [ -z "$dotnet" ] || ! command -v "$dotnet" >/dev/null 2>&1; then
  echo "[dotnet host] the .NET SDK was not found: install .NET 10 (https://dot.net/download), or set AGPU_DOTNET to the dotnet executable. Looked at AGPU_DOTNET, DOTNET_ROOT, PATH and ~/.dotnet." >&2
  exit 127
fi

if [ "$1" = "--version" ]; then echo "dotnet $("$dotnet" --version)"; exit 0; fi

host=$here/bin/Agpu.Host.dll
sdk=$here/../../sdk/dotnet
stale=
if [ ! -f "$host" ]; then stale=1; else
  for source in "$here"/Agpu.Host/*.cs "$here"/Agpu.Host/*.csproj "$sdk"/*.cs "$sdk"/*.csproj; do
    if [ "$source" -nt "$host" ]; then stale=1; break; fi
  done
fi
if [ -n "$stale" ]; then
  echo "[dotnet host] building the host" >&2
  if ! ${AGPU_BUILD_LOCK:+lockf -k "$AGPU_BUILD_LOCK"} "$dotnet" build "$here/Agpu.Host/Agpu.Host.csproj" -nologo -v:q -clp:NoSummary -nodeReuse:false -p:UseSharedCompilation=false >&2; then
    echo "[dotnet host] the host failed to build" >&2
    exit 1
  fi
  touch "$host"
fi

DOTNET_NOLOGO=1 DOTNET_CLI_TELEMETRY_OPTOUT=1 exec "$dotnet" "$host"
