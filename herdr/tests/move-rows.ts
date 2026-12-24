import './gpui-stand-in'
import type { MovedRows } from '../src/motion'
import { whole } from './whole-work'

const motion = await import('../src/motion')

export const moveRows = (...args: Parameters<typeof motion.moveRows>): MovedRows => whole(motion.moveRows(...args))
