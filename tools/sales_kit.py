# Sales kit PDF for the intern sales team (prices as of 21 Dec 2026)
import sys
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.colors import HexColor, white
from reportlab.lib.utils import ImageReader
from PIL import Image
F='/usr/share/fonts/truetype/google-fonts/'
pdfmetrics.registerFont(TTFont('P', F+'Poppins-Regular.ttf')); pdfmetrics.registerFont(TTFont('PB', F+'Poppins-Bold.ttf')); pdfmetrics.registerFont(TTFont('PM', F+'Poppins-Medium.ttf'))
W,H=A4; M=40; INK=HexColor('#16182b'); MUTE=HexColor('#5b6075'); LINE=HexColor('#e3e6ef')
ADS='/home/claude/bgp2/out/'
import tempfile, os
def img(path, size=700):
    # embed as JPEG (not lossless) so the kit stays small enough to open on a phone
    im=Image.open(path).convert('RGB'); im.thumbnail((size,size)); t=os.path.join(tempfile.gettempdir(), 'kit_'+os.path.basename(path)+'.jpg'); im.save(t,'JPEG',quality=80); return t
def wrap(c, text, x, y, w, font='P', size=10.5, lead=15, color=MUTE):
    c.setFont(font,size); c.setFillColor(color); words=text.split(); line=''
    for wd in words:
        t=(line+' '+wd).strip()
        if c.stringWidth(t,font,size)>w: c.drawString(x,y,line); y-=lead; line=wd
        else: line=t
    if line: c.drawString(x,y,line); y-=lead
    return y
P=[
 dict(name='FoodieWoodie: restaurant & café POS', color='#b0124a', ad=ADS+'ads/foodiewoodie-ad-poster.jpg', url='scale.branditudeglobal.com/restaurant',
  who='Restaurants, cafés, bakeries, cloud kitchens, hotels', hook='"Still billing on paper? You\'re losing money every night."',
  plans=[('FoodieWoodie POS','₹499/mo','Billing, KOT, tables, waiter app, QR menu, inventory, reports'),('POS + Reviews','₹649/mo','+ review QR on every bill and table'),('Complete','₹1,199/mo','+ loyalty card, staff salary, accounts & GST, WhatsApp offers'),('Full App','₹29,999 setup + ₹3,999/mo','Own website + Android & iPhone app, delivery, everything')],
  extra=['FREE thermal bill printer with Complete or Full App on yearly billing','Zomato & Swiggy integration: ₹4,000/year','Add-ons ₹199/mo each: reviews, loyalty, staff attendance, accounts']),
 dict(name='Schools & colleges', color='#0e4d34', ad=ADS+'hook/ad-school-fees-pending.jpg', url='scale.branditudeglobal.com/school',
  who='Pre-schools, K-12 schools, colleges', hook='"Fees pending again? Stop chasing parents."',
  plans=[('School','₹799/mo','Admissions, fees with online payment, attendance, report cards, timetable, library, transport, TC & ID cards'),('School Pro','₹1,499/mo','+ staff salary (biometric), accounts & GST, advance-fee rewards, hostel, bus tracking, canteen, RFID'),('School Premium','₹2,999/mo + ₹9,999 setup','+ own website, Android & iPhone app, online tests, AI paper checking')],
  extra=['Flat price, no per-student charges','App in Hindi, English and 9 more languages','Automatic WhatsApp: absent alerts, fee reminders, results']),
 dict(name='Coaching classes', color='#1b2b63', ad=ADS+'hook/ad-coaching-own-app.jpg', url='scale.branditudeglobal.com/coaching',
  who='Coaching centres, tuition classes, academies', hook='"Big institutes have apps. Now you do too."',
  plans=[('Coaching Classes','₹499/mo','Batches, admissions, fees & reminders, attendance, tests and results'),('Coaching Pro','₹899/mo','+ teacher salary, accounts, reward points, bulk WhatsApp, chat, posters'),('Coaching Premium','₹1,999/mo + ₹4,999 setup','+ own Android & iPhone app, test series, AI paper checking, videos')],
  extra=['Sell test series under the institute\'s own brand','AI answer-sheet checking included in Premium']),
 dict(name='Gaming zones', color='#0b1030', ad=ADS+'hook/ad-gaming-unbilled-minutes.jpg', url='scale.branditudeglobal.com/gaming',
  who='PS5 lounges, gaming cafés, snooker & VR zones', hook='"Every unbilled minute is your money gone."',
  plans=[('Game Club','₹850/mo','Live station timers, LP billing, happy hours, snacks, bookings, GST bills'),('Game Club Premium','₹1,500/mo','+ WhatsApp bills & reminders, loyalty, birthday offers, staff salary')],
  extra=['Cheaper than Clutchr (₹999–3,999)']),
 dict(name='Loyalty card (any business)', color='#8a1538', ad=ADS+'hook/ad-loyalty-come-back.jpg', url='scale.branditudeglobal.com/loyalty-card',
  who='Cafés, salons, shops, gyms, any repeat business', hook='"They came once. Make them come back 10 times."',
  plans=[('Loyalty Card','₹199/mo','Digital stamp card, no app, rewards and birthday offers on WhatsApp')], extra=[]),
 dict(name='Google reviews (any business)', color='#12245c', ad=ADS+'hook/ad-reviews-higher-rating.jpg', url='scale.branditudeglobal.com/reviews',
  who='Any local business on Google Maps', hook='"Customers pick the higher rating. Is it yours?"',
  plans=[('Review & Feedback','₹199/mo','Review QR, happy customers to Google, complaints come to you privately')], extra=[]),
 dict(name='Staff attendance & salary (any business)', color='#0b4a4f', ad=ADS+'hook/ad-attendance-came-on-time.jpg', url='scale.branditudeglobal.com/staff-attendance',
  who='Any business with staff', hook='"\'Sir, I came on time.\' Now you\'ll know."',
  plans=[('Staff Attendance & Salary','₹199/mo','Check-in only at the shop, late passes, OT approval, leave, salary slips')], extra=[]),
 dict(name='QR menu', color='#10402a', ad=ADS+'hook/ad-qr-menu-stop-reprinting.jpg', url='scale.branditudeglobal.com/qr-menu',
  who='Restaurants, cafés, bakeries, hotels', hook='"Prices changed again? Stop reprinting menus."',
  plans=[('QR Menu','₹199/mo','Menu with photos, orders from the table, change prices any time')], extra=[]),
]
c=canvas.Canvas(sys.argv[1], pagesize=A4); c.setTitle('Branditude Sales Kit · Dec 2026'); c.setAuthor('Branditude Global')
# cover
c.setFillColor(HexColor('#101935')); c.rect(0,0,W,H,fill=1,stroke=0)
c.setFillColor(white); c.setFont('PB',34); c.drawString(M,H-150,'Branditude'); c.drawString(M,H-192,'Sales Kit')
c.setFont('P',13); c.setFillColor(HexColor('#c9d3f5')); c.drawString(M,H-222,'Products, prices and what to say · from 22 Dec 2026')
y=H-290
for t in ['Every product has its own page. Send the link for the business in front of you, never the home page.',
          'Every plan starts with a 3-day free trial. We set everything up for them.',
          'Website leads: people who fill "Contact us" on our site appear in the intern portal under Website leads. Take one and call or WhatsApp within 15 minutes.',
          'Quotations: make them in the intern portal (Clients > Quotation). Prices and setup fees are filled in for you.',
          'Ad graphics for each product are at the start of each page. Use them on WhatsApp status and Instagram.']:
    c.setFillColor(HexColor('#2dd4a0')); c.circle(M+5,y+4,3.5,fill=1,stroke=0); y=wrap(c,t,M+18,y,W-2*M-18,'P',12,18,white)-8
