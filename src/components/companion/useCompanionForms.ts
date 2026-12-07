import { useMemo, useState } from 'react'
import { getMaxGpsRadiusMeters } from '../../services/gpsRoamingService'
import type { CitySearchResult } from '../../services/weatherService'
import type { SnackId } from '../../types/pet'

/**
 * Form state for the drawer tabs. It lives in the drawer shell (not in the
 * panels) so values survive tab switches exactly like the original
 * single-component implementation.
 */
export function useOutingForm(bond: number) {
  const [placeInput, setPlaceInput] = useState('')
  const [selectedSnack, setSelectedSnack] = useState<SnackId>('daifuku')
  const [selectedDuration, setSelectedDuration] = useState<number>(20)
  const [tripMode, setTripMode] = useState<'gps' | 'classic'>('gps')
  const [selectedRadius, setSelectedRadius] = useState<number>(() => getMaxGpsRadiusMeters(bond))
  return useMemo(
    () => ({
      placeInput,
      setPlaceInput,
      selectedSnack,
      setSelectedSnack,
      selectedDuration,
      setSelectedDuration,
      tripMode,
      setTripMode,
      selectedRadius,
      setSelectedRadius,
    }),
    [placeInput, selectedSnack, selectedDuration, tripMode, selectedRadius]
  )
}
export type OutingForm = ReturnType<typeof useOutingForm>

export function useManualSleepForm() {
  const [showManualSleep, setShowManualSleep] = useState(false)
  const [manualHours, setManualHours] = useState(7.5)
  const [manualBedHour, setManualBedHour] = useState(23)
  return useMemo(
    () => ({
      showManualSleep,
      setShowManualSleep,
      manualHours,
      setManualHours,
      manualBedHour,
      setManualBedHour,
    }),
    [showManualSleep, manualHours, manualBedHour]
  )
}
export type ManualSleepForm = ReturnType<typeof useManualSleepForm>

export function useCitySearchForm() {
  const [cityQuery, setCityQuery] = useState('')
  const [cityResults, setCityResults] = useState<CitySearchResult[]>([])
  const [searchingCity, setSearchingCity] = useState(false)
  return useMemo(
    () => ({ cityQuery, setCityQuery, cityResults, setCityResults, searchingCity, setSearchingCity }),
    [cityQuery, cityResults, searchingCity]
  )
}
export type CitySearchForm = ReturnType<typeof useCitySearchForm>
