#!/bin/zsh
set -eu
cd "${0:A:h}"
mkdir -p .tmp
export TMPDIR="$PWD/.tmp"
out="$PWD/.tmp/空间管家.app"
mkdir -p "$out/Contents/MacOS" "$out/Contents/Resources"
clang -arch arm64 -arch x86_64 -mmacosx-version-min=13.0 -fobjc-arc -fno-modules -framework Cocoa -framework WebKit -framework QuickLookUI -framework ImageIO main.m FileActions.m DesktopCard.m -o "$out/Contents/MacOS/DiskCare"
cp Info.plist "$out/Contents/"
cp README.md ../AGENTS.md HANDBOOK.md agent.py agent.js library.js investigate.js investigate.py coach.js reports.js reports.css index.html app.js app.css engine.py reports.py monitor.py "$out/Contents/Resources/"
python3 -I -B icon.py "$out/Contents/Resources/DiskCare.icns"
codesign --force --sign - "$out"
codesign --verify --strict "$out"
