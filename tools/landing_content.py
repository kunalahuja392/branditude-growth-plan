"""Content for industry, city and guide pages built by build_store.py.

Keep every claim true to the product. No invented testimonials, ratings or numbers.
Industry pages must stay genuinely different from each other (Google demotes copy-paste "doorway" pages).
"""

# Each industry: tools are product keys from build_store.P in the order that matters most for that business.
INDUSTRIES = {
 "restaurants": dict(
   name="Restaurants", single="restaurant", color=("#fff3e8", "#e0711a", "#a34d0c"),
   title="Restaurant Growth Tools: Google Reviews, QR Menu & Loyalty | Branditude",
   desc="Google reviews, a QR menu with table ordering, a loyalty card and staff salary for restaurants in India. Set up for you in 48 hours, from ₹199/month.",
   h1="More reviews, faster tables and regulars who come back, for your restaurant.",
   lede="Diners pick a restaurant from Google Maps in a few seconds, mostly by rating and review count. Branditude helps you collect reviews at the table, take orders from a QR menu, and bring diners back with a stamp card, all from one phone.",
   pains=[
     ("Happy diners leave without reviewing", "A review QR on every table and bill. The diner rates the meal, and if they loved it, a ready-written review opens on Google for them to post."),
     ("One bad night shows up on Google", "Diners who rate 1 to 3 stars can send you a private message with their number first, so you can call, apologise and fix it. The Google option is always there for them too."),
     ("Waiters lose time taking orders", "Guests scan the table QR, browse the menu with photos and order. The kitchen board shows the order with the table number."),
     ("Diners eat once and never return", "A digital stamp card (say, a free dessert on the 6th visit) and birthday coupons on WhatsApp give them a reason to come back."),
   ],
   tools=[("qr", "Table ordering from the guest's phone, priced per 6 tables."), ("rev", "Review QR on tables and bills, plus a private complaint inbox."), ("loy", "Stamp card and birthday coupons for regulars."), ("stf", "PIN check-in and salary for waiters, cooks and cleaners, with tips split your way.")],
   plan="Most restaurants start with the Pro plan, which includes the QR Menu for 6 tables plus every other tool. If you only need reviews and a loyalty card, the Basic plan covers both.",
   also=("/restaurant-app", "Want delivery orders without paying aggregator commission? See the restaurant ordering app with partner delivery."),
   faq=[
     ("Can I use the QR menu and still take orders the normal way?", "Yes. The QR menu is an extra way to order. Waiters can still take orders by hand, and guests pay at the counter as usual."),
     ("Will it work during the dinner rush?", "Yes. Orders appear on the kitchen board with a sound, and staff mark them ready and served. Sold-out items can be hidden in one tap."),
     ("Can I put the review QR on the bill?", "Yes. You get a printable QR for tables, the counter and bills, plus a counter-screen link that shows your live Google rating."),
     ("We are on Zomato and Swiggy. Do we still need Google reviews?", "Yes. Many diners search Google Maps first, and your Google rating appears there whether or not you are on delivery apps."),
   ]),
 "cafes": dict(
   name="Cafés", single="café", color=("#f6efe7", "#8a5a2b", "#5e3b19"),
   title="Café Loyalty Card, Google Reviews & QR Menu | Branditude",
   desc="A digital coffee stamp card, more Google reviews and a QR menu for cafés in India. No app for customers. Set up for you in 48 hours, from ₹199/month.",
   h1="Turn first-time coffee drinkers into daily regulars.",
   lede="A café lives on regulars. Branditude replaces the paper stamp card with one on the customer's phone, collects Google reviews while the coffee is still warm, and lets guests order from a QR menu at the table.",
   pains=[
     ("Paper stamp cards get lost", "The stamp card lives on the customer's phone, opened from a link. Staff stamp it in seconds by scanning or typing the number."),
     ("A new café needs reviews fast", "A review QR on the counter. Customers rate their visit, and happy ones post a ready-written review in their own words."),
     ("Small team, long queue", "Guests order from the table QR, so the counter can focus on making drinks."),
     ("Quiet weekday afternoons", "Send a festival or happy-hour coupon on WhatsApp to customers who have not visited in a while."),
   ],
   tools=[("loy", "Digital stamp card: a free coffee on the 10th visit, or whatever you choose."), ("rev", "Counter review QR and a private inbox for complaints."), ("qr", "Table and counter QR ordering."), ("stf", "PIN check-in for baristas and shift-wise salary.")],
   plan="The Basic plan (Loyalty Card, Review & Feedback and daily alerts) is where most cafés begin. Add the QR Menu when you want table ordering.",
   also=("/loyalty-card", "See exactly how the digital stamp card works."),
   faq=[
     ("Do customers need to install an app for the stamp card?", "No. The card opens in the phone's browser from a link or QR and can be saved to the home screen."),
     ("Can I give a reward before the card is full?", "Yes. You can set rewards on any visit, for example 10% off on visit 3 and a free coffee on visit 10."),
     ("Can students or office regulars get a different offer?", "Yes. Tag customers into groups and send each group its own coupon."),
     ("What if a customer forgets their phone?", "Staff can find them by phone number and add the stamp."),
   ]),
 "salons": dict(
   name="Salons & spas", single="salon", color=("#fbeef4", "#c2417a", "#8c2453"),
   title="Salon Software: Google Reviews, Loyalty & Staff Salary | Branditude",
   desc="Get more Google reviews, bring clients back with a loyalty card and birthday offers, and track stylist attendance and salary. For salons and spas in India, from ₹199/month.",
   h1="Fill your chairs with clients who come back, and reviews that prove it.",
   lede="People choose a salon by its Google rating and photos, then stay for the stylist. Branditude helps you collect reviews after every service, reward repeat visits, and work out stylist salary with tips.",
   pains=[
     ("Clients love the cut but don't review", "Show the review QR at the billing counter. The client rates the service, and a ready-written review mentioning what they liked opens on Google."),
     ("Clients drift to the salon next door", "A visit-based loyalty card and a birthday coupon on WhatsApp keep you top of mind."),
     ("Stylist attendance and commission disputes", "PIN check-in, late marks and leave are counted automatically, and tips are split your way at month end."),
     ("Unhappy clients post before you know", "1 to 3 star feedback reaches your private inbox with the client's number, so you can call and offer a fix."),
   ],
   tools=[("rev", "Review QR at the counter, plus a private complaint inbox."), ("loy", "Loyalty card and birthday and festival coupons."), ("stf", "Stylist check-in, leave, advances, tips and salary slips.")],
   plan="The Growth plan covers reviews, loyalty and staff attendance together, which is what most salons with a team need.",
   also=("/staff-attendance", "See how staff attendance and salary slips work."),
   faq=[
     ("Can I split tips between stylists?", "Yes. Split tips equally, by hours or by role, and they are added to each salary slip."),
     ("Can I send offers before Diwali or wedding season?", "Yes. Send a festival coupon on WhatsApp to all clients or to a tagged group. Messages use WhatsApp credits."),
     ("Will stylists see each other's salary?", "No. Only the owner and people you allow can see salary."),
     ("Does it work for a spa or nail studio?", "Yes. Any service business that bills clients can use the same tools."),
   ]),
 "clinics": dict(
   name="Clinics & dentists", single="clinic", color=("#e9f6f4", "#178a7a", "#0d5e53"),
   title="Google Reviews for Doctors, Dentists & Clinics in India | Branditude",
   desc="Collect patient feedback and more Google reviews, hear complaints privately first, and manage clinic staff attendance. For clinics and dental practices in India.",
   h1="A Google rating that reflects the care your patients actually get.",
   lede="Patients compare clinics on Google before they call. Most satisfied patients never write a review, while an unhappy one often does. Branditude asks every patient for feedback after the visit, sends happy patients to Google, and brings complaints to you first.",
   pains=[
     ("Satisfied patients rarely review", "A feedback QR at reception. Patients rate their visit in 20 seconds, and happy ones can post a ready-written review."),
     ("Complaints about waiting or billing", "Low ratings come to your private inbox with the patient's number, so the front desk can follow up the same day."),
     ("Reception and nursing staff timings", "PIN check-in with shift times, late marks and leave, and salary worked out at month end."),
   ],
   tools=[("rev", "Patient feedback QR, ready-written reviews and a private complaint inbox."), ("stf", "Attendance and salary for reception, nursing and support staff."), ("loy", "Optional: a visit card for physiotherapy or dental packages.")],
   plan="Review & Feedback on its own is the usual start for clinics. Add Staff Attendance when you want salary handled too.",
   also=("/reviews", "See how Review & Feedback works."),
   faq=[
     ("Is asking patients for reviews allowed?", "Yes, as long as every patient is asked the same way and nobody is offered anything in return for a review. We ask every patient for feedback and never hide the Google option."),
     ("Do you store medical records?", "No. Branditude only keeps the name, phone number, visit and feedback you choose to record. It is not a medical records system."),
     ("Can reviews mention treatments?", "Patients write and post their own reviews. The suggested text is based only on what the patient tapped, like friendly staff or short waiting time, and they can edit it."),
     ("Will it work for a multi-doctor clinic?", "Yes. Give each receptionist or manager their own login with only the permissions they need."),
   ]),
 "gyms": dict(
   name="Gyms & fitness studios", single="gym", color=("#eef1fb", "#3b5bd6", "#24399a"),
   title="Gym Software: Member Reviews, Loyalty & Trainer Attendance | Branditude",
   desc="More Google reviews from members, rewards for regular attendance, win-back offers on WhatsApp and trainer attendance with salary. For gyms and fitness studios in India.",
   h1="Keep members showing up, and let them tell Google about it.",
   lede="Members join in January and drift away by March. Branditude rewards regular visits, flags members who have stopped coming so you can send a win-back offer, collects Google reviews from happy members, and tracks trainer attendance.",
   pains=[
     ("Members stop coming quietly", "Alerts show members who have not visited in weeks, so you can message them on WhatsApp with an offer."),
     ("New gym, few reviews", "A review QR at the front desk for members to rate the gym and post a ready-written review."),
     ("Trainers late or absent", "Trainers check in with a PIN, and late marks and leave flow into their salary."),
   ],
   tools=[("loy", "Visit-based rewards, like a free PT session after 20 visits."), ("rev", "Front-desk review QR and private feedback."), ("stf", "Trainer and staff attendance, advances and salary.")],
   plan="The Growth plan covers loyalty, reviews and staff attendance together.",
   also=("/loyalty-card", "See how visit-based rewards work."),
   faq=[
     ("Does it replace my membership billing software?", "No. Branditude focuses on reviews, rewards, win-back messages and staff. Keep your existing membership billing."),
     ("Can I send a renewal reminder?", "Yes. Send a WhatsApp message to a group of members, for example those not seen in 60 days or more. Messages use WhatsApp credits."),
     ("Can members check in themselves?", "Members get their visit stamped at the desk by scanning their card or by phone number."),
   ]),
 "retail-shops": dict(
   name="Retail shops & showrooms", single="shop", color=("#f2f7ea", "#5b8f1f", "#3d6412"),
   title="Retail Shop Loyalty Program, Google Reviews & Staff Salary | Branditude",
   desc="A digital loyalty program, more Google reviews and staff attendance with salary for retail shops, showrooms, pharmacies and sweet shops in India. From ₹199/month.",
   h1="Get found on Google Maps, and give buyers a reason to return.",
   lede="Shoppers search \"near me\" on Google Maps and pick the store with the better rating. Branditude collects reviews at the billing counter, runs a points-free loyalty card that customers keep on their phone, and handles salary for your counter staff.",
   pains=[
     ("Few reviews compared to the big store nearby", "A review QR at billing. Happy buyers post a ready-written review in a few taps."),
     ("No way to reach past buyers", "Every stamp and review saves the customer's number, so you can send new-arrival and festival offers on WhatsApp."),
     ("Counter staff attendance and advances", "PIN check-in, advances deducted in the right month, and salary slips to share."),
   ],
   tools=[("rev", "Billing-counter review QR and private complaint inbox."), ("loy", "Visit-based loyalty card and coupons checked at the counter."), ("stf", "Attendance, advances and salary for shop staff.")],
   plan="The Basic plan (Review & Feedback, Loyalty Card and alerts) suits most single-counter shops. Move to Growth when you add staff attendance.",
   also=("/reviews", "See how the review QR works at a billing counter."),
   faq=[
     ("Does it work with my billing software?", "It runs alongside it. Staff add a stamp or coupon from their phone at billing."),
     ("Can I send new-arrival messages?", "Yes, on WhatsApp to all customers or a tagged group. Messages use WhatsApp credits."),
     ("Does it suit pharmacies and sweet shops?", "Yes. Any shop with repeat buyers can use the loyalty card and review QR."),
   ]),
}

