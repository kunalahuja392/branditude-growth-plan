# Builds two designed PDFs from live plan data:
#   1. Sales kit for interns (everything they need to sell)  2. Customer brochure
# python3 tools/sales_docs.py out/kit   → out/kit/kit.html, out/kit/brochure.html (then rendered to PDF by Playwright)
import json, sys, os, html
OUT = sys.argv[1]
PL = {p["slug"]: p for p in json.load(open(os.path.join(OUT, "plans.json")))}
ROOT = "/home/claude/bgp2/out"
e = html.escape
def inr(n):
    # Indian grouping: 29,999 · 1,19,900
    n = int(round(float(n))); s = str(n)
    if len(s) <= 3: return "₹" + s
    head, tail = s[:-3], s[-3:]; parts = []
    while len(head) > 2: parts.insert(0, head[-2:]); head = head[:-2]
    if head: parts.insert(0, head)
    return "₹" + ",".join(parts) + "," + tail

APPFEE = {'food-app':'₹29,999 once','school-premium':'₹9,999 once','coaching-premium':'₹4,999 once'}
EXTRAS = {'fw': ['WhatsApp messages: prepaid credits, ≈₹1.20–1.45 per offer/promotional message, ₹0.16–0.19 per bill, reminder or alert', "Porter & partner delivery: each trip's fare at actual rates (you can add a delivery fee to the customer's bill)", 'Online payments: 4% per order on our gateway, or your own Razorpay/Cashfree at their rates', 'Own Android & iPhone app on Play Store / App Store: ₹29,999 one-time, only if wanted (website + web app are included in Full App). Google ₹2,100 once and Apple $99/year developer fees are paid to them', 'Zomato & Swiggy integration: ₹4,000/year', 'Thermal printer: free with Complete or Full App on yearly billing, otherwise bought separately'], 'school': ['WhatsApp messages: prepaid credits, ≈₹1.20–1.45 per offer/promotional message, ₹0.16–0.19 per bill, reminder or alert', 'SMS to parents not on WhatsApp: SMS credits', "Online fee payments: your payment gateway's charges", 'AI paper checking beyond 500 pages a month (Premium)', 'Android & iPhone app on Play Store / App Store: ₹9,999 one-time, optional (website + web app included in Premium)', 'Biometric or RFID hardware, if wanted, bought separately'], 'coaching': ['WhatsApp messages: prepaid credits, ≈₹1.20–1.45 per offer/promotional message, ₹0.16–0.19 per bill, reminder or alert', 'SMS credits', "Online fee payments: your payment gateway's charges", 'AI paper checking beyond 300 pages a month (Premium)', 'Android & iPhone app on Play Store / App Store: ₹4,999 one-time, optional (website + web app included in Premium)'], 'gaming': ['WhatsApp messages: prepaid credits, ≈₹1.20–1.45 per offer/promotional message, ₹0.16–0.19 per bill, reminder or alert (bills and time-up reminders on Premium)', 'Bill printer, if wanted, bought separately'], 'loyalty': ['WhatsApp messages: prepaid credits, ≈₹1.20–1.45 per offer/promotional message, ₹0.16–0.19 per bill, reminder or alert (birthday and win-back offers)'], 'reviews': ['WhatsApp messages: prepaid credits, ≈₹1.20–1.45 per offer/promotional message, ₹0.16–0.19 per bill, reminder or alert (review requests sent on WhatsApp)', 'Printed QR standees, if wanted'], 'attendance': ['WhatsApp messages: prepaid credits, ≈₹1.20–1.45 per offer/promotional message, ₹0.16–0.19 per bill, reminder or alert (salary slips and alerts on WhatsApp)'], 'qr': ['Printed QR table tents, if wanted', 'Online payments, if guests pay from the menu: gateway charges']}
PRODUCTS = [
 dict(key="fw", name="FoodieWoodie", sub="Restaurant & café POS", color="#b0124a", c2="#ff6a1a", url="scale.branditudeglobal.com/restaurant",
  ad=f"{ROOT}/ads/foodiewoodie-ad-poster.jpg", logo=f"{ROOT}/ads/foodiewoodie-logo.png",
  app_note="Full App = your own ordering website + web app (opens on every phone, can be added to the home screen) + Porter delivery + the full FoodieWoodie POS, for ₹3,999/month with no setup fee. Customers order and pay online; one tap on the order screen books a Porter rider (or Borzo, Shadowfax, Shiprocket Quick) and the customer gets live tracking. Only if the restaurant wants its own app on Play Store and App Store: ₹29,999 one-time (Google ₹2,100 once and Apple $99/year developer fees are paid to them directly).", who="Restaurants, cafés, QSRs, bakeries, sweet shops, cloud kitchens, hotels and dhabas that bill every day.",
  pains=["Bills on paper or an old billing machine: slow at rush hour, mistakes, no reports", "Zomato & Swiggy take 20–30% of every order", "Few Google reviews, guests don't come back, staff come late"],
  hooks=["Still billing on paper? You're losing money every night.", "What if every bill also brought you a Google review?", "Your own ordering app. No 25% commission."],
  plans=["fw-pos", "fw-pos-reviews", "fw-complete", "food-app"],
  addons=[("Play Store + App Store app (optional)", "₹29,999 once"), ("Zomato & Swiggy integration", "₹4,000 / year"), ("Google reviews", "₹199 / month"), ("Loyalty card", "₹199 / month"), ("Staff attendance & salary", "₹199 / month"), ("Accounts & GST", "₹199 / month")],
  offer="FREE thermal bill printer with Complete or Full App on yearly billing",
  objections=[("We already use Petpooja.", "FoodieWoodie bills the same way and starts at ₹499. It also brings guests back: review QR, loyalty and WhatsApp offers are built in, not extra."),
              ("Do I have to pay ₹29,999 for the app?", "No. Your website and web app are included in ₹3,999 a month and work on every phone. The ₹29,999 is only if you want your own app on Play Store and App Store."),
              ("I don't have a printer.", "Take Complete on yearly billing and the printer is free. Any 58 or 80 mm thermal printer also works."),
              ("My staff can't learn new software.", "We set up the menu, tables and printer for them, the same day. Billing is tap, tap, print.")],
  vs="Porter delivery: one tap on the order screen books a Porter rider (or Borzo, Shadowfax, Shiprocket Quick); customers get live tracking. Petpooja, Posist and DotPe charge ₹10,000+ a year for billing alone. FoodieWoodie Complete adds reviews, loyalty, staff salary and accounts for ₹11,990 a year, with a free printer."),
 dict(key="school", name="Branditude School", sub="Schools & colleges", color="#0e4d34", c2="#f2c94c", url="scale.branditudeglobal.com/school",
  ad=f"{ROOT}/hook/ad-school-fees-pending.jpg",
  who="Pre-schools, K-12 schools (CBSE, ICSE, State board), junior colleges and degree colleges.",
  pains=["Fees pending every month; the office spends days calling parents", "Report cards, TCs and ID cards made by hand", "Parents ask 'where is the bus?', 'what's the homework?' all day"],
  hooks=["Fees pending again? Stop chasing parents.", "Report cards for the whole school in minutes, not weeks.", "Your own school app in Hindi, English and 9 more languages."],
  plans=["school-basic", "school-pro", "school-premium"], addons=[],
  offer="Flat price: no per-student charges, unlike most school ERPs",
  objections=[("We already have an ERP.", "Most ERPs charge per student. Ours is flat from ₹799, and adds WhatsApp fee reminders, Google reviews for admissions and staff salary."),
              ("Parents won't install an app.", "They don't have to. Every parent gets a link on WhatsApp. The app is there for schools that want it (Premium)."),
              ("Our data is in Excel.", "We import students, parents and fees from your Excel sheet for you.")],
  vs="Schoolites charges ₹10 per student per month and others charge per student per term. A 500-student school pays ₹50,000+ a year there; ours is ₹7,990 to ₹29,990 a year flat."),
 dict(key="coaching", name="Branditude Coaching", sub="Coaching classes", color="#1b2b63", c2="#ff8a1f", url="scale.branditudeglobal.com/coaching",
  ad=f"{ROOT}/hook/ad-coaching-own-app.jpg",
  who="Coaching centres, tuition classes, JEE/NEET/CA/UPSC institutes, music, dance and sports academies.",
  pains=["Fees collected late; receipts in a notebook", "Big institutes have apps and test series, small ones look outdated", "Checking test papers takes teachers hours"],
  hooks=["Big institutes have apps. Now you do too.", "Fee reminders go on WhatsApp by themselves.", "AI checks your test papers in minutes."],
  plans=["coaching-classes", "coaching-pro", "coaching-premium"], addons=[],
  offer="Sell test series to outside students under the institute's own brand (Premium)",
  objections=[("Classplus is the big name.", "Classplus focuses on the app. We run the whole institute (fees, attendance, salary, accounts, reviews) and still give the app in Premium."),
              ("We're small, 60 students.", "Coaching Classes is ₹499 a month, less than one student's fee."),
              ("Will AI marks be right?", "The teacher sees every AI mark and can change it before it is final.")],
  vs="Coaching apps start around ₹1,500 a month for the app alone. Coaching Premium is ₹1,999 with the app, test series, AI paper checking and the full office."),
 dict(key="gaming", name="Branditude Gaming", sub="Gaming zones", color="#0b1030", c2="#22d3ee", url="scale.branditudeglobal.com/gaming",
  ad=f"{ROOT}/hook/ad-gaming-unbilled-minutes.jpg",
  who="PS5 and Xbox lounges, gaming cafés, VR zones, snooker and pool clubs.",
  pains=["Minutes go unbilled when staff forget to stop timers", "LP (loser pays) matches calculated by hand", "No idea which station or hour makes money"],
  hooks=["Every unbilled minute is your money gone.", "LP billing done in one tap.", "Happy hours, bookings and memberships, all on one screen."],
  plans=["game-club", "game-club-pro"], addons=[],
  offer="FREE setup of stations, prices and happy hours",
  objections=[("We use a register.", "A register can't show live timers or warn staff 15 minutes before time is up. This pays for itself in a week of missed minutes."),
              ("Clutchr does this.", "Clutchr is ₹999 to ₹3,999 a month. Game Club is ₹850 and Premium ₹1,500.")],
  vs="Clutchr ₹999–3,999 a month; Game Club ₹850, Premium ₹1,500 with WhatsApp bills, loyalty and staff salary."),
 dict(key="loyalty", name="Loyalty Card", sub="For any business", color="#8a1538", c2="#ff6fa3", url="scale.branditudeglobal.com/loyalty-card",
  ad=f"{ROOT}/hook/ad-loyalty-come-back.jpg",
  who="Cafés, salons, bakeries, gyms, laundries, clothing shops, any business where customers can come back.",
  pains=["Customers come once and never return", "Paper stamp cards get lost", "No list of customers to send offers to"],
  hooks=["They came once. Make them come back 10 times.", "A stamp card that never gets lost.", "Birthday offers on WhatsApp, sent by themselves."],
  plans=["loyalty-card"], addons=[], offer="FREE setup and printed QR standee design",
  objections=[("Customers won't download an app.", "No app. They scan a QR and the card opens on their phone."),], vs=""),
 dict(key="reviews", name="Google Reviews", sub="For any business", color="#12245c", c2="#f6c12d", url="scale.branditudeglobal.com/reviews",
  ad=f"{ROOT}/hook/ad-reviews-higher-rating.jpg",
  who="Any business on Google Maps: restaurants, clinics, salons, shops, schools, hotels, showrooms.",
  pains=["Competitor nearby has more stars and gets the customers", "Happy customers never leave a review", "One angry review sits on top for months"],
  hooks=["Customers pick the higher rating. Is it yours?", "Turn happy customers into 5-star reviews.", "Hear complaints before Google does."],
  plans=["review-feedback"], addons=[], offer="FREE setup and review QR design",
  objections=[("Is this fake reviews?", "No. Only real customers review. We just make it one tap for happy ones and send unhappy ones to you privately."),], vs=""),
 dict(key="attendance", name="Staff Attendance & Salary", sub="For any business", color="#0b4a4f", c2="#ff7a59", url="scale.branditudeglobal.com/staff-attendance",
  ad=f"{ROOT}/hook/ad-attendance-came-on-time.jpg",
  who="Any business with 2 or more staff: shops, restaurants, offices, clinics, factories.",
  pains=["Staff come late and say they were on time", "Salary worked out by hand every month", "Leave and overtime arguments"],
  hooks=["'Sir, I came on time.' Now you'll know.", "Salary slips in one tap.", "Check-in only works at your shop."],
  plans=["staff-attendance"], addons=[], offer="FREE setup",
  objections=[("We have a biometric machine.", "Keep it. Schools can connect it; for others, phone check-in works only inside your shop's radius, and salary is worked out automatically."),], vs=""),
 dict(key="qr", name="QR Menu", sub="Restaurants & cafés", color="#10402a", c2="#3ddc84", url="scale.branditudeglobal.com/qr-menu",
  ad=f"{ROOT}/hook/ad-qr-menu-stop-reprinting.jpg",
  who="Restaurants, cafés, bakeries, hotels and bars.",
  pains=["Menus reprinted every time prices change", "Stained, torn menus", "No photos, so guests order less"],
  hooks=["Prices changed again? Stop reprinting menus.", "Guests order more when they see photos.", "Change any price in 10 seconds."],
  plans=["qr-menu-6"], addons=[], offer="FREE setup of the full menu with photos",
  objections=[("Older guests prefer paper.", "Keep one paper menu. The QR is for everyone else, and it's always up to date."),], vs=""),
]

