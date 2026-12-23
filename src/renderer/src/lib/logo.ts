import { isChristmas } from '../../../shared/season'
import christmas from '../assets/logo-mark-christmas.svg'
import regular from '../assets/logo-mark.svg'

/** The cat mark for today. Call it while rendering, so it changes without a restart. */
export const logoMark = (): string => (isChristmas() ? christmas : regular)
