/** Christmas look of the logo: 1 December to 6 January, by the player's own clock. */
export function isChristmas(date = new Date()): boolean {
  const month = date.getMonth()
  return month === 11 || (month === 0 && date.getDate() <= 6)
}
