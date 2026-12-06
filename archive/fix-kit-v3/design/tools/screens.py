"""Orchesh screens v3 (fixed plan). Writes standalone HTML (local) or .dc.html (canvas)."""
import json, html as H, os, sys
MODE=sys.argv[1] if len(sys.argv)>1 else "local"
BLOBS=json.load(open("blobs.json")) if MODE=="canvas" and os.path.exists("blobs.json") else {}
e=H.escape
USED=set()
def AV(name):
    USED.add(name)
    if MODE=="canvas": return BLOBS.get(name,"/_blob/missing")
    return f"../avatars/svg/{name}.svg"
CMD=lambda: AV("commander")
FONTS='<link href="https://fonts.googleapis.com/css2?family=Instrument+Serif&amp;family=Geist:wght@400;500&amp;family=Geist+Mono:wght@400&amp;display=swap" rel="stylesheet">'
def doc(title, body, w, h):
    if MODE=="local":
        return f'''<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>{e(title)}</title>
{FONTS}
<link rel="stylesheet" href="../css/hallmark.css"><link rel="stylesheet" href="../css/screens.css">
<style>body{{margin:0}}</style></head>
<body>
{body}
</body></html>
'''
    return f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>{e(title)}</title>
<script src="./support.js"></script>
<link rel="stylesheet" href="{BLOBS["css1"]}">
<link rel="stylesheet" href="{BLOBS["css2"]}">
</head>
<body>
<x-dc>
<helmet>
{FONTS}
<style>
body{{margin:0}}
a{{color:#f3f0f8}}a:hover{{color:#ffa54b}}
</style>
</helmet>
{body}
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{{"$preview":{{"width":{w},"height":{h}}}}}'>
class Component extends DCLogic {{
renderVals() {{
return {{}};
}}
}}
</script>
</body>
</html>
'''
def img(src,s,alt=""): return f'<img src="{src}" alt="{e(alt)}" width="{s}" height="{s}">'
def ro(t,k=""): return f'<span class="readout{(" "+k) if k else ""}">{e(t)}</span>'
def b(t,kind="secondary",sm=True,dis=False):
    c=f'btn btn--{kind}'+(' btn--sm' if sm else '')
    return f'<button type="button" class="{c}"{" disabled" if dis else ""}>{e(t)}</button>'
def P(t): return b(t,"primary",False)
def sec(title,inner,right=""): return f'<section class="panel"><div class="section-head"><h2>{e(title)}</h2>{right}</div>{inner}</section>'
VH='<span style="position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)">action</span>'
def table(cols,rows):
    th="".join(f'<th scope="col"{" class=\"num\"" if c.endswith("#") else ""}>{e(c.rstrip("#")) if c!="_" else VH}</th>' for c in cols)
    trs="".join("<tr>"+f'<th scope="row">{r[0]}</th>'+"".join(f'<td{a}>{v}</td>' for a,v in r[1:])+"</tr>" for r in rows)
    return f'<div class="well tablebox"><table><thead><tr>{th}</tr></thead><tbody>{trs}</tbody></table></div>'
T=lambda v:("",v)
R=lambda v,k="":(' class="readout'+(" "+k if k else "")+'"',e(v))
N=lambda v,k="":(' class="num readout'+(" "+k if k else "")+'"',e(v))
A=lambda x:(' class="act"',x)
def who(src,name): return f'<span class="who-cell">{img(src,32)}{name}</span>'
def rows(items):
    li=""
    for av,title,sub,k,act in items:
        li+=f'<li>{img(av,48) if av else ""}<div class="row-text"><span class="row-title">{e(title)}</span>{ro(sub,k)}</div>{act}</li>'
    return f'<ul class="well rows">{li}</ul>'
def prog(av,title,pct,sub,wait=False):
    return f'<li>{img(av,48) if av else ""}<div class="row-text"><span class="row-title">{e(title)}</span><div class="track" role="progressbar" aria-label="{e(title)}" aria-valuenow="{pct}" aria-valuemin="0" aria-valuemax="100"><div class="fill{" wait" if wait else ""}" style="width: {pct}%"></div></div>{ro(sub,"wait" if wait else "")}</div></li>'
def progs(*p): return '<ul class="well rows">'+"".join(p)+'</ul>'
def kv(pairs): return '<dl class="well kv">'+"".join(f'<dt>{e(k)}</dt><dd>{v}</dd>' for k,v in pairs)+'</dl>'
def tabs(items,cur=0): return '<nav class="tabs" aria-label="Filter">'+"".join(f'<a class="tab" href="#"{" aria-current=\"page\"" if i==cur else ""}>{t}</a>' for i,t in enumerate(items))+'</nav>'
def crumb(*p): return '<nav class="crumb" aria-label="Breadcrumb">'+' <span class="muted">/</span> '.join(f'<a class="link readout" href="#">{e(x)}</a>' for x in p[:-1])+f' <span class="muted">/</span> {ro(p[-1])}</nav>'
def hero(av,title,meta,sub=""):
    s=f'<p class="muted">{e(sub)}</p>' if sub else ""
    return f'<section class="hero">{img(av,96)}<div class="hero-text"><h1>{e(title)}</h1>{s}<div class="meta">{"".join(ro(t,k) for t,k in meta)}</div></div></section>'
ICON={"home":'<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',"skills":'<path d="M12 3v4M12 17v4M3 12h4M17 12h4"/>',"runs":'<circle cx="12" cy="12" r="9"/><path d="m10 8.5 5 3.5-5 3.5z"/>',"files":'<path d="M4 6a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/>',"usage":'<path d="M4 20V10M10 20V4M16 20v-8M22 20H2"/>',"settings":'<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>'}
def ic(n): return f'<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{ICON[n]}</svg>'
NAV=[("command deck","home",""),("runs","runs",'<span class="end readout live">2 live</span>'),("skills","skills",""),("files","files",""),("usage","usage",""),("settings","settings","")]
OFF=[("gst","gst","3"),("shopping","shop","2"),("reports","rep","2"),("hr","hr","1")]
BRANDSVG='<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="4.5" r="2" fill="currentColor"/></svg>'
def side(cur):
    n="".join(f'<li><a class="navlink" href="#"{" aria-current=\"page\"" if l==cur else ""}>{ic(i)}{l}{end}</a></li>' for l,i,end in NAV)
    o='<li class="navgroup">officers</li>'+"".join(f'<li><a class="navlink" href="#"{" aria-current=\"page\"" if l==cur else ""}><span class="mark {c}" aria-hidden="true"></span>{l}<span class="end readout">{k}</span></a></li>' for l,c,k in OFF)
    return f'''<aside class="side" aria-label="Navigation"><div class="brand">{BRANDSVG}orchesh</div>
<button type="button" class="btn btn--secondary">new session</button>
<nav aria-label="Main"><ul class="navlist">{n}{o}</ul></nav>
<div class="user"><span class="initials" aria-hidden="true">AV</span><div><p class="small">Aman Verma</p><p class="readout">62% of key limit</p></div></div></aside>'''
def app(cur,main,aside=None):
    a=f'<aside class="aside" aria-label="Activity">{aside}</aside>' if aside else ""
    return f'<div class="app{"" if aside else " two"}">{side(cur)}<main class="main">{main}</main>{a}</div>'
S=lambda who,mood: AV(f"soldier-{who}-{mood}")
O=lambda who,mood: AV(f"officer-{who}-{mood}")
def your_turn():
    return sec("your turn",f'''<ul class="well rows">
<li>{img(S("gst","waiting"),48)}<div class="row-text"><span class="row-title">Enter the OTP for the GST portal</span>{ro("run 206, registration")}</div>{b("open")}</li>
<li>{img(S("gst","waiting"),48)}<div class="row-text"><span class="row-title">Check fields, then submit</span>{ro("run 207, registration")}</div>{b("review")}</li>
<li>{img(S("shopping","waiting"),48)}<div class="row-text"><span class="row-title">Review the cart and pay</span>{ro("run 199, reorder")}</div>{b("review")}</li>
<li class="ask"><div class="row-text"><span class="row-title">Allow form fill on stationery.example?</span><span class="small muted">The AI proposes allow. You confirm once.</span></div><div class="pair">{b("allow")}{b("deny")}</div></li></ul>''',ro("4 open","wait"))
def on_mission(): return sec("on mission",progs(prog(S("reports","working"),"Monthly export",70,"step 7 of 10, replay, 0 tok"),prog(S("gst","working"),"GST registration",44,"step 11 of 25, ai, 1.2k tok")),ro("2 live","live"))
def figure(): return '<div class="figure"><span class="small muted">tokens this month</span><span><span class="value">1.24</span> <span class="readout">m tok</span></span></div>'
def std_aside(): return your_turn()+on_mission()+figure()
boards={}
def add(n,t,body,w=1440,h=1040,fill=True,row=0): boards[n]=dict(title=t,body=body,w=w,h=h,fill=fill,row=row)
def order(ph,opts=("officer: auto","attach file")):
    return f'<form class="well order" action="#" method="post" aria-label="Give an order"><label for="order">your order</label><textarea id="order" name="order" rows="2" autocomplete="off" placeholder="{e(ph)}"></textarea><div class="order-actions">{"".join(b(o) for o in opts)}<button type="submit" class="btn btn--primary">give order</button></div></form>'
def offs(title="your officers"):
    return f'''<section class="panel"><div class="section-head"><h2>{title}</h2><span class="readout">4 officers, 8 soldiers</span></div><ul class="officers">
<li class="well officer">{img(O("gst","working"),96)}<h3>gst</h3><span class="readout live">working</span><span class="small muted">3 soldiers</span>{b("new registration")}</li>
<li class="well officer">{img(O("shopping","waiting"),96)}<h3>shopping</h3><span class="readout wait">needs you</span><span class="small muted">2 soldiers</span>{b("reorder supplies")}</li>
<li class="well officer">{img(O("reports","working"),96)}<h3>reports</h3><span class="readout live">working</span><span class="small muted">2 soldiers</span>{b("monthly export")}</li>
<li class="well officer">{img(O("hr","idle"),96)}<h3>hr</h3><span class="readout">idle</span><span class="small muted">1 soldier</span>{b("train a soldier")}</li></ul></section>'''
def mcmd(meta,inner): return f'<div class="msg">{img(CMD(),48,"Commander")}<div class="body">{ro(meta)}{inner}</div></div>'
def myou(t,when): return f'<div class="msg you"><span class="initials" aria-hidden="true">AV</span><div class="body">{ro("you, "+when)}<p class="bubble">{e(t)}</p></div></div>'
def thread(*items): return f'<div style="display: flex; flex-direction: column; gap: 24px">{"".join(items)}</div>'

# ===== Row 0: command deck, commander, training =====
route='''<figure class="well route" aria-label="Diagram: the route of your last order"><figcaption><span>route of your last order</span><span class="readout">run 207, gst registration</span></figcaption><ol>
<li class="on"><span class="node"></span><span class="node-name">you</span><span class="readout">order given</span></li>
<li class="on"><span class="node"></span><span class="node-name">commander</span><span class="readout">routed, 0 tok</span></li>
<li class="on"><span class="node"></span><span class="node-name">gst officer</span><span class="readout">picked registration</span></li>
<li class="here"><span class="node"></span><span class="node-name">registration</span><span class="readout live">step 11 of 25</span></li>
<li><span class="node"></span><span class="node-name">gst portal</span><span class="readout">in your browser</span></li></ol></figure>'''
lead=f'<section class="lead" aria-labelledby="greet">{img(CMD(),150,"The commander")}<div class="lead-text"><h1 id="greet">how can i help, aman?</h1><p>Give an order. I send it to the right officer, or I learn the task with you.</p><ul class="counts"><li class="readout live">2 running</li><li class="readout wait">4 need you</li><li class="readout">1 soldier to save</li></ul></div></section>'
add("Main.dc.html","command deck",app("command deck",lead+order("Renew the LUT for ABC Traders")+route+offs(),std_aside()),row=0)

c1=mcmd("commander, 10:42, 0 tok",f'''<div class="well card"><div class="line">{img(S("gst","idle"),40)}<div class="row-text"><span class="row-title">GST officer / Registration soldier</span>{ro("ready, v3 signed, last run 3 d ago, avg 1.1k tok")}</div></div>
<div class="btns">{P("run here")}{b("open officer")}{b("pick another")}</div></div>''')
c2=mcmd("commander, 10:43, code",f'''<div class="well card"><p class="row-title">I need 2 values for this session</p>
<div class="formrow"><div class="field"><label for="m1">bank ifsc</label><input id="m1" class="input" placeholder="e.g. HDFC0001234"></div><div class="field"><label for="m2">nature of business</label><select id="m2" class="select"><option>Retail business</option><option>Wholesale business</option></select></div></div>
<p class="note">Saved in this session only. The AI sees the field names, never the values.</p><div class="btns">{b("save to session")}</div></div>''')
add("Commander.dc.html","commander chat, route + missing data",app("command deck",thread(myou("Do GST registration for Sai Textiles. PAN card and deed attached.","10:42"),c1,c2,order("Reply to the commander")),std_aside()),h=1100,row=0)

t1=mcmd("commander, 11:05, 420 tok",f'''<div class="well card"><div class="line">{img(O("gst","idle"),40)}<p>No soldier does “LUT renewal” yet. I can learn it now.</p></div>
<dl class="kv"><dt>how</dt><dd>I open the portal in your browser and do the steps. You do login, OTP and submit. I save every step.</dd><dt>next time</dt><dd>{ro("replay, about 0–2k tok")}</dd><dt>site rule</dt><dd>{ro("services.gst.gov.in: human for submit","wait")}</dd></dl>
<div class="btns">{P("start training")}{b("upload a guide")}{b("i will show you")}</div></div>''')
add("Train.dc.html","training a new soldier (teach card)",app("command deck",thread(myou("Renew LUT for ABC Traders for FY 2026-27","11:05"),t1,order("Reply to the commander")),std_aside()),row=0)

# ===== Row 1: runs =====
st=[("1",T("Open services.gst.gov.in"),R("ai"),R("done, saved","live"),N("2 s")),("2",T("Sign in"),R("you"),R("done","live"),N("48 s")),
 ("3",T("Open “Apply for LUT”"),R("ai, 1 turn, 280 tok"),R("done, saved","live"),N("3 s")),("4",T("Choose financial year"),R("ai, 1 turn, 240 tok"),R("done, saved","live"),N("2 s")),
 ("5",T("Fill GSTIN from session"),R("ai, 1 turn, 210 tok"),R("done, saved","live"),N("2 s")),("6",T("Upload declaration"),R("ai, 2 turns, 520 tok"),R("done, saved","live"),N("6 s")),
 ("7",T("Fill witness names"),R("ai"),R("working","live"),N("—")),("8",T("Submit"),R("you"),R("next, your turn"),N("—"))]
steps=lambda r: table(["#","step","method","state","time#"],r)
rm=crumb("runs","run 211")+hero(S("gst","working"),"training: lut renewal",[("run 211",""),("gst officer, new soldier",""),("first run, ai + you","live"),("1.4k tok, 4 min","")],"The AI does each step in your browser tab. Every step that works is saved.")
rm+=progs(prog(None,"Steps saved",62,"6 of about 10 saved"))+sec("steps",steps(st),b("pause"))
ra=sec("this run",kv([("session","LUT, ABC Traders"),("browser",ro("chrome, office pc 2")),("extension",ro("connected","live")),("site",ro("services.gst.gov.in"))]))+sec("control",f'<div class="btns">{b("pause")}{b("take over")}{b("stop")}</div>')+your_turn()
add("RunTraining.dc.html","run: ai does a new task + saves steps",app("runs",rm,ra),h=1120,row=1)

st2=[("1",T("Open reg.gst.gov.in"),R("replay"),R("done","live"),N("2 s")),("2",T("Sign in"),R("you"),R("done","live"),N("48 s")),("3",T("Fill PAN"),R("replay"),R("done","live"),N("1 s")),("4",T("Fill mobile and email"),R("replay"),R("done","live"),N("1 s")),("5",T("Enter OTPs"),R("you"),R("your turn, otp","wait"),N("waiting 2 m"))]
ym=crumb("runs","run 206")+hero(S("gst","waiting"),"your turn: enter the otp",[("run 206",""),("gst / registration v3",""),("step 5 of 25","wait")],"Type the mobile and email OTP in the portal tab. Orchesh does not read them. The AI is off for this step.")
ym+=f'<div class="btns">{P("go to portal tab")}{b("i entered it, continue",sm=False)}</div>'+progs(prog(None,"Part A, OTP",17,"step 5 of 25, waits on you",True))+sec("steps",steps(st2))
add("RunYourTurn.dc.html","run: your turn (otp)",app("runs",ym,std_aside()),row=1)

rv=lambda r: table(["field","value","source","check"],r)
vm=crumb("runs","run 207","check fields")+hero(S("gst","waiting"),"check fields, then you submit",[("run 207, registration",""),("25 of 25 filled","live")],"Values come from this session and are shown only to you. The AI never saw them.")
vm+=sec("part a",rv([("Legal name",T("Sai Textiles"),R("session, pan card"),R("ok","live")),("PAN",T("*****8820P"),R("session, pan card"),R("valid","live")),("Mobile",T("******4471"),R("session, you"),R("ok","live"))]))
vm+=sec("part b",rv([("Constitution",T("Partnership"),R("session, deed"),R("ok","live")),("Nature of business",T("Retail business"),R("you, in chat"),R("ok","live")),("Bank IFSC",T("HDFC0001234"),R("you, in chat"),R("valid","live"))]),b("show values"))
vm+=f'<div class="btns">{P("all correct, i will submit")}{b("edit a value",sm=False)}</div>'
add("FieldReview.dc.html","field review before submit",app("runs",vm,std_aside()),h=1180,row=1)

dm=crumb("runs","run 201")+hero(S("gst","done"),"done: arn received",[("run 201",""),("gst registration","live"),("4.1k tok, 38 min, 9 min yours","")])
dm+=kv([("arn",'<a class="link readout" href="#">arn aa361126004512k</a>'+b("pdf")),("submitted by",ro("you, 19 nov, 16:20")),("signed with",ro("evc, aadhaar otp")),("soldier",ro("registration v3"))])
dm+=sec("tokens for this run",table(["purpose","calls#","input#","output#","cache read#"],[("route",N("0"),N("0"),N("0"),N("0")),("ai steps",N("6"),N("3.1k"),N("0.4k"),N("2.2k")),("repair",N("1"),N("0.5k"),N("0.1k"),N("0.3k"))]))
dm+=sec("evidence",table(["kind","step","name","size#","_"],[("receipt",R("result"),T("ARN acknowledgement"),N("84 kb"),A(b("pdf"))),("screenshot",R("before submit"),T("Masked review page"),N("212 kb"),A(b("view")))]))
add("RunResult.dc.html","run: result",app("runs",dm,std_aside()),h=1160,row=1)

rl=f'<div class="section-head"><h1>runs</h1></div>'+tabs(["all 23","running 2","your turn 4","failed 1","done 16"],0)
rl+=table(["run","soldier","session","state","method","tokens#","when#","_"],[
 (who(S("gst","waiting"),"run 206"),T("GST / Registration"),R("ABC Traders reg"),R("your turn, otp","wait"),R("replay"),N("640"),N("10:31"),A(b("open"))),
 (who(S("gst","working"),"run 211"),T("GST / LUT renewal (new)"),R("LUT, ABC Traders"),R("training, step 7","live"),R("ai + you"),N("1.4k"),N("11:05"),A(b("open"))),
 (who(S("reports","working"),"run 210"),T("Reports / Monthly export"),R("Oct sales"),R("running, step 7 of 10","live"),R("replay"),N("0"),N("10:58"),A(b("open"))),
 (who(S("gst","blocked"),"run 204"),T("GST / Registration"),R("Kiran reg"),R("failed, portal timed out","err"),R("replay"),N("120"),N("yesterday"),A(b("retry"))),
 (who(S("gst","done"),"run 201"),T("GST / Registration"),R("Ravi reg"),R("done, arn","live"),R("replay + repair"),N("4.1k"),N("19 nov"),A(b("open")))])
add("Runs.dc.html","runs",app("runs",rl,std_aside()),row=1)

# ===== Row 2: officers, soldiers, save, templates =====
om=f'<div class="section-head"><h1>officers</h1>{b("new officer")}</div>'+offs("all officers")
om+=sec("soldiers",table(["soldier","officer","version","runs#","avg tokens#","state","_"],[
 (who(S("gst","idle"),"Registration"),T("gst"),R("v3, signed"),N("14"),N("1.1k"),R("ready","live"),A(b("open"))),
 (who(S("gst","idle"),"GSTR-3B"),T("gst"),R("v1, signed"),N("2"),N("0.9k"),R("ready","live"),A(b("open"))),
 (who(S("gst","waiting"),"LUT renewal"),T("gst"),R("draft"),N("1"),N("—"),R("your turn, save","wait"),A(b("review"))),
 (who(S("reports","idle"),"Monthly export"),T("reports"),R("v2, signed"),N("22"),N("0.2k"),R("ready","live"),A(b("open"))),
 (who(S("shopping","idle"),"Reorder supplies"),T("shopping"),R("v1, signed"),N("3"),N("0.6k"),R("ready","live"),A(b("open"))),
 (who(S("hr","blocked"),"Leave register"),T("hr"),R("v1, signed"),N("0"),N("—"),R("page changed, repair","err"),A(b("open")))]))
add("Officers.dc.html","officers and soldiers",app("gst",om,std_aside()),h=1180,row=2)

sm=crumb("officers","gst","registration")+hero(S("gst","idle"),"registration soldier",[("gst officer",""),("v3, signed 2 nov","live"),("14 runs, avg 1.1k tok","")])
sm+=sec("saved steps",table(["#","step","page","target","value from","who"],[("1",T("Sign in"),R("login"),R("—"),R("—"),R("you","wait")),("3",T("Fill PAN"),R("part a"),R("label “PAN”"),R("session.pan"),R("replay")),("5",T("Enter OTPs"),R("otp"),R("—"),R("—"),R("you","wait")),("10",T("Choose constitution"),R("part b"),R("label “Constitution of Business”"),R("session.constitution"),R("replay")),("18",T("Upload PAN card"),R("promoters"),R("label “Upload photograph”"),R("session file: pan card"),R("replay")),("24",T("Submit"),R("verification"),R("—"),R("—"),R("you","wait"))]),ro("25 steps, 6 yours"))
sa=sec("versions",rows([(None,"v3, current","2 nov, repair on part b","live",b("diff")),(None,"v2","18 oct, bank upload added","",b("diff")),(None,"v1","10 oct, trained with you","",b("diff"))]))+sec("sites",rows([(None,"reg.gst.gov.in","submit, otp, dsc: human","wait",b("rules"))]))+sec("control",f'<div class="btns">{b("run")}{b("train again")}{b("delete")}</div>')
add("Soldier.dc.html","soldier page (skill)",app("gst",sm,sa),h=1180,row=2)

sv=crumb("runs","run 211","save")+hero(S("gst","done"),"save the new soldier",[("lut renewal",""),("training run 211 done","live"),("11 steps, 3 yours","")])
sv+=sec("put it under",f'''<ul class="well rows">
<li>{img(O("gst","idle"),48)}<div class="row-text"><span class="row-title">GST officer</span>{ro("best match 92 %, same portal","live")}</div><input type="radio" name="pl" checked aria-label="GST officer"></li>
<li>{img(O("reports","idle"),48)}<div class="row-text"><span class="row-title">Reports officer</span>{ro("also fits 31 %")}</div><input type="radio" name="pl" aria-label="Reports officer"></li>
<li>{img(O("sand","idle"),48)}<div class="row-text"><span class="row-title">New officer</span>{ro("name it")}</div><input type="radio" name="pl" aria-label="New officer"></li></ul>''')
sv+=sec("saved steps",table(["#","step","who"],[("1",T("Open services.gst.gov.in"),R("replay")),("2",T("Sign in"),R("you","wait")),("4",T("Choose financial year"),R("replay")),("6",T("Upload declaration"),R("replay")),("11",T("Submit"),R("you","wait"))]),ro("next run: about 0–2k tok"))
sv+=f'<div class="btns">{P("save and sign")}{b("review steps",sm=False)}{b("discard",sm=False)}</div>'
add("SaveSoldier.dc.html","save new soldier (placement)",app("command deck",sv,std_aside()),h=1180,row=2)

TPL=[("agent_suggest","Which officer and soldier fit"),("agent_create","Make a new officer"),("subagent_pick","Pick from many soldiers"),("teach","Learn a new task"),("run_progress","Run steps live"),("your_turn","A step only you do"),("field_review","Check fields before submit"),("rule_confirm","Confirm a site rule once"),("save_subagent","Save and place a new soldier"),("result","Run finished, proof"),("error","What failed, next action"),("missing_data","Ask for a missing value"),("table","Rows of data"),("chart","Numbers over time"),("compare","Two or more options"),("file_card","One file"),("text","Fallback only")]
tg=f'<div class="section-head"><h1>answer templates</h1>{ro("17 templates, ai sends json only")}</div>'
tg+='<ul style="display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px">'+"".join(f'<li class="well card"><span class="readout">{i+1:02d}</span><span class="row-title">{t}</span><span class="small muted">{e(d)}</span></li>' for i,(t,d) in enumerate(TPL))+'</ul>'
add("Templates.dc.html","17 answer templates",app("skills",tg),h=1040,row=2)

# ===== Row 3: session, usage, settings, files =====
ss=crumb("command deck","session")+f'<section class="hero">{img(CMD(),96)}<div class="hero-text"><h1>session: sai textiles registration</h1><div class="meta">{ro("started 10:42")}{ro("2 runs")}{ro("9 values, 2 files")}</div></div></section>'
ss+=sec("values in this session",table(["field","value","from","used by"],[("pan",T("*****8820P"),R("pan card upload"),R("run 207")),("legal_name",T("Sai Textiles"),R("pan card upload"),R("run 207")),("constitution",T("Partnership"),R("deed upload"),R("run 207")),("bank_ifsc",T("HDFC0001234"),R("you, in chat"),R("run 207")),("nature",T("Retail business"),R("you, in chat"),R("run 207"))]),b("show values"))
ss+=sec("files in this session",table(["file","size#","added#","_"],[("PAN card.pdf",N("320 kb"),N("10:42"),A(b("view"))),("Partnership deed.pdf",N("1.4 mb"),N("10:42"),A(b("view")))]),b("add file"))
ss+='<p class="note">The session keeps its values and files encrypted in AWS Mumbai. Open the session again to reuse them. The AI sees field names only.</p>'
add("Session.dc.html","session data",app("command deck",ss,std_aside()),h=1140,row=3)

um=f'<div class="section-head"><h1>usage</h1></div>'+tabs(["by session","by run","by soldier"],0)
um+=table(["session","runs#","input#","output#","cache read#","total#"],[("Sai Textiles registration",N("2"),N("3.6k"),N("0.5k"),N("2.5k"),N("4.1k")),("LUT, ABC Traders",N("1"),N("1.2k"),N("0.2k"),N("0.4k"),N("1.4k")),("Oct sales export",N("1"),N("0"),N("0"),N("0"),N("0")),("Ravi registration",N("1"),N("3.5k"),N("0.6k"),N("2.0k"),N("4.1k"))])
um+='<p class="note">Raw token counts only. No billing.</p>'
add("Usage.dc.html","usage (tokens per session)",app("usage",um,std_aside()),row=3)

stt=f'<div class="section-head"><h1>settings</h1></div>'+tabs(["api keys","site rules","account"],0)
stt+=sec("api keys",table(["label","provider","key","status","_"],[("Main",R("anthropic"),R("sk-…a7f2"),R("active","live"),A(b("test")+" "+b("remove"))),("Backup",R("anthropic"),R("sk-…91qe"),R("spare"),A(b("test")+" "+b("remove")))]),b("add key"))
stt+=sec("limit",f'<div class="well card"><div class="formrow"><div class="field"><label for="l1">monthly tokens</label><input id="l1" class="input" value="2,000,000"></div><div class="field"><label for="l2">warn at</label><input id="l2" class="input" value="80%"></div></div><div class="btns">{P("save")}</div></div>')
add("SettingsKeys.dc.html","settings: api keys",app("settings",stt),row=3)

sr=f'<div class="section-head"><h1>settings</h1></div>'+tabs(["api keys","site rules","account"],1)
sr+=sec("new site, confirm once",f'''<div class="well card"><div class="line">{img(S("shopping","waiting"),40)}<div class="row-text"><span class="row-title">stationery.example: fill forms</span>{ro("ai proposes allow, 1.9k tok")}</div></div>
<blockquote class="quote">You may place orders through your account, including with tools that assist you.<cite>terms of use, section 4.2</cite></blockquote>
<div class="btns">{P("allow, save rule")}{b("human")}{b("stop")}</div></div>''',ro("1 open","wait"))
sr+=sec("rules",table(["site","action","verdict","since#"],[("reg.gst.gov.in",R("fill forms"),R("allow until submit","wait"),N("10 oct")),("reg.gst.gov.in",R("otp, captcha, submit, dsc"),R("human","wait"),N("always")),("sales.example",R("export"),R("allow","live"),N("2 oct")),("bulkdeals.example",R("any"),R("stop","err"),N("4 nov"))]))
add("SettingsRules.dc.html","settings: site rules",app("settings",sr),row=3)

fm=f'<div class="section-head"><h1>files</h1></div>'+tabs(["all","uploads","receipts","evidence"],0)
fm+=table(["file","session","run","size#","date#","_"],[(T('<a class="link readout" href="#">arn aa361126004512k.pdf</a>'),R("Ravi registration"),R("run 201"),N("84 kb"),N("19 nov"),A(b("pdf"))),("PAN card.pdf",R("Sai Textiles registration"),R("—"),N("320 kb"),N("21 nov"),A(b("view"))),("sales-oct.xlsx",R("Oct sales export"),R("run 210"),N("1,204 rows"),N("21 nov"),A(b("open")))])
add("Files.dc.html","files",app("files",fm,std_aside()),row=3)

# ===== Row 4: sign in, welcome, states =====
login=f'''<div class="auth"><main class="auth-form"><div class="brand">{BRANDSVG}orchesh</div><h1>sign in</h1>
<form action="#" method="post" aria-label="Sign in" style="display: flex; flex-direction: column; gap: 16px">
<div class="field"><label for="em">email</label><input id="em" class="input" type="email" autocomplete="email"></div>
<div class="field"><label for="pw">password</label><input id="pw" class="input" type="password" autocomplete="current-password"></div>
<div class="field"><label for="tp">code from your authenticator app</label><input id="tp" class="input" inputmode="numeric" autocomplete="one-time-code"></div>
<button type="submit" class="btn btn--primary">sign in</button></form></main>
<div class="auth-scene"><div class="stack">{img(CMD(),180,"The commander")}<div class="row">{"".join(img(O(k,"idle"),96) for k in ["gst","shopping","reports","hr"])}</div></div></div></div>'''
add("SignIn.dc.html","sign in",login,h=900,row=4)
ob=f'<section class="lead">{img(CMD(),150,"The commander")}<div class="lead-text"><h1>welcome, aman</h1><p>Three steps, then give your first order.</p><ul class="counts"><li class="readout live">1 of 3 done</li></ul></div></section>'
ob+=table(["step","why","state","_"],[("Turn on MFA",T("Your account holds work data"),R("done","live"),A(b("view"))),("Add your Anthropic API key",T("The AI runs on your own key"),R("your turn","wait"),A(b("add key"))),("Install the browser extension",T("Soldiers work in your own browser"),R("not begun"),A(b("install")))])
ob+=offs("meet your officers")
add("Welcome.dc.html","first-time setup",app("command deck",ob),h=1100,row=4)
sk='<div class="well tablebox"><table><thead><tr><th scope="col">run</th><th scope="col">soldier</th><th scope="col">state</th></tr></thead><tbody>'+"".join('<tr><td><span class="skel" style="width: 120px"></span></td><td><span class="skel" style="width: 140px"></span></td><td><span class="skel" style="width: 90px"></span></td></tr>' for _ in range(3))+'</tbody></table></div>'
s=f'<div class="section-head"><h1>list states</h1></div>'+sec("loading",sk)
s+=sec("empty",f'<div class="well"><div class="empty">{img(O("hr","idle"),64)}<p class="muted">Runs you start appear here.</p>{b("give an order")}</div></div>')
s+=sec("error",f'<div class="well"><div class="empty">{img(S("gst","blocked"),64)}<p class="errline">Runs did not load. The server did not answer.</p>{b("retry")}</div></div>')
s+=sec("no api key",f'<div class="well"><div class="empty">{img(CMD(),64)}<p class="muted">Add your Anthropic API key to give orders. Saved soldiers can still replay.</p>{b("add key")}</div></div>')
add("States.dc.html","states (loading, empty, error, no key)",app("runs",s),h=1160,row=4)

# ===== Row 5: extension side panel =====
BR=f'<span class="brand">{BRANDSVG}orchesh</span>'
def xp(av,name,meta,body,foot,status):
    return f'<div class="xp"><div class="xp-head">{BR}<span style="margin-left: auto">{status}</span></div><div class="xp-body"><div class="xp-who">{img(av,56)}<div class="row-text"><span class="row-title">{e(name)}</span>{ro(meta)}</div></div>{body}</div><div class="xp-foot">{foot}</div></div>'
fl=lambda it: rows([(None,a,c,k,d) for a,c,k,d in it])
x1=progs(prog(None,"Training: LUT renewal",62,"6 steps saved"))+sec("now",fl([("Fill witness names","ai working, 1 turn","live",""),("Upload declaration","done, saved","live",""),("Choose financial year","done, saved","live",""),("Submit","next: your turn","wait","")]))
add("ExtTraining.dc.html","extension: ai working + saving steps",xp(S("gst","working"),"GST soldier, new","run 211, training",x1,f'<div class="btns">{b("pause")}{b("take over")}{b("stop")}</div>',ro("connected","live")),w=380,h=760,fill=False,row=5)
x2=sec("your turn",f'<div class="well card"><p class="row-title">Enter the OTP in this page</p><p class="note">Orchesh does not read it. The AI is off for this step.</p>{ro("your turn, otp","wait")}</div>')
add("ExtYourTurn.dc.html","extension: your turn",xp(S("gst","waiting"),"Registration","run 206, step 5 of 25",x2,f'{P("i entered it, continue")}<div class="btns">{b("pause")}{b("stop")}</div>',ro("waiting on you","wait")),w=380,h=760,fill=False,row=5)
x3=sec("i am stuck",f'<div class="well card"><p class="row-title">I could not find “Name of witness 2” after 3 tries.</p><p class="note">Do this one step yourself. I will save what you do.</p></div>')
add("ExtStuck.dc.html","extension: ai stuck, you show one step",xp(S("gst","blocked"),"GST soldier, new","run 211, step 8",x3,f'{P("i did it, continue")}<div class="btns">{b("skip step")}{b("stop")}</div>',ro("needs you","wait")),w=380,h=760,fill=False,row=5)
x4=progs(prog(None,"Replay",80,"step 20 of 25, 0 tok"))+sec("steps",fl([("Fill bank IFSC","replay","live",""),("Upload cheque","replay","live",""),("Field changed: “Branch”","ai repair, 1 turn","live",""),("Check fields","next: your turn","wait","")]))
add("ExtReplay.dc.html","extension: replay + repair",xp(S("gst","working"),"Registration","run 207, replay",x4,f'<div class="btns">{b("pause")}{b("take over")}{b("stop")}</div>',ro("connected","live")),w=380,h=760,fill=False,row=5)

RN=["command deck, commander, training","runs: training run, your turn, field review, result, list","officers, soldiers, save, templates","session, usage, settings, files","sign in, welcome, states","browser extension side panel"]
out="../screens" if MODE=="local" else "../../../canvas/project"
os.makedirs(out,exist_ok=True)
y=300; layout={}; notes={}; order_=[]
for r in range(6):
    x=0;hm=0
    for n,v in boards.items():
        if v["row"]!=r: continue
        layout[n]=dict(x=x,y=y,w=v["w"],h=v["h"],title=v["title"])
        if v["fill"]: layout[n]["expand"]="fill"
        x+=v["w"]+80; hm=max(hm,v["h"]); order_.append(n)
    notes[f"row{r}"]={"x":0,"y":y-260,"text":RN[r],"kind":"title1","maxW":x-80}
    y+=hm+120+260
for n,v in boards.items():
    fn=n.replace(".dc.html",".html") if MODE=="local" else n
    open(os.path.join(out,fn),"w").write(doc(v["title"],v["body"],v["w"],v["h"]))
if MODE=="canvas":
    json.dump({"v":3,"createdOnFiles":{"v":1,"at":"2026-11-21T17:05:00Z"},"title":"Orchesh — all screens (Hallmark, fixed plan)","launch":{"view":"canvas"},"pages":[],"boards":layout,"order":order_,"notes":notes,"designSystems":[]},open(os.path.join(out,"canvas.json"),"w"),indent=1)
json.dump(sorted(USED),open("used_avatars.json","w"))
json.dump([{"file":n.replace(".dc.html",".html"),"title":v["title"],"w":v["w"],"h":v["h"]} for n,v in boards.items()],open("screens_index.json","w"),indent=1)
print(len(boards),"screens;",len(USED),"avatars used")
