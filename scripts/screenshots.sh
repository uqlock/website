#!/bin/sh
# Crops the browser's own screenshots (2880x1800, taken at device scale 2) into the WebP
# files the pages show, in public/img. SHOTS names the folder of PNGs; a newer take of a
# scene in SHOTS/v2 is used in its place. Needs ImageMagick 7.
# Pieces shown at their natural size keep the 2x pixels (sharp on high-density screens);
# none is ever enlarged.
set -eu
: "${SHOTS:?set SHOTS to the folder of screenshots}"
out="$(dirname "$0")/../public/img"
crop() { # name, source screenshot, geometry, width
  src="$SHOTS/$2.png"
  if [ -f "$SHOTS/v2/$2.png" ]; then src="$SHOTS/v2/$2.png"; fi
  magick "$src" -crop "$3" +repage -resize "$4x>" -strip -quality 82 "$out/$1.webp"
  # a picture 1000px or wider also gets a half-width copy, which phones load through srcset
  if [ "$4" -ge 1000 ]; then
    magick "$src" -crop "$3" +repage -resize "$(($4 / 2))x>" -strip -quality 82 "$out/$1-sm.webp"
  fi
}
crop hero-browser    hero-light                     1300x1560+0+0      1200
crop vault           passwords-protect-dark         1400x1000+0+60     1400
crop shield          shield-light                   1400x1000+380+100  1400
crop calculator      omnibox-calculator-light       1400x1100+0+0      1400
crop themes-settings settings-themes-light          1760x1000+820+120  1760
crop sidebar-light   hero-light                     1120x900+0+0       900
crop sidebar-moss    theme-moss-dark                1120x900+0+0       900
crop split-view      split-view-light               1720x1100+1100+100 1200
crop shield-card     shield-light                   760x1120+430+164   760
crop save-card       passwords-save-dark            600x440+0+160      600
