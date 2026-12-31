/** Number of correct questions, at most 2 decimals (partial credit makes fractions). */
export const formatCount = n => (typeof n === 'number' ? Number(n.toFixed(2)) : n ?? '—');
