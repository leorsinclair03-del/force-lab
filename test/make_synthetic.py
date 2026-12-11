"""Synthetic force traces with a known answer, used to check the Force Lab engine.
Run: python3 test/make_synthetic.py  then  node test/validate.js
"""
import numpy as np, json, os
OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)),'data')
os.makedirs(OUT,exist_ok=True)
rng=np.random.default_rng(1)
g=9.81; HF=10000
def smooth(t0,t1,t):  # 0->1 cosine ramp
    x=np.clip((t-t0)/(t1-t0),0,1); return 0.5-0.5*np.cos(np.pi*x)
def bump(t,c,w): return np.exp(-0.5*((t-c)/w)**2)
def truth(F,m,SW,i0):
    a=(F-SW)/m; v=np.zeros_like(F); v[i0+1:]=np.cumsum(0.5*(a[i0:-1]+a[i0+1:]))/HF
    s=np.zeros_like(F); s[i0+1:]=np.cumsum(0.5*(v[i0:-1]+v[i0+1:]))/HF
    return v,s
def write(name,F,split=0.52):
    F1=F[::10]; n=len(F1)
    L=F1*split+rng.normal(0,1.5,n); R=F1*(1-split)+rng.normal(0,1.5,n)
    hdr="BioWare Version 5.6.4.0 Export\nDevice:\tFP1 X\tFP1 X\tFP1 X\tFP2 X\tFP2 X\tFP2 X\nSamples (#):\t%d\nRate (Hz):\t1000.000000\n"%n
    hdr+="x\nx\nx\nx\nx\nx\nx\nFile Information\nDate\tsynthetic\nName\t\nID\t\nClassification\t\nDescription\t\nabs time\tFx\tFy\tFz\tFx\tFy\tFz\ns\tN\tN\tN\tN\tN\tN\n"
    rows=[f"{i/1000:.6f}\t0\t0\t{L[i]:.6f}\t0\t0\t{R[i]:.6f}" for i in range(n)]
    open(os.path.join(OUT,name),'w').write(hdr+"\n".join(rows)+"\n")
