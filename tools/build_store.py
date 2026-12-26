#!/usr/bin/env python3
"""Builds the public store pages (home, 4 product pages, gaming) from one template."""
import sys, html, json, os
OUT = sys.argv[1]
PRICE = {"review-feedback":"₹199","loyalty-card":"₹199","staff-attendance":"₹199","qr-menu-6":"₹199"}
IMG = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "images.json"))) if os.path.exists(os.path.join(os.path.dirname(os.path.abspath(__file__)), "images.json")) else {}

ICON = {
 "rev": '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.8l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 16.6l-5.4 2.9 1.1-6.1-4.5-4.2 6.1-.8z"/></svg>',
 "loy": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="18" height="13" rx="3"/><circle cx="8" cy="12.5" r="1.6" fill="currentColor"/><circle cx="12" cy="12.5" r="1.6" fill="currentColor"/><circle cx="16" cy="12.5" r="1.6"/></svg>',
 "stf": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
 "qr": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"><rect x="3.5" y="3.5" width="6.5" height="6.5" rx="1.5"/><rect x="14" y="3.5" width="6.5" height="6.5" rx="1.5"/><rect x="3.5" y="14" width="6.5" height="6.5" rx="1.5"/><path d="M14 14h3v3h-3zM17.5 17.5h3v3h-3z" fill="currentColor" stroke="none"/></svg>',
 "grad": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 10 12 5 2 10l10 5 10-5z"/><path d="M6 12v5c3 2 9 2 12 0v-5"/><path d="M22 10v6"/></svg>',
 "game": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8h12a4 4 0 0 1 3.9 4.8l-1 4.6a2.3 2.3 0 0 1-4 1L15 16H9l-1.9 2.4a2.3 2.3 0 0 1-4-1l-1-4.6A4 4 0 0 1 6 8z"/><path d="M8 11v3M6.5 12.5h3"/><circle cx="16" cy="12" r=".8" fill="currentColor"/></svg>',
 "rest": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 11h14l-1.2 7.2a2 2 0 0 1-2 1.8H8.2a2 2 0 0 1-2-1.8z"/><path d="M9 11V8a3 3 0 0 1 6 0v3"/></svg>',
 "bike": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="17" r="3"/><circle cx="18" cy="17" r="3"/><path d="M6 17l4-7h5l3 7M10 10l-1.5-3H6M15 10l1-3h2.5"/></svg>',
 "check": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
}

P = {
 "rev": dict(cls="p-rev", file="reviews.html", slug="review-feedback", name="Review & Feedback", short="More 5-star Google reviews",
   tile="Happy customers post on Google. Unhappy ones talk to you first.",
   h1="More 5-star Google reviews, without asking twice.",
   lede="Customers scan a QR at your counter and rate their visit. Happy customers get a ready-written Google review to post in one tap. Unhappy ones send their complaint privately to you, so you can fix it before it reaches Google.",
   ticks=["<b>Review QR</b> for the counter, tables and bills", "<b>AI writes the review</b> in the customer's own words, they just tap Post", "<b>Complaints come to you</b> in a private inbox, not on Google"],
   feats=[("Review QR & counter screen","Print the QR or show it on a counter screen with your live Google rating."),("Ready-written reviews","AI suggests a review from what the customer liked, in English or Hindi. They edit or post as is."),("Private complaint inbox","1 to 3 stars go to you, with the customer's number so you can call and sort it out."),("Customer list","Every review also saves the customer's name, number and visit, so you can invite them back."),("Thank-you on WhatsApp","Send a thank-you or a small coupon to everyone who left a review."),("Rating report","See your rating and review count grow week by week.")],
   how=[("Put the QR on your counter","We send you a printable QR and a counter screen link on day one."),("Customer scans and rates","It takes 20 seconds, no app to download."),("Good ratings go to Google","Happy customers post the ready-written review. Bad ones come to your inbox.")],
   who=["Cafés & restaurants","Salons & spas","Clinics & dentists","Gyms","Shops & showrooms","Hotels"],
   faq=[("Is this allowed by Google?","Yes. Every customer is asked for feedback. We never block or hide a review, and the customer always chooses what to post."),("Do I need a Google Business Profile?","Yes, to receive Google reviews. If you don't have one, we can set it up for you."),("Can I reply to Google reviews from here?","Auto-replies to Google reviews are part of the Pro plan or a ₹149/month add-on.")],
   bundle="Get Review & Feedback with the Loyalty Card and daily alerts in the Basic plan for ₹499/month."),
 "loy": dict(cls="p-loy", file="loyalty-card.html", slug="loyalty-card", name="Loyalty Card", short="Customers come back more",
   tile="A stamp card on their phone that never gets lost.",
   h1="A loyalty card your customers never lose.",
   lede="Replace paper stamp cards with a digital card on the customer's phone. Scan to add a stamp, set the reward, and the app reminds customers when they're close to a free item.",
   ticks=["<b>Scan to stamp</b> in 2 seconds at the counter", "<b>Rewards you choose</b>, like a free coffee on the 10th visit", "<b>Birthday and festival coupons</b> that bring people back"],
   feats=[("Digital stamp card","Opens on the customer's phone from a link. No app, no paper, nothing to lose."),("Rewards at the visits you choose","10% off on visit 1, free item on visit 10. Change it any time."),("Coupons","Birthday, festival and win-back coupon codes, checked at the counter so they're used once."),("Customer list","Every stamp saves the visit, spend and birthday. See your regulars at a glance."),("Reminders","Optional WhatsApp reminders when a reward is close or a coupon is ending (credits extra)."),("Works for any business","Cafés, salons, gyms, clinics and shops all use the same simple card.")],
   how=[("Set your reward","Choose what customers get and after how many visits."),("Scan at the counter","Staff scan the customer's card or type their number. Stamp added."),("Customers come back","They see how close they are to the reward, and you see who your regulars are.")],
   who=["Cafés","Bakeries & sweet shops","Salons","Gyms","Pharmacies","Retail shops"],
   faq=[("Do customers need to download an app?","No. The card opens from a link or QR in their phone's browser, and can be saved to the home screen."),("Can staff add stamps?","Yes. Give each staff member their own login with only the permissions they need."),("Can I send offers on WhatsApp?","Yes. Reminders and coupons can go out on WhatsApp. Messages use WhatsApp credits.")],
   bundle="Get the Loyalty Card with Review & Feedback and daily alerts in the Basic plan for ₹499/month."),
 "stf": dict(cls="p-stf", file="staff-attendance.html", slug="staff-attendance", name="Staff Attendance & Salary", short="Attendance and salary, done",
   tile="Check-in with a PIN. Salary slips worked out for you.",
   h1="Staff attendance and salary, worked out for you.",
   lede="Staff check in and out with their PIN on the shop phone. Late marks, leave, advances and tips are counted automatically, and salary slips are ready at the end of the month.",
   ticks=["<b>PIN check-in</b> on the shop phone or tablet", "<b>Late marks, half days and leave</b> counted for you", "<b>Salary slips</b> with advances and tips, every month"],
   feats=[("PIN check-in","Each staff member checks in and out with their own PIN. No buddy punching."),("Late and leave","Set shift times. Late minutes, half days and leave are marked automatically."),("Advances","Record advances and loans. They're taken off the salary on the right month."),("Tips split your way","Split tips equally, by hours, or by role."),("Salary slips","Monthly salary worked out from attendance, ready to share on WhatsApp."),("Staff logins","Give managers their own login with only the permissions they need.")],
   how=[("Add your staff","Name, salary and shift time. Takes a minute each."),("They check in with a PIN","On the shop phone, every day, in and out."),("Salary at month end","Open Salary and share each slip. Done.")],
   who=["Restaurants","Salons & spas","Clinics","Retail shops","Gyms","Any team of 2 to 200"],
   faq=[("Does each staff member need a smartphone?","No. They check in on one shared phone or tablet at the shop, with their PIN."),("Can I set different shifts?","Yes. Each staff member can have their own shift time and weekly off."),("Is my staff's salary private?","Yes. Only the owner and people you allow can see salary.")],
   bundle="Get Staff Attendance with reviews, loyalty and SEO tools in the Growth plan for ₹899/month."),
 "qr": dict(cls="p-qr", file="qr-menu.html", slug="qr-menu-6", name="QR Menu", short="Menu and table orders",
   tile="Guests scan, order and you see it on the kitchen board.",
   h1="A QR menu that takes orders at every table.",
   lede="Guests scan the QR on their table to see your menu with photos and order straight from their phone. Orders appear on your kitchen board with the table number. Change prices or hide sold-out items in seconds.",
   ticks=["<b>A QR for every table</b>, ready to print", "<b>Orders go to the kitchen board</b> with the table number", "<b>Change prices any time</b>, no reprinting menus"],
   feats=[("Menu with photos","Add items with photos, prices and veg/non-veg tags. Upload your whole menu from Excel."),("QR per table","Every table gets its own QR, so you always know where the order came from."),("Kitchen board","New orders pop up on the kitchen screen with a sound. Mark them ready and served."),("Sold out in one tap","Hide an item when it runs out. Bring it back when it's ready."),("Counter & takeaway QR","A QR for the counter and the door for takeaway orders."),("₹199 per 6 tables","Small café or big restaurant, you only pay for the tables you have.")],
   how=[("Upload your menu","Type it in or upload an Excel file. We can do it for you."),("Print the table QRs","Download all QR codes at once and stick them on your tables."),("Take orders","Guests order from their phone. The kitchen board shows every order.")],
   who=["Cafés","Restaurants","Bakeries","Hotels & homestays","Food courts","Cloud kitchens"],
   faq=[("How is the price worked out?","₹199 a month for up to 6 tables. 7 to 12 tables is ₹398, 13 to 18 is ₹597, and so on: ₹199 for every 6 tables."),("Do guests need an app?","No. They scan the QR with their phone camera and the menu opens in the browser."),("Can guests pay from the menu?","Guests order from the menu and pay at the counter as usual.")],
   bundle="The Pro plan includes the QR Menu for 6 tables, plus every other tool, for ₹1,699/month."),
}
ORDER = ["rev", "loy", "stf", "qr"]

SEO_TITLE = {
 "rev": "Get More Google Reviews: Review QR & Feedback | Branditude",
 "loy": "Digital Loyalty Card for Cafés, Salons & Shops | Branditude",
 "stf": "Staff Attendance & Salary App for Shops | Branditude",
 "qr":  "QR Code Menu with Table Ordering | Branditude",
}
SEO_LEAD = {
 "rev": "Get more 5-star Google reviews with a review QR and private feedback.",
 "loy": "A digital loyalty stamp card for cafés, salons and shops.",
 "stf": "Staff attendance with PIN check-in and automatic salary.",
 "qr":  "A contactless QR code menu with table ordering for restaurants.",
}

def phone(k):
    if k == "rev":
        s = '''<div class="bizhead"><div class="bizlogo">C</div><div><b>Chai Point Café</b><div class="sub">MG Road, Nagpur</div></div></div>
<h4 style="margin-top:6px">How was your visit today?</h4><div class="stars" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>
<div class="bubble">We wrote this for you, edit if you like:<br><b>“Loved the masala chai and the quick service. Staff were really friendly. Will come again!”</b></div>
<div class="sbtn b">Post on Google</div><div class="sub" style="text-align:center">Not happy? Tell the owner privately</div>
<div class="kpis" style="margin-top:auto"><div><b>4.8 ★</b><span>Google rating</span></div><div><b>+46</b><span>New reviews this month</span></div></div>'''
    elif k == "loy":
        s = '''<div class="sub">Hi Priya</div><h4>Your loyalty card</h4>
<div class="stamp-card"><b style="font-size:15px">Chai Point Café</b><div class="sub">7 of 10 visits</div>
<div class="stamps" aria-hidden="true">''' + '<i class="on">★</i>' * 7 + '<i></i><i></i><i class="gift">🎁</i></div></div>' + '''
<div class="bubble">3 more visits for a <b>free cold coffee</b></div>
<div class="bubble" style="display:flex;justify-content:space-between;align-items:center"><span>Birthday coupon<br><b>BDAY20 · 20% off</b></span><span class="tag-s t-ok">Valid</span></div>
<div class="sbtn" style="margin-top:auto">Show at the counter</div>'''
    elif k == "stf":
        rows = [("RK","#2f6bc4","Ravi Kumar","In 9:02 am","t-ok","On time"),("SN","#e5232b","Sunita Naik","In 9:18 am","t-late","18 min late"),("AM","#7c869f","Amit More","Leave today","t-off","Leave"),("PS","#5fa834","Pooja Shah","In 8:55 am","t-ok","On time")]
        s = '''<div class="sub">Today · Tuesday</div><h4>Staff attendance</h4><div class="kpis"><div><b>10</b><span>Present</span></div><div><b>2</b><span>Late</span></div></div>''' + \
            "".join(f'<div class="listrow"><span class="av" style="background:{c}">{i}</span><div class="g"><b>{n}</b><span>{t}</span></div><span class="tag-s {cl}">{tag}</span></div>' for i,c,n,t,cl,tag in rows) + \
            '<div class="sbtn" style="margin-top:auto">Salary slips for June are ready</div>'
    else:
        items = [("🍵","#fff1d6","Masala chai","Strong, with ginger","₹40"),("🥪","#e6f4dc","Bombay sandwich","Grilled, with chutney","₹110"),("🍟","#fde8e9","Peri peri fries","Crispy and spicy","₹90"),("🧋","#e3f2fc","Cold coffee","With ice cream","₹130")]
        s = '''<div style="display:flex;justify-content:space-between;align-items:center"><span class="chip-s">Table 4</span><span class="sub">Chai Point Café</span></div><h4>What would you like?</h4>
<div class="tabs-s"><span class="on">All</span><span>Chai</span><span>Snacks</span><span>Desserts</span></div>''' + \
            "".join(f'<div class="menu-it"><span class="ph" style="background:{bg}">{e}</span><div class="g"><b>{n}</b><span>{d}</span><div><em>{p}</em></div></div><span class="add-s"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg></span></div>' for e,bg,n,d,p in items) + \
            '<div class="cartbar"><span>2 items · ₹220</span><span>Send to kitchen</span></div>'
    return f'<div class="phone" aria-hidden="true"><div class="screen"><div class="sbar"><span>9:41</span><span>●●● 5G</span></div><div class="sc">{s}</div></div></div>'

