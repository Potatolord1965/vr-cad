#!/bin/sh
# Downloads the plugin that lets Godot run on Meta Quest. It is 50 MB of
# binaries, so it is not kept in this repository.
set -eu
version=5.2.1-stable
sha256=feeac18cae3274b007607ddd032bdf4aaf3f1f60cba13619b7d7e02019dee2f8
here=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
curl -fsSL -o "$work/addon.zip" \
	"https://github.com/GodotVR/godot_openxr_vendors/releases/download/$version/godotopenxrvendorsaddon.zip"
echo "$sha256  $work/addon.zip" | sha256sum -c -
unzip -q "$work/addon.zip" -d "$work"
rm -rf "$here/quest/addons/godotopenxrvendors"
cp -R "$work/asset/addons/godotopenxrvendors" "$here/quest/addons/"
