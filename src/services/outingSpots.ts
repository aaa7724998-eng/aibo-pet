import { OUTING_SPOTS_FAR } from './outingSpotsFar'
import { OUTING_SPOTS_NEAR, type OutingSpot } from './outingSpotsNear'

export type { OutingSpot }

export const OUTING_SPOTS: OutingSpot[] = [...OUTING_SPOTS_NEAR, ...OUTING_SPOTS_FAR]