ALT = {"rev":"A customer scans the review QR at a restaurant counter and gives five stars","loy":"A café customer shows her digital loyalty card with stamps on her phone",
       "stf":"A salon staff member checks in for her shift with a PIN on the reception tablet","qr":"A family scans the QR on their table to see the menu on a phone"}
def pic(k, cls="photo", eager=False):
    n = IMG.get(k)
    if not n: return ""
    return (f'<img class="{cls}" src="/assets/img/photos/{n}.jpg" srcset="/assets/img/photos/{n}-800.jpg 800w, /assets/img/photos/{n}.jpg 1280w" '
            f'sizes="{'(max-width:1200px) 100vw, 1140px' if cls == 'wide' else '(max-width:900px) 100vw, 560px'}" width="1280" height="853" alt="{ALT[k]}"{"" if eager else " loading=\"lazy\""} decoding="async">')
def stage(k):
    if IMG.get(k):
        return f'<div class="stage has-photo">{pic(k)}</div>'
    return f'<div class="stage">{phone(k)}</div>'

FONTS = '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,700;12..96,800&family=Figtree:wght@400;500;600;700;800&display=swap" rel="stylesheet">'

SITE = "https://scale.branditudeglobal.com"
PHONE = "+91-8855837148"
FAQ_ACC = []   # FAQ items rendered on the page being built (for FAQPage structured data)
PAGES = []     # paths written, for sitemap.xml
ORG = {"@type":"Organization","@id":SITE+"/#org","name":"Branditude","alternateName":"Branditude Global","url":SITE+"/",
       "logo":SITE+"/assets/img/branditude-logo.png","areaServed":"IN",
       "contactPoint":{"@type":"ContactPoint","telephone":PHONE,"contactType":"sales","areaServed":"IN","availableLanguage":["English","Hindi"]},
       "sameAs":["https://www.branditudeglobal.com/","https://www.instagram.com/branditude_global/","https://www.linkedin.com/company/branditudegobal/","https://www.facebook.com/profile.php?id=61563627973598"]}

def offer(name, desc, path, price):
    return {"@type":"SoftwareApplication","name":name,"description":desc,"url":SITE+path,"applicationCategory":"BusinessApplication",
            "operatingSystem":"Web, Android, iOS, Windows","provider":{"@id":SITE+"/#org"},
            "offers":{"@type":"Offer","price":str(price),"priceCurrency":"INR","url":SITE+path,
                      "priceSpecification":{"@type":"UnitPriceSpecification","price":str(price),"priceCurrency":"INR","unitText":"MONTH","valueAddedTaxIncluded":False}}}

def head(title, desc, theme="#ffffff", path="/", crumbs=None, extra=None):
    global FAQ_ACC
    url = SITE + path
    graph = [ORG]
    if path == "/":
        graph.append({"@type":"WebSite","@id":SITE+"/#site","name":"Branditude","url":SITE+"/","publisher":{"@id":SITE+"/#org"},"inLanguage":"en-IN"})
    graph.append({"@type":"WebPage","@id":url+"#page","url":url,"name":title,"description":desc,"inLanguage":"en-IN","isPartOf":{"@id":SITE+"/#site"},"about":{"@id":SITE+"/#org"}})
    if crumbs:
        graph.append({"@type":"BreadcrumbList","itemListElement":[{"@type":"ListItem","position":i+1,"name":n,"item":SITE+u} for i,(n,u) in enumerate([("Home","/")]+crumbs)]})
    graph += extra or []
    if FAQ_ACC:
        graph.append({"@type":"FAQPage","mainEntity":[{"@type":"Question","name":q,"acceptedAnswer":{"@type":"Answer","text":a}} for q,a in FAQ_ACC]})
    FAQ_ACC = []
    PAGES.append(path)
    ld = json.dumps({"@context":"https://schema.org","@graph":graph}, ensure_ascii=False).replace("</", "<\\/")
    t, d = html.escape(title), html.escape(desc)
    return f'''<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<script>if(/(access_token|error_description)=/.test(location.hash))location.replace("/app.html"+location.hash)</script>
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>{t}</title>
<meta name="description" content="{d}">
<meta name="robots" content="index, follow, max-image-preview:large">
<link rel="canonical" href="{url}">
<link rel="alternate" hreflang="en-IN" href="{url}"><link rel="alternate" hreflang="x-default" href="{url}">
<meta property="og:type" content="website"><meta property="og:site_name" content="Branditude"><meta property="og:locale" content="en_IN"><meta property="og:url" content="{url}">
<meta property="og:title" content="{t}"><meta property="og:description" content="{d}"><meta property="og:image" content="{SITE}/assets/img/branditude-logo.png"><meta property="og:image:alt" content="Branditude logo">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="{t}"><meta name="twitter:description" content="{d}"><meta name="twitter:image" content="{SITE}/assets/img/branditude-logo.png">
<script type="application/ld+json">{ld}</script>
<meta name="theme-color" content="{theme}">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" type="image/png" href="/assets/icons/favicon-64.png">
<link rel="apple-touch-icon" href="/assets/icons/apple-touch-icon.png">
<meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="Branditude">
<script src="/assets/js/pwa.js" defer></script>
{FONTS}
<link rel="stylesheet" href="/assets/css/store.css?v=10">
</head>'''

def header(cur=""):
    menu = "".join(f'<a href="/{P[k]["file"][:-5]}" class="{P[k]["cls"]}"{" aria-current=page" if cur==k else ""}><span class="dot" style="background:var(--soft);color:var(--cd)">{ICON[k]}</span><span><b>{P[k]["name"]}</b><span>{P[k]["short"]} · from <span data-price="{P[k]["slug"]}">{PRICE[P[k]["slug"]]}</span>/month</span></span></a>' for k in ORDER)
    return f'''<a class="skip" href="#main">Skip to content</a>
<header class="top" id="topbar"><div class="wrap">
  <a class="brand" href="/"><img src="/assets/img/branditude-mark.svg" alt="" width="40" height="35"><span>Branditude<small>Growth tools for local business</small></span></a>
  <nav class="nav" id="site-nav" aria-label="Main">
    <div class="drop"><button class="navbtn" type="button" aria-expanded="false">Products ▾</button><div class="drop-menu">{menu}</div></div>
    <a href="/restaurant"{" aria-current=page" if cur=="rest" else ""}>FoodieWoodie POS</a><a href="/gaming"{" aria-current=page" if cur=="game" else ""}>Gaming clubs</a><a href="/coaching"{" aria-current=page" if cur=="coach" else ""}>Coaching</a><a href="/school"{" aria-current=page" if cur=="school" else ""}>Schools</a><a href="/login" data-signin>Login</a>
  </nav>
  <div class="actions"><a class="btn line sm hide-m" href="/demo">Book a demo</a><a class="btn primary sm hide-m" href="/#plans">See prices</a><button class="menu-btn" id="menu-btn" type="button" aria-label="Menu" aria-expanded="false" aria-controls="site-nav"><span></span></button></div>
</div></header>'''

ENQ = '''<section class="enq" id="enquire" aria-labelledby="enq-h"><div class="wrap enq-in">
  <div class="enq-copy"><h2 id="enq-h">Contact us</h2><p>Leave your number and we'll call you back within working hours with a free demo, the right plan and a price for your business.</p>
  <ul><li>Free demo on your phone</li><li>We set everything up for you</li><li>No contract, stop any month</li></ul></div>
  <form class="enq-form" data-enquiry novalidate>
    <div class="enq-row"><label>Your name<input name="name" autocomplete="name" required maxlength="80"></label><label>Mobile number<input name="phone" type="tel" inputmode="tel" autocomplete="tel" required maxlength="16" placeholder="98765 43210"></label></div>
    <div class="enq-row"><label>Business name<input name="business" autocomplete="organization" maxlength="120"></label><label>City<input name="city" autocomplete="address-level2" maxlength="60"></label></div>
    <label>Interested in<select name="need"><option value="">Choose one</option><option>FoodieWoodie: restaurant POS</option><option>Restaurant app + delivery</option><option>Gaming zone software</option><option>School / college software</option><option>Coaching class software</option><option>Loyalty card</option><option>Google reviews</option><option>Staff attendance & salary</option><option>QR menu</option><option>Not sure yet</option></select></label>
    <label>Message (optional)<textarea name="message" rows="2" maxlength="600"></textarea></label>
    <button class="btn primary block" type="submit">Request a call back</button><p class="enq-msg" role="status" aria-live="polite"></p>
  </form></div></section>
'''

def footer():
    prods = "".join(f'<a href="/{P[k]["file"][:-5]}">{P[k]["name"]}</a>' for k in ORDER)
    return ENQ + f'''<footer><div class="wrap">
  <div><img class="flogo" src="/assets/img/branditude-logo-light.png" alt="Branditude, correct attitude for your brand" width="150" height="101"><p>Simple growth tools for cafés, salons, clinics, gyms and shops across India.</p><p data-year style="margin-top:14px"></p></div>
  <div><b>Products</b>{prods}<a href="/gaming">Gaming club software</a><a href="/coaching">Coaching class software</a><a href="/school">School management software</a><a href="/restaurant">FoodieWoodie restaurant POS</a><a href="/restaurant-app">Restaurant app + delivery</a></div>
  <div><b>Who it's for</b><a href="/for/restaurants">Restaurants</a><a href="/for/cafes">Cafés</a><a href="/for/salons">Salons & spas</a><a href="/for/clinics">Clinics & dentists</a><a href="/for/gyms">Gyms</a><a href="/for/retail-shops">Retail shops</a><a href="/coaching">Coaching classes</a><a href="/school">Schools</a><a href="/nagpur">Nagpur</a></div>
  <div><b>Company</b><a href="/#plans">Plans & prices</a><a href="/#faq">FAQ</a><a href="#enquire">Contact us</a><a href="/guides/">Guides</a><a href="/refer">Refer a business</a><a href="https://www.branditudeglobal.com/" target="_blank" rel="noopener">Branditude Global (agency)</a><a href="/privacy">Privacy policy</a></div>
  <div><b>Already a client?</b><a href="/login" data-signin>Login to dashboard</a><a href="#" data-install>Install the app</a><a href="/download/BranditudeGrowth-Windows.zip">Windows app</a></div>
</div></footer>
<a class="wa-float" id="wa-float" data-wa="Hi Branditude! I'd like to know more and book a free demo." href="https://wa.me/918855837148?text=Hi%20Branditude!%20I%27d%20like%20to%20know%20more%20and%20book%20a%20free%20demo." target="_blank" rel="noopener" aria-label="Chat with Branditude on WhatsApp"><svg viewBox="0 0 32 32" aria-hidden="true"><path fill="currentColor" d="M16 3C8.8 3 3 8.7 3 15.8c0 2.5.7 4.9 2 7L3 29l6.4-2c2 1.1 4.3 1.7 6.6 1.7 7.2 0 13-5.7 13-12.8S23.2 3 16 3zm0 23.4c-2.1 0-4.1-.6-5.9-1.7l-.4-.3-3.8 1.2 1.2-3.7-.3-.4c-1.2-1.8-1.8-3.8-1.8-5.9C5 10 9.9 5.2 16 5.2S27 10 27 15.9 22.1 26.4 16 26.4zm6-7.8c-.3-.2-2-1-2.3-1.1-.3-.1-.5-.2-.8.2l-1 1.3c-.2.2-.4.3-.7.1-.3-.2-1.4-.5-2.6-1.6-1-.9-1.6-1.9-1.8-2.2-.2-.3 0-.5.1-.7l.5-.6c.2-.2.2-.4.3-.6.1-.2 0-.4 0-.6l-1-2.5c-.3-.7-.6-.6-.8-.6h-.7c-.2 0-.6.1-.9.4-.3.3-1.2 1.2-1.2 2.9s1.2 3.4 1.4 3.6c.2.2 2.4 3.7 5.9 5.1 2.9 1.1 3.5.9 4.1.8.6-.1 2-.8 2.3-1.6.3-.8.3-1.5.2-1.6-.1-.2-.3-.3-.6-.4z"/></svg><span>WhatsApp us</span></a>
<div id="checkout-root"></div>
<script type="module" src="/assets/js/store.js?v=11"></script>
</body>
</html>'''

def faq(items):
    FAQ_ACC.extend(items)
    return "".join(f'<details><summary>{html.escape(q)}</summary><p>{html.escape(a)}</p></details>' for q, a in items)

CONTACT = '''<section class="contact" id="contact"><div class="wrap">
  <div><h2>Not sure what you need?</h2><p class="lede" style="margin-top:16px">Tell us about your business on WhatsApp. We'll suggest the right product or plan and set it up with you. We usually reply within an hour in working hours.</p>
  <div class="row-cta"><a class="btn wa" data-wa="Hi Branditude, I'd like to know which product fits my business." href="https://wa.me/918855837148" target="_blank" rel="noopener">Chat on WhatsApp</a><a class="btn line" href="/demo">Book a free demo</a></div></div>
  <div class="cinfo" data-cinfo></div></div></section>'''

