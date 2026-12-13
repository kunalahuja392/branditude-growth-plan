// Read the useful fields out of a Zomato / Swiggy order call without depending on one exact format
// (the partner docs are only visible after approval). Plain JS so it runs in Deno and in Node tests.
const OUTLET = ["outlet_id", "outletId", "res_id", "resId", "restaurant_id", "restaurantId", "store_id", "storeId", "external_outlet_id", "merchant_id"];
const ORDER = ["order_id", "orderId", "external_order_id", "order_no", "orderNumber", "order_number"];
const ITEMS = ["items", "order_items", "orderItems", "dishes", "cart_items", "cartItems", "line_items"];
const NAME = ["name", "item_name", "itemName", "dish_name", "title"];
const QTY = ["quantity", "qty", "count"];
const PRICE = ["unit_price", "unitPrice", "price", "unit_cost", "item_price", "total_price", "total"];
const ITEM_ID = ["vendor_entity_id", "external_id", "externalId", "item_id", "itemId", "id"];
const TOTAL = ["order_total", "orderTotal", "total_amount", "totalAmount", "net_amount", "bill_amount", "total", "amount"];
const CUST = ["customer_name", "customerName", "name"];
const NOTE = ["instructions", "special_instructions", "cooking_instructions", "order_instructions", "note", "notes"];

const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
// first value for any of the keys, searching breadth-first (shallow matches win), skipping item arrays
function find(obj, keys, test = (v) => v !== null && v !== undefined && v !== "") {
  const queue = [obj], seen = new Set();
  while (queue.length) {
    const o = queue.shift(); if (!o || typeof o !== "object" || seen.has(o)) continue; seen.add(o);
    if (isObj(o)) for (const k of keys) if (k in o && test(o[k])) return o[k];
    for (const [k, v] of Object.entries(o)) if (v && typeof v === "object" && !ITEMS.includes(k)) queue.push(v);
  }
  return undefined;
}
const str = (v) => (v === undefined || v === null ? null : String(v).trim().slice(0, 64) || null);
const num = (v) => { const n = typeof v === "number" ? v : parseFloat(String(v ?? "").replace(/[^0-9.]/g, "")); return Number.isFinite(n) ? n : null; };

export function parseOrder(body, eventHint = "") {
  const text = JSON.stringify(body).toLowerCase().slice(0, 4000);
  const order = find(body, ["order", "Order", "data"], isObj) || body;
  const list = find(body, ITEMS, Array.isArray) || [];
  const items = list.filter(isObj).slice(0, 80).map((it) => {
    const qty = Math.max(1, Math.min(99, Math.round(num(find(it, QTY)) ?? 1)));
    let price = num(it.unit_price ?? it.unitPrice ?? it.price ?? it.unit_cost ?? it.item_price);
    if (price === null) { const t = num(it.total_price ?? it.total); price = t === null ? null : Math.round((t / qty) * 100) / 100; }
    const name = String(find(it, NAME, (v) => typeof v === "string" && v.trim()) || "Item").trim().slice(0, 120);
    const addons = (find(it, ["addons", "add_ons", "variants", "modifiers", "options"], Array.isArray) || [])
      .map((a) => (isObj(a) ? a.name || a.title || a.group_name : a)).filter((x) => typeof x === "string").slice(0, 8);
    return { name, qty, price, ext_id: str(find(it, ITEM_ID)), addons };
  });
  let event = ["order", "cancel", "status"].includes(eventHint) ? eventHint : "";
  if (!event) event = /cancel/.test(String(find(body, ["status", "order_status", "event", "type", "state"]) ?? "").toLowerCase()) ? "cancel"
    : items.length ? "order" : /"status"|state/.test(text) ? "status" : "other";
  const cust = find(body, ["customer", "customer_details", "customerDetails", "user"], isObj);
  return {
    event,
    outlet: str(find(body, OUTLET)),
    order: str(find(order, ORDER) ?? (isObj(order) ? order.id : null) ?? find(body, ORDER)),
    customer: String((cust && find(cust, CUST)) || find(body, ["customer_name", "customerName"]) || "").slice(0, 60),
    total: num(find(order, TOTAL, (v) => num(v) !== null)),
    note: String(find(body, NOTE, (v) => typeof v === "string" && v.trim()) || "").slice(0, 300),
    items,
  };
}
