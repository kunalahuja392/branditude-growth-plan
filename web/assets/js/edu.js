// Schools, colleges and coaching: the features competitors offer that we are switching on this week.
// Each one has its own page in the menu. Until a feature is switched on for a business, its page explains it and
// lets the owner send their setup details on WhatsApp. Business types other than education never see these pages.
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// [route, menu label, icon, module, who (s = school/college, c = coaching), title line, points, what we need from you]
export const EDU_NEW = [
  // In every plan (module "classes")
  ["etime", "Timetable & substitutes", "clock", "classes", "s", "Period-wise timetable for every section and teacher",
    ["Automatic timetable generator: set periods per subject and teacher limits, it builds the whole school's timetable", "Edit by hand, with clashes flagged", "Teacher-wise timetable and free periods", "Mark a teacher absent and pick a free teacher as substitute", "Print or share the timetable with parents"], "Your periods (start and end times) and subjects per class"],
  ["eadm", "Online admission form", "users", "classes", "sc", "An admission form parents fill on their phone",
    ["Your own admission link and QR for posters and Instagram", "Parents fill details and upload documents", "Collect the registration fee online", "Every form lands in Admission enquiries with a follow-up date"], "The fields you ask for and your registration fee"],
  ["ecal", "Calendar, events & PTM", "bell", "classes", "sc", "School calendar, holidays, events and parent-teacher meetings",
    ["Holidays and events for the year, visible to parents", "PTM slots that parents book from their link", "Photo gallery of events on the parent link", "Birthday wishes to students on WhatsApp"], "Your holiday list for the year"],
  ["elib", "Library", "book", "classes", "s", "Library books, issue and return",
    ["Book catalogue with accession numbers and barcodes", "Issue and return in two taps, due dates and fines", "Who has which book, and overdue reminders to parents"], "Your book list (Excel), if you have one"],
  ["egate", "Visitors & gate pass", "shield", "classes", "s", "Visitor book and student gate pass",
    ["Log every visitor with phone and purpose", "Early pick-up gate pass with the parent's OTP", "Student leave applications from the parent link", "Health and medical notes per student"], "Nothing: it's ready to use once switched on"],
  ["eimport", "Import from Excel", "grid", "classes", "sc", "Move your whole student list in one go",
    ["Upload students, parents and classes from an Excel sheet", "Fees and concessions come across too", "We check the sheet and fix problems for you"], "Your current student list in Excel"],
  // Added 21 Dec: everything else competitors offer
  ["elang", "Hindi, English & more", "spark", "classes", "sc", "The parent link and app in the parent's own language",
    ["Hindi, English, Marathi, Gujarati, Bengali, Tamil, Telugu, Kannada, Malayalam, Punjabi and Urdu", "Each parent picks their language once", "WhatsApp messages go in the parent's language too"], "Which languages your parents use most"],
  ["eauto", "Automatic WhatsApp & SMS", "wa", "classes", "sc", "Messages go out by themselves, no tapping",
    ["Absent alert to parents as soon as attendance is saved", "Fee reminders before and after the due date, with a pay link", "Results, homework, notices and birthday wishes sent automatically", "SMS when a parent isn't on WhatsApp (SMS credits extra)"], "Nothing: we register the message templates for you"],
  ["edocs", "Documents & scholarships", "receipt", "classes", "sc", "Student documents and scholarships in one place",
    ["Birth certificate, Aadhaar, previous TC and photos stored per student", "Scholarships and fee waivers with eligibility and approvals", "Scholarship amount adjusted against fees automatically"], "Your scholarship schemes, if any"],
  ["egoogle", "Sign in with Google", "shield", "classes", "sc", "Teachers, staff and parents sign in with Google",
    ["One-tap sign in with a Google account", "No passwords to forget for teachers"], "Nothing: it's ready to use once switched on"],
  ["echat", "Chat with teachers", "wa", "edu_plus", "sc", "Parents and students chat with teachers in the app",
    ["One-to-one chat between parent or student and the class teacher", "Class group announcements and doubts", "Teachers set chat hours; the principal can see every chat"], "Nothing: it's ready to use once switched on"],
  ["ecanteen", "Canteen & cashless card", "card", "edu_plus", "s", "Canteen billing and a cashless card for students",
    ["Canteen menu and billing", "Parents top up the student's card online and set a daily limit", "Parents see what their child bought"], "Your canteen menu and prices"],
  ["erfid", "RFID cards", "card", "edu_plus", "sc", "One RFID ID card for attendance, library, canteen and bus",
    ["Tap in at the gate: attendance and a WhatsApp to parents", "Same card for library issue, canteen and boarding the bus", "Works with standard RFID readers"], "Number of students and gates"],
  ["ealumni", "Alumni", "users", "edu_plus", "s", "Stay in touch with past students",
    ["Passed-out students move to the alumni list automatically", "Alumni events, donations and messages"], "Nothing: it's ready to use once switched on"],
  ["ehire", "Hiring teachers", "users", "edu_plus", "sc", "Job openings, applications and interviews",
    ["Post openings with an application link", "Applicants, interview dates and offer letters", "Hired staff move straight into Staff & attendance"], "Your open positions"],
  ["eposter", "Posters & coupons", "image", "edu_plus", "c", "Marketing posters and admission coupons in one click",
    ["Ready posters for results, admissions and festivals with your logo", "Discount coupons for admissions and courses", "Share on WhatsApp and Instagram"], "Your logo"],
  ["eleads", "WhatsApp AI follow-ups", "spark", "edu_plus", "sc", "Every enquiry followed up by AI on WhatsApp",
    ["Enquiries from ads, website and walk-ins in one list", "AI replies to common questions (fees, timings, batches) and books a demo class", "You see every chat and take over any time"], "Your fees, timings and FAQs"],
  // Pro plans (module "edu_plus")
  ["ehostel", "Hostel", "store", "edu_plus", "s", "Hostel rooms, beds and fees",
    ["Hostels, rooms and beds with who is where", "Hostel and mess fees raised every month", "Night attendance and out-pass"], "Hostel names, rooms and beds"],
  ["egps", "Live bus tracking", "clock", "edu_plus", "s", "Parents see the school bus live on their phone",
    ["Uses the driver's phone: no GPS device to buy", "Parents see the bus on a map and get a 'bus is near' alert", "Bus attendance when children board and get off"], "Each driver's phone number"],
  ["estock", "Inventory & assets", "box", "edu_plus", "sc", "Books, uniforms, stationery and school assets",
    ["Sell books and uniforms with a bill", "Stock in and out with low-stock alerts", "Asset register: furniture, computers, lab equipment"], "Your item list and prices"],
  ["eplan", "Syllabus & lesson plans", "check", "edu_plus", "sc", "Track syllabus and lesson plans for every class",
    ["Chapters and topics per subject", "Teachers mark what was taught each day", "Syllabus completion % for the principal"], "Your syllabus or chapter list per subject"],
  ["epoll", "Surveys & forms", "spark", "edu_plus", "sc", "Ask parents anything and collect answers",
    ["Polls, consent forms and feedback forms", "Send on WhatsApp, answers come back here", "Results as a chart"], "Nothing: it's ready to use once switched on"],
  // Premium plans (module "edu_digital")
  ["esite", "Website & own app", "store", "edu_digital", "sc", "Your own website and Android app under your name",
    ["Website on your own domain with admissions, gallery, notices and results", "Android and iOS (iPhone) apps with your name and logo for parents, students and teachers, published on Play Store and App Store under your name", "Fees, homework, attendance, notes and tests inside the app", "Push notifications to every parent's phone"], "Logo, photos, your domain (or we buy one) and the content for About us"],
  ["eonline", "Online tests & test series", "book", "edu_digital", "sc", "Online tests and test series on your app",
    ["MCQ and written tests on the phone, with a timer", "Auto marks, rank and topic-wise analysis", "Ready test series from our question bank, or your own", "Sell test series to outside students under your brand"], "The classes and exams you prepare students for"],
  ["eai", "AI paper checking", "spark", "edu_digital", "sc", "Answer sheets checked by AI against your model answer",
    ["Scan or photograph the answer sheets", "Marks per question, step-wise scores and feedback for the student", "The teacher reviews and changes any mark before it is final", "Marks go straight into Exams & marks"], "One model answer per paper"],
  ["epaper", "Question paper maker", "receipt", "edu_digital", "sc", "Make a question paper in minutes",
    ["Pick chapters, marks and difficulty", "Questions from our question bank with answers", "Printable paper with your school's name and logo"], "Board and classes"],
  ["elms", "Notes, videos & live classes", "image", "edu_digital", "sc", "Study material and live classes for your students",
    ["Notes, PDFs and recorded videos by class and subject", "Live classes with attendance and recording", "Flashcards and practice questions", "Students see only their class's material"], "Nothing: upload your notes when it's switched on"],
];
export const EDU_ROUTE_MOD = Object.fromEntries(EDU_NEW.map((x) => [x[0], x[3]]));
// Pages for this business: schools and colleges get "s", coaching gets "c"
export const eduItems = (schoolish) => EDU_NEW.filter((x) => x[4].includes(schoolish ? "s" : "c"));

export function registerEdu(api) {
  for (const [r, label, , , , title, points, need] of EDU_NEW) {
    api.VIEWS[r] = () => {
      const { D } = api.ctx(), biz = D.biz?.name || "", wa = "918855837148";
      const msg = `Hi Branditude, please switch on "${label}" for ${biz}. ${need}: `;
      return api.head(label, title) + `<div class="card edu-new">
        <p><span class="badge-new">New</span> We're switching this on for every school and class this week. Send us the details below and it will be ready for you first.</p>
        <ul class="edu-pts">${points.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>
        <p class="muted"><b>What we need from you:</b> ${esc(need)}</p>
        <a class="btn primary" target="_blank" rel="noopener" href="https://wa.me/${wa}?text=${encodeURIComponent(msg)}">Send details on WhatsApp</a></div>`;
    };
  }
}