def home():
    tiles = "".join(f'<a class="pick {P[k]["cls"]}" href="/{P[k]["file"][:-5]}"><span class="dot">{ICON[k]}</span><b>{P[k]["name"]}</b><span>{P[k]["tile"]}</span><i>From <span data-price="{P[k]["slug"]}">{PRICE[P[k]["slug"]]}</span>/month</i></a>' for k in ORDER)
    rows = ""
    for i, k in enumerate(ORDER):
        p = P[k]
        ticks = "".join(f"<li><span>{t}</span></li>" for t in p["ticks"])
        rows += f'''<div class="prod {p["cls"]}{" flip" if i % 2 else ""}" id="{p["slug"]}">{stage(k)}
  <div><span class="kicker"><span class="dot" style="background:var(--c);color:#fff;width:32px;height:32px;border-radius:10px">{ICON[k]}</span>{p["name"]}</span>
  <h2>{p["h1"]}</h2><p class="lede" style="margin-top:16px">{p["lede"]}</p><ul class="ticks">{ticks}</ul>
  <div class="price-line"><b class="num" data-price="{p["slug"]}">{PRICE[p["slug"]]}</b><span data-per>/month</span>{"<span>for up to 6 tables</span>" if k=="qr" else ""}</div>
  <div class="row-cta"><button class="btn primary" data-buy="{p["slug"]}">Buy {p["name"]}</button><a class="btn line" href="/{p["file"][:-5]}">See how it works</a></div></div></div>'''
    body = f'''<body data-page="home">
{header()}
<main id="main">
<section class="hero"><div class="wrap">
  <div><h1>Everything your shop needs to grow, from ₹199 a month.</h1>
  <p class="lede">Get more Google reviews, bring customers back with a digital loyalty card, track staff attendance and salary, and take orders from a QR menu. Buy just the one you need, or save with a plan.</p>
  <div class="cta"><a class="btn primary" href="#products">Pick a product</a><a class="btn line" href="#plans">See plans</a></div>
  <p class="trust"><span>{ICON["check"]}Set up for you in 48 hours</span><span>{ICON["check"]}Pay monthly, cancel any month</span><span>{ICON["check"]}UPI, cards & netbanking</span><span data-trial hidden></span></p></div>
  <div><p class="picker-h">Choose what you need</p><div class="picker">{tiles}</div></div>
</div></section>

<section id="products" style="padding-top:24px"><div class="wrap">
  <div class="sec-head"><h2>Four tools. Buy one, or all of them.</h2><p class="lede">Each one works on its own, on any phone. Start with the one that matters most to you today.</p></div>
  {rows}
</div></section>

<section style="padding-top:0"><div class="wrap">
  <div class="sec-head"><h2>Up and running in two days</h2></div>
  <div class="steps"><div class="step"><h3>Choose and pay online</h3><p>Pick a product or plan and pay by UPI, card or netbanking. It takes two minutes.</p></div>
  <div class="step"><h3>We set it up with you</h3><p>Our team adds your logo, menu, staff and rewards, and sends you the QR codes to print.</p></div>
  <div class="step"><h3>Start using it</h3><p>Put the QR on your counter. Everything runs from your dashboard on your phone.</p></div></div>
</div></section>

<section style="padding-top:0"><div class="wrap"><div class="rest-band p-rest">
  <div><span class="kicker"><span class="dot" style="background:var(--c);color:#fff;width:32px;height:32px;border-radius:10px">{ICON["rest"]}</span>For restaurants <span class="new-tag">New</span></span>
  <h2>Your own food ordering app. Riders on tap.</h2><p class="lede" style="margin-top:14px">Take delivery orders on your own app with 0% commission. Orders come to you, and the fastest delivery partner at a fair price is booked for you.</p>
  <div class="row-cta"><a class="btn primary" href="/restaurant-app">See how it works</a><a class="btn line" data-wa="Hi Branditude, I'd like a free demo of the restaurant ordering app with partner delivery." href="https://wa.me/918855837148" target="_blank" rel="noopener">Book a free demo</a></div></div>
  <div><span style="font-weight:700;color:var(--ink-3)">No setup fee</span><div class="big">₹3,999<span style="font-size:20px;color:var(--ink-3)">/month</span></div><p class="muted" style="font-size:14px">Website + web app + Porter delivery + full POS. Play Store / App Store app only if you want it: ₹29,999 once.</p></div>
</div></div></section>

<section class="plans-sec" id="plans"><div class="wrap">
  <div class="sec-head c"><h2>Need more than one? A plan costs less.</h2><p class="lede" style="margin:16px auto 0">Plans bundle the tools together for less than buying them separately. Pay yearly and get 2 months free.</p>
  <div class="bill-toggle" role="group" aria-label="Billing"><button type="button" data-bill="monthly" aria-pressed="true">Monthly</button><button type="button" data-bill="yearly" aria-pressed="false">Yearly <em>2 months free</em></button></div></div>
  <p class="trial-pill" data-trialnote hidden></p>
  <div class="plans" data-plans="main"><p class="muted">Loading prices…</p></div>
  <div class="addons"><div class="head"><h3>Add anything to your plan</h3><p>Every tool can be added to a plan on its own, from Plan & services in your dashboard.</p></div><div class="ad-list" data-addons></div></div>
  <p class="gst-note" data-gst>Prices are in Indian rupees.</p>
</div></section>

<section class="gaming" id="gaming"><div class="wrap">
  <div class="sec-head"><span class="kicker" style="color:#9fe07a"><span class="dot" style="background:#7cc242;color:#10200a;width:32px;height:32px;border-radius:10px">{ICON["game"]}</span>For gaming clubs</span><h2>Run a gaming café? It has its own two plans.</h2><p class="lede" style="margin-top:16px">Live timers for every PS5, PC, VR and pool table, LP splits, happy-hour pricing, snacks and bills. Everything is included in the plan.</p></div>
  <div class="g-feats"><div><b>Live station timers</b><span>No double bookings, from any staff phone</span></div><div><b>LP (loser pays)</b><span>Split every game, bill each player</span></div><div><b>Happy hours</b><span>Prices by day and time, minute by minute</span></div><div><b>Bills & snacks</b><span>Cash, UPI, card, split or pay later</span></div></div>
  <div class="plans" data-plans="gaming"></div>
  <div class="row-cta"><a class="btn line" style="background:transparent;color:#fff;box-shadow:inset 0 0 0 1.5px #4a5577" href="/gaming">See everything for gaming clubs</a></div>
</div></section>

<section style="padding-bottom:0"><div class="wrap"><div class="sec-head"><h2>Built for your kind of business</h2></div>
  <div class="ind-links"><a class="ind-link" href="/for/restaurants">Restaurants</a><a class="ind-link" href="/for/cafes">Cafés</a><a class="ind-link" href="/for/salons">Salons & spas</a><a class="ind-link" href="/for/clinics">Clinics & dentists</a><a class="ind-link" href="/for/gyms">Gyms</a><a class="ind-link" href="/for/retail-shops">Retail shops</a></div>
  <p style="margin-top:16px">New to reviews? Read <a href="/guides/how-to-get-more-google-reviews">how to get more Google reviews</a>.</p></div></section>

<section id="faq"><div class="wrap">
  <div class="sec-head"><h2>Questions owners ask us</h2></div>
  <div class="faq">{faq([
    ("Can I buy just one product?","Yes. Review & Feedback, Loyalty Card, Staff Attendance and QR Menu are each sold on their own. You can add more later or move to a plan any time."),
    ("Is there a contract?","No. Pay monthly and stop any month, or pay yearly and get 2 months free."),
    ("Who sets it up?","We do, with you. Within 48 hours we add your logo, menu, staff and rewards, and send you QR codes to print."),
    ("Do my customers need to download an app?","No. Customers scan a QR and everything opens in their phone's browser."),
    ("How do WhatsApp messages work?","Reminders and offers go out on WhatsApp from a verified business number. Messages use WhatsApp credits, which you top up in the app."),
    ("How do I pay?","Online through Razorpay: UPI (GPay, PhonePe, Paytm), debit or credit card, netbanking or wallets. It switches on as soon as you pay."),
    ("Is my customer data safe?","Your data is private to your business. We never message your customers unless you ask, and you can export or delete it any time.")])}</div>
</div></section>
{CONTACT}
</main>
<div class="mbar" id="mbar" aria-hidden="true"><a class="btn line" href="#plans">See prices</a><a class="btn wa" data-wa="Hi Branditude, I'd like to know more." href="https://wa.me/918855837148" target="_blank" rel="noopener">WhatsApp us</a></div>
{footer()}'''
    return head("More Google Reviews, Loyalty Card & QR Menu | Branditude", "Get more Google reviews, a digital loyalty card, staff attendance & salary, and a QR menu with table orders for cafés, salons, clinics, gyms and shops in India. From ₹199/month, set up in 48 hours.", path="/", extra=[offer(P[k]["name"], P[k]["tile"], "/"+P[k]["file"][:-5], {"rev":199,"loy":199,"stf":199,"qr":199}[k]) for k in ORDER]) + "\n" + body

def product(k):
    p = P[k]
    feats = "".join(f'<div class="feat {p["cls"]}"><span class="dot">{ICON[k]}</span><h3>{html.escape(t)}</h3><p>{html.escape(d)}</p></div>' for t, d in p["feats"])
    how = "".join(f'<div class="step"><h3>{html.escape(t)}</h3><p>{html.escape(d)}</p></div>' for t, d in p["how"])
    who = "".join(f"<span>{html.escape(w)}</span>" for w in p["who"])
    ticks = "".join(f"<li><span>{t}</span></li>" for t in p["ticks"])
    if k == "qr":
        buy = '''<div class="tables" data-tables><label id="tl">Your tables</label><div class="stepper" role="group" aria-labelledby="tl"><button type="button" data-tstep="-1" aria-label="Fewer tables">−</button><output data-tables-out>Up to 6 tables</output><button type="button" data-tstep="1" aria-label="More tables">+</button></div></div>
<div class="row"><div class="amt"><b class="num" data-tables-price>₹199</b> <span data-tables-per>/month</span></div><button class="btn primary" data-tables-buy data-buy="qr-menu-6">Get QR Menu</button></div>
<p class="trial-pill" data-trialnote hidden></p>
<p class="note">₹199 a month for every 6 tables. Pay yearly and get 2 months free.</p>'''
    else:
        buy = f'''<div class="row"><div class="amt"><b class="num" data-price="{p["slug"]}">{PRICE[p["slug"]]}</b> <span data-per>/month</span></div><button class="btn primary" data-buy="{p["slug"]}">Buy {p["name"]}</button></div>
<p class="trial-pill" data-trialnote hidden></p>
<p class="note">Pay monthly, cancel any month. Pay yearly and get 2 months free.</p>'''
    toggle = '<div class="bill-toggle" role="group" aria-label="Billing" style="margin:0 0 14px"><button type="button" data-bill="monthly" aria-pressed="true">Monthly</button><button type="button" data-bill="yearly" aria-pressed="false">Yearly <em>2 months free</em></button></div>'
    others = "".join(f'<a class="pick {P[o]["cls"]}" href="/{P[o]["file"][:-5]}"><span class="dot">{ICON[o]}</span><b>{P[o]["name"]}</b><span>{P[o]["tile"]}</span><i>From <span data-price="{P[o]["slug"]}">{PRICE[P[o]["slug"]]}</span>/month</i></a>' for o in ORDER if o != k)
    shot = f'<section style="padding-top:0"><div class="wrap"><figure class="wide-shot">{pic(k, "wide")}</figure></div></section>' if IMG.get(k) else ""
    body = f'''<body data-page="product" class="{p["cls"]}">
{header(k)}
<main id="main">
<section class="phero {p["cls"]}"><div class="wrap">
  <div class="txt"><p class="crumbs"><a href="/">Home</a> / <a href="/#products">Products</a> / {p["name"]}</p>
  <span class="kicker"><span class="dot" style="background:var(--c);color:#fff;width:32px;height:32px;border-radius:10px">{ICON[k]}</span>{p["name"]}</span>
  <h1 style="font-size:clamp(38px,5.4vw,64px)">{p["h1"]}</h1><p class="lede" style="margin-top:18px">{p["lede"]}</p>
  <div class="buybox">{toggle}{buy}</div></div>
  {phone(k)}
</div></section>

<section class="after-hero {p["cls"]}"><div class="wrap">
  <div class="sec-head"><h2>What you get</h2><ul class="ticks">{ticks}</ul></div>
  <div class="feat-grid">{feats}</div>
</div></section>
{shot}
<section style="padding-top:0"><div class="wrap">
  <div class="sec-head"><h2>How it works</h2></div><div class="steps">{how}</div>
  {video(p["file"][:-5], "Watch: how " + p["name"] + " works (40 seconds)")}
  <div style="margin-top:40px"><h3>Made for</h3><div class="who">{who}</div></div>
</div></section>

<section style="padding-top:0"><div class="wrap">
  <div class="sec-head"><h2>What happens after you sign up</h2></div>
  <ol class="timeline">
    <li><b>Today</b><span>Sign up in 2 minutes and start your free trial, or pay by UPI, card or netbanking. Your dashboard opens straight away.</span></li>
    <li><b>Within 48 hours</b><span>Our team calls you on WhatsApp, adds your logo and details, and sends you the QR codes to print.</span></li>
    <li><b>Day 2 onwards</b><span>Put the QR on your counter and start. Everything runs from your dashboard on your phone.</span></li>
    <li><b>Any time</b><span>Questions? WhatsApp us on +91 88558 37148, Monday to Saturday, 10 am to 7 pm.</span></li>
  </ol>
</div></section>

<section style="padding-top:0"><div class="wrap"><div class="bundle"><div><h2 style="font-size:clamp(26px,3vw,36px)">Want more than one tool?</h2><p>{p["bundle"]} Plans always cost less than buying the tools separately.</p></div>
  <div class="row-cta" style="margin:0"><a class="btn primary" href="/#plans">Compare plans</a><button class="btn line" data-buy="{p["slug"]}">Just {p["name"]}</button></div></div></div></section>

<section style="padding-top:0"><div class="wrap"><div class="sec-head"><h2>Questions about {p["name"]}</h2></div><div class="faq">{faq(p["faq"] + [("Who sets it up?","We do, with you, within 48 hours of payment."),("Can I cancel?","Yes. Monthly plans stop at the end of the month you've paid for.")])}</div></div></section>

<section style="padding-top:0"><div class="wrap"><div class="sec-head"><h2>Our other tools</h2></div><div class="picker" style="grid-template-columns:repeat(auto-fit,minmax(240px,1fr))">{others}</div></div></section>
{CONTACT}
</main>
<div class="mbar" id="mbar" aria-hidden="true"><button class="btn primary" data-buy="{p["slug"]}">Buy · <span data-price="{p["slug"]}">{PRICE[p["slug"]]}</span></button><a class="btn wa" data-wa="Hi Branditude, I'd like to know more about {p["name"]}." href="https://wa.me/918855837148" target="_blank" rel="noopener">WhatsApp</a></div>
{footer()}'''
    desc = f'{SEO_LEAD[k]} {p["tile"]} From ₹{ {"rev":199,"loy":199,"stf":199,"qr":199}[k] }/month, set up for you in 48 hours.'
    path = "/" + p["file"][:-5]
    return head(SEO_TITLE[k], desc, path=path, crumbs=[(p["name"], path)], extra=[offer(p["name"], desc, path, {"rev":199,"loy":199,"stf":199,"qr":199}[k])]) + "\n" + body