CITY = dict(
  slug="nagpur", name="Nagpur",
  title="Google Reviews & Loyalty Card for Nagpur Businesses | Branditude",
  desc="Branditude is based in Nagpur. More Google reviews, a digital loyalty card, staff attendance and a QR menu for Nagpur cafés, restaurants, salons, clinics, gyms and shops, with in-person setup.",
  h1="Growth tools for Nagpur businesses, set up by a team in Nagpur.",
  lede="Branditude is a Nagpur team. We help local cafés, restaurants, salons, clinics, gyms and shops get more Google reviews, bring customers back and run staff salary, and we can visit your shop to set it up.",
  points=[
    ("Setup at your shop", "Choose \"Visit my shop (Nagpur)\" when you book a demo, and we will come over, set up your QR codes and train your staff."),
    ("Show up in \"near me\" searches", "Google Maps ranks local businesses partly on reviews. More genuine reviews, with replies, help you appear when people nearby search for what you sell."),
    ("Local keywords in your Google profile", "The SEO tools suggest search phrases for your category and area, like \"best café in Dharampeth\", for your profile description and posts. They are never put into customer reviews."),
    ("Support on WhatsApp", "Message us on WhatsApp Monday to Saturday, 10 am to 7 pm."),
  ],
  faq=[
    ("Do you only work with Nagpur businesses?", "No. We set up businesses across India over WhatsApp video. In Nagpur we can also visit in person."),
    ("Can you set up my Google Business Profile too?", "Yes. If you do not have one, we can create and set it up for you."),
    ("How fast can I start?", "Within 48 hours of signing up. Your dashboard opens straight away."),
  ])

