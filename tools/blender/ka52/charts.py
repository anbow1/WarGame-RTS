"""Flat charts by main direction, equal scale everywhere, packed with a skyline."""
import bmesh, numpy as np
AX=np.array([[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]],'f8')
UV=[(1,2),(1,2),(0,2),(0,2),(0,1),(0,1)]
def unwrap(obs, scale, N=2048, pad=3):
    isl=[]; store=[]
    for o in obs:
        b=bmesh.new(); b.from_mesh(o.data); b.faces.ensure_lookup_table(); lay=b.faces.layers.float['cls']; uv=b.loops.layers.uv['UVMap']
        n=np.array([f.normal for f in b.faces]); d=n@AX.T; k=d.argmax(1); nb=[[g.index for e in f.edges for g in e.link_faces if g is not f] for f in b.faces]; ar=np.array([f.calc_area() for f in b.faces])
        for _ in range(6):
            for i,l in enumerate(nb):
                if len(l)<2: continue
                c=np.bincount(k[l],minlength=6); j=c.argmax()
                if j!=k[i] and c[j]>=2 and d[i,j]>.35: k[i]=j
        seen=np.zeros(len(nb),bool)
        for i in range(len(nb)):
            if seen[i]: continue
            st=[i]; seen[i]=True; m=[]
            while st:
                q=st.pop(); m.append(q)
                for g in nb[q]:
                    if not seen[g] and k[g]==k[i]: seen[g]=True; st.append(g)
            s=scale.get(int(round(b.faces[m[0]][lay])),1.); u,v=UV[k[i]]
            loops=[l for q in m for l in b.faces[q].loops]; p=np.array([[l.vert.co[u],l.vert.co[v]] for l in loops])*s; lo=p.min(0); p-=lo; sz=p.max(0)
            if sz[1]>sz[0]: p=p[:,::-1]; sz=sz[::-1]
            isl.append((loops,p,sz,uv))
        store.append((b,o))
    order=sorted(range(len(isl)),key=lambda i:-isl[i][2][1])
    def pack(S):
        sky=np.zeros(N,int); pos={}
        for i in order:
            w,h=(np.ceil(isl[i][2]*S).astype(int)+1+2*pad)
            if w>N: return None
            win=np.lib.stride_tricks.sliding_window_view(sky,w).max(1); x=int(win.argmin()); y=int(win[x])
            if y+h>N: return None
            sky[x:x+w]=y+h; pos[i]=(x+pad,y+pad)
        return pos
    lo,hi=10.,400.; best=None
    for _ in range(11):
        m=(lo+hi)/2; r=pack(m)
        if r: best=(m,r); lo=m
        else: hi=m
    S,pos=best
    for i,(x,y) in pos.items():
        loops,p,sz,uv=isl[i]
        for l,c in zip(loops,p): l[uv].uv=((c[0]*S+x+.5)/N,(c[1]*S+y+.5)/N)
    for b,o in store: b.to_mesh(o.data); b.free()
    print('CHARTS',len(isl),'px per metre %.0f'%S,'filled %.2f'%sum((s[2]*S/N).prod() for s in isl))
