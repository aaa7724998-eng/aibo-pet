import { RefreshCw, Search } from 'lucide-react'
import { memo } from 'react'
import { getWeatherPetTip, searchGlobalCities, TAIWAN_CITIES } from '../../services/weatherService'
import type { WeatherState } from '../../types/pet'
import { formatRelativeUpdated } from './helpers'
import type { CitySearchForm } from './useCompanionForms'

export interface WeatherPanelProps {
  form: CitySearchForm
  petName: string
  bond: number
  weather: WeatherState
  isRefreshingWeather: boolean
  onRefreshWeatherGps: () => void
  onSelectCity: (city: string, coords?: { lat: number; lon: number }) => void
  onChangeAccessoryMode: (mode: WeatherState['accessoryMode']) => void
}

export const WeatherPanel = memo(function WeatherPanel({
  form,
  petName,
  bond,
  weather,
  isRefreshingWeather,
  onRefreshWeatherGps,
  onSelectCity,
  onChangeAccessoryMode,
}: WeatherPanelProps) {
  const { cityQuery, setCityQuery, cityResults, setCityResults, searchingCity, setSearchingCity } = form

  const handleCitySearch = async (e: React.FormEvent) => {
    e.preventDefault()
    const q = cityQuery.trim()
    if (!q || searchingCity) return
    setSearchingCity(true)
    try {
      const hits = await searchGlobalCities(q)
      setCityResults(hits)
    } finally {
      setSearchingCity(false)
    }
  }

  return (
    <div className="care-section">
      <div className="pomo-clock-card">
        {weather.current ? (
          <>
            <div style={{ fontSize: 32, lineHeight: 1.2 }}>
              {weather.current.emoji} {Math.round(weather.current.temperatureC)}°C
            </div>
            <div style={{ fontWeight: 700, marginTop: 4 }}>
              {weather.current.city} · {weather.current.conditionLabel}
            </div>
            <div className="weather-metrics-row">
              <span>體感 {Math.round(weather.current.apparentC ?? weather.current.temperatureC)}°C</span>
              {typeof weather.current.humidityPct === 'number' && (
                <span>濕度 {weather.current.humidityPct}%</span>
              )}
              <span>降雨 {weather.current.precipProbPct}%</span>
            </div>
            <div className="field-hint" style={{ marginTop: 6 }}>
              {weather.current.source === 'gps'
                ? '📍 GPS 定位'
                : weather.current.source === 'ip'
                  ? '🌐 IP 自動定位'
                  : '📌 手動城市'}{' '}
              · {formatRelativeUpdated(weather.current.updatedAt)}
            </div>
            <div className="weather-pet-tip">
              🐾 {petName}：{getWeatherPetTip(bond, weather.current)}
            </div>
          </>
        ) : (
          <div className="field-hint">還沒感應目前天氣，點下方按鈕定位或搜尋城市即可。</div>
        )}

        <button
          type="button"
          className="btn-primary"
          style={{ marginTop: 12, display: 'inline-flex', alignItems: 'center', gap: 6 }}
          onClick={onRefreshWeatherGps}
          disabled={isRefreshingWeather}
        >
          <RefreshCw size={14} className={isRefreshingWeather ? 'spin-icon' : ''} />
          {isRefreshingWeather ? '感應中…' : '自動定位更新天氣'}
        </button>
      </div>

      {/* Global City Search */}
      <div className="field-group">
        <span className="field-label">搜尋全球任意城市</span>
        <form className="memory-add-row" onSubmit={(e) => void handleCitySearch(e)}>
          <input
            className="text-input"
            value={cityQuery}
            onChange={(e) => setCityQuery(e.target.value)}
            placeholder="例如：嘉義、宜蘭、東京、京都、倫敦"
            maxLength={24}
          />
          <button type="submit" className="btn-secondary" disabled={searchingCity} aria-label="搜尋城市">
            <Search size={15} />
          </button>
        </form>
        {cityResults.length > 0 && (
          <div className="memory-list" style={{ marginTop: 6 }}>
            {cityResults.map((c, idx) => (
              <button
                key={`${c.name}_${idx}`}
                type="button"
                className="memory-item city-hit-btn"
                onClick={() => {
                  onSelectCity(c.name, { lat: c.lat, lon: c.lon })
                  setCityResults([])
                  setCityQuery('')
                }}
              >
                <span style={{ fontWeight: 600 }}>{c.name}</span>
                <span className="field-hint">
                  {[c.admin, c.country].filter(Boolean).join(' · ')}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="field-group">
        <span className="field-label">快速切換台灣城市</span>
        <div className="chip-grid">
          {TAIWAN_CITIES.map((c) => (
            <button
              key={c.name}
              type="button"
              className={`chip-opt ${weather.current?.city === c.name ? 'selected' : ''}`}
              onClick={() => onSelectCity(c.name)}
              disabled={isRefreshingWeather}
            >
              {c.name}
            </button>
          ))}
        </div>
      </div>

      <div className="field-group">
        <span className="field-label">舞台小配件</span>
        <div className="chip-grid">
          {(
            [
              ['auto', '✨ 跟隨天氣'],
              ['umbrella', '☂️ 透明雨傘'],
              ['sunglasses', '🕶️ 小墨鏡'],
              ['none', '不戴配件'],
            ] as const
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              className={`chip-opt ${weather.accessoryMode === mode ? 'selected' : ''}`}
              onClick={() => onChangeAccessoryMode(mode)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
})