GUIDES = {
 "how-to-get-more-google-reviews": dict(
   title="How to Get More Google Reviews (2026 Guide) | Branditude",
   desc="Practical, policy-safe ways for Indian local businesses to get more Google reviews: when to ask, what to say, review QR codes, replying, and what Google does not allow.",
   h1="How to get more Google reviews for your business",
   lede="A practical guide for café, restaurant, salon, clinic, gym and shop owners in India. No tricks that can get your reviews removed.",
   sections=[
     ("Why reviews matter so much", [
       "When someone searches for a business near them, Google shows a map with a few nearby options. Your star rating and number of reviews appear right there, before anyone visits your website. Google's own help pages list prominence, which includes reviews, as one of the factors in local ranking, alongside relevance and distance.",
       "Reviews also answer the questions customers have before they visit: is the food fresh, is the stylist good, how long is the wait. Recent reviews matter, because people trust what happened last month more than what happened three years ago.",
     ]),
     ("1. Make it very easy to leave a review", [
       "Most happy customers are willing to review. They just won't search for your business, find the right button and log in on their own. Give them a direct link that opens the review box.",
       "In your Google Business Profile, use \"Ask for reviews\" to copy your short review link. Put it in a QR code on the counter, on tables, on the bill and in your WhatsApp messages. See our guide to making a Google review QR code.",
     ]),
     ("2. Ask at the right moment, and ask everyone", [
       "Ask right after a good experience: when the bill is paid, the haircut is done or the treatment is finished. A short, friendly line from the person who served them works best.",
       "Ask every customer the same way. Google does not allow review gating, which means only asking customers you expect to be happy or discouraging negative reviews. Doing that can get reviews removed.",
     ]),
     ("3. Help customers know what to write", [
       "Many customers want to review but don't know what to say. Asking \"What did you like most?\" helps them write something specific, like the cold coffee or the friendly stylist, which is also more useful to the next customer.",
       "A suggested draft is fine as long as it comes from what the customer actually said and they can edit it or write their own. Never post reviews on a customer's behalf, and never write reviews for your own business.",
     ]),
     ("4. Don't pay or reward for reviews", [
       "Google's policy prohibits offering money, discounts or free items in exchange for reviews. India's standard on online consumer reviews (IS 19000:2022) also says businesses should not pay for reviews or block negative ones. You can still thank customers afterwards, or run a loyalty card that rewards visits, not reviews.",
     ]),
     ("5. Reply to every review", [
       "Reply to good reviews with a short thank-you that mentions what they liked. Reply to bad reviews calmly, apologise for the experience, and offer to fix it offline. Future customers read your replies as much as the reviews.",
     ]),
     ("6. Catch problems before they reach Google", [
       "Give unhappy customers an easy way to tell you privately, while still leaving the Google option open to them. A 1 to 3 star rating can open a short \"what went wrong\" form that reaches the owner with the customer's number, so you can call and fix it the same day.",
     ]),
     ("A simple weekly routine", [
       "Check new reviews on Monday and reply to all of them. Look at private complaints and call back. Count how many reviews you got last week and set a small target for this week. Thank the staff member who brought in the most.",
     ]),
   ],
   cta=("rev", "Branditude's Review & Feedback does all of this for you: a review QR, ready-written suggestions based on what the customer liked, a private complaint inbox and a weekly rating report."),
   faq=[
     ("How many Google reviews do I need?", "There is no fixed number. Aim to have more recent reviews than the businesses that appear next to you on Google Maps, and keep getting new ones every week."),
     ("Can I delete a bad review?", "No. You can reply to it, and you can report it to Google if it breaks Google's policies, for example if it is spam or not about a real experience."),
     ("Can I give a discount for a review?", "No. Offering anything in return for a review is against Google's policy and can get reviews removed."),
     ("Do reviews in Hindi count?", "Yes. Customers can review in any language."),
   ]),
 "google-review-qr-code": dict(
   title="Free Google Review QR Code Generator (+ How to Use It) | Branditude",
   desc="Make a free Google review QR code in seconds: paste your review link or Place ID, download the QR or a print-ready counter card, and see where to place it to get more reviews.",
   h1="Free Google review QR code generator",
   lede="Paste your Google review link, get a QR code customers can scan to leave a review, and download a print-ready card for your counter. Free, no sign-up. The guide below shows how to get your link and where to put the QR.",
   tool="review_qr",
   sections=[
     ("Step 1: Get your Google review link", [
       "Open Google Maps or Search while signed in to the Google account that manages your Business Profile, and search for your business name. In your profile, find \"Ask for reviews\" (sometimes shown under Read reviews or Customers). Copy the short link Google shows you.",
       "If you know your Place ID, the link https://search.google.com/local/writereview?placeid=YOUR_PLACE_ID also opens the review box directly.",
     ]),
     ("Step 2: Turn the link into a QR code", [
       "Paste the link into any QR code generator and download the QR as a PNG or SVG. Test it with two different phones before you print. It should open your business with the star rating box already showing.",
     ]),
     ("Step 3: Put it where customers wait or pay", [
       "The billing counter is the best spot, because that is where customers pause. Tables, the bill folder, the takeaway bag, the reception desk and the mirror at a salon station also work well.",
       "Add a short line above the QR, like \"Enjoyed your visit? Tell Google in 20 seconds\". Make the QR at least 3 cm wide so older phones can scan it.",
     ]),
     ("Step 4: Ask, don't just display", [
       "A QR on the wall gets some reviews. A staff member who says \"If you liked it, would you scan this and leave us a review?\" gets many more. Ask every customer the same way, and never offer anything in return for a review.",
     ]),
     ("A plain QR vs. a feedback QR", [
       "A plain Google review QR is free and works. A feedback QR asks the customer to rate the visit first: happy customers get a one-tap Google review with a suggested draft, and unhappy ones can message you privately, with the Google option still available. That way you also hear about problems you can fix.",
     ]),
   ],
   cta=("rev", "Branditude gives you a ready-to-print feedback QR for counters, tables and bills, plus a counter-screen link that shows your live Google rating."),
   faq=[
     ("Is a Google review QR code free?", "Yes. The review link comes free from your Google Business Profile, and many QR generators are free."),
     ("Will the QR code expire?", "A QR made from your own review link does not expire. Some free generators make 'dynamic' QR codes that stop working after a trial, so choose a static QR."),
     ("Can customers review without a Google account?", "No. Google needs the customer to be signed in to a Google account to post a review. Most Android users already are."),
   ]),
}

