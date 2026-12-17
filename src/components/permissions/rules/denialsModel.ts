import {
  type AutoModeDenial,
  getAutoModeDenials,
} from '../../../utils/autoModeDenials.js'

export function snapshotAutoModeDenials(): readonly AutoModeDenial[] {
  return getAutoModeDenials()
}
