// Contractor-facing copy for a text refused by lib/smsLimit.js. Client-safe.
export function smsLimitMessage({ limit, paid }, lang) {
  if (lang === 'es') {
    return `Llegaste al límite de ${limit} mensajes de texto por hoy. Se reinicia a medianoche (hora del centro).`
      + (paid ? '' : ' El límite sube a 100 cuando tu plan esté activo.')
  }
  return `You've reached today's limit of ${limit} texts. It resets at midnight Central.`
    + (paid ? '' : ' The limit goes up to 100 once your plan is active.')
}
