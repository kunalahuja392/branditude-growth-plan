// Salary engine. Pure functions (no DOM, no network) so the same rules run in the portal and in tests.
// Times are Indian Standard Time (UTC+5:30, no daylight saving).

export const DEFAULT_SETTINGS = {
  grace_minutes: 10, late_allowed: 3, late_rule: "half_day_per", late_rule_value: 3,
  count_early_leave: true, early_grace_minutes: 10,
  half_day_below_hours: 6, absent_below_hours: 3, deduction_basis: "day",
  month_days: "calendar", fixed_days: 30, paid_leaves: 1, absent_uses_leave: true, leave_payout: false, phone_check: true,
  paid_weekly_off: true, paid_holidays: true, sandwich_rule: false, offday_work_pay: true,
  overtime_on: false, overtime_after_min: 30, overtime_multiplier: 1, missed_checkout: "full",
  // late passes (late_rule "passes"): ≤ t1 min allowed t1 days, ≤ t2 min allowed t2 days; other late minutes are owed (made up later or cut)
  late_t1_min: 15, late_t1_days: 4, late_t2_min: 30, late_t2_days: 4, late_makeup: true, early_passes: false,
  ot_needs_approval: false, offday_needs_approval: false,
};

export const CODES = {
  P: "Present", H: "Half day", A: "Absent", L: "Paid leave", PL: "Paid leave", UL: "Unpaid leave",
  WO: "Weekly off", HO: "Holiday", NJ: "Not joined yet", F: "Upcoming",
};

const IST_MIN = 330;
export function ist(iso) {
  const d = new Date(new Date(iso).getTime() + IST_MIN * 6e4);
  return { date: d.toISOString().slice(0, 10), min: d.getUTCHours() * 60 + d.getUTCMinutes() };
}
export const todayIST = () => ist(new Date().toISOString()).date;
const tmin = (t) => { const [h, m] = String(t || "0:0").split(":").map(Number); return (h || 0) * 60 + (m || 0); };
const r2 = (n) => Math.round((+n + Number.EPSILON) * 100) / 100;
const pad = (n) => String(n).padStart(2, "0");

export function monthDates(year, month) { // month: 1–12
  const n = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => `${year}-${pad(month)}-${pad(i + 1)}`);
}
const dow = (date) => new Date(date + "T00:00:00Z").getUTCDay();

export function shiftMinutes(staff) {
  let s = tmin(staff.shift_start), e = tmin(staff.shift_end);
  if (e <= s) e += 1440; // night shift
  return { start: s, end: e, expected: Math.max(30, e - s - (+staff.break_minutes || 0)) };
}

