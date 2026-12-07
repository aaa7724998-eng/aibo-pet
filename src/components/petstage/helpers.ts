import { resolveWeatherAccessory } from '../../services/weatherService'
import type { WeatherState } from '../../types/pet'

export function getAtmosphereKind(
  weather: WeatherState,
  hour: number
): 'morning' | 'day' | 'dusk' | 'rain' | 'night' {
  const acc = resolveWeatherAccessory(weather)
  if (acc === 'umbrella') return 'rain'
  if (hour >= 5 && hour < 10) return 'morning'
  if (hour >= 10 && hour < 17) return 'day'
  if (hour >= 17 && hour < 21) return 'dusk'
  return 'night'
}