def gaming():
    feats = [("Live station timers","Start, pause, add time and move stations from any staff phone. No double bookings."),("LP (loser pays) matches","Player names, a split after every game, the winner noted, and each player's share on the bill."),("15-minute warning","Staff get a popup before booked time ends, with one-tap extend or a WhatsApp reminder."),("Happy hours & Sunday prices","Prices by day and time, worked out minute by minute, so a session across 4 pm is billed right."),("Snacks & stock","Drinks and snacks on the same bill, stock counted, low-stock alerts."),("Bills your way","Cash, UPI, card, split or pay later. Thermal and A4 bills with a UPI pay link.")]
    fg = "".join(f'<div class="feat"><span class="dot" style="background:#eaf6e1;color:#3d7a1c">{ICON["game"]}</span><h3>{t}</h3><p>{d}</p></div>' for t, d in feats)
    body = f'''<body data-page="gaming">
{header("game")}
<main id="main">
<section class="hero gaming" style="padding:72px 0 88px"><div class="wrap" style="grid-template-columns:1fr">
  <div><span class="kicker" style="color:#9fe07a"><span class="dot" style="background:#7cc242;color:#10200a;width:32px;height:32px;border-radius:10px">{ICON["game"]}</span>Gaming club software</span>
  <h1 style="color:#fff;max-width:16ch">Run your gaming café from one phone.</h1>
  <p class="lede" style="margin-top:20px">Live timers for every PS5, Xbox, PC, VR, racing sim and pool table. LP matches split game by game, happy-hour pricing, snacks and bills, all in one app. We set it up for you.</p>
  <div class="cta"><a class="btn primary" href="#gplans">See the 2 plans</a><a class="btn line" style="background:transparent;color:#fff;box-shadow:inset 0 0 0 1.5px #4a5577" href="/demo?for=gaming">Book a free demo</a></div></div>
</div></section>
<section><div class="wrap"><div class="sec-head"><h2>Everything a gaming club runs on</h2></div><div class="feat-grid">{fg}</div>
  {video("gaming", "Watch: how the Gaming Club software works (40 seconds)")}</div></section>
<section class="gaming" id="gplans"><div class="wrap">
  <div class="sec-head"><h2>Two plans. Everything included.</h2><p class="lede" style="margin-top:16px">No add-ons to work out. Pick the plan that fits and you're done.</p>
  <div class="bill-toggle" role="group" aria-label="Billing"><button type="button" data-bill="monthly" aria-pressed="true">Monthly</button><button type="button" data-bill="yearly" aria-pressed="false">Yearly <em>2 months free</em></button></div></div>
  <p class="trial-pill" data-trialnote hidden></p>
  <div class="plans" data-plans="gaming"><p class="muted">Loading prices…</p></div>
  <p class="gst-note" data-gst style="color:#8d97b3"></p>
</div></section>
<section id="faq"><div class="wrap"><div class="sec-head"><h2>Questions from club owners</h2></div><div class="faq">{faq([
  ("Which stations does it support?","PS5, Xbox, PC, VR, racing sims, pool and snooker tables, or anything you charge by time."),
  ("Can staff use their own phones?","Yes. Each staff member gets a login with only the permissions they need."),
  ("What's the difference between the plans?","Game Club has everything to run the floor. Premium adds WhatsApp bills and reminders, loyalty cards, birthday offers and staff salary."),
  ("Is there a contract?","No. Pay monthly and stop any month, or pay yearly and get 2 months free.")])}</div></div></section>
{CONTACT}
</main>
<div class="mbar" id="mbar" aria-hidden="true"><a class="btn primary" href="#gplans">See plans</a><a class="btn wa" data-wa="Hi Branditude, I'd like a demo of the Gaming Club software." href="https://wa.me/918855837148" target="_blank" rel="noopener">WhatsApp</a></div>
{footer()}'''
    return head("Gaming Café Software: Timers & LP Billing | Branditude", "Live station timers, LP (loser pays) splits, happy-hour pricing, snacks and bills for gaming cafés. Two plans from ₹850/month.", "#0e1426", path="/gaming", crumbs=[("Gaming club software","/gaming")], extra=[offer("Gaming club software","Station timers, LP billing, happy-hour pricing and bookings for gaming cafés.","/gaming",850)]) + "\n" + body

def coaching():
    feats = [
      ("Batches & timetable", "Days, time, teacher, room and seats for every batch, and a weekly timetable on one screen."),
      ("Admissions in a minute", "Student and parent's WhatsApp number, batches and a per-student fee for concessions. Admission numbers are given for you."),
      ("Fees that raise themselves", "Monthly, every 3 months or one-time fees are raised on your due date. Part payments, numbered receipts and a list of who owes what."),
      ("Fee reminders in one tap", "Remind a parent on WhatsApp with the amount due and your UPI ID, straight from the due list."),
      ("Attendance in seconds", "Everyone starts present; tap the absentees and save. Then message each absent student's parent in one tap. Month register with % per student."),
      ("Enquiries & demo classes", "Every enquiry with its source, follow-up date and demo date. Admit in one tap when they join."),
      ("Tests, marks & rank", "Enter marks for a test and see each student's rank and the class average. Send every parent their child's result on WhatsApp."),
      ("A page for every parent", "A private link with attendance %, test results, fees due with a UPI pay button, timetable and receipts. No app or login for parents."),
      ("Front desk without the fees", "Give staff the front desk (students, attendance, enquiries, tests) and keep fees and receipts to people you choose."),
      ("Online admission form", "Your own admission link and QR. Students fill it on the phone and land in Enquiries with a follow-up date."),
      ("Hindi, English & 9 more languages", "The student app and parent link in Hindi, English, Marathi, Gujarati, Bengali, Tamil, Telugu, Kannada, Malayalam, Punjabi or Urdu. WhatsApp messages go in the parent's language too."),
      ("Automatic WhatsApp & SMS", "Absent alerts, fee reminders with a pay link, results, homework and birthday wishes go out by themselves. SMS for parents not on WhatsApp (credits extra)."),
      ("Documents & scholarships", "Birth certificate, Aadhaar and previous TC stored per student. Scholarships and waivers adjusted against fees automatically."),
      ("Sign in with Google", "Teachers, staff and parents sign in with one tap. No passwords to forget."),
      ("Teacher attendance & salary", "Teachers check in on their phone. Salary works itself out from attendance, with advances and deductions. (Pro)"),
      ("Reward points & referrals", "Students earn points for paying on time and for bringing friends, and redeem them on fees. (Pro)"),
      ("Accounts & GST", "Fees, rent, salaries and expenses in one place, with profit and GST reports. (Pro)"),
      ("Chat with teachers", "One-to-one chat between students or parents and teachers, plus batch groups for doubts. (Pro)"),
      ("Posters & coupons", "Ready posters for results, admissions and festivals with your logo, and discount coupons for courses. (Pro)"),
      ("WhatsApp AI follow-ups", "AI answers enquiries on WhatsApp about fees, timings and batches, and books demo classes. (Pro)"),
      ("Hiring teachers", "Openings, applications and interviews; hired teachers move straight into staff. (Pro)"),
      ("Syllabus & lesson plans", "Chapters per batch; teachers mark what was taught, you see completion %. (Pro)"),
      ("Your own website & web app", "A website and web app under your institute's name with fees, notes, tests and push notifications, included in Premium. Android & iPhone app on Play Store / App Store: ₹4,999 one-time, optional."),
      ("Online tests & test series", "MCQ and written tests on the phone with a timer, auto marks, rank and topic-wise analysis. Sell test series to outside students under your brand. (Premium)"),
      ("AI paper checking", "Photograph answer sheets; AI marks each answer against your model answer with step-wise scores and feedback. Teachers review before it's final. (Premium)"),
      ("Question paper maker", "Pick chapters, marks and difficulty; get a printable paper with answers from our question bank. (Premium)"),
      ("Notes, videos & live classes", "Notes and recorded lectures by batch, live classes with recording, flashcards and practice questions. (Premium)"),
    ]
    fg = "".join(f'<div class="feat"><span class="dot" style="background:#e9eefc;color:#2f4fb8">{ICON["grad"]}</span><h3>{t}</h3><p>{d}</p></div>' for t, d in feats)
    pains = [("Parents forget to pay, and asking is awkward", "The due list shows who owes what, with a one-tap WhatsApp reminder carrying the amount and your UPI ID. Parents can pay from their own page."),
             ("Attendance lives in a register", "Mark a batch in seconds on the phone. Absent students' parents hear the same day, and the month register works itself out."),
             ("Enquiries slip through the cracks", "Every call and walk-in becomes an enquiry with a follow-up date, so demo classes turn into admissions."),
             ("Parents keep asking how their child is doing", "Send results after every test, and give each parent a link with attendance, marks and fees in one place.")]
    pg = "".join(f'<div class="feat"><h3>{t}</h3><p>{d}</p></div>' for t, d in pains)
    body = f'''<body data-page="coaching">
{header("coach")}
<main id="main">
<section class="hero" style="padding:72px 0 88px;background:linear-gradient(180deg,#eef2fd,#fff)"><div class="wrap" style="grid-template-columns:1fr">
  <div><span class="kicker" style="color:#2f4fb8"><span class="dot" style="background:#2f4fb8;color:#fff;width:32px;height:32px;border-radius:10px">{ICON["grad"]}</span>Coaching & tuition class software</span>
  <h1 style="max-width:18ch">Fees on time, attendance in seconds, parents kept in the loop.</h1>
  <p class="lede" style="margin-top:20px">For coaching centres, tuition classes and academies. Batches, admissions, fees with receipts, attendance, tests, teacher salary and accounts, up to your own Android and iPhone app with online test series and AI paper checking. In Hindi, English and 9 more languages. We set it up for you.</p>
  <div class="cta"><a class="btn primary" href="#cplans">See the 3 plans</a><a class="btn line" href="/demo?for=coaching">Book a free demo</a></div></div>
</div></section>
<section><div class="wrap"><div class="sec-head"><h2>What it fixes</h2></div><div class="feat-grid">{pg}</div></div></section>
<section style="background:#f7f8fc"><div class="wrap"><div class="sec-head"><h2>Everything a class runs on</h2></div><div class="feat-grid">{fg}</div></div></section>
<section id="cplans"><div class="wrap">
  <div class="sec-head"><h2>Three plans. No per-student charges.</h2><p class="lede" style="margin-top:16px">Coaching Classes runs your students, fees and attendance. Pro adds teacher salary, accounts and reward points. Premium gives you your own app, online test series and AI paper checking.</p>
  <div class="bill-toggle" role="group" aria-label="Billing"><button type="button" data-bill="monthly" aria-pressed="true">Monthly</button><button type="button" data-bill="yearly" aria-pressed="false">Yearly <em>2 months free</em></button></div></div>
  <p class="trial-pill" data-trialnote hidden></p>
  <div class="plans" data-plans="coaching"><p class="muted">Loading prices…</p></div>
  <p class="gst-note" data-gst></p>
  <p class="xtra"><b>Extra, only if you use them:</b> WhatsApp message credits (≈₹1.20–1.45 per promotional message, ₹0.16–0.19 per fee reminder or alert) · SMS credits · online fee payment charges of your payment gateway · AI paper checking beyond the pages included in Premium · Play Store / App Store app ₹4,999 one-time (website + web app are included in Premium).</p>
</div></section>
<section id="faq"><div class="wrap"><div class="sec-head"><h2>Questions from class owners</h2></div><div class="faq">{faq([
  ("Do parents need to install an app?", "No. Each parent gets a private link that opens in the phone's browser, with attendance, marks, fees due and receipts."),
  ("Are WhatsApp messages sent automatically?", "Today every message is one tap: the app opens WhatsApp with the message ready for that parent, from your own number. There's no per-message charge for these."),
  ("Can I give a discount to some students?", "Yes. Set a different fee per student in a batch, or apply a discount or waiver on any fee."),
  ("Can my receptionist see fees?", "Only if you allow it. The front desk and Fees & receipts are separate permissions."),
  ("Does it work for music, dance or sports academies?", "Yes. Anything with batches, monthly fees and attendance works the same way."),
  ("Is there a contract?", "No. Pay monthly and stop any month, or pay yearly and get 2 months free.")])}</div></div></section>
{CONTACT}
</main>
<div class="mbar" id="mbar" aria-hidden="true"><a class="btn primary" href="#cplans">See plans</a><a class="btn wa" data-wa="Hi Branditude, I'd like a demo of the coaching class software." href="https://wa.me/918855837148" target="_blank" rel="noopener">WhatsApp</a></div>
{footer()}'''
    return head("Coaching Class Software: Fees, Attendance & Parent App | Branditude", "Fees, attendance, tests, teacher salary, your own app, online test series and AI paper checking for coaching classes in India. Three plans from ₹499/month.", "#ffffff", path="/coaching", crumbs=[("Coaching class software","/coaching")], extra=[offer("Coaching class software","Batches, fees with receipts, attendance, enquiries, tests and a parent page for coaching classes.","/coaching",499)]) + "\n" + body

