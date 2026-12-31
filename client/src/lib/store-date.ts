// Match the calendar date shown on the cashier's device, including before 08:00 in Taiwan.
export function storeDate(now = new Date()) {
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, "0"), String(now.getDate()).padStart(2, "0")].join("-");
}
