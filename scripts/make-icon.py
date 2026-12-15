import math, random
random.seed(7)
INK='#2a2a2a'
out=[]
def rot(p,c,a):
    a=math.radians(a); x,y=p[0]-c[0],p[1]-c[1]
    return (c[0]+x*math.cos(a)-y*math.sin(a), c[1]+x*math.sin(a)+y*math.cos(a))
def wob(pts, closed=False, step=14, j=1.6):
    if closed: pts=pts+[pts[0]]
    res=[]
    for (x1,y1),(x2,y2) in zip(pts,pts[1:]):
        n=max(1,int(math.hypot(x2-x1,y2-y1)/step))
        for i in range(n):
            t=i/n; res.append((x1+(x2-x1)*t+random.uniform(-j,j), y1+(y2-y1)*t+random.uniform(-j,j)))
    res.append((pts[-1][0]+random.uniform(-j,j), pts[-1][1]+random.uniform(-j,j)))
    return res
def path(pts, w=7, op=1.0):
    d='M'+' L'.join(f'{x:.1f},{y:.1f}' for x,y in pts)
    out.append(f'<path d="{d}" fill="none" stroke="{INK}" stroke-width="{w}" stroke-linecap="round" stroke-linejoin="round" opacity="{op}"/>')
def line(pts, closed=False, w=7):
    # 鉛筆で2回なぞったような線
    path(wob(pts,closed), w, 0.95)
    path(wob([(x+random.uniform(-1.5,1.5),y+random.uniform(-1.5,1.5)) for x,y in pts],closed,j=2.2), w*0.45, 0.55)

C=(236,262); A=-13
R=lambda pts:[rot(p,C,A) for p in pts]
# ノート
x0,y0,x1,y1=130,118,345,410
line(R([(x0,y0),(x1,y0),(x1,y1),(x0,y1)]),closed=True)
# リング
for i in range(6):
    yy=y0+28+i*48
    pts=[(x0-14+12*math.cos(t/10*2*math.pi), yy+9*math.sin(t/10*2*math.pi)) for t in range(11)]
    line(R(pts), w=5.5)
# 罫線
for k,yy in enumerate([270,312,354]):
    line(R([(x0+30,yy),(x1-30 - (60 if k==2 else 0),yy)]), w=5)
# ページの落書き：おひさま
cx,cy,r=200,190,30
line(R([(cx+r*math.cos(t/16*2*math.pi), cy+r*math.sin(t/16*2*math.pi)) for t in range(17)]), w=5.5)
for k in range(8):
    a=k/8*2*math.pi
    line(R([(cx+(r+10)*math.cos(a),cy+(r+10)*math.sin(a)),(cx+(r+24)*math.cos(a),cy+(r+24)*math.sin(a))]), w=5)
line(R([(cx-11,cy-6),(cx-9,cy-3)]),w=6); line(R([(cx+9,cy-6),(cx+11,cy-3)]),w=6)
line(R([(cx-12,cy+8),(cx-5,cy+14),(cx+5,cy+14),(cx+12,cy+8)]),w=4.5)
# 小さな雲
line(R([(268,215),(276,200),(292,198),(300,186),(318,190),(326,204),(320,218),(268,218)]),w=5)
# 鉛筆（右下から左上へ斜め）
P=(338,318); B=-52  # 先端の位置と向き
L,Wd=150,30
def Pp(u,v):  # u: 先端からの距離, v: 幅方向
    a=math.radians(180+B); ux,uy=math.cos(a),math.sin(a)
    return (P[0]+ (-ux)*0 + ux*0, 0) # 使わない
ang=math.radians(B)
dx,dy=math.cos(ang),math.sin(ang)   # 先端→おしりの向き
nx,ny=-dy,dx
def at(u,v): return (P[0]+dx*u+nx*v, P[1]+dy*u+ny*v)
# 本体
line([at(52,-Wd/2),at(L,-Wd/2),at(L,Wd/2),at(52,Wd/2)])
line([at(52,0),at(L-34,0)],w=4)
# 削ったところ（ギザギザ）
zig=[at(52,-Wd/2)]
for i,v in enumerate([-Wd/2+8,-Wd/2+16,0,Wd/2-16,Wd/2-8]): zig.append(at(52+(6 if i%2==0 else -2),v))
zig.append(at(52,Wd/2))
line(zig,w=4.5)
line([at(52,-Wd/2),at(0,0),at(52,Wd/2)])
line([at(14,-5),at(0,0),at(14,5)],w=8)
# 金具と消しゴム
line([at(L-34,-Wd/2),at(L-34,Wd/2)]); line([at(L-24,-Wd/2),at(L-24,Wd/2)],w=4.5)
er=[at(L,-Wd/2),at(L+22,-Wd/2+3),at(L+26,0),at(L+22,Wd/2-3),at(L,Wd/2)]
line(er)
# ノートに書きかけの線（鉛筆の先から）
line([at(-4,2),(P[0]-40,P[1]+30)][::-1],w=4.5)
svg=f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="#ffffff"/>'+''.join(out)+'</svg>'
open('public/icon.svg','w').write(svg)
