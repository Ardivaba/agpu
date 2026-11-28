#!/bin/sh
# Conformance of the Unreal plugin on the developer's own Unreal pack (no Unreal asset may be committed, so there is
# no fixture in the repository). Skipped, with exit code 0, when the pack is not on this machine.
#
#   lockf -k editor-rs/.build.lock sh libraries/agpu-unreal/tests/conformance.sh [pack.zip]
#
# The source checks run on the whole pack; the texture and material importers on two packages of it, extracted to a
# temporary folder that is removed afterwards. The mesh and animation importers hand their result to
# agpu-importers-common over the bus, which conformance does not start: tests/pipeline.py covers them end to end.
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/../../.." && pwd)
PACK=${1:-$HOME/Downloads/POLYGON_Apocalypse_Unreal_5_3_v1_21_1.zip}
ASSETS=$REPO/editor-rs/target/debug/agpu-assets
if [ ! -f "$PACK" ]; then echo "skipped: no Unreal pack at $PACK"; exit 0; fi
if [ ! -x "$ASSETS" ]; then echo "skipped: $ASSETS is not built (cargo build -p agpu-assets)"; exit 0; fi
FIXTURE=$(mktemp -d "${TMPDIR:-/tmp}/agpu-unreal-conformance.XXXXXX")
trap 'rm -rf "$FIXTURE"' EXIT
C=Content/Synty/PolygonApocalypse
unzip -p "$PACK" "$C/Textures/T_PolygonApocalypse_01_A.uasset" > "$FIXTURE/T_PolygonApocalypse_01_A.texture" &&
unzip -p "$PACK" "$C/Materials/Alt/MI_PolygonApocalypse_01_A.uasset" > "$FIXTURE/MI_PolygonApocalypse_01_A.material" ||
  { echo "the pack does not hold the expected packages: source checks only"; rm -f "$FIXTURE"/*; }
"$ASSETS" conformance "$REPO/libraries/agpu-unreal/Editor/dotnet/unreal" --location "$PACK" --fixture "$FIXTURE"