from PIL import Image
def im(path, px=900):
    os.makedirs("/tmp/kitimg", exist_ok=True)
    t = "/tmp/kitimg/" + os.path.basename(path).rsplit(".", 1)[0] + f"-{px}.jpg"
    if not os.path.exists(t):
        x = Image.open(path).convert("RGB"); x.thumbnail((px, px)); x.save(t, "JPEG", quality=82)
    return "file://" + t

FONTS = """@font-face{font-family:P;src:url(file:///usr/share/fonts/truetype/google-fonts/Poppins-Bold.ttf);font-weight:700}
@font-face{font-family:P;src:url(file:///usr/share/fonts/truetype/google-fonts/Poppins-Medium.ttf);font-weight:500}
@font-face{font-family:I;src:url(file:///usr/share/fonts/opentype/inter/Inter-Regular.otf);font-weight:400}
@font-face{font-family:I;src:url(file:///usr/share/fonts/opentype/inter/Inter-SemiBold.otf);font-weight:600}
@page{size:A4;margin:0}*{box-sizing:border-box}html,body{margin:0}
body{font-family:I,sans-serif;color:#151a2d;font-size:10.5pt;line-height:1.45;-webkit-print-color-adjust:exact;print-color-adjust:exact}
h1,h2,h3,h4{font-family:P,sans-serif;margin:0;line-height:1.12;letter-spacing:-.01em}
.page{width:210mm;height:297mm;position:relative;overflow:hidden;page-break-after:always;break-after:page}
.pad{padding:16mm 15mm}.muted{color:#5c6378}.foot{position:absolute;left:15mm;right:15mm;bottom:9mm;display:flex;justify-content:space-between;font-size:8pt;color:#8a90a3}
ul{margin:0;padding:0;list-style:none}"""

