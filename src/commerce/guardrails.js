function check(ok, message) {
  if (!ok) throw Error(message)
}

function compatible(d, p) {
  return (
    (p.diet !== 'jain' || d.jain_friendly) &&
    (p.diet === 'nonveg' ||
      !p.diet ||
      d.veg_type === 'veg' ||
      (p.diet === 'eggetarian' && d.veg_type === 'egg')) &&
    !d.allergens.some((a) => p.allergens?.includes(a))
  )
}
function mergeConstraints(previous, next) {
  const merged = { ...previous, ...next }
  for (const key of ['max_price', 'max_eta', 'max_spice']) {
    if (previous[key] != null)
      merged[key] = Math.min(previous[key], next[key] ?? Infinity)
  }
  if (previous.min_spice != null)
    merged.min_spice = Math.max(previous.min_spice, next.min_spice ?? 0)
  if (previous.veg) merged.veg = true
  const diets = ['jain', 'veg', 'eggetarian', 'nonveg']
  merged.diet = diets.find((d) => d === previous.diet || d === next.diet)
  merged.exclude_allergens = [
    ...new Set([
      ...(previous.exclude_allergens ?? []),
      ...(next.exclude_allergens ?? []),
    ]),
  ]
  return merged
}
function match(d, f) {
  return (
    compatible(d, { diet: f.diet, allergens: f.exclude_allergens }) &&
    (!f.veg || d.veg_type === 'veg') &&
    d.price <= (f.max_price ?? Infinity) &&
    d.eta_minutes <= (f.max_eta ?? Infinity) &&
    d.spice_level >= (f.min_spice ?? 0) &&
    d.spice_level <= (f.max_spice ?? 5)
  )
}

export { check, compatible, mergeConstraints, match }
