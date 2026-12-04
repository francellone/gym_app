// Texto automático de la invitación al día opcional (v90). Ver
// OptionalDayMessageField. Mismo criterio que completionMessage: si la
// coach no lo cambia se guarda vacío y cada persona lo ve en su idioma.
import i18n from '@/i18n'

export function autoOptionalDayMessage(lng = 'es') {
  return i18n.t('optionalDay.autoMessage', { lng })
}

const AUTO_LANGS = ['es', 'en']

export function isAutoOptionalDayMessage(text) {
  const clean = String(text ?? '').trim()
  return !clean || AUTO_LANGS.some((lng) => clean === autoOptionalDayMessage(lng).trim())
}
