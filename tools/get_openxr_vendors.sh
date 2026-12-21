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
# Godot 4.8 crashes on exit when it discovers this plugin during its first
# import. Listing the plugin beforehand avoids that.
mkdir -p "$here/quest/.godot"
echo "res://addons/godotopenxrvendors/plugin.gdextension" > "$here/quest/.godot/extension_list.cfg"
