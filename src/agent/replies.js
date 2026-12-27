export const ask = (text) => ({ kind: 'clarify', text })
export const unavailable = () =>
  refuse(
    'I couldn’t verify a recommendation. Please retry. Your cart hasn’t changed.',
  )
export const refuse = (text) => ({ kind: 'refuse', text })
export function review(p, again = false) {
  return {
    kind: 'preview',
    preview: p,
    text:
      (again ? 'Above ₹2,000, I need a second yes. ' : '') +
      p.items.map((d) => d.quantity + ' × ' + d.name).join(', ') +
      ' from ' +
      p.restaurant +
      ' · ₹' +
      p.total +
      ' · ' +
      p.eta_minutes +
      ' min to ' +
      p.address +
      '. ' +
      (again ? 'Confirm again?' : 'Say yes to place this order.'),
  }
}