def school():
    feats = [
      ("Classes, sections & academic year", "Nursery to Class 12 with sections, class teachers and roll numbers. At year end, promote everyone in one click; students who repeat stay back and Class 12 passes out."),
      ("Fee structure that raises itself", "Tuition, admission, annual, exam and lab fees with the months they fall due and the classes they apply to. Every instalment is raised on time for every student."),
      ("Concessions & late fees", "Sibling, staff ward, merit or RTE discounts per student. A late fee is added once a fee is overdue by the days you choose."),
      ("Parents pay online", "Parents pay from their link by UPI, card or net banking into your own Razorpay account. The receipt appears instantly; cash and cheque receipts too."),
      ("Attendance with parent alerts", "Mark a section in seconds. Absent students' parents get a WhatsApp in one tap. Month register with % per student."),
      ("Exams & report cards", "Enter marks per subject and term. Report cards with totals, %, CBSE-style grades, rank and teacher's remarks build themselves, ready to print or share."),
      ("Homework & circulars", "Post homework for a section or a notice for the whole school. Parents see it on their link and you can WhatsApp it in a tap."),
      ("Transport", "Bus routes with stops, pickup times and driver details. The bus fee is raised every month for students on that bus."),
      ("Certificates & ID cards", "Numbered transfer, bonafide and character certificates in one click. Print student ID cards with photo, blood group and a QR code."),
      ("Admissions desk", "Every admission enquiry with its source and follow-up date, so walk-ins in admission season turn into admissions."),
      ("A link for every parent", "Attendance, marks, report card, homework, bus details, fees due and receipts on one private page. No app to install, no login."),
      ("Staff see only their part", "Give teachers attendance, homework and marks. Keep fees and receipts to the accounts desk."),
      ("Automatic timetable & substitutes", "The timetable generator builds the whole school's period-wise timetable; edit by hand with clashes flagged, and a free teacher is picked as substitute when someone is absent."),
      ("Hindi, English & 9 more languages", "The parent link and app in Hindi, English, Marathi, Gujarati, Bengali, Tamil, Telugu, Kannada, Malayalam, Punjabi or Urdu. WhatsApp messages go in the parent's language too."),
      ("Automatic WhatsApp & SMS", "Absent alerts, fee reminders with a pay link, results, homework and birthday wishes go out by themselves. SMS for parents not on WhatsApp (credits extra)."),
      ("Documents & scholarships", "Birth certificate, Aadhaar and previous TC stored per student. Scholarships and waivers adjusted against fees automatically."),
      ("Sign in with Google", "Teachers, staff and parents sign in with one tap. No passwords to forget."),

      ("Library", "Book catalogue with barcodes, issue and return in two taps, due dates, fines and overdue reminders."),
      ("Calendar, events & PTM", "Holidays and events for the year, PTM slots parents book from their link, and an event photo gallery."),
      ("Online admission form", "Your own admission link and QR. Parents fill details, upload documents and pay the registration fee online."),
      ("Visitors & gate pass", "Visitor book, early pick-up gate pass with the parent's OTP, and student leave applications."),
      ("Staff attendance & salary", "Teachers check in by QR, phone or biometric machine. Salary works itself out from attendance. (Pro)"),
      ("Accounts & GST", "Fees, salaries and expenses in one place, with profit and GST reports. (Pro)"),
      ("Advance-fee rewards & loyalty", "Parents who pay months ahead earn credit on the next fee. (Pro)"),
      ("Chat with teachers", "One-to-one chat between parents or students and teachers, with chat hours the school sets. (Pro)"),
      ("Canteen & cashless card", "Canteen billing; parents top up the card online, set a daily limit and see what their child bought. (Pro)"),
      ("RFID ID cards", "One card for gate attendance with a WhatsApp to parents, library, canteen and the bus. (Pro)"),
      ("Hiring & alumni", "Job openings with applications and interviews; passed-out students move to an alumni list. (Pro)"),
      ("WhatsApp AI follow-ups", "AI answers admission enquiries on WhatsApp and books campus visits; you can take over any time. (Pro)"),
      ("Hostel", "Rooms and beds, hostel and mess fees every month, night attendance and out-pass. (Pro)"),
      ("Live bus tracking", "Parents see the bus on a map with a 'bus is near' alert, using the driver's phone: no GPS device to buy. (Pro)"),
      ("Inventory & assets", "Sell books and uniforms with a bill, track stock, and keep an asset register. (Pro)"),
      ("Syllabus & lesson plans", "Teachers mark what was taught each day; the principal sees syllabus completion %. (Pro)"),
      ("School website & web app", "A website on your own domain and a web app for parents, students and teachers with push notifications, included in Premium. Android & iPhone app on Play Store / App Store: ₹9,999 one-time, optional."),
      ("Online tests & AI paper checking", "Online tests with auto marks and rank. Photograph answer sheets and AI marks them against your model answer; teachers review before it's final. (Premium)"),
      ("Question paper maker", "Pick chapters, marks and difficulty; get a printable paper with your school's name from our question bank. (Premium)"),
      ("Notes, videos & live classes", "Study material and recorded lectures by class, live classes, flashcards and practice questions. (Premium)"),
    ]
    fg = "".join(f'<div class="feat"><span class="dot" style="background:#e8f4ee;color:#1f7a4d">{ICON["grad"]}</span><h3>{t}</h3><p>{d}</p></div>' for t, d in feats)
    pains = [("Fee collection takes weeks of phone calls", "Fees are raised on their months with late fees after the due date. Parents get a reminder with a pay link and pay online in a minute."),
             ("Report cards take the whole exam week", "Teachers enter marks once. Totals, grades and ranks are worked out, and every report card prints in one go."),
             ("Parents miss circulars and homework", "Everything goes to the parent's link and to WhatsApp, so the diary and the notice board are on their phone."),
             ("Year-end promotion is a spreadsheet job", "One click moves every section up a class into the new year and copies the fee structure.")]
    pg = "".join(f'<div class="feat"><h3>{t}</h3><p>{d}</p></div>' for t, d in pains)
    body = f'''<body data-page="school">
{header("school")}
<main id="main">
<section class="hero" style="padding:72px 0 88px;background:linear-gradient(180deg,#eaf5ef,#fff)"><div class="wrap" style="grid-template-columns:1fr">
  <div><span class="kicker" style="color:#1f7a4d"><span class="dot" style="background:#1f7a4d;color:#fff;width:32px;height:32px;border-radius:10px">{ICON["grad"]}</span>School management software</span>
  <h1 style="max-width:19ch">Fees collected online, report cards in minutes, parents always informed.</h1>
  <p class="lede" style="margin-top:20px">For pre-schools, K-12 schools and colleges. Admissions, fees with online payment, attendance, exams and report cards, timetable, library, transport, staff salary and accounts, up to your own website, Android and iPhone app with AI paper checking. In Hindi, English and 9 more languages. We set it up with your fee structure.</p>
  <div class="cta"><a class="btn primary" href="#splans">See the 3 plans</a><a class="btn line" href="/demo?for=school">Book a free demo</a></div></div>
</div></section>
<section><div class="wrap"><div class="sec-head"><h2>What it fixes</h2></div><div class="feat-grid">{pg}</div></div></section>
<section style="background:#f7f8fc"><div class="wrap"><div class="sec-head"><h2>Everything the school office runs on</h2></div><div class="feat-grid">{fg}</div></div></section>
<section id="splans"><div class="wrap">
  <div class="sec-head"><h2>Three plans. No per-student charges.</h2><p class="lede" style="margin-top:16px">School runs the whole office: admissions, fees, attendance, exams, timetable, library and transport. Pro adds staff salary, accounts, hostel and live bus tracking. Premium gives you your own website and app, online tests and AI paper checking.</p>
  <div class="bill-toggle" role="group" aria-label="Billing"><button type="button" data-bill="monthly" aria-pressed="true">Monthly</button><button type="button" data-bill="yearly" aria-pressed="false">Yearly <em>2 months free</em></button></div></div>
  <p class="trial-pill" data-trialnote hidden></p>
  <div class="plans" data-plans="school"><p class="muted">Loading prices…</p></div>
  <p class="gst-note" data-gst></p>
  <p class="xtra"><b>Extra, only if you use them:</b> WhatsApp message credits (≈₹1.20–1.45 per promotional message, ₹0.16–0.19 per fee reminder or alert) · SMS credits · online fee payment charges of your payment gateway · AI paper checking beyond the pages included in Premium · Play Store / App Store app ₹9,999 one-time (website + web app are included in Premium).</p>
</div></section>
<section id="faq"><div class="wrap"><div class="sec-head"><h2>Questions from schools</h2></div><div class="faq">{faq([
  ("Do parents need to install an app?", "No. Each parent gets a private link that opens in the phone's browser, with attendance, report card, homework, bus details, fees due and receipts."),
  ("Where does online fee money go?", "Straight to your school's own Razorpay account. We never hold your fees. Receipts are made automatically when a parent pays."),
  ("Is it charged per student?", "No. One flat monthly or yearly price for the school, however many students you have."),
  ("Can it follow our fee structure?", "Yes. Add each fee with its amount, the months it is due and the classes it applies to. Quarterly tuition, one-time admission fee and exam fees in some classes all work."),
  ("Which grading does the report card use?", "CBSE-style A1 to E grades by default. You choose the exams or terms that appear on it, like Periodic test, Half yearly and Annual."),
  ("Can we move our existing student list?", "Yes. Send us your Excel sheet and we add the students, sections and fee structure for you."),
  ("Is there a contract?", "No. Pay monthly and stop any month, or pay yearly and get 2 months free.")])}</div></div></section>
{CONTACT}
</main>
<div class="mbar" id="mbar" aria-hidden="true"><a class="btn primary" href="#splans">See plans</a><a class="btn wa" data-wa="Hi Branditude, I'd like a demo of the school software." href="https://wa.me/918855837148" target="_blank" rel="noopener">WhatsApp</a></div>
{footer()}'''
    return head("School Management Software: Fees, Report Cards & Parent App | Branditude", "Fees with online payment, attendance, report cards, timetable, library, transport, staff salary, school website and app, online tests and AI paper checking for schools in India. Flat price from ₹799/month.", "#ffffff", path="/school", crumbs=[("School management software","/school")], extra=[offer("School management software","Fees with online payment, attendance, report cards, homework, transport and certificates for schools.","/school",799)]) + "\n" + body

