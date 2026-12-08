import { describe, expect, it } from 'vitest'
import type { ChatTurn } from '../types/pet'
import {
  buildGoogleMapsNavUrl,
  extractNavigationDestination,
  inferTravelMode,
  parseGroundedPlaceLines,
} from './navigationService'

describe('navigationService', () => {
  it('parses Google-grounded Taiwanese shop lines while ignoring commentary', () => {
    const raw = `以下是四湖附近推薦：
1. 四湖老街手工酥餅｜中正路古早味餅舖
2. 參天宮口海鮮粥｜料多新鮮在地宵夜
- 阿美麵攤：傳統乾麵與滷味`

    const places = parseGroundedPlaceLines(raw)
    expect(places).toHaveLength(3)
    expect(places[0]).toMatchObject({
      name: '四湖老街手工酥餅',
      address: '中正路古早味餅舖',
      source: 'google_search',
    })
    expect(places[1].name).toBe('參天宮口海鮮粥')
    expect(places[2].name).toBe('阿美麵攤')
  })

  it('extracts explicit destinations and resolves follow-up pronouns from recent nav chips', () => {
    expect(extractNavigationDestination('帶我去四湖參天宮')).toMatchObject({
      destination: '四湖參天宮',
      fromContext: false,
    })
    expect(extractNavigationDestination('幫我導航到北港朝天宮吧')).toMatchObject({
      destination: '北港朝天宮',
      fromContext: false,
    })
    expect(extractNavigationDestination('台北101怎麼走')).toMatchObject({
      destination: '台北101',
      fromContext: false,
    })

    const recentTurns: ChatTurn[] = [
      {
        id: 'a1',
        role: 'assistant',
        bubbles: ['這家酥餅看起來不錯'],
        createdAt: 1_735_000_000_000,
        toolChips: [
          {
            id: 'c1',
            toolId: 'find_nearby_and_navigate',
            icon: '🧭',
            label: '四湖老街手工酥餅',
            navAction: {
              destination: '四湖鄉 四湖老街手工酥餅',
              label: '四湖老街手工酥餅',
              lat: 23.636,
              lon: 120.225,
              mode: 'driving',
            },
          },
        ],
      },
    ]

    expect(extractNavigationDestination('那帶我去那家', recentTurns)).toEqual({
      destination: '四湖鄉 四湖老街手工酥餅',
      lat: 23.636,
      lon: 120.225,
      fromContext: true,
    })
    expect(extractNavigationDestination('在哪裡啊', recentTurns)?.destination).toBe(
      '四湖鄉 四湖老街手工酥餅'
    )
  })

  it('infers travel mode and builds valid Google Maps directions URLs', () => {
    expect(inferTravelMode('走路去公園怎麼走')).toBe('walking')
    expect(inferTravelMode('騎機車導航到夜市')).toBe('two_wheeler')
    expect(inferTravelMode('導航到高鐵站')).toBe('driving')

    expect(
      buildGoogleMapsNavUrl({
        destination: '四湖參天宮',
        lat: 23.636,
        lon: 120.225,
        mode: 'walking',
      })
    ).toBe('https://www.google.com/maps/dir/?api=1&destination=23.636,120.225&travelmode=walking')

    expect(
      buildGoogleMapsNavUrl({
        destination: '四湖鄉 參天宮',
        mode: 'two_wheeler',
      })
    ).toContain('travelmode=two-wheeler')
  })

  it('blocks irrelevant Wikipedia titles and parses Google News RSS headlines cleanly', async () => {
    const { extractSearchSubject, hasTitleRelevance, parseGoogleNewsRssTitles } = await import(
      './searchSidecar'
    )

    expect(extractSearchSubject('幫我查一下台積電股價')).toBe('台積電股價')
    expect(hasTitleRelevance('現在查查看吧', '见面吧就现在')).toBe(false)
    expect(hasTitleRelevance('今天天氣怎麼樣', '陳奕迅 Fear and Dreams世界巡迴演唱會')).toBe(false)
    expect(hasTitleRelevance('台積電', '台灣積體電路製造')).toBe(false)
    expect(hasTitleRelevance('四湖參天宮', '四湖參天宮')).toBe(true)

    const rss = `<rss><channel>
      <item><title><![CDATA[台積電法說會報喜 - 經濟日報]]></title></item>
      <item><title>雲林四湖海鮮節週末登場 - 自由時報</title></item>
    </channel></rss>`
    expect(parseGoogleNewsRssTitles(rss, 3)).toEqual([
      '台積電法說會報喜 - 經濟日報',
      '雲林四湖海鮮節週末登場 - 自由時報',
    ])
  })
})