/* One day for one staff member → { code, worked, late, early, ot, … } */
export function classifyDay(st, staff, rec, { date, today, isOff, isHol }) {
  const sh = shiftMinutes(staff);
  const base = { date, code: "A", worked: 0, late: 0, early: 0, ot: 0, short: 0, inTime: null, outTime: null, note: rec?.note || "", override: false, missedOut: false, inProgress: false, offWork: false, after: 0, otOk: !!rec?.ot_approved, offOk: !!rec?.offday_approved };
  if (date > today) return { ...base, code: "F" };
  if (staff.joined_on && date < staff.joined_on && !rec?.check_in && !rec?.mark) return { ...base, code: "NJ" };

  if (rec?.mark) {
    const map = { present: "P", half_day: "H", absent: "A", leave: "L", paid_leave: "PL", unpaid_leave: "UL", holiday: "HO", week_off: "WO" };
    const code = map[rec.mark] || "A";
    return { ...base, code, override: true, worked: code === "P" ? sh.expected : code === "H" ? sh.expected / 2 : 0, offWork: (isOff || isHol) && (code === "P" || code === "H") };
  }
  if (!rec?.check_in) {
    if (date === today && !isHol && !isOff) return { ...base, code: "F", pending: true }; // today, not checked in yet: not absent until the day is over
    return { ...base, code: isHol ? "HO" : isOff ? "WO" : "A" };
  }

  const tin = ist(rec.check_in); const out = rec.check_out ? ist(rec.check_out) : null;
  const d = { ...base, inTime: tin.min, outTime: out ? out.min : null, offWork: isOff || isHol };
  const lateRaw = tin.min - sh.start;
  d.late = lateRaw > (+st.grace_minutes || 0) ? lateRaw : 0;
  if (rec?.late_ok && d.late) { d.lateOk = d.late; d.late = 0; }   // approved by the admin: not counted

  if (!out) {
    if (date === today) return { ...d, code: "P", inProgress: true };
    d.missedOut = true;
    if (st.missed_checkout === "absent") return { ...d, code: "A" };
    if (st.missed_checkout === "half") return { ...d, code: "H", worked: sh.expected / 2 };
    return { ...d, code: "P", worked: sh.expected };
  }
  const span = (new Date(rec.check_out) - new Date(rec.check_in)) / 6e4;
  // time out of the shop during the day ("going out" taps): an outing still open at check-out runs until check-out
  const awayMin = (Array.isArray(rec.outs) ? rec.outs : []).reduce((t, o) => { const a = Date.parse(o.out), b = Date.parse(o.back || rec.check_out);
    return t + (a && b && b > a ? Math.min(b, Date.parse(rec.check_out)) - Math.max(a, Date.parse(rec.check_in)) : 0) / 6e4; }, 0);
  const worked = Math.max(0, span - Math.max(0, awayMin) - (span > (+staff.break_minutes || 0) * 2 ? (+staff.break_minutes || 0) : 0));
  d.worked = worked; if (awayMin > 0) d.away = Math.round(awayMin);
  const outMin = out.min + (out.date > tin.date ? 1440 : 0);
  const earlyRaw = sh.end - outMin;
  d.early = st.count_early_leave && earlyRaw > (+st.early_grace_minutes || 0) ? earlyRaw : 0;
  if (rec?.early_ok && d.early) { d.earlyOk = d.early; d.early = 0; }
  d.after = Math.max(0, outMin - sh.end);   // stayed past shift end (used for make-up time and OT under late passes)
  const extra = worked - sh.expected;
  d.ot = extra >= (+st.overtime_after_min || 0) && extra > 0 ? extra : 0;

  if (worked < (+st.absent_below_hours || 0) * 60) return { ...d, code: "A" };
  if (st.deduction_basis === "hour") return { ...d, code: "P", short: Math.max(0, sh.expected - worked) };
  if (worked < (+st.half_day_below_hours || 0) * 60) return { ...d, code: "H" };
  return { ...d, code: "P" };
}