def foodiewoodie():
    feats = [("🧾","POS billing in seconds","Bill from phone, tablet or PC. Favourites, combos, discounts, split and part payments, and UPI QR on the bill."),
             ("🍳","KOT that the kitchen loves","KOTs print in the kitchen the moment an order is saved, with a reprint that needs the owner's PIN."),
             ("🪑","Tables, sections & waiter app","See every table's status at a glance. Waiters take orders on their own phones."),
             ("📱","QR menu with photos","Guests scan, see photos and order from the table. Change prices any time, no reprinting."),
             ("⭐","More Google reviews","A review QR on every bill and table. Happy guests go to Google, complaints come to you privately."),
             ("💳","Loyalty card & offers","Digital stamp card, birthday offers and win-back messages on WhatsApp bring guests back."),
             ("🕘","Staff attendance & salary","Check in only at your outlet. Late passes, overtime with approval and salary slips worked out for you."),
             ("📊","Accounts & GST","Every bill lands in your sales and GST reports. Expenses, profit and day close in one place."),
             ("🛵","Your own ordering app","Your own ordering website and web app, included in Full App. Porter riders booked in one tap, no 25% commission. Play Store / App Store app optional."),
             ("🔗","Zomato & Swiggy in one place","Their orders in your POS with commission reports, so you see what each platform really pays you."),
             ("📦","Inventory & recipes","Stock in and out with recipes, so you know what each dish costs and when to reorder."),
             ("🖨️","Works with your printer","Bluetooth, USB or Wi-Fi thermal printers, and a Windows app for the counter PC.")]
    fg = "".join(f'<article class="fw-f reveal"><span class="fw-ic" aria-hidden="true">{i}</span><h3>{t}</h3><p>{d}</p></article>' for i, t, d in feats)
    steps = [("Book a free demo","We show FoodieWoodie on your own menu, on a video call or at your outlet."),
             ("We set it up","Your menu, tables, printer, GST and staff are loaded for you, usually the same day."),
             ("Start billing","Bill, print KOTs and watch reviews and repeat guests grow from week one.")]
    st = "".join(f'<li class="reveal"><b>{t}</b><span>{d}</span></li>' for t, d in steps)
    body = f'''<body data-page="restaurant" class="fw">
{header("rest")}
<main id="main">
<section class="fw-hero"><div class="fw-blob b1" aria-hidden="true"></div><div class="fw-blob b2" aria-hidden="true"></div>
 <div class="wrap fw-hero-in">
  <div class="fw-copy">
   <p class="fw-brand"><img class="fw-mark" src="/assets/img/promo/fw-mark.png" alt="" width="42" height="42"><b>FoodieWoodie</b><small>by Branditude</small></p>
   <h1>Billing, KOT, reviews and your own delivery app. One app for your restaurant.</h1>
   <p class="lede">FoodieWoodie is the restaurant and café POS that also brings guests back: more Google reviews, a loyalty card, staff salary, GST accounts and your own ordering app, all set up for you.</p>
   <div class="cta"><a class="btn fw-btn" href="#fwplans">See plans from ₹499</a><a class="btn line" href="#enquire">Get a free demo</a></div>
   <ul class="fw-trust"><li>Set up for you the same day</li><li>Works on phone, tablet and PC</li><li>No contract</li></ul>
  </div>
  <figure class="fw-visual"><picture><source srcset="/assets/img/promo/foodiewoodie-720.webp 720w, /assets/img/promo/foodiewoodie-1080.webp 1080w" sizes="(max-width:820px) 90vw, 520px" type="image/webp"><img src="/assets/img/promo/foodiewoodie-1080.jpg" width="1080" height="1080" alt="FoodieWoodie POS: billing tablet, KOT printer and ordering app" fetchpriority="high"></picture></figure>
 </div>
</section>
<section class="fw-offer"><div class="wrap"><span aria-hidden="true">🎁</span><p><b>Free thermal bill printer</b> when you take FoodieWoodie Complete for 1 year (₹11,990/year). Limited period.</p><a class="btn sm fw-btn" href="#fwplans">Claim offer</a></div></section>
<section class="fw-strip" aria-label="Highlights"><div class="wrap"><div><b>₹499</b><span>POS per month</span></div><div><b>1 tap</b><span>KOT to kitchen</span></div><div><b>0%</b><span>commission on your own app</span></div><div><b>Same day</b><span>setup by our team</span></div></div></section>
<section class="fw-feats"><div class="wrap"><div class="sec-head"><h2>Everything a restaurant runs on</h2><p class="lede">Start with billing. Switch on reviews, loyalty, staff and your own app when you're ready.</p></div><div class="fw-grid">{fg}</div></div></section>
<section class="fw-how"><div class="wrap"><div class="sec-head"><h2>Live in a day</h2></div><ol class="fw-steps">{st}</ol></div></section>
<section id="fwplans" class="fw-plans"><div class="wrap">
  <div class="sec-head"><h2>Simple plans. Pick what you need.</h2><p class="lede">Every bigger plan costs less than buying the pieces one by one.</p>
  <div class="bill-toggle" role="group" aria-label="Billing"><button type="button" data-bill="monthly" aria-pressed="true">Monthly</button><button type="button" data-bill="yearly" aria-pressed="false">Yearly <em>2 months free</em></button></div></div>
  <p class="trial-pill" data-trialnote hidden></p>
  <div class="plans" data-plans="fw"><p class="muted">Loading prices…</p></div>
  <div class="fw-addons"><h3>Add-ons</h3><ul>
   <li><b>Zomato &amp; Swiggy integration</b><span>Their orders in your POS with commission reports</span><em>₹4,000/year</em></li>
   <li><b>Google reviews</b><span>Review QR on bills and tables</span><em>₹199/month</em></li>
   <li><b>Loyalty card</b><span>Digital stamp card and WhatsApp offers</span><em>₹199/month</em></li>
   <li><b>Staff attendance &amp; salary</b><span>Check-in at your outlet, salary slips</span><em>₹199/month</em></li>
   <li><b>Accounts &amp; GST</b><span>Profit, expenses and GST reports</span><em>₹199/month</em></li></ul></div>
  <p class="gst-note" data-gst></p>
  <p class="xtra"><b>Extra, only if you use them:</b> WhatsApp message credits (≈₹1.20–1.45 per offer, ₹0.16–0.19 per bill/reminder) · Porter &amp; partner delivery fares at actuals · online payment charges (4% on our gateway, or your own Razorpay at their rates) · Play Store / App Store app ₹29,999 one-time · thermal printer (free on yearly Complete / Full App).</p>
</div></section>
<section id="faq"><div class="wrap"><div class="sec-head"><h2>Questions from restaurant owners</h2></div><div class="faq">{faq([
  ("What is FoodieWoodie?", "FoodieWoodie by Branditude is a restaurant and café POS with KOT, tables, QR menu and inventory, plus growth tools: Google reviews, loyalty card, staff attendance and salary, GST accounts and your own ordering app."),
  ("Which printers work with it?", "Any 58 mm or 80 mm thermal printer over Bluetooth, USB or Wi-Fi. The Windows app prints silently from the counter PC."),
  ("Can I use it on my phone?", "Yes. It works on Android phones, tablets, iPads and PCs. Waiters use the waiter app on their own phones."),
  ("Do you connect Zomato and Swiggy?", "Yes, for ₹4,000 a year. Their orders come into your POS with commission reports. Fully automatic sync turns on once the platforms approve the connection for your outlet."),
  ("How much is the full restaurant app?", "₹3,999 a month, no setup fee: your own ordering website and web app, Porter delivery and everything in FoodieWoodie Complete. Only if you want your own app on Play Store and App Store: ₹29,999 one-time."),
  ("What costs extra?", "Only usage at actuals: WhatsApp message credits (about ₹1.20–1.45 per offer message, ₹0.16–0.19 per bill or reminder), Porter or partner delivery fares, online payment charges, and the printer unless you pay yearly for Complete or Full App."),
  ("Do I get a printer?", "Yes. Take FoodieWoodie Complete or the Full App on yearly billing and we give you a thermal bill printer free, set up with your POS."),
  ("Is there a contract?", "No. Pay monthly and stop any month, or pay yearly and get 2 months free.")])}</div></div></section>
</main>
<div class="mbar" id="mbar" aria-hidden="true"><a class="btn primary" href="#fwplans">See plans</a><a class="btn wa" data-wa="Hi Branditude, I'd like a demo of FoodieWoodie POS." href="https://wa.me/918855837148" target="_blank" rel="noopener">WhatsApp</a></div>
{footer()}'''
    return head("FoodieWoodie: Restaurant POS, KOT, Reviews & Ordering App | Branditude", "FoodieWoodie by Branditude: restaurant and café POS billing, KOT, tables, QR menu, Google reviews, loyalty, staff salary, GST accounts and your own ordering app. From ₹499/month.", "#f26b1d", path="/restaurant", crumbs=[("FoodieWoodie restaurant POS","/restaurant")], extra=[offer("FoodieWoodie restaurant POS","Restaurant and café POS with KOT, tables, QR menu, reviews, loyalty, staff salary, GST accounts and own ordering app.","/restaurant",499)]) + "\n" + body

def video(name, poster_alt):
    YT = {"loyalty-card":"rjPXKH472gU","reviews":"PDeeu6PB3qo","staff-attendance":"z2e94Q4m0bI","qr-menu":"tsuF1ozTq7k","gaming":"ttekcWY9nN0","restaurant-app":"TJZzpsDMr9s"}
    y = YT.get(name)
    if not y: return ""
    return (f'<figure class="explainer"><button type="button" class="yt" data-yt="{y}" aria-label="Play video: {html.escape(poster_alt)}">'
            f'<img src="/assets/video/{name}.jpg" alt="" width="1280" height="720" loading="lazy"><span class="play" aria-hidden="true"></span></button>'
            f'<figcaption>{html.escape(poster_alt)} · <a href="https://youtu.be/{y}" target="_blank" rel="noopener">Watch on YouTube</a></figcaption></figure>')

def restaurant():
    scr = ('<div style="display:flex;justify-content:space-between;align-items:center"><span class="chip-s" style="background:#fff1e8;color:#b44a0c">Chai Point Café</span><span class="sub">Open now</span></div>'
           '<h4>Order online</h4>'
           + "".join(f'<div class="menu-it"><span class="ph" style="background:{bg}">{e}</span><div class="g"><b>{n}</b><span>{d}</span><div><em>{pr}</em></div></div><span class="add-s" style="background:#f26b1d"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg></span></div>'
                     for e,bg,n,d,pr in [("🍛","#fff1d6","Chicken biryani","Serves 1","₹249"),("🧀","#fde8e9","Paneer butter masala","With 2 rotis","₹229"),("🥤","#e3f2fc","Cold coffee","With ice cream","₹130")])
           + '<div class="bubble" style="display:flex;gap:8px;align-items:center"><span style="font-size:20px">🛵</span><span><b>Rider on the way</b><br><span class="sub">Arriving in 12 min · live tracking</span></span></div>'
           + '<div class="cartbar" style="background:#f26b1d"><span>2 items · ₹478</span><span>Place order</span></div>')
    ph = f'<div class="phone" aria-hidden="true"><div class="screen"><div class="sbar"><span>9:41</span><span>●●● 5G</span></div><div class="sc">{scr}</div></div></div>'
    feats = [("Your own ordering app","Your name, logo, menu and photos. Customers order from a link or QR, and can add it to their home screen like an app."),
             ("Orders straight to you","New orders ring on your phone or counter tablet. Accept, set the cooking time, and mark it ready."),
             ("Partner delivery or your own riders","One tap compares Borzo, Shadowfax and Shiprocket Quick and books the fastest at a fair price, or send it with your own delivery boy. Pickup works too."),
             ("Orders go into your POS and accounts","Every online order lands on your kitchen board and POS, with its bill in your sales and GST accounts. No double entry."),
             ("Online payment or cash","UPI, cards and netbanking through our gateway (4%, nothing to set up) or your own Razorpay / Cashfree account at its actual charges. Cash for pickup and own riders."),
             ("Coupons, banners and your customers","Run coupons and offer banners like Zomato, and every order builds your own customer list for WhatsApp offers and loyalty stamps."),
             ("Website + web app included","Customers order from your own website and web app, which works on every phone. Want your own Android & iPhone app on Play Store and App Store? ₹29,999 one-time, only if you want it.")]
    fg = "".join(f'<div class="feat"><span class="dot" style="background:#fff1e8;color:#c2510f">{ICON["bike" if "elivery" in t or "tracking" in t else "rest"]}</span><h3>{t}</h3><p>{d}</p></div>' for t, d in feats)
    steps = [("Pay once, your store goes live","Your ordering site opens on your own link the moment the setup is paid. Add your menu and photos, or we load it for you."),("Customers order and pay","From your link, QR, Instagram or Google profile. They pay online or cash and track the order live."),("You accept, cook and send","It rings on your phone or tablet. Accept, mark ready, then book a partner rider or send your own.")]
    st = "".join(f'<div class="step"><h3>{t}</h3><p>{d}</p></div>' for t, d in steps)
    body = f'''<body data-page="restaurant" class="p-rest">
{header("rest")}
<main id="main">
<section class="phero p-rest"><div class="wrap">
  <div class="txt"><p class="crumbs"><a href="/">Home</a> / Restaurant app</p>
  <span class="kicker"><span class="dot" style="background:var(--c);color:#fff;width:32px;height:32px;border-radius:10px">{ICON["rest"]}</span>Restaurant app + partner delivery <span class="new-tag">New</span></span>
  <h1 style="font-size:clamp(38px,5.4vw,64px)">Your own food ordering app. Riders on tap.</h1>
  <p class="lede" style="margin-top:18px">Take delivery orders on your own app instead of paying 20–30% commission to food apps. Customers order and pay, you cook, and the fastest delivery partner at a fair price is booked for you.</p>
  <div class="buybox"><div class="row"><div class="amt"><span style="display:block;font-size:14px;color:var(--ink-3);font-weight:700">FoodieWoodie Full App · website + web app included</span><b class="num"><span data-price="food-app">₹3,999</span></b> <span>/month, no setup fee</span></div>
  <a class="btn primary" href="#fplans">See the plan</a></div>
  <p class="note"><b>0% commission</b> on your orders. Includes your ordering website and web app, Porter and partner delivery, and the full FoodieWoodie POS. Want your own app on Play Store &amp; App Store? ₹29,999 one-time, only if you want it. Delivery trips are billed at actual rates.</p></div></div>
  {ph}
</div></section>

<section class="after-hero p-rest"><div class="wrap">
  <div class="sec-head"><h2>How it works</h2></div><div class="steps">{st}</div>
  {video("restaurant-app", "Watch: how your own restaurant app and delivery work (40 seconds)")}
</div></section>

<section style="padding-top:0"><div class="wrap">
  <div class="sec-head"><h2>Keep the commission. Keep your customers.</h2><p class="lede" style="margin-top:14px">An example for a restaurant doing ₹1,00,000 of delivery orders a month.</p></div>
  <div class="compare">
    <div class="cbox bad"><span>Food delivery app</span><b>₹20,000–30,000</b><p>20–30% commission every month, and the customer's details stay with the app.</p></div>
    <div class="cbox good"><span>Your own app with Branditude</span><b>₹3,999</b><p>A month, no setup fee, with the full POS included. Plus delivery trips and payment charges. You can add a delivery fee to the bill, and every customer is yours.</p></div>
  </div>
  <p class="muted" style="font-size:14px;margin-top:10px">Commission rates vary by app and city. This is an example, not a quote.</p>
</div></section>

<section id="fplans" style="padding-top:0"><div class="wrap"><div class="sec-head"><h2>One plan. Everything included.</h2><p class="lede" style="margin-top:14px">Your store goes live on your own link with your website and web app. Store apps on Play Store and App Store are optional, ₹29,999 one-time.</p></div>
  <div class="plans" data-plans="food"><p class="muted">Loading prices…</p></div><p class="muted" data-gst style="font-size:14px;margin-top:10px"></p>
</div></section>

<section style="padding-top:0"><div class="wrap"><div class="sec-head"><h2>What you get</h2></div><div class="feat-grid">{fg}</div>
  <div style="margin-top:40px"><h3>Made for</h3><div class="who"><span>Restaurants</span><span>Cloud kitchens</span><span>Cafés</span><span>Bakeries</span><span>Sweet shops</span><span>Tiffin services</span></div></div>
</div></section>

<section style="padding-top:0"><div class="wrap"><div class="lead-card" id="callback">
  <div><h2 style="font-size:clamp(26px,3vw,36px)">Get a call back</h2><p class="lede" style="margin-top:12px">Leave your details and we'll call you to show the app and set your start date. Or message us on WhatsApp.</p>
  <a class="btn wa" style="margin-top:18px" data-wa="Hi Branditude, I'd like a free demo of the restaurant ordering app with partner delivery." href="https://wa.me/918855837148" target="_blank" rel="noopener">Book a demo on WhatsApp</a></div>
  <form data-lead="Restaurant app + partner delivery" class="fields" novalidate>
    <div class="field"><label for="l-biz">Restaurant name</label><input id="l-biz" name="business_name" required autocomplete="organization" placeholder="e.g. Spice Garden"></div>
    <div class="field"><label for="l-name">Your name</label><input id="l-name" name="contact_name" required autocomplete="name"></div>
    <div class="field"><label for="l-phone">WhatsApp number</label><input id="l-phone" name="phone" required inputmode="tel" autocomplete="tel" placeholder="98xxxxxxxx"></div>
    <div class="field"><label for="l-city">City</label><input id="l-city" name="city" required autocomplete="address-level2"></div>
    <div class="field full"><label for="l-orders">Delivery orders a day (roughly)</label><input id="l-orders" name="orders" inputmode="numeric" placeholder="e.g. 30"></div>
    <div class="field full"><button class="btn primary block" type="submit">Call me back</button><p class="err" role="alert"></p></div>
  </form>
</div></div></section>

<section style="padding-top:0"><div class="wrap"><div class="sec-head"><h2>Questions from restaurant owners</h2></div><div class="faq">{faq([
  ("Is this like Swiggy or Zomato?","It's your own ordering app, not a marketplace. Customers come to it from your link, QR codes, Instagram, Google profile and WhatsApp. You don't pay commission on the orders."),
  ("Who delivers the food?","Your choice: one tap on the order screen books Porter or compares Borzo, Shadowfax and Shiprocket Quick and books the fastest rider at a fair price (the customer gets live tracking), or send it with your own rider, or let customers pick up. Partners take prepaid orders only, so cash on delivery works with your own riders."),
  ("What does delivery cost?","The delivery partner's charge for each trip, at actual rates, depending on distance. You can add a delivery fee to the customer's bill to cover it."),
  ("How do customers pay?","UPI, cards or netbanking. Use our gateway with nothing to set up: 4% per online order, and we send the rest to your bank every week. Or connect your own Razorpay or Cashfree account and pay only their actual charges. Cash at the counter or on delivery with your own riders."),
  ("What does it cost?","₹3,999 a month with no setup fee: your ordering website, web app, Porter and partner delivery and the full FoodieWoodie POS. Only if you want your own Android & iPhone app on Play Store and App Store: ₹29,999 one-time. Extra at actuals: delivery trips, online payment charges and WhatsApp message credits. Apple and Google charge their own developer fees for publishing apps (Google ₹2,100 once, Apple $99 a year)."),
  ("Do online orders show in my POS and accounts?","Yes. It's the same system as your POS, QR menu and kitchen board: every online order gets a bill, counts in today's sales and goes into your GST accounts and customer list automatically."),
  ("When can I start?","Today. Subscribe and your store is live on your own link at once. Add your menu or send us your menu card and we load it for you.")])}</div></div></section>

<section style="padding-top:0"><div class="wrap"><div class="sec-head"><h2>Also for restaurants</h2></div><div class="picker" style="grid-template-columns:repeat(auto-fit,minmax(240px,1fr))">{"".join(f'<a class="pick {P[o]["cls"]}" href="/{P[o]["file"][:-5]}"><span class="dot">{ICON[o]}</span><b>{P[o]["name"]}</b><span>{P[o]["tile"]}</span><i>From <span data-price="{P[o]["slug"]}">{PRICE[P[o]["slug"]]}</span>/month</i></a>' for o in ["qr","loy","rev"])}</div></div></section>
{CONTACT}
</main>
<div class="mbar" id="mbar" aria-hidden="true"><a class="btn primary" href="#callback">Call me back</a><a class="btn wa" data-wa="Hi Branditude, I'd like a free demo of the restaurant ordering app with partner delivery." href="https://wa.me/918855837148" target="_blank" rel="noopener">WhatsApp</a></div>
{footer()}'''
    return head("Restaurant Ordering App, 0% Commission | Branditude", "Your own Zomato-style ordering website and app with 0% commission. partner or own delivery, online payment, coupons, POS and GST accounts. ₹6,999 setup + ₹2,999/month.", "#ffffff", path="/restaurant-app", crumbs=[("Restaurant app","/restaurant-app")], extra=[offer("Restaurant ordering website & app","Your own 0% commission food ordering website and app with partner or own delivery, online payment, coupons, POS and GST accounts.","/restaurant-app",2999)]) + "\n" + body

