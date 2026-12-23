#!/bin/sh
# Fetches the cat's voice from Freesound and cuts it to size. Everything here is CC0, and credited anyway in src/lib/credits.ts.
#   sh sounds.sh ../public/sound     (needs curl and ffmpeg)
set -e
out=$1
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$out"

sum() { awk "BEGIN { print $1 }"; }

# name, preview, from, to, volume in dB
cut() {
  curl -sf -A "Mozilla/5.0" -o "$tmp/$1.src.mp3" "https://cdn.freesound.org/previews/$2-hq.mp3"
  long=$(sum "$4 - $3")
  # Rumble out, quiet ends, and the loudest part at the same height for each.
  ffmpeg -y -loglevel error -ss "$3" -t "$long" -i "$tmp/$1.src.mp3" -af "aformat=channel_layouts=mono,highpass=f=$6,afade=t=in:d=0.015,afade=t=out:st=$(sum "$long - 0.09"):d=0.09" "$tmp/$1.wav"
  peak=$(ffmpeg -i "$tmp/$1.wav" -af volumedetect -f null - 2>&1 | sed -n 's/.*max_volume: \(.*\) dB/\1/p')
  ffmpeg -y -loglevel error -i "$tmp/$1.wav" -af "volume=$(sum "$5 - ($peak)")dB" -ar 44100 -b:a 80k -map_metadata -1 "$out/$1.mp3"
}

cut meow-1 412/412017_3652520 0.26 1.04 -2 120
cut meow-2 479/479272_1844073 0.03 0.91 -4 120
cut meow-3 670/670693_14646244 0.46 1.45 -2 120
cut meow-4 763/763906_13111422 1.06 1.58 -2 120
cut hiss 146/146963_2580450 0.26 1.24 -4 200
cut snore 752/752418_5287430 1.40 2.14 -3 40
# From one breath to another like it, so that it goes round.
cut purr 656/656500_6497685 1.50 6.50 -5 30