c.setFillColor(HexColor('#c9d3f5')); c.setFont('P',11); c.drawString(M,60,'Questions: Kunal · WhatsApp +91 88558 37148 · kunal@branditudeglobal.com'); c.showPage()
# product pages
for p in P:
    col=HexColor(p['color']); c.setFillColor(col); c.rect(0,H-70,W,70,fill=1,stroke=0)
    c.setFillColor(white); c.setFont('PB',20); c.drawString(M,H-45,p['name'])
    s=230; c.drawImage(img(p['ad']),W-M-s,H-90-s,s,s)
    x=M; y=H-110; tw=W-3*M-s+20
    c.setFont('PB',11); c.setFillColor(INK); c.drawString(x,y,'Who to sell to'); y=wrap(c,p['who'],x,y-16,tw)-6
    c.setFont('PB',11); c.setFillColor(INK); c.drawString(x,y,'Open with this line'); y=wrap(c,p['hook'],x,y-16,tw,'PM',12,17,col)-6
    c.setFont('PB',11); c.setFillColor(INK); c.drawString(x,y,'Link to send'); c.setFont('PM',11); c.setFillColor(HexColor('#2f4fb8')); c.drawString(x,y-16,p['url']); c.linkURL('https://'+p['url'],(x,y-20,x+c.stringWidth(p['url'],'PM',11),y-4))
    y=min(y-40,H-110-s-20)
    c.setFont('PB',13); c.setFillColor(INK); c.drawString(M,y,'Plans'); y-=10
    for nm,pr,ds in p['plans']:
        c.setStrokeColor(LINE); c.line(M,y,W-M,y); y-=20
        c.setFont('PB',11.5); c.setFillColor(INK); c.drawString(M,y,nm); c.setFillColor(col); c.drawRightString(W-M,y,pr)
        y=wrap(c,ds,M,y-16,W-2*M-10,'P',10.5,15)-4
    c.setStrokeColor(LINE); c.line(M,y,W-M,y); y-=24
    if p['extra']:
        c.setFont('PB',12); c.setFillColor(INK); c.drawString(M,y,'Good to know'); y-=18
        for e in p['extra']:
            c.setFillColor(col); c.circle(M+4,y+4,3,fill=1,stroke=0); y=wrap(c,e,M+14,y,W-2*M-14,'P',11,16,INK)-4
    c.setFont('P',9); c.setFillColor(MUTE); c.drawString(M,30,'Prices are per month. Yearly billing = 2 months free. 3-day free trial on every plan.'); c.drawRightString(W-M,30,'Branditude Sales Kit · Dec 2026')
    c.showPage()
c.save()