def demo():
    prods = [("Review & Feedback","rev"),("Loyalty Card","loy"),("Staff Attendance & Salary","stf"),("QR Menu","qr"),("Restaurant app + partner delivery","rest"),("Gaming Club software","game"),("Not sure yet","")]
    opts = "".join(f'<label class="chip-opt"><input type="checkbox" name="interest" value="{html.escape(n)}"{" checked" if n=="Not sure yet" else ""}><span>{html.escape(n)}</span></label>' for n,_ in prods)
    body = f'''<body data-page="demo">
{header("demo")}
<main id="main">
<section class="phero" style="--soft:#eef3fb;--c:#2f6bc4;--cd:#1f4f97"><div class="wrap" style="grid-template-columns:1fr">
  <div class="txt" style="padding-bottom:40px"><p class="crumbs"><a href="/">Home</a> / Book a demo</p>
  <h1 style="font-size:clamp(36px,5vw,58px);max-width:18ch">Book a free 15-minute demo</h1>
  <p class="lede" style="margin-top:16px;max-width:52ch">Pick a time that suits you. We'll call you on WhatsApp video or a normal call, show you the product on a real phone, and answer your questions. No obligation.</p></div>
</div></section>
<section style="padding-top:24px"><div class="wrap"><form class="demo-form" data-demo novalidate>
  <div class="dstep"><h2>1. What would you like to see?</h2><div class="chips">{opts}</div></div>
  <div class="dstep"><h2>2. Pick a day</h2><div class="days" data-days></div></div>
  <div class="dstep"><h2>3. Pick a time</h2><div class="slots" data-slots></div><p class="muted" style="font-size:14px;margin-top:8px">Indian time. Monday to Saturday, 10 am to 7 pm.</p></div>
  <div class="dstep"><h2>4. Your details</h2><div class="fields">
    <div class="field"><label for="d-biz">Business name</label><input id="d-biz" name="business_name" required autocomplete="organization"></div>
    <div class="field"><label for="d-name">Your name</label><input id="d-name" name="contact_name" required autocomplete="name"></div>
    <div class="field"><label for="d-phone">WhatsApp number</label><input id="d-phone" name="phone" required inputmode="tel" autocomplete="tel" placeholder="98xxxxxxxx"></div>
    <div class="field"><label for="d-city">City</label><input id="d-city" name="city" required autocomplete="address-level2"></div>
    <div class="field full"><label for="d-how">How do you prefer the demo?</label><select id="d-how" name="how"><option>WhatsApp video call</option><option>Phone call</option><option>Google Meet</option><option>Visit my shop (Nagpur)</option></select></div>
  </div></div>
  <div class="dstep"><button class="btn primary block" type="submit">Book my demo</button><p class="err" role="alert"></p></div>
</form></div></section>
{CONTACT}
</main>
{footer()}'''
    return head("Book a Free Demo | Branditude", "Book a free 15-minute demo of Branditude's review, loyalty, staff attendance, QR menu, restaurant app or gaming club software.", path="/demo", crumbs=[("Book a demo","/demo")]) + "\n" + body


# ---------- Industry, city and guide pages (SEO landing pages) ----------
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from landing_content import INDUSTRIES, CITY, GUIDES
PRICE_N = {"rev":199,"loy":199,"stf":199,"qr":199}

def tool_cards(items):
    return "".join(f'<a class="pick {P[k]["cls"]}" href="/{P[k]["file"][:-5]}"><span class="dot">{ICON[k]}</span><b>{P[k]["name"]}</b><span>{html.escape(why)}</span><i>From <span data-price="{P[k]["slug"]}">{PRICE[P[k]["slug"]]}</span>/month</i></a>' for k, why in items)

def ind_links(skip=None):
    return "".join(f'<a class="ind-link" href="/for/{s}">{html.escape(d["name"])}</a>' for s, d in INDUSTRIES.items() if s != skip)

def hero(colors, crumbs, h1, lede, cta=True):
    soft, c, cd = colors
    cr = " / ".join([f'<a href="{u}">{html.escape(n)}</a>' for n, u in crumbs[:-1]] + [html.escape(crumbs[-1][0])])
    btns = '<div class="cta" style="margin-top:26px"><a class="btn primary" href="/demo">Book a free demo</a><a class="btn line" href="/#plans">See prices</a></div>' if cta else ""
    return f'''<section class="phero" style="--soft:{soft};--c:{c};--cd:{cd}"><div class="wrap" style="grid-template-columns:1fr">
  <div class="txt" style="padding-bottom:56px"><p class="crumbs">{cr}</p>
  <h1 style="font-size:clamp(34px,4.8vw,56px);max-width:22ch">{html.escape(h1)}</h1>
  <p class="lede" style="margin-top:18px;max-width:60ch">{html.escape(lede)}</p>{btns}</div>
</div></section>'''

def page_end(wa):
    return f'''{CONTACT}
</main>
<div class="mbar" id="mbar" aria-hidden="true"><a class="btn line" href="/demo">Free demo</a><a class="btn wa" data-wa="{html.escape(wa)}" href="https://wa.me/918855837148" target="_blank" rel="noopener">WhatsApp us</a></div>
{footer()}'''

def industry(slug):
    d = INDUSTRIES[slug]; path = f"/for/{slug}"
    pains = "".join(f'<div class="feat"><h3>{html.escape(a)}</h3><p>{html.escape(b)}</p></div>' for a, b in d["pains"])
    body = f'''<body data-page="industry">
{header()}
<main id="main">
{hero(d["color"], [("Home","/"),("Industries","/for/"),(d["name"], path)], d["h1"], d["lede"])}
<section><div class="wrap">
  <div class="sec-head"><h2>Problems we solve for {html.escape(d["name"].lower())}</h2></div>
  <div class="feat-grid">{pains}</div>
</div></section>
<section style="padding-top:0"><div class="wrap">
  <div class="sec-head"><h2>The tools that fit a {html.escape(d["single"])}</h2><p class="lede">Buy only what you need. Each works on its own, on any phone.</p></div>
  <div class="picker" style="grid-template-columns:repeat(auto-fit,minmax(240px,1fr))">{tool_cards(d["tools"])}</div>
  <div class="bundle" style="margin-top:32px"><div><h2 style="font-size:clamp(24px,2.8vw,32px)">Which plan?</h2><p>{html.escape(d["plan"])}</p></div>
  <div class="row-cta" style="margin:0"><a class="btn primary" href="/#plans">Compare plans</a></div></div>
  <p style="margin-top:24px"><a href="{d["also"][0]}">{html.escape(d["also"][1])}</a></p>
</div></section>
<section style="padding-top:0"><div class="wrap">
  <div class="sec-head"><h2>Setup takes 48 hours</h2></div>
  <ol class="timeline">
    <li><b>Today</b><span>Book a demo or sign up. Your dashboard opens straight away.</span></li>
    <li><b>Within 48 hours</b><span>We add your logo, menu or services, staff and rewards, and send QR codes to print.</span></li>
    <li><b>From day 2</b><span>Put the QR codes up and start. Everything runs from your phone.</span></li>
  </ol>
</div></section>
<section style="padding-top:0"><div class="wrap"><div class="sec-head"><h2>Questions from {html.escape(d["name"].lower())}</h2></div><div class="faq">{faq(d["faq"])}</div></div></section>
<section style="padding-top:0"><div class="wrap"><div class="sec-head"><h2>Other businesses we help</h2></div><div class="ind-links">{ind_links(slug)}</div>
  <p style="margin-top:18px">Read: <a href="/guides/how-to-get-more-google-reviews">How to get more Google reviews</a> · <a href="/guides/google-review-qr-code">How to make a Google review QR code</a></p></div></section>
{page_end("Hi Branditude, I run a " + d["single"] + " and want to know more.")}'''
    offers = [offer(P[k]["name"], why, "/"+P[k]["file"][:-5], PRICE_N[k]) for k, why in d["tools"]]
    return head(d["title"], d["desc"], path=path, crumbs=[("Industries","/for/"),(d["name"], path)], extra=offers) + "\n" + body

def industries_hub():
    cards = "".join(f'<a class="pick p-gen" href="/for/{s}"><b>{html.escape(d["name"])}</b><span>{html.escape(d["h1"])}</span><i>See tools for {html.escape(d["name"].lower())} →</i></a>' for s, d in INDUSTRIES.items())
    body = f'''<body data-page="industry">
{header()}
<main id="main">
{hero(("#eef3fb","#2f6bc4","#1f4f97"), [("Home","/"),("Industries","/for/")], "Growth tools for every kind of local business", "Pick your type of business to see the problems we solve, the tools that fit and the plan most owners choose.")}
<section><div class="wrap"><div class="picker" style="grid-template-columns:repeat(auto-fit,minmax(260px,1fr))">{cards}</div>
<p style="margin-top:24px">Run a gaming café? See <a href="/gaming">gaming club software</a>. Run coaching or tuition classes? See <a href="/coaching">coaching class software</a>. Want your own delivery app? See the <a href="/restaurant-app">restaurant ordering app</a>. In Nagpur? See <a href="/nagpur">Branditude in Nagpur</a>.</p></div></section>
{page_end("Hi Branditude, which tools fit my business?")}'''
    return head("Tools for Restaurants, Cafés, Salons, Clinics & Gyms | Branditude", "Google reviews, loyalty cards, staff attendance and QR menus for restaurants, cafés, salons, clinics, gyms and retail shops in India.", path="/for/", crumbs=[("Industries","/for/")]) + "\n" + body

def city():
    c = CITY; path = "/" + c["slug"]
    pts = "".join(f'<div class="feat"><h3>{html.escape(a)}</h3><p>{html.escape(b)}</p></div>' for a, b in c["points"])
    tiles = tool_cards([(k, P[k]["tile"]) for k in ORDER])
    inds = "".join(f'<a class="ind-link" href="/for/{s}">{html.escape(d["name"])} in {c["name"]}</a>' for s, d in INDUSTRIES.items())
    body = f'''<body data-page="city">
{header()}
<main id="main">
{hero(("#fff6e5","#d98a00","#8f5b00"), [("Home","/"),(c["name"], path)], c["h1"], c["lede"])}
<section><div class="wrap"><div class="sec-head"><h2>Why Nagpur owners work with us</h2></div><div class="feat-grid">{pts}</div></div></section>
<section style="padding-top:0"><div class="wrap"><div class="sec-head"><h2>Our tools</h2></div><div class="picker" style="grid-template-columns:repeat(auto-fit,minmax(240px,1fr))">{tiles}</div></div></section>
<section style="padding-top:0"><div class="wrap"><div class="sec-head"><h2>By type of business</h2></div><div class="ind-links">{inds}</div></div></section>
<section style="padding-top:0"><div class="wrap"><div class="sec-head"><h2>Questions</h2></div><div class="faq">{faq(c["faq"])}</div></div></section>
{page_end("Hi Branditude, I have a business in Nagpur and want to know more.")}'''
    lb = {"@type":"LocalBusiness","@id":SITE+"/nagpur#lb","name":"Branditude","url":SITE+path,"telephone":PHONE,"image":SITE+"/assets/img/branditude-logo.png","priceRange":"₹₹",
          "address":{"@type":"PostalAddress","addressLocality":"Nagpur","addressRegion":"Maharashtra","addressCountry":"IN"},"areaServed":{"@type":"City","name":"Nagpur"},"parentOrganization":{"@id":SITE+"/#org"}}
    return head(c["title"], c["desc"], path=path, crumbs=[(c["name"], path)], extra=[lb]) + "\n" + body


