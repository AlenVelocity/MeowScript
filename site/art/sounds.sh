#!/bin/sh
# Fetches the recordings from Freesound and cuts them to size. Everything here is CC0, and credited anyway in src/lib/credits.ts.
#   sh sounds.sh ../public/sound     (needs curl and ffmpeg)
set -e
out=$1
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$out"

sum() { awk "BEGIN { print $1 }"; }

# Even on the long field recordings we only need the first few seconds.
fetch() {
  dest="$tmp/$1.src.mp3"
  url="https://cdn.freesound.org/previews/$2-hq.mp3"
  shift 2
  curl -fsSL --retry 2 -A "Mozilla/5.0" "$@" -o "$dest" "$url"
}

# name, preview, from, to, volume in dB, high pass in Hz
cut() {
  fetch "$1" "$2"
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

# The box bounces once. One sharp pull on the fabric and a softer flap as it drifts away.
cut box 95/95561_367313 1.78 2.86 -3 65
cut canopy 701/701647_9616576 9.52 10.82 -3 95
cut flutter 701/701647_9616576 0.10 1.34 -5 95
cut power 693/693860_9395330 0.17 1.18 -4 80
cut dial 556/556633_10713160 0.06 0.48 -4 110

# Crossfade the tail into the first second. Repeat a second past the join so the
# player's loop points (0.5 and 14.5) are well inside the MP3 padding.
ambience() {
  fetch "$1" "$2" --range 0-700000
  ffmpeg -y -loglevel error -i "$tmp/$1.src.mp3" -filter_complex "
    aformat=channel_layouts=mono,aresample=24000,highpass=f=70,atrim=start=2:end=17,asetpts=PTS-STARTPTS,asplit[a][b];
    [a]atrim=start=1,asetpts=PTS-STARTPTS[tail];
    [b]atrim=end=1[head];
    [tail][head]acrossfade=d=1:c1=qsin:c2=qsin,aloop=loop=1:size=336000,atrim=end=15
  " -b:a 64k -map_metadata -1 "$out/$1.mp3"
}
ambience wind 773/773670_5287430
ambience city 572/572530_97550
