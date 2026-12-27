// All Twiggy cities use IST. Never infer delivery time from the device timezone.
const clock = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  hour: '2-digit',
  hourCycle: 'h23',
})
const meals = {
  breakfast: {
    label: 'Breakfast',
    dishes: /\b(?:idli|dosa|upma|vada|paratha)\b/i,
  },
  lunch: {
    label: 'Lunch',
    dishes: /\b(?:thali|rice|biryani|khichdi|salad|bowl|chole)\b/i,
  },
  snack: {
    label: 'Snack',
    dishes: /\b(?:chaat|pav|puri|vada|roll|dabeli|chikki|brownie)\b/i,
  },
  dinner: {
    label: 'Dinner',
    dishes: /\b(?:curry|thali|biryani|dal|kadai|butter|noodles|khichdi)\b/i,
  },
  late: {
    label: 'Late-night',
    dishes: /\b(?:roll|noodles|khichdi|fried rice|dosa|pav)\b/i,
  },
}
export function currentMeal(now = new Date()) {
  const hour = Number(clock.format(now))
  if (hour < 5 || hour >= 22) return meals.late
  if (hour < 11) return meals.breakfast
  if (hour < 16) return meals.lunch
  if (hour < 19) return meals.snack
  return meals.dinner
}
export function requestedMeal(text, now) {
  if (/\b(?:breakfast|nashta|naashta)\b/.test(text)) return meals.breakfast
  if (/\blunch\b/.test(text)) return meals.lunch
  if (/\b(?:snacks?|tea time)\b/.test(text)) return meals.snack
  if (/\bdinner\b/.test(text)) return meals.dinner
  if (/\blate[- ]night\b/.test(text)) return meals.late
  return currentMeal(now)
}