def plan_cards(p, brochure=False):
    out = []
    for slug in p["plans"]:
        x = PL.get(slug)
        if not x: continue
        price = f'<b>{inr(x["m"])}</b><span>/month</span>'
        yr = f'{inr(x["y"])}/year' + (f' · setup {inr(x["s"])}' if float(x["s"]) else "")
        feats = x["f"] or []
        if brochure: feats = feats[:4 if len(p['plans']) > 3 else 5]
        out.append(f'''<div class="plan"><h4>{e(x["name"])}</h4><p class="tag">{e(x.get("tagline") or "")}</p>
          <div class="price">{price}</div><p class="yr">{yr}</p><ul>{"".join(f"<li>{e(f)}</li>" for f in feats)}</ul></div>''')
    return f'<div class="plans n{len(out)}">{"".join(out)}</div>'

def extras_html(p):
    a = f'<div class="appn"><b>About the app:</b> {e(p["app_note"])}</div>' if p.get("app_note") else ""
    return a + f'<div class="xtra"><p class="lbl">Extra charges, only if they use them</p><ul>{"".join(f"<li>{e(x)}</li>" for x in EXTRAS[p["key"]])}</ul></div>'

def kit():
    css = FONTS + """
.cover{background:#0f1733;color:#fff}.cover .grid{position:absolute;right:-30mm;top:18mm;display:grid;grid-template-columns:repeat(3,62mm);gap:5mm;transform:rotate(-8deg);opacity:.95}
.cover .grid img{width:62mm;height:62mm;border-radius:5mm;box-shadow:0 8mm 16mm rgba(0,0,0,.45)}
.cover .txt{position:absolute;left:15mm;bottom:22mm;right:15mm}.cover .k{display:inline-block;background:#2dd4a0;color:#06231a;font:700 9pt P;padding:1.6mm 3.5mm;border-radius:20mm;margin-bottom:6mm}
.cover h1{font-size:46pt}.cover p{color:#c8d1f2;font-size:12.5pt;max-width:150mm;margin-top:4mm}
.cover .shade{position:absolute;inset:0;background:linear-gradient(180deg,rgba(15,23,51,0) 30%,rgba(15,23,51,.95) 62%,#0f1733 75%)}
h2.sec{font-size:22pt;margin-bottom:2mm}.lead{font-size:11.5pt;color:#4a5068;margin:0 0 7mm}
.steps{display:grid;grid-template-columns:repeat(5,1fr);gap:3.5mm;margin-bottom:8mm}.steps div{background:#f3f5fb;border-radius:4mm;padding:4mm}
.steps b{display:grid;place-items:center;width:8mm;height:8mm;border-radius:50%;background:#2f4fb8;color:#fff;font:700 10pt P;margin-bottom:2.5mm}.steps h4{font-size:10.5pt;margin-bottom:1.5mm}.steps p{margin:0;font-size:9pt;color:#4a5068}
.two{display:grid;grid-template-columns:1fr 1fr;gap:6mm}.box{border:1px solid #e3e7f0;border-radius:4mm;padding:5mm}.box h3{font-size:13pt;margin-bottom:3mm}
.box li{padding:1.6mm 0 1.6mm 6mm;position:relative;border-bottom:1px dashed #e3e7f0}.box li:last-child{border:0}.box li:before{content:"";position:absolute;left:0;top:3.6mm;width:2.4mm;height:2.4mm;border-radius:50%;background:#2dd4a0}
table.glance{width:100%;border-collapse:collapse;font-size:9.6pt}table.glance th{text-align:left;font:700 9pt P;color:#fff;background:#0f1733;padding:2.6mm 3mm}table.glance td{padding:2.3mm 3mm;border-bottom:1px solid #e8ebf3;vertical-align:top}
table.glance tr.g td{background:#f3f5fb;font:700 10pt P;color:#0f1733}table.glance td.r{text-align:right;white-space:nowrap;font-weight:600}
.band.slim{height:30mm}.band.slim h1{font-size:22pt}.plans .plan{break-inside:avoid}.band h1{max-width:118mm}.band{height:44mm;color:#fff;padding:11mm 15mm 0;position:relative}.band h1{font-size:27pt}.band p{opacity:.9;font-size:11.5pt;margin-top:1.5mm}
.band img.ad{position:absolute;right:15mm;top:10mm;width:58mm;height:58mm;border-radius:4mm;box-shadow:0 6mm 14mm rgba(0,0,0,.35);border:1.2mm solid #fff}
.band img.logo{position:absolute;right:77mm;top:9mm;width:22mm;height:22mm;border-radius:3mm;background:#fff}
.body{padding:7mm 15mm 0}.cols{display:grid;grid-template-columns:1fr 70mm;gap:6mm}.lbl{font:700 8.5pt P;text-transform:none;color:#8a90a3;margin:0 0 1.2mm}
.who{margin:0 0 4mm;font-size:10pt}.pains li{padding-left:5mm;position:relative;margin-bottom:1.2mm;font-size:9.6pt}.pains li:before{content:"✕";position:absolute;left:0;color:#d23b4a;font-weight:700}
.hooks li{font:500 10pt P;padding:2mm 3mm;border-left:1.2mm solid var(--c);background:#f6f7fb;border-radius:0 2mm 2mm 0;margin-bottom:1.8mm}
.link{font:700 10pt P;color:#2f4fb8;margin-top:3mm}
.plans{display:grid;gap:3mm;margin-top:5mm}.plans.n1{grid-template-columns:1fr}.plans.n2{grid-template-columns:1fr 1fr}.plans.n3{grid-template-columns:repeat(3,1fr)}.plans.n4{grid-template-columns:repeat(4,1fr)}
.plan{border:1px solid #e3e7f0;border-top:1.4mm solid var(--c);border-radius:3mm;padding:3.5mm}.plan h4{font-size:10.5pt}.plan .tag{font-size:8pt;color:#6a7086;margin:1mm 0 2mm;min-height:7mm}
.plan .price b{font:700 15pt P;color:var(--c)}.plan .price span{font-size:8.5pt;color:#6a7086}.plan .yr{font-size:8pt;color:#6a7086;margin:0 0 2mm}
.plan li{font-size:8.6pt;padding:.9mm 0 .9mm 3.6mm;position:relative;line-height:1.32}.plan li:before{content:"";position:absolute;left:0;top:2.2mm;width:1.6mm;height:1.6mm;border-radius:50%;background:var(--c)}
.plans.n1 .plan ul{columns:2;column-gap:6mm}
.row3{display:grid;grid-template-columns:1fr 1fr;gap:5mm;margin-top:5mm}.obj p{margin:0 0 2.5mm;font-size:9pt}.obj b{display:block;font:700 9.4pt P}
.offer{background:var(--c);color:#fff;border-radius:3mm;padding:3mm 4mm;font:700 10pt P;margin-top:4mm}.addons li{display:flex;justify-content:space-between;font-size:9pt;padding:1mm 0;border-bottom:1px dashed #e3e7f0}
.appn{font-size:9.2pt;background:#eef3ff;border-radius:3mm;padding:3mm 4mm;margin-top:4mm}.xtra{margin-top:4mm;border:1px dashed #c9cfdd;border-radius:3mm;padding:3mm 4mm}.xtra li{font-size:8.6pt;padding:.6mm 0 .6mm 4mm;position:relative}.xtra li:before{content:"+";position:absolute;left:0;color:#8a90a3;font-weight:700}
.vs{font-size:9pt;background:#fff8e6;border-radius:3mm;padding:3mm 4mm;margin-top:3mm}
"""
    pages = []
    ads = [p["ad"] for p in PRODUCTS][:6] + [f"{ROOT}/hook/ad-qr-menu-stop-reprinting.jpg", f"{ROOT}/hook/ad-attendance-came-on-time.jpg", f"{ROOT}/ads/foodiewoodie-logo.png"]
    pages.append(f'''<section class="page cover"><div class="grid">{"".join(f'<img src="{im(a,500)}">' for a in ads)}</div><div class="shade"></div>
      <div class="txt"><span class="k">From today · Dec 2026</span><h1>Branditude<br>Sales Kit</h1><p>Every product, every plan, every price, and exactly what to say to close the sale.</p></div></section>''')
    steps = [("Find", "Pick a lead from Website leads in the portal, or walk into a business that fits a product."), ("Hook", "Open with the hook line for that product. Talk about their problem, not our features."),
             ("Show", "Send the product link or show the ad. Book a 10-minute demo."), ("Trial", "Every plan starts with a 3-day free trial. We set everything up."), ("Close", "Make the quotation in the portal, send it, follow up within 24 hours.")]
    rows = []
    groups = [("FoodieWoodie · restaurants & cafés", ["fw-pos", "fw-pos-reviews", "fw-complete", "food-app"]), ("Schools & colleges", ["school-basic", "school-pro", "school-premium"]),
              ("Coaching classes", ["coaching-classes", "coaching-pro", "coaching-premium"]), ("Gaming zones", ["game-club", "game-club-pro"]), ("For any business", ["loyalty-card", "review-feedback", "staff-attendance", "qr-menu-6"])]
    for g, sl in groups:
        rows.append(f'<tr class="g"><td colspan="4">{e(g)}</td></tr>')
        for s in sl:
            x = PL[s]; rows.append(f'<tr><td><b>{e(x["name"])}</b></td><td class="r">{inr(x["m"])}/mo</td><td class="r">{inr(x["y"])}/yr</td><td class="r">{APPFEE.get(s, "–")}</td></tr>')
    pages.append(f'''<section class="page pad"><h2 class="sec">How we sell</h2><p class="lead">Five steps, every time. Lead with the customer's problem.</p>
      <div class="steps">{"".join(f'<div><b>{i+1}</b><h4>{t}</h4><p>{d}</p></div>' for i,(t,d) in enumerate(steps))}</div>
      <div class="two"><div class="box"><h3>Offers you can use</h3><ul><li>3-day free trial on every plan</li><li>We set everything up for them, free</li><li>Yearly billing = 2 months free</li><li>FoodieWoodie Complete or Full App yearly: <b>free thermal bill printer</b></li><li>Schools: flat price, no per-student charges</li></ul></div>
      <div class="box"><h3>Your tools</h3><ul><li><b>Website leads</b> (portal): people who filled "Contact us". Take one, call within 15 minutes</li><li><b>Quotation</b> (portal → Clients): prices and setup fees fill in by themselves</li><li><b>Ad graphics</b>: one per product, for WhatsApp status and Instagram</li><li><b>Product links</b>: send the page for their business, never the home page</li></ul></div></div>
      <div class="foot"><span>Branditude Sales Kit · Dec 2026</span><span>Questions: Kunal · +91 88558 37148</span></div></section>
      <section class="page pad"><h2 class="sec">All prices at a glance</h2><p class="lead">Monthly prices. Yearly billing gives 2 months free. Every plan has a 3-day free trial.</p><table class="glance"><tr><th>Plan</th><th style="text-align:right">Monthly</th><th style="text-align:right">Yearly</th><th style="text-align:right">Optional store app</th></tr>{"".join(rows)}</table>
      <div class="foot"><span>Branditude Sales Kit · Dec 2026</span><span>Questions: Kunal · +91 88558 37148</span></div></section>''')
    for p in PRODUCTS:
        long = sum(len(PL[x]["f"] or []) for x in p["plans"] if x in PL) > 13
        logo = f'<img class="logo" src="{im(p["logo"],300)}">' if p.get("logo") else ""
        addons = f'<p class="lbl" style="margin-top:4mm">Add-ons</p><ul class="addons">{"".join(f"<li><span>{e(a)}</span><b>{e(b)}</b></li>" for a,b in p["addons"])}</ul>' if p["addons"] else ""
        vs = f'<div class="vs"><b>vs competitors:</b> {e(p["vs"])}</div>' if p["vs"] else ""
        pages.append(f'''<section class="page" style="--c:{p["color"]}"><div class="band" style="background:linear-gradient(120deg,{p["color"]},{p["color"]} 55%,{p["c2"]})">
          <h1>{e(p["name"])}</h1><p>{e(p["sub"])}</p>{logo}<img class="ad" src="{im(p["ad"])}"></div>
          <div class="body"><div class="cols"><div><p class="lbl">Who to sell to</p><p class="who">{e(p["who"])}</p>
            <p class="lbl">Their problems</p><ul class="pains">{"".join(f"<li>{e(x)}</li>" for x in p["pains"])}</ul>
            <p class="lbl" style="margin-top:4mm">Open with one of these</p><ul class="hooks">{"".join(f"<li>“{e(h)}”</li>" for h in p["hooks"])}</ul>
            <p class="link">{e(p["url"])}</p></div><div></div></div>
          {"" if long else plan_cards(p)}
          <div class="row3"><div class="obj"><p class="lbl">If they say…</p>{"".join(f"<p><b>“{e(q)}”</b>{e(a)}</p>" for q,a in p["objections"])}</div>
            <div><div class="offer">🎁 {e(p["offer"])}</div>{addons}{vs}</div></div>
          {"" if long else extras_html(p)}</div>
          <div class="foot"><span>{e(p["name"])} · {e(p["url"])}</span><span>3-day free trial · yearly = 2 months free</span></div></section>''')
        if long:
            pages.append(f'''<section class="page" style="--c:{p["color"]}"><div class="band slim" style="background:linear-gradient(120deg,{p["color"]},{p["color"]} 55%,{p["c2"]})"><h1>{e(p["name"])}: plans</h1><p>Everything in each plan. Monthly prices; yearly = 2 months free.</p></div>
              <div class="body">{plan_cards(p)}{"" if p.get("app_note") else extras_html(p)}</div><div class="foot"><span>{e(p["name"])} · {e(p["url"])}</span><span>3-day free trial on every plan</span></div></section>''')
        if p.get("app_note"):
            pages.append(f'''<section class="page" style="--c:{p["color"]}"><div class="band slim" style="background:linear-gradient(120deg,{p["color"]},{p["color"]} 55%,{p["c2"]})"><h1>{e(p["name"])}: app, delivery & extras</h1><p>What's included, and what costs extra only if they use it.</p></div>
              <div class="body">{extras_html(p)}</div><div class="foot"><span>{e(p["name"])} · {e(p["url"])}</span><span>3-day free trial on every plan</span></div></section>''')
    return f"<!doctype html><meta charset=utf-8><title>Branditude Sales Kit</title><style>{css}</style>{''.join(pages)}"