T={}
# ---------- CMJ ----------
m=80; SW=m*g; dur=6; t=np.arange(int(dur*HF))/HF
F=np.full_like(t,SW)
t0=2.0
# unweighting dip, braking hump, propulsion, built as net-force shape; choose amplitudes, then find takeoff where F hits 0
net = -0.6*SW*bump(t,t0+0.18,0.07) + 1.3*SW*bump(t,t0+0.45,0.10) + 0.9*SW*bump(t,t0+0.60,0.07)
F=SW+net
v,s=truth(F,m,SW,0)
# takeoff: after propulsion F drops; force-shape: cut to zero once velocity starts decreasing past peak and F<0.05 SW -> set flight
# simpler: define takeoff at first time after t0+0.55 where F < 1; force falls naturally? enforce ramp to 0
to_t=t0+0.72
F[t>=to_t]=0.0
# ramp down 20 ms before takeoff for smoothness
r=(t>=to_t-0.03)&(t<to_t); F[r]=F[r]*(1-smooth(to_t-0.03,to_t,t[r]))
v,s=truth(F,m,SW,0)
ito=int(to_t*HF); vto=v[ito]; ft=2*vto/g; td_t=to_t+ft; itd=int(round(td_t*HF))
# landing: impulse needed m*v_td, shape: spike + hump decaying to SW
vtd=v[itd-1] if itd-1<len(v) else None
land=(t>=td_t)
shape=1.5*bump(t,td_t+0.03,0.012)+1.0*bump(t,td_t+0.12,0.06)
k=m*abs(vto)/ (np.trapezoid(shape[land],dx=1/HF))  # net impulse to stop = m*|v_td| ~ m*vto
F[land]=SW+k*shape[land]
v,s=truth(F,m,SW,0)
pnv=np.argmin(v[:ito]); zero=pnv+np.argmax(v[pnv:ito]>=0)
T['cmj']=dict(vto=v[ito],jh=v[ito]**2/2/g,ft=ft,depth=s[zero],brakingNet=np.trapezoid(F[pnv:zero+1]-SW,dx=1/HF),propNet=np.trapezoid(F[zero:ito+1]-SW,dx=1/HF),braking=(zero-pnv)/HF,prop=(ito-zero)/HF,pkProp=F[zero:ito].max())
write('Synth_CMJ_1.txt',F)
# ---------- RES drop catch (load) ----------
m=140; SW=m*g; F=np.full_like(t,SW); t0=2.5
# drop: force ramps to 0 over 150 ms, flight 100 ms, landing
F=SW*(1-smooth(t0,t0+0.15,t))
td_t=t0+0.25
v,s=truth(np.where(t<td_t,F,SW*0+0),m,SW,0)  # placeholder
F[(t>=t0+0.15)&(t<td_t)]=0
v,s=truth(F,m,SW,0)
itd=int(td_t*HF); vtd=v[itd]
land=t>=td_t
shape=0.8*bump(t,td_t+0.008,0.004)+1.0*bump(t,td_t+0.15,0.08)
k=m*abs(vtd)/np.trapezoid(shape[land],dx=1/HF)
F[land]=SW+k*shape[land]
v,s=truth(F,m,SW,0)
low=itd+np.argmax(v[itd:]>=0)
pnvI=itd-50+np.argmin(v[itd-50:itd+300]); i90=pnvI+np.argmax(v[pnvI:]>=0.1*v[pnvI])
T['res']=dict(vtd=v[itd],flight=0.10,impactPhase=(low-itd)/HF,stop=abs(s[low]-s[itd]),peakF=F[land].max(),t90=(i90-itd)/HF,netImp=np.trapezoid(F[itd:low+1]-SW,dx=1/HF), vend=v[-1])
write('Synth_RES_80_1.txt',F,0.55)
# ---------- DJ ----------
m=75; SW=m*g; F=np.zeros_like(t); h=0.30; vtd=-np.sqrt(2*g*h); c0=1.0
# contact 1.0 -> to; net force shape over contact such that takeoff v = +2.2
CT=0.22; tc=t-c0; con=(t>=c0)&(t<c0+CT)
shape=np.sin(np.pi*np.clip(tc/CT,0,1))**1.5
vto_target=2.2
# need ∫(F-SW)dt = m*(vto - vtd) over contact; F = A*shape -> A*∫shape - SW*CT = m*(vto-vtd)
A=(m*(vto_target-vtd)+SW*CT)/np.trapezoid(shape[con],dx=1/HF)
F[con]=A*shape[con]
ito=int((c0+CT)*HF); ft=2*vto_target/g; td2=c0+CT+ft
land=t>=td2
shape2=1.4*bump(t,td2+0.03,0.012)+1.0*bump(t,td2+0.12,0.06)
k=m*vto_target/np.trapezoid(shape2[land],dx=1/HF)
F[land]=SW+k*shape2[land]
T['dj']=dict(vtd=vtd,drop=h,ct=CT,vto=vto_target,jh=vto_target**2/2/g,rsi=(g*ft*ft/8)/CT)
write('Synth_DJ_1.txt',F)
# ---------- IMTP ----------
m=80; SW=m*g+200; F=np.full_like(t,SW); t0=2.0
F+= 2500*smooth(t0,t0+0.35,t)*(1-smooth(t0+3.2,t0+3.4,t))
i0=int(t0*HF)
T['imtp']=dict(pf=F.max(),F100=F[i0+1000],F200=F[i0+2000],rfd100=(F[i0+1000]-F[i0])/0.1, SW=SW)
write('Synth_IMTP_1.txt',F)
json.dump(T,open(os.path.join(OUT,'truth.json'),'w'),indent=1,default=float)
print(json.dumps(T,indent=1,default=float))
