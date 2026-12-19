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
# ノート（2026-12-19 kimumitsu「ノートはもう少しリアルに。でも鉛筆画の要素もありで」）
# 白黒のまま、本物のリングノートらしく：下に落ちる影・重なったページの厚み・うすい罫線・
# 穴とつやのある金属のリング。ページの子どもの絵と鉛筆は手描きの線のまま。
x0,y0,x1,y1=130,118,345,410
G=f'transform="rotate({A} {C[0]} {C[1]})"'
out.append('<defs>'
  '<filter id="sh" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="9"/></filter>'
  '<linearGradient id="pg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#ececea"/></linearGradient>'
  '<linearGradient id="ring" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f4f4f4"/><stop offset="0.45" stop-color="#9a9a9a"/><stop offset="1" stop-color="#3c3c3c"/></linearGradient>'
  '</defs>')
out.append(f'<g {G}>')
# 影
out.append(f'<rect x="{x0+10}" y="{y0+16}" width="{x1-x0}" height="{y1-y0}" rx="6" fill="#000" opacity="0.28" filter="url(#sh)"/>')
# 裏表紙（ボール紙）と重なったページ
out.append(f'<rect x="{x0+7}" y="{y0+8}" width="{x1-x0}" height="{y1-y0}" rx="5" fill="#5a5a5a"/>')
for k,c in [(5,'#d6d6d3'),(3,'#e6e6e3'),(1.5,'#f2f2f0')]:
    out.append(f'<rect x="{x0+k}" y="{y0+k}" width="{x1-x0}" height="{y1-y0}" rx="4" fill="{c}" stroke="#bdbdb9" stroke-width="0.8"/>')
# いちばん上のページ
out.append(f'<rect x="{x0}" y="{y0}" width="{x1-x0}" height="{y1-y0}" rx="4" fill="url(#pg)" stroke="#a8a8a4" stroke-width="1.2"/>')
# 罫線と余白の線
for yy in range(y0+40, y1-12, 19):
    out.append(f'<line x1="{x0+30}" y1="{yy}" x2="{x1-8}" y2="{yy}" stroke="#c9ced6" stroke-width="1.3"/>')
out.append(f'<line x1="{x0+30}" y1="{y0+6}" x2="{x0+30}" y2="{y1-6}" stroke="#b9b9b9" stroke-width="1.4"/>')
# 穴とリング
for i in range(8):
    yy=y0+24+i*36
    out.append(f'<circle cx="{x0+13}" cy="{yy}" r="5" fill="#3a3a3a"/>')
    out.append(f'<path d="M{x0+13},{yy} C{x0-4},{yy-3} {x0-22},{yy-6} {x0-20},{yy+3} C{x0-18},{yy+11} {x0-2},{yy+9} {x0+9},{yy+4}" fill="none" stroke="#2c2c2c" stroke-width="7.5" stroke-linecap="round"/>')
    out.append(f'<path d="M{x0+13},{yy} C{x0-4},{yy-3} {x0-22},{yy-6} {x0-20},{yy+3} C{x0-18},{yy+11} {x0-2},{yy+9} {x0+9},{yy+4}" fill="none" stroke="url(#ring)" stroke-width="4.5" stroke-linecap="round"/>')
out.append('</g>')
# 鉛筆画の要素：ノートのふちを鉛筆で軽くなぞった線（うすく）
path(wob(R([(x0,y0),(x1,y0),(x1,y1),(x0,y1)]),True,j=1.0), 2.0, 0.4)
# ページに子どもの絵（本人の子どもが描いた鉛筆画を線だけにしたもの。2026-12-15 本人が「この絵を使っていい」と）
import base64, os
here=os.path.dirname(os.path.abspath(__file__))
b64=base64.b64encode(open(os.path.join(here,'icon-drawing.png'),'rb').read()).decode()
dw,dh=178,232
ix,iy=(x0+x1)/2-dw/2+12,y1-dh-6
out.append(f'<image href="data:image/png;base64,{b64}" x="{ix}" y="{iy}" width="{dw}" height="{dh}" transform="rotate({A} {C[0]} {C[1]})" style="mix-blend-mode:multiply"/>')
# ノートのタイトル「わたしのきおく」（2026-12-19 kimumitsu「アプリ名を上に。ノートのタイトルのような感じで」）
# 文字は Zen Maru Gothic Bold の形を線（パス）にしたもの（scripts/icon-title.txt。どの端末でも同じ形で出るように）
upm,tw=open(os.path.join(here,'icon-title.txt')).readline().split()
tpath=open(os.path.join(here,'icon-title.txt')).read().split('\n',1)[1]
lx,ly,lw,lh=x0+38,y0+14,x1-x0-50,38
out.append(f'<g {G}>')
out.append(f'<rect x="{lx}" y="{ly}" width="{lw}" height="{lh}" rx="3" fill="#ffffff" stroke="#3a3a3a" stroke-width="1.6"/>')
out.append(f'<rect x="{lx+3}" y="{ly+3}" width="{lw-6}" height="{lh-6}" rx="2" fill="none" stroke="#8a8a8a" stroke-width="0.8"/>')
sc=(lw-22)/float(tw)
out.append(f'<path d="{tpath}" fill="{INK}" transform="translate({lx+11} {ly+lh/2+sc*float(upm)*0.36}) scale({sc:.5f})"/>')
out.append('</g>')
# 鉛筆の影（ノートの上に落ちる）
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
svg=f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="#ffffff"/>'+''.join(out)+'</svg>'
open('public/icon.svg','w').write(svg)