/* Whole month for one staff member */
export function computeStaffMonth({ settings, staff, records = [], holidays = [], adjustments = [], year, month, today = todayIST() }) {
  const st = { ...DEFAULT_SETTINGS, ...(settings || {}) };
  const dates = monthDates(year, month);
  const hol = new Set(holidays.map((h) => (typeof h === "string" ? h : h.day)));
  const offs = new Set((staff.weekly_off || []).map(Number));
  const byDay = Object.fromEntries(records.filter((r) => r.staff_id === staff.id).map((r) => [r.day, r]));
  const sh = shiftMinutes(staff);

  const days = dates.map((date) => classifyDay(st, staff, byDay[date], { date, today, isOff: offs.has(dow(date)), isHol: hol.has(date) }));

  // Sandwich rule: a weekly off / holiday between two unpaid working days counts as absent
  if (st.sandwich_rule) {
    const unpaid = (c) => c === "A" || c === "UL";
    days.forEach((d, i) => {
      if (d.override || !(d.code === "WO" || d.code === "HO")) return;
      let p = i - 1; while (p >= 0 && (days[p].code === "WO" || days[p].code === "HO")) p--;
      let n = i + 1; while (n < days.length && (days[n].code === "WO" || days[n].code === "HO")) n++;
      if (p >= 0 && n < days.length && unpaid(days[p].code) && unpaid(days[n].code)) { d.code = "A"; d.sandwich = true; }
    });
  }
  // Paid leave allowance: marked leaves first, then (optionally) absences
  let quota = +st.paid_leaves || 0;
  days.forEach((d) => { if (d.code === "L") { if (quota >= 1) quota -= 1; else d.code = "UL"; } });
  if (st.absent_uses_leave) days.forEach((d) => { if (d.code === "A" && !d.sandwich && quota >= 1) { d.code = "L"; d.coveredAbsence = true; quota -= 1; } });

  const count = (c) => days.filter((d) => d.code === c).length;
  const c = { P: count("P"), H: count("H"), A: count("A"), L: count("L") + count("PL"), UL: count("UL"), WO: count("WO"), HO: count("HO"), NJ: count("NJ"), F: count("F") };
  const offInMonth = dates.filter((d) => offs.has(dow(d))).length, holInMonth = dates.filter((d) => hol.has(d) && !offs.has(dow(d))).length;
  const offdayAll = days.filter((d) => d.offWork && (d.code === "P" || d.code === "H"));
  const offdayWorked = offdayAll.filter((d) => !st.offday_needs_approval || d.offOk).reduce((s, d) => s + (d.code === "H" ? 0.5 : 1), 0);
  const offdayPending = offdayAll.filter((d) => st.offday_needs_approval && !d.offOk).length;

  const lateDays = days.filter((d) => !d.override && (d.code === "P" || d.code === "H") && (d.late > 0 || d.early > 0));
  const excess = lateDays.slice(+st.late_allowed || 0);
  const passes = st.late_rule === "passes";
  // Late passes: go day by day. Owed minutes are made up by staying past shift end that day or later; what is left is cut per minute.
  const pz = { t1: +st.late_t1_days || 0, t2: +st.late_t2_days || 0, used1: 0, used2: 0, eused1: 0, eused2: 0, owed: 0, counted: 0, made: 0 };
  let otMin = 0, otPendMin = 0;
  const otPays = (d) => !st.ot_needs_approval || d.otOk;
  if (passes) {
    for (const d of days) {
      if (d.override || !(d.code === "P" || d.code === "H")) continue;
      if (d.late > 0) {
        if (d.late <= (+st.late_t1_min || 0) && pz.used1 < pz.t1) { pz.used1++; d.pass = 1; }
        else if (d.late <= (+st.late_t2_min || 0) && pz.used2 < pz.t2) { pz.used2++; d.pass = 2; }
        else { pz.owed += d.late; pz.counted += d.late; d.owedMin = d.late; }
      }
      if (d.early > 0) {
        if (st.early_passes && d.early <= (+st.late_t1_min || 0) && pz.eused1 < pz.t1) { pz.eused1++; d.epass = 1; }
        else if (st.early_passes && d.early <= (+st.late_t2_min || 0) && pz.eused2 < pz.t2) { pz.eused2++; d.epass = 2; }
        else { pz.owed += d.early; pz.counted += d.early; d.owedMin = (d.owedMin || 0) + d.early; }
      }
      if (d.inProgress) continue;
      let ex = d.after || 0;
      if (st.late_makeup && pz.owed > 0 && ex > 0) { const u = Math.min(pz.owed, ex); pz.owed -= u; ex -= u; pz.made += u; d.madeUp = u; }
      d.ot = ex > (+st.overtime_after_min || 0) ? ex : 0;
      if (st.overtime_on && d.ot) { if (otPays(d)) otMin += d.ot; else { otPendMin += d.ot; d.otPending = true; } }
    }
  } else if (st.overtime_on) {
    for (const d of days) if (d.ot) { if (otPays(d)) otMin += d.ot; else { otPendMin += d.ot; d.otPending = true; } }
  }
  const shortMin = st.deduction_basis === "hour" ? days.reduce((s, d) => s + (d.short || 0), 0) : 0;
  const workedMin = days.reduce((s, d) => s + (d.code === "P" || d.code === "H" ? (d.inProgress ? 0 : d.worked) : 0), 0);

  const rate = +staff.pay_rate || 0, type = staff.pay_type || "monthly";
  let basis = dates.length, dayRate = 0, hourRate = 0, gross = 0;
  const lines = [];
  if (type === "monthly") {
    basis = st.month_days === "fixed" ? +st.fixed_days : st.month_days === "working" ? Math.max(1, dates.length - offInMonth - holInMonth) : dates.length;
    dayRate = rate / basis; hourRate = dayRate / (sh.expected / 60); gross = rate;
    lines.push({ label: "Monthly salary", amount: rate });
    const working = st.month_days === "working";
    const unpaid = [["A", c.A, "absent"], ["UL", c.UL, "unpaid leave"], ["NJ", c.NJ, "before joining"]];
    if (!working && !st.paid_weekly_off) unpaid.push(["WO", c.WO, "weekly off (unpaid)"]);
    if (!working && !st.paid_holidays) unpaid.push(["HO", c.HO, "holiday (unpaid)"]);
    for (const [, n, label] of unpaid) if (n) lines.push({ label: `${n} day${n > 1 ? "s" : ""} ${label} × ${r2(dayRate)}`, amount: -n * dayRate });
    if (c.H) lines.push({ label: `${c.H} half day${c.H > 1 ? "s" : ""} × ${r2(dayRate / 2)}`, amount: -c.H * dayRate / 2 });
    if (st.offday_work_pay && offdayWorked) lines.push({ label: `Worked on ${offdayWorked} off day${offdayWorked !== 1 ? "s" : ""}/holiday × ${r2(dayRate)}`, amount: offdayWorked * dayRate });
  } else if (type === "daily") {
    dayRate = rate; hourRate = rate / (sh.expected / 60);
    const paidDays = c.P + c.H * 0.5 + c.L;
    gross = paidDays * rate;
    lines.push({ label: `${paidDays} paid day${paidDays !== 1 ? "s" : ""} × ${r2(rate)}`, amount: gross });
  } else {
    hourRate = rate; dayRate = rate * sh.expected / 60;
    const hrs = workedMin / 60 + c.L * sh.expected / 60;
    gross = hrs * rate;
    lines.push({ label: `${r2(hrs)} hours × ${r2(rate)}`, amount: gross });
  }

  let latePenalty = 0, lateNote = "";
  if (type !== "hourly" && st.deduction_basis === "day" && excess.length && st.late_rule !== "none") {
    const N = Math.max(1, +st.late_rule_value || 1);
    if (st.late_rule === "half_day_per") { const k = Math.floor(excess.length / N); latePenalty = k * 0.5 * dayRate; lateNote = `${k} half-day cut${k !== 1 ? "s" : ""} (every ${N} extra late)`; }
    if (st.late_rule === "full_day_per") { const k = Math.floor(excess.length / N); latePenalty = k * dayRate; lateNote = `${k} day cut${k !== 1 ? "s" : ""} (every ${N} extra late)`; }
    if (st.late_rule === "fixed_per_late") { latePenalty = excess.length * (+st.late_rule_value || 0); lateNote = `${excess.length} × ${r2(+st.late_rule_value)}`; }
    if (st.late_rule === "per_minute") { const m = excess.reduce((s, d) => s + d.late + d.early, 0); latePenalty = (m * hourRate / 60) * (+st.late_rule_value || 1); lateNote = `${m} min × ${r2(hourRate / 60)}/min${+st.late_rule_value !== 1 ? ` × ${st.late_rule_value}` : ""}`; }
    if (latePenalty) lines.push({ label: `Late/early: ${lateDays.length} marks, ${+st.late_allowed} allowed → ${lateNote}`, amount: -latePenalty });
  }
  if (passes && type !== "hourly" && pz.owed > 0) {
    latePenalty = pz.owed * hourRate / 60;
    lines.push({ label: `Late: ${pz.owed} min not made up × ${r2(hourRate / 60)}/min (passes used ${pz.used1}/${pz.t1} ≤${st.late_t1_min} min, ${pz.used2}/${pz.t2} ≤${st.late_t2_min} min${pz.made ? `; ${pz.made} min made up` : ""})`, amount: -latePenalty });
  }
  // Pay for paid leaves not taken (shop setting, off by default): only once the month is over, only for someone on staff the
  // whole month (joined before the 1st). Leaves taken = marked leaves + absences covered by leave; half quotas pay half a day.
  let leavePayDays = 0, leavePay = 0;
  if (st.leave_payout && type !== "hourly" && !dates.some((d) => d >= today) && !c.NJ && quota > 0) {
    leavePayDays = quota; leavePay = quota * dayRate;
    lines.push({ label: `${r2(quota)} paid leave${quota !== 1 ? "s" : ""} not taken × ${r2(dayRate)}`, amount: leavePay });
  }
  if (otPendMin > 0) lines.push({ label: `Overtime waiting for approval: ${r2(otPendMin / 60)} h (not paid until approved)`, amount: 0, pending: true });
  if (offdayPending) lines.push({ label: `Worked ${offdayPending} off day${offdayPending > 1 ? "s" : ""}/holiday without approval (no extra pay)`, amount: 0, pending: true });
  let shortCut = 0;
  if (type !== "hourly" && shortMin > 0) { shortCut = (shortMin / 60) * hourRate; lines.push({ label: `Short hours: ${r2(shortMin / 60)} h × ${r2(hourRate)}`, amount: -shortCut }); }
  let otPay = 0;
  if (otMin > 0) {
    const mult = +st.overtime_multiplier || 1;
    otPay = (otMin / 60) * hourRate * (type === "hourly" ? mult - 1 : mult);
    if (otPay) lines.push({ label: `Overtime: ${r2(otMin / 60)} h × ${r2(hourRate)}${mult !== 1 ? ` × ${mult}` : ""}${type === "hourly" ? " (extra over normal rate)" : ""}`, amount: otPay });
  }
  for (const a of adjustments.filter((a) => a.staff_id === staff.id)) {
    const sign = a.kind === "bonus" || a.kind === "allowance" || a.kind === "tip" ? 1 : -1;
    lines.push({ label: `${a.kind[0].toUpperCase() + a.kind.slice(1)}${a.note ? ": " + a.note : ""}`, amount: sign * +a.amount, adjustmentId: a.id });
  }
  lines.forEach((l) => (l.amount = r2(l.amount)));
  const net = r2(lines.reduce((s, l) => s + l.amount, 0));
  return {
    staffId: staff.id, name: staff.name, payType: type, rate, basis, dayRate: r2(dayRate), hourRate: r2(hourRate), expectedHours: r2(sh.expected / 60),
    days, counts: c, lateCount: lateDays.length, lateAllowed: +st.late_allowed, latePenalty: r2(latePenalty), otHours: r2(otMin / 60), otPay: r2(otPay), otPendingHours: r2(otPendMin / 60), offdayPending, leavePayDays: r2(leavePayDays), leavePay: r2(leavePay),
    passes: passes ? { used1: pz.used1, t1: pz.t1, used2: pz.used2, t2: pz.t2, eused1: pz.eused1, eused2: pz.eused2, owedMin: pz.owed, countedMin: pz.counted, madeUpMin: pz.made } : null,
    shortHours: r2(shortMin / 60), workedHours: r2(workedMin / 60), offdayWorked, lines, net, inProgress: dates.some((d) => d >= today),
  };
}

export function computePayroll({ settings, staff, records, holidays, adjustments, year, month, today }) {
  return staff.map((s) => computeStaffMonth({ settings, staff: s, records, holidays, adjustments, year, month, today }));
}
