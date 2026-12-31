// Seeded on every new contractor account. The risk sweep compares against this
// to tell an untouched account from one that has been set up.
export const DEFAULT_BASE_PACKAGES = {
  monthly:   { label: 'Monthly',   visits: 2,  basePriceCents: 6500  },
  quarterly: { label: 'Quarterly', visits: 6,  basePriceCents: 18500 },
  annual:    { label: 'Annual',    visits: 24, basePriceCents: 72000 },
}

export function hasDefaultPackages(basePackages) {
  const keys = Object.keys(DEFAULT_BASE_PACKAGES)
  if (!basePackages || Object.keys(basePackages).length !== keys.length) return false
  return keys.every(k => Object.entries(DEFAULT_BASE_PACKAGES[k])
    .every(([field, value]) => basePackages[k]?.[field] === value))
}