def brochure():
    qr = open("/tmp/qrcode.min.js").read()
    css = FONTS + """
.cover{background:radial-gradient(120% 80% at 80% 10%,#2f4fb8 0%,#16245c 45%,#0b1230 100%);color:#fff}
.cover .in{position:absolute;left:16mm;right:16mm;top:18mm}.cover h1{font-size:36pt;max-width:170mm}.cover p{font-size:14pt;color:#cdd6f6;max-width:150mm;margin-top:5mm}
.cover .tiles{position:absolute;left:16mm;right:16mm;bottom:16mm;display:grid;grid-template-columns:repeat(2,1fr);gap:5mm}
.cover .tile{border-radius:4mm;overflow:hidden;background:#fff;color:#151a2d}.cover .tile img{width:100%;height:78mm;object-fit:cover;object-position:top;display:block}.cover .tile b{display:block;font:700 9.5pt P;padding:2.4mm 3mm}
.top{height:100mm;position:relative;color:#fff;padding:16mm 16mm 0}.top .tt{max-width:88mm}.top h2{font-size:28pt;color:#fff}.top .sub{font-size:12pt;opacity:.85;margin:2mm 0 6mm}
.top .hk{font:500 15pt P;line-height:1.25;margin:0}.top .adx{position:absolute;right:14mm;top:12mm;width:82mm;height:82mm;border-radius:4mm;border:1.4mm solid #fff;box-shadow:0 8mm 18mm rgba(0,0,0,.35)}
.cont{padding:9mm 16mm 0}.hero{height:118mm;position:relative;overflow:hidden}.hero img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:center 30%;filter:saturate(1.05)}
.hero .ov{position:absolute;inset:0;background:linear-gradient(180deg,rgba(0,0,0,0) 40%,var(--c) 100%)}

.bens{display:grid;grid-template-columns:1fr 1fr;gap:2.5mm 6mm;margin-bottom:2mm}.bens li{padding-left:6mm;position:relative;font-size:10pt}.bens li:before{content:"✓";position:absolute;left:0;color:var(--c);font-weight:700}
.plans{display:grid;gap:3mm;margin-top:5mm}.plans.n1{grid-template-columns:1fr}.plans.n2{grid-template-columns:1fr 1fr}.plans.n3{grid-template-columns:repeat(3,1fr)}.plans.n4{grid-template-columns:repeat(4,1fr)}
.plan{border:1px solid #e3e7f0;border-radius:3mm;padding:3.5mm;border-top:1.4mm solid var(--c)}.plan h4{font-size:10.5pt}.plan .tag{display:none}.plan .price b{font:700 15pt P;color:var(--c)}.plan .price span{font-size:8.5pt;color:#6a7086}
.plan .yr{font-size:8pt;color:#6a7086;margin:0 0 2mm}.plan li{font-size:8pt;padding:.7mm 0 .7mm 3.6mm;position:relative;line-height:1.3}.plan li:before{content:"";position:absolute;left:0;top:2.1mm;width:1.6mm;height:1.6mm;border-radius:50%;background:var(--c)}
.plans.n1 .plan ul{columns:2;column-gap:6mm}
.bx{position:absolute;left:16mm;right:16mm;bottom:45mm;font-size:8.6pt;color:#5c6378;margin:0}.cta{position:absolute;left:16mm;right:16mm;bottom:12mm;display:flex;align-items:center;gap:6mm;background:#f4f6fb;border-radius:4mm;padding:4mm 5mm}
.cta .q{background:#fff;padding:1.5mm;border-radius:2mm;line-height:0}.cta h4{font-size:12pt}.cta p{margin:1mm 0 0;font-size:9.5pt;color:#4a5068}.cta .offer{margin-left:auto;background:var(--c);color:#fff;font:700 9.5pt P;padding:2.5mm 4mm;border-radius:20mm;max-width:62mm;text-align:center}
.last{background:#0b1230;color:#fff}.last .in{padding:24mm 16mm}.last h2{font-size:30pt}.last .why{display:grid;grid-template-columns:1fr 1fr;gap:5mm;margin:10mm 0}
.last .why div{background:rgba(255,255,255,.07);border-radius:4mm;padding:5mm}.last .why h4{font-size:12.5pt;margin-bottom:1.5mm}.last .why p{margin:0;color:#c6cff0;font-size:10pt}
.last .contact{display:flex;gap:7mm;align-items:center;background:#fff;color:#151a2d;border-radius:5mm;padding:6mm}.last .contact h3{font-size:16pt}.last .contact p{margin:1.5mm 0 0;color:#4a5068}
"""
    BEN = {"fw": ["Bill in seconds, KOT straight to the kitchen", "Tables, waiter app and QR menu", "More Google reviews from every bill", "Loyalty card and WhatsApp offers", "Staff attendance, salary and GST accounts", "Own website + web app with Porter delivery, no commission"],
           "school": ["Fees collected online, reminders on WhatsApp", "Report cards, TC and ID cards in minutes", "Timetable, library, transport and hostel", "Live bus tracking for parents", "Staff attendance and salary", "School website and app, AI paper checking"],
           "coaching": ["Fees, receipts and reminders on WhatsApp", "Attendance with alerts to parents", "Tests, ranks and results", "Teacher salary and accounts", "Your own Android & iPhone app", "Test series and AI paper checking"],
           "gaming": ["Live timers on every station", "LP (loser pays) billing in one tap", "Happy-hour and weekend pricing", "Bookings, memberships and snacks", "Bills and reminders on WhatsApp", "Staff attendance and salary"],
           "loyalty": ["Digital stamp card, no app", "Customers join by scanning a QR", "Rewards and birthday offers on WhatsApp", "See who comes back and who doesn't"],
           "reviews": ["Review QR for your counter and bills", "Happy customers go to Google", "Unhappy ones reach you privately", "Rank higher on Google Maps"],
           "attendance": ["Check-in only at your shop", "Late passes and overtime approval", "Leave requests in the app", "Salary slips in one tap"],
           "qr": ["Menu with photos on every phone", "Orders straight to the kitchen", "Change prices in seconds", "No more printing costs"]}
    pages = []
    tiles = [("FoodieWoodie POS", f"{ROOT}/ads/foodiewoodie-ad-poster.jpg"), ("Schools", f"{ROOT}/hook/ad-school-fees-pending.jpg"), ("Coaching", f"{ROOT}/hook/ad-coaching-own-app.jpg"), ("Gaming zones", f"{ROOT}/hook/ad-gaming-unbilled-minutes.jpg")]
    pages.append(f'''<section class="page cover"><div class="in"><h1>Software that grows your business.</h1><p>Billing, fees, reviews, loyalty, staff salary and your own app, set up for you by Branditude. Every plan starts with a 3-day free trial.</p></div>
      <div class="tiles">{"".join(f'<div class="tile"><img src="{im(i,600)}"><b>{t}</b></div>' for t,i in tiles)}</div></section>''')
    for i, p in enumerate(PRODUCTS):
        qid = f"q{i}"
        pages.append(f'''<section class="page" style="--c:{p["color"]}"><div class="top" style="background:linear-gradient(135deg,{p["color"]},{p["color"]} 60%,{p["c2"]})">
          <div class="tt"><h2>{e(p["name"])}</h2><p class="sub">{e(p["sub"])}</p><p class="hk">“{e(p["hooks"][0])}”</p></div><img class="adx" src="{im(p["ad"])}"></div>
          <div class="cont"><ul class="bens">{"".join(f"<li>{e(b)}</li>" for b in BEN[p["key"]])}</ul>{plan_cards(p, True)}</div>
          <p class="bx"><b>Extra, only if used:</b> {e(" · ".join(x.split(":")[0] if ":" in x else x for x in EXTRAS[p["key"]]))}</p>
          <div class="cta"><div class="q" id="{qid}" data-u="https://{p["url"]}"></div><div><h4>Book a free demo</h4><p>{e(p["url"])}<br>WhatsApp +91 88558 37148</p></div><div class="offer">🎁 {e(p["offer"])}</div></div></section>''')
    pages.append(f'''<section class="page last"><div class="in"><h2>Why businesses choose Branditude</h2>
      <div class="why"><div><h4>We set it up for you</h4><p>Menu, fee structure, staff, printer and Google profile: our team does it, usually the same day.</p></div>
      <div><div style="display:none"></div><h4>One app, not five</h4><p>Billing, reviews, loyalty, WhatsApp, attendance and accounts work together.</p></div>
      <div><h4>Fair, simple prices</h4><p>From ₹199 a month. No per-student or per-bill charges. Yearly billing gives 2 months free.</p></div>
      <div><h4>Real support</h4><p>Talk to a person on WhatsApp. Training for your staff included.</p></div></div>
      <div class="contact"><div class="q" id="qlast" data-u="https://scale.branditudeglobal.com" style="line-height:0"></div><div><h3>Start your 3-day free trial</h3><p>scale.branditudeglobal.com<br>WhatsApp +91 88558 37148 · kunal@branditudeglobal.com</p></div></div></div></section>''')
    js = f"<script>{qr}</script><script>document.querySelectorAll('[data-u]').forEach(el=>new QRCode(el,{{text:el.dataset.u,width:86,height:86,colorDark:'#151a2d',colorLight:'#ffffff'}}));</script>"
    return f"<!doctype html><meta charset=utf-8><title>Branditude Brochure</title><style>{css}</style>{''.join(pages)}{js}"

open(os.path.join(OUT, "kit.html"), "w").write(kit())
open(os.path.join(OUT, "brochure.html"), "w").write(brochure())
print("ok")
