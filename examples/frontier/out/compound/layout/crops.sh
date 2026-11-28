#!/bin/zsh
# usage: crops.sh outdir [render]   ref | render | blend crops of every object, zoomed
cd "$(dirname "$0")"; O=$1; R=${2:-cur.png}; mkdir -p $O
for q in "tower 190 0 400 300 2" "dome 580 50 860 285 2" "pad 450 270 800 465 2" "rover 140 255 350 400 2" "hutl 0 345 190 560 2" "hutr 1050 270 1265 460 2" "cra 815 265 1015 380 3" "crb 250 390 470 530 3" "crc 770 425 1015 575 3" "lbl 395 195 470 275 4" "lbr 1010 195 1085 280 4" "lfl 125 495 225 605 4" "lfr 1115 485 1215 600 4" "wallf 0 540 1288 725 1" "wallb 220 90 1130 280 1" "rul 0 0 260 320 2" "rur 1090 0 1288 300 2"; do
  a=(${=q}); python3 cmp.py $R $a[2] $a[3] $a[4] $a[5] $a[6] && mv crop.png $O/$a[1].png
done
