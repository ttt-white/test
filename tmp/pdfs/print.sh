set -e
node tmp/pdfs/print.mjs
file=output/pdf/TestWing-测翼使用手册.pdf
pdfinfo "$file" | head -22
pdftotext -layout "$file" tmp/pdfs/text.txt
python3 - <<'PY'
for i,s in enumerate(open('tmp/pdfs/text.txt').read().strip().split('')):
 print(i+1,len(s),s.strip().splitlines()[2][:55] if len(s.strip().splitlines())>2 else '')
PY
pdftoppm -png -scale-to 720 "$file" tmp/pdfs/page
magick montage tmp/pdfs/page-*.png -tile 5x -geometry 276x390+3+4 -background '#bbc1d0' tmp/pdfs/contact.jpg