GUIDES.update({
 "digital-loyalty-card": dict(
   title="Digital Loyalty Card vs Paper Stamp Card | Branditude",
   desc="Paper stamp cards get lost and can be faked. How a digital loyalty card works for cafés, salons and shops in India, what rewards to set, and how to start.",
   h1="Digital loyalty card vs paper stamp card",
   lede="Paper stamp cards are cheap and familiar, but most of them end up lost in a wallet. Here's how a digital card compares, and how to set up rewards that bring people back.",
   sections=[
     ("The problem with paper cards", [
       "Customers forget them, lose them or throw them away, so most cards never reach the reward. Stamps are easy to copy, and you can't see who your regulars are, how often they come or who has stopped coming.",
     ]),
     ("How a digital loyalty card works", [
       "The card lives on the customer's phone, opened from a link or QR code, with no app to install. At the counter, staff find the customer by phone number or scan their card and add a stamp. The reward applies automatically when they reach it.",
       "Because every stamp is linked to a phone number, you build a customer list as you go, and you can send a birthday offer or a \"we miss you\" message on WhatsApp.",
     ]),
     ("Setting rewards that work", [
       "Keep the final reward close enough to feel reachable: for a café, a free coffee on the 8th or 10th visit; for a salon, a discount on the 5th service. Add a small reward early (for example on the 3rd visit) so new customers come back the second and third time, which is where most drop off.",
       "Make the reward something with a good margin for you, and say exactly what it is (\"free cold coffee up to ₹150\") so there's no argument at the counter.",
     ]),
     ("Paper vs digital at a glance", [
       "Paper: cheap to print, but easy to lose and copy, and you learn nothing about your customers. Digital: nothing to lose, can't be copied, shows your regulars and who's lapsing, and lets you message them. The cost is a small monthly fee and a few seconds at the counter.",
     ]),
   ],
   cta=("loy", "Branditude's Loyalty Card gives you a digital stamp card, automatic rewards, birthday offers and win-back messages on WhatsApp."),
   faq=[
     ("Do customers need to download an app?", "No. The card opens in the phone's browser from a link or QR code and can be saved to the home screen."),
     ("What if a customer doesn't have a smartphone?", "Staff can still find them by phone number and add the stamp at the counter."),
     ("Can I give different rewards to different customers?", "Rewards are set per card, and you can send separate offers to tagged groups such as students or office regulars."),
   ]),
 "qr-code-menu-restaurant": dict(
   title="How to Set Up a QR Code Menu for Your Restaurant | Branditude",
   desc="Step-by-step guide for Indian restaurants and cafés: a QR code menu guests can order from at the table, how orders reach the kitchen, what to put on it and common mistakes.",
   h1="How to set up a QR code menu for your restaurant",
   lede="A QR menu lets guests browse and order from their own phone. Done well, it speeds up service on busy nights. Here's how to set one up properly.",
   sections=[
     ("View-only menu or table ordering?", [
       "A view-only QR menu is just your menu on a web page, which is better than a PDF, but waiters still take every order. With table ordering, guests order from their phone and the order reaches the kitchen with the table number, so staff only serve and clear.",
     ]),
     ("Step 1: Put your menu in properly", [
       "Add categories, items, prices and short descriptions. Add photos for your bestsellers at least. Mark veg and non-veg, spice level and portion size so guests don't need to call a waiter to ask.",
     ]),
     ("Step 2: One QR code per table", [
       "Print a separate QR code for each table so every order arrives tagged with its table. Use a table tent or sticker at eye level, at least 3 cm wide, with a line like \"Scan to see the menu and order\".",
     ]),
     ("Step 3: Decide how orders are confirmed", [
       "Orders should appear on a kitchen screen or tablet with a sound, and staff should be able to mark them preparing, ready and served. Hide sold-out items in one tap so guests can't order them.",
     ]),
     ("Step 4: Keep the bill simple", [
       "Guests can keep ordering through the meal and pay once at the end. If you use a POS, table orders should join the table's bill automatically so nothing is missed.",
     ]),
     ("Common mistakes", [
       "Uploading a PDF that's hard to read on a phone, one QR code for the whole restaurant (orders arrive without table numbers), no photos, and forgetting to update prices and sold-out items.",
     ]),
   ],
   cta=("qr", "Branditude's QR Menu gives every table its own QR code, sends orders to a kitchen board with the table number, and joins them to the table's bill."),
   faq=[
     ("Do guests need an app to order?", "No. The menu opens in the phone's browser after scanning."),
     ("Can waiters still take orders?", "Yes. The QR menu is an extra way to order; staff can still take orders by hand."),
     ("Can I change prices or hide items quickly?", "Yes. Changes show on the menu immediately, and sold-out items can be hidden in one tap."),
   ]),
 "staff-attendance-salary": dict(
   title="Track Staff Attendance & Salary Without a Register | Branditude",
   desc="A practical guide for Indian shops, salons, cafés and clinics: replace the attendance register with phone check-in, handle late marks, leave and advances, and work out salary automatically.",
   h1="How to track staff attendance and salary without a register",
   lede="Registers get filled in later, buddy-punching happens, and month-end salary turns into an argument. Here's a simpler way for small teams.",
   sections=[
     ("Why the register causes disputes", [
       "Entries are written from memory, late arrivals are rounded off, and advances paid in cash are forgotten by the time salary is due. Without a clear record, every month-end becomes a negotiation.",
     ]),
     ("Check-in that can't be faked easily", [
       "Each employee checks in on their phone or a shared counter screen with a personal PIN. To stop check-ins from home, you can limit check-in to your shop's location or use a QR code on a shop screen that changes every few seconds.",
     ]),
     ("Set clear rules once", [
       "Decide shift timings, how many minutes of grace before a late mark, how many late marks equal a half day, paid leaves per month and whether overtime is paid. Write them down and set them in the system so they apply the same way to everyone.",
     ]),
     ("Advances, tips and deductions", [
       "Record every advance the day you give it, with the month it should be deducted from. Record tips too, and decide how they're split (one person, equally, or by days present).",
     ]),
     ("Salary in minutes, not hours", [
       "With attendance, rules, leave, advances and tips recorded through the month, salary is a calculation, not a debate. Share a salary slip with each person, and let staff see their own attendance during the month so there are no surprises.",
     ]),
   ],
   cta=("stf", "Branditude's Staff Attendance handles PIN or QR check-in, location limits, late marks, leave, advances, tips and salary slips."),
   faq=[
     ("Do staff need smartphones?", "No. They can check in on a shared counter phone or tablet with their own PIN."),
     ("Can staff see their own attendance?", "Yes. Staff can see their own attendance and salary after entering their PIN, if you turn that on."),
     ("Will staff see each other's salary?", "No. Only the owner and people you allow can see salary details."),
   ]),
})
