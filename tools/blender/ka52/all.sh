# whole chain: build -> paint -> glb -> pictures (g.png clay, p.png painted).  bash all.sh [clay views] [painted views]
cd "$(dirname "$0")"; P=${PY:-python3}; mkdir -p w; A=${1:-nac,nacb,wing,tail,side,top}; B=${2:-nac,nacb,wing,tail,side,top}
blender -b -P build.py -- src/ka52.glb src/heli_bulat.glb w 2>&1 | grep -E "NODE|CHARTS|FIN|DONE|Error|Trace|line "
$P -I paint.py w && blender -b -P fin.py -- w ka52_new.glb 2>&1 | grep -E "Error|Trace"
blender -b -P close.py -- ka52_new.glb g_ clay $A 2>&1 | grep -E "Error|Trace" & blender -b -P close.py -- ka52_new.glb p_ paint $B 2>&1 | grep -E "Error|Trace" & wait
$P -I sheet.py g.png $(echo $A | tr , '\n' | sed 's#.*#g_&.png#'); $P -I sheet.py p.png $(echo $B | tr , '\n' | sed 's#.*#p_&.png#')