TOOL_REVIEW_QR = """<div class="qrtool" id="qrtool">
  <h2 style="margin-top:0">Make your Google review QR code</h2>
  <label for="qr-link"><b>Your Google review link or Place ID</b></label>
  <input id="qr-link" type="text" inputmode="url" placeholder="https://g.page/r/... or ChIJ..." autocomplete="off">
  <p class="qr-hint">Get it from your Google Business Profile: <b>Ask for reviews</b> → copy link. Or paste your Place ID (starts with ChIJ).</p>
  <label for="qr-name"><b>Business name</b> <span class="qr-hint">(printed on the card, optional)</span></label>
  <input id="qr-name" type="text" placeholder="e.g. Dripin Coffee, Nagpur" maxlength="60">
  <button class="btn primary" id="qr-make" type="button">Create QR code</button>
  <p class="qr-err" id="qr-err" role="alert"></p>
  <div class="qr-out" id="qr-out" hidden>
    <div id="qr-box" aria-label="Your Google review QR code"></div>
    <div class="qr-actions">
      <a class="btn primary" id="qr-png" download="google-review-qr.png">Download QR (PNG)</a>
      <a class="btn line" id="qr-card" download="google-review-card.png">Download counter card</a>
      <a class="btn line" id="qr-test" target="_blank" rel="noopener">Test the link</a>
    </div>
    <p class="qr-hint">Test with two phones before printing. Print at least 3 cm wide.</p>
  </div>
</div>
<script src="https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js" defer></script>
<script>
(function(){
  var $=function(i){return document.getElementById(i)};
  function toUrl(v){
    v=(v||"").trim(); if(!v) return null;
    if(/^ChIJ[\\w-]{10,}$/.test(v)) return "https://search.google.com/local/writereview?placeid="+v;
    if(!/^https?:\\/\\//i.test(v)) v="https://"+v;
    try{var u=new URL(v);}catch(e){return null}
    var h=u.hostname.replace(/^www\\./,"");
    if(/^(g\\.page|maps\\.app\\.goo\\.gl|goo\\.gl|search\\.google\\.com|google\\.com|maps\\.google\\.com|g\\.co)$/.test(h)) return u.href;
    return null;
  }
  function card(qrCanvas,name){
    var W=1200,H=1650,c=document.createElement("canvas");c.width=W;c.height=H;var x=c.getContext("2d");
    x.fillStyle="#fff";x.fillRect(0,0,W,H);x.fillStyle="#1a73e8";x.fillRect(0,0,W,24);
    x.textAlign="center";x.fillStyle="#202124";x.font="bold 84px Arial, sans-serif";x.fillText("Enjoyed your visit?",W/2,190);
    x.font="56px Arial, sans-serif";x.fillStyle="#3c4043";x.fillText("Scan to review us on Google",W/2,280);
    x.fillStyle="#fbbc04";x.font="90px Arial, sans-serif";x.fillText("\\u2605\\u2605\\u2605\\u2605\\u2605",W/2,400);
    x.imageSmoothingEnabled=false;x.drawImage(qrCanvas,200,470,800,800);
    if(name){x.fillStyle="#202124";x.font="bold 64px Arial, sans-serif";x.fillText(name,W/2,1390);}
    x.fillStyle="#5f6368";x.font="40px Arial, sans-serif";x.fillText("Open your phone camera and point it at the code",W/2,1490);
    x.fillStyle="#9aa0a6";x.font="30px Arial, sans-serif";x.fillText("QR by Branditude · scale.branditudeglobal.com",W/2,1600);
    return c.toDataURL("image/png");
  }
  $("qr-make").addEventListener("click",function(){
    var url=toUrl($("qr-link").value);$("qr-err").textContent="";
    if(!url){$("qr-err").textContent="That doesn't look like a Google review link or Place ID. Copy it from Ask for reviews in your Business Profile.";$("qr-out").hidden=true;return}
    if(typeof QRCode==="undefined"){$("qr-err").textContent="Still loading, please try again in a second.";return}
    var box=$("qr-box");box.innerHTML="";
    new QRCode(box,{text:url,width:512,height:512,correctLevel:QRCode.CorrectLevel.H});
    setTimeout(function(){
      var cv=box.querySelector("canvas"); if(!cv) return;
      $("qr-png").href=cv.toDataURL("image/png");
      $("qr-card").href=card(cv,$("qr-name").value.trim());
      $("qr-test").href=url; $("qr-out").hidden=false;
      if(window.gtag) gtag("event","review_qr_created");
    },60);
  });
})();
</script>
"""

def guide(slug):
    g = GUIDES[slug]; path = f"/guides/{slug}"
    secs = "".join(f'<h2>{html.escape(h)}</h2>' + "".join(f"<p>{html.escape(t)}</p>" for t in ps) for h, ps in g["sections"])
    secs = secs.replace("See our guide to making a Google review QR code.", '<a href="/guides/google-review-qr-code">See our guide to making a Google review QR code.</a>').replace("our guide to making a Google review QR code.</a>", "our guide to making a Google review QR code.</a>")
    k, cta = g["cta"]
    other = [s for s in GUIDES if s != slug][0]
    body = f'''<body data-page="guide">
{header()}
<main id="main">
{hero(("#eef3fb","#2f6bc4","#1f4f97"), [("Home","/"),("Guides","/guides/"),(g["h1"], path)], g["h1"], g["lede"], cta=False)}
<section><div class="wrap"><article class="prose">
{TOOL_REVIEW_QR if g.get("tool")=="review_qr" else ""}
{secs}
<div class="bundle" style="margin:40px 0"><div><h2 style="font-size:clamp(22px,2.6vw,30px);margin:0">Want this done for you?</h2><p>{html.escape(cta)}</p></div>
<div class="row-cta" style="margin:0"><a class="btn primary" href="/{P[k]["file"][:-5]}">See {P[k]["name"]}</a><a class="btn line" href="/demo">Free demo</a></div></div>
<h2>Questions</h2><div class="faq">{faq(g["faq"])}</div>
<p style="margin-top:28px">Next: <a href="/guides/{other}">{html.escape(GUIDES[other]["h1"])}</a>. Tools by business: {" · ".join(f'<a href="/for/{s}">{html.escape(d["name"])}</a>' for s, d in INDUSTRIES.items())}</p>
</article></div></section>
{page_end("Hi Branditude, I read your guide and want more Google reviews.")}'''
    art = {"@type":"Article","headline":g["h1"],"description":g["desc"],"inLanguage":"en-IN","mainEntityOfPage":SITE+path,
           "author":{"@id":SITE+"/#org"},"publisher":{"@id":SITE+"/#org"},"image":SITE+"/assets/img/branditude-logo.png",
           "datePublished":"2026-12-05","dateModified":"2026-12-05"}
    extra=[art]
    if g.get("tool")=="review_qr":
        extra.append({"@type":"WebApplication","name":"Google Review QR Code Generator","url":SITE+path,"applicationCategory":"BusinessApplication","operatingSystem":"Any (web browser)","isAccessibleForFree":True,
                      "offers":{"@type":"Offer","price":"0","priceCurrency":"INR"},"provider":{"@id":SITE+"/#org"}})
    return head(g["title"], g["desc"], path=path, crumbs=[("Guides","/guides/"),(g["h1"], path)], extra=extra) + "\n" + body

def guides_hub():
    cards = "".join(f'<a class="pick p-gen" href="/guides/{s}"><b>{html.escape(g["h1"])}</b><span>{html.escape(g["lede"])}</span><i>Read the guide →</i></a>' for s, g in GUIDES.items())
    body = f'''<body data-page="guide">
{header()}
<main id="main">
{hero(("#eef3fb","#2f6bc4","#1f4f97"), [("Home","/"),("Guides","/guides/")], "Guides for local business owners", "Plain, practical guides on Google reviews, loyalty and running a shop in India.", cta=False)}
<section><div class="wrap"><div class="picker" style="grid-template-columns:repeat(auto-fit,minmax(280px,1fr))">{cards}</div></div></section>
{page_end("Hi Branditude, I want more Google reviews.")}'''
    return head("Guides: Google Reviews & Growth for Local Business | Branditude", "Practical guides for Indian local business owners on getting more Google reviews, review QR codes and bringing customers back.", path="/guides/", crumbs=[("Guides","/guides/")]) + "\n" + body

# ---------- Refer a business (from Harshal's referral offer, 26 Dec 2026) ----------
# Only the reward that already exists is shown: settings.referral (business_pct 10, business_months 12).
# New rewards from the proposal (free months, agency commission, friend's welcome offer, standee) wait for Kunal.
def refer():
    steps = [("1","Refer","Send us the business on WhatsApp before they sign up: business name, area and the owner's number."),
             ("2","We onboard","We contact the business, show them a demo and suggest what fits them."),
             ("3","Get rewarded","When they become a paying customer, your reward is counted from their payments, after verification.")]
    st = "".join(f'<div class="feat"><span class="dot">{n}</span><h3>{html.escape(a)}</h3><p>{html.escape(b)}</p></div>' for n, a, b in steps)
    rules = ["Only new businesses count. Existing customers and businesses already talking to us are not included.",
             "Tell us about the business before they sign up, so the referral is recorded in your name.",
             "One referrer per business: the first person who tells us.",
             "Cancelled or refunded payments don't count.",
             "Rewards are paid after we verify the payment, by UPI or bank transfer."]
    rl = "".join(f"<li>{html.escape(r)}</li>" for r in rules)
    who = "Café, salon, clinic, restaurant, gym, coaching institute, gaming club or shop"
    wa = "Hi Branditude, I want to refer a business. Name: , Area: , Owner's number: "
    body = f'''<body data-page="refer">
{header("refer")}
<main id="main">
{hero(("#eef7f1","#1f8a55","#166a41"), [("Home","/"),("Refer a business","/refer")], "Refer a business to Branditude", f"Know a {who.lower()} that wants more customers? Introduce them to us. When they become a paying customer, you are rewarded.", cta=False)}
<section><div class="wrap"><h2>How it works</h2><div class="feat-grid" style="margin-top:20px">{st}</div></div></section>
<section><div class="wrap" style="max-width:820px">
  <h2>Your reward</h2>
  <p class="lede" style="margin-top:12px">If you are a Branditude client, you earn <b>10% of what the business you refer pays us for its first 12 months</b>.</p>
  <p class="muted" style="margin-top:10px">CAs, property brokers, POS and printer dealers, coworking spaces and other partners: message us on WhatsApp to join as a partner.</p>
  <h2 style="margin-top:34px">Simple rules</h2><ul class="ticks" style="margin-top:12px">{rl}</ul>
  <div class="row-cta" style="margin-top:28px"><a class="btn wa" data-wa="{html.escape(wa)}" href="https://wa.me/918855837148" target="_blank" rel="noopener">Refer a business on WhatsApp</a><a class="btn line" href="/demo">Book a demo for them</a></div>
</div></section>
{page_end(wa)}'''
    return head("Refer a Business | Branditude", "Refer a café, salon, clinic, restaurant, gym, coaching institute or shop to Branditude. Branditude clients earn 10% of what the business pays in its first 12 months.", path="/refer", crumbs=[("Refer a business","/refer")]) + "\n" + body

open(os.path.join(OUT, "index.html"), "w").write(home())
open(os.path.join(OUT, "refer.html"), "w").write(refer())
for k in ORDER: open(os.path.join(OUT, P[k]["file"]), "w").write(product(k))
open(os.path.join(OUT, "gaming.html"), "w").write(gaming())
open(os.path.join(OUT, "coaching.html"), "w").write(coaching())
open(os.path.join(OUT, "school.html"), "w").write(school())
open(os.path.join(OUT, "restaurant-app.html"), "w").write(restaurant())
open(os.path.join(OUT, "restaurant.html"), "w").write(foodiewoodie())
open(os.path.join(OUT, "demo.html"), "w").write(demo())
os.makedirs(os.path.join(OUT, "for"), exist_ok=True); os.makedirs(os.path.join(OUT, "guides"), exist_ok=True)
open(os.path.join(OUT, "for", "index.html"), "w").write(industries_hub())
for sl in INDUSTRIES: open(os.path.join(OUT, "for", sl + ".html"), "w").write(industry(sl))
open(os.path.join(OUT, CITY["slug"] + ".html"), "w").write(city())
open(os.path.join(OUT, "guides", "index.html"), "w").write(guides_hub())
for sl in GUIDES: open(os.path.join(OUT, "guides", sl + ".html"), "w").write(guide(sl))
import datetime
today = datetime.date.today().isoformat()
PAGES.append("/privacy")
open(os.path.join(OUT, "sitemap.xml"), "w").write('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    "".join(f'  <url><loc>{SITE}{u}</loc><lastmod>{today}</lastmod></url>\n' for u in dict.fromkeys(PAGES)) + '</urlset>\n')
open(os.path.join(OUT, "robots.txt"), "w").write(f"""User-agent: *
Allow: /
Disallow: /download/

Sitemap: {SITE}/sitemap.xml
""")
print("built", OUT)
