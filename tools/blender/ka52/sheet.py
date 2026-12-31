import sys
from PIL import Image
o=sys.argv[1]; f=sys.argv[2:]; W=Image.new('RGB',(2*800,(len(f)+1)//2*496))
for n,x in enumerate(f): W.paste(Image.open(x).convert('RGB').resize((800,496)),(n%2*800,n//2*496))
W.save(o)
