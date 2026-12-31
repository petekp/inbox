import { clockTime } from '../domain/text'

const DAYS_NAMED = 6

/** Written out, since Herdr's mod runtime has no names of days and months. */
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export const startOfDay = (at: number): number => new Date(at).setHours(0, 0, 0, 0)

/** The days between two times by the calendar. A day that a clock change makes longer or shorter counts as one. */
const daysBetween = (at: number, now: number): number =>
  Math.round((startOfDay(now) - startOfDay(at)) / (24 * 60 * 60_000))

/** A time as "2:10 am", "11 pm yesterday", "11 pm Monday" or "11 pm on Nov 3", from how long before `now` its day was. */
export function momentText(at: number, now: number): string {
  const time = clockTime(at)
    .replace(/:00(?=\s?[AP]M$)/, '')
    .replace(/[AP]M$/, half => half.toLowerCase())
  const days = daysBetween(at, now)
  if (days <= 0) return time
  if (days === 1) return `${time} yesterday`
  const date = new Date(at)
  if (days <= DAYS_NAMED) return `${time} ${WEEKDAYS[date.getDay()]}`

  return `${time} on ${MONTHS[date.getMonth()]} ${date.getDate()}`
}
