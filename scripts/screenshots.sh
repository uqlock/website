#!/bin/sh
# Crops the browser's own screenshots (2880x1800, taken at device scale 2) into the
# images the pages show, in public/img: each as AVIF and WebP, at its full width (2x,
# for high-density screens) and at half width (for phones and 1x screens). SHOTS names
# the folder of PNGs; a newer take of a scene in SHOTS/v2 is used in its place. Needs
# ImageMagick 7 with AVIF support. Nothing is enlarged and nothing is drawn on.
set -eu
: "${SHOTS:?set SHOTS to the folder of screenshots}"
out="$(dirname "$0")/../public/img"
mkdir -p "$out"
crop() { # name, source screenshot, geometry, width
  src="$SHOTS/$2.png"
  if [ -f "$SHOTS/v2/$2.png" ]; then src="$SHOTS/v2/$2.png"; fi
  for w in "$4" "$(($4 / 2))"; do
    suffix=""; if [ "$w" -ne "$4" ]; then suffix="-sm"; fi
    magick "$src" -crop "$3" +repage -resize "${w}x>" -strip -quality 80 "$out/$1$suffix.webp"
    magick "$src" -crop "$3" +repage -resize "${w}x>" -strip -quality 60 "$out/$1$suffix.avif"
  done
}
crop hero          hero-dark                       2880x1800+0+0       2400
crop tabs-awake    story-tabs2-awake-dark          1000x1800+0+0       1000
crop tabs-asleep   story-tabs2-asleep-dark         1000x1800+0+0       1000
# One tab, "Four days in Lisbon", cut from three takes at the same place in the sidebar:
# selected in the hero, then in the background awake, then asleep.
crop tab-hero      hero-dark                       528x72+12+424       528
crop tab-awake     story-tabs2-awake-dark          528x72+12+424       528
crop tab-asleep    story-tabs2-asleep-dark         528x72+12+424       528
crop pw-save       passwords-save-dark             1100x1000+0+0       1100
crop install-card  plugin-install-calculator-dark  1160x1282+860+308   1160
crop calculator    omnibox-calculator-dark         1400x860+0+0        1400
crop themes        settings-themes-dark            2880x1800+0+0       2400
