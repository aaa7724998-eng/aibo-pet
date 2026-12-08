import type { PetAppState } from '../types/pet'
import { extractEntitiesLocal, getMemoryEntities } from './associativeMemory'
import { getMemorySubject } from './memoryPerspective'

export interface PetDesireItem {
  id: string
  domain: 'food' | 'activity'
  emoji: string
  title: string
  reason: string
  /** Concise <= 48-char 2nd-person cue injected ONLY on relevant food/agency turns */
  promptHint: string
  /** Natural seed fed into Resonance Field for autonomous proactive openers */
  proactiveNarrative: string
  entities: string[]
  salience: number
}

export interface PetDesireSnapshot {
  slotKey: string
  foodCraving: PetDesireItem
  activityUrge: PetDesireItem
  primary: PetDesireItem
}

interface DesireSeed {
  id: string
  emoji: string
  item: string
  reason: string
  entities: string[]
}

const FOOD_KEYWORD_RE =
  /吃|喝|拉麵|關東煮|火鍋|壽司|蛋餅|吐司|飯糰|滷肉飯|咖哩|牛肉麵|大福|紅豆餅|雞蛋糕|拿鐵|咖啡|珍奶|豆漿|泡麵|鹽酥雞|地瓜|冰淇淋|芒果|甜點|蛋糕|草莓|抹茶|布丁|麵|飯|湯|茶|餅|碗裡/

const PET_DESIRE_GOAL_RE =
  /我(?:好想去|好想看|好想玩|想去|想看|想玩|想學|想跟[你妳]一起|最想|一直想|希望可以|偷偷想)/

const COLD_OR_RAIN_FOODS: DesireSeed[] = [
  { id: 'oden', emoji: '🍢', item: '熱呼呼的關東煮配蘿蔔湯', reason: '涼涼的天氣就想喝點熱湯', entities: ['關東煮', '熱湯'] },
  { id: 'ramen', emoji: '🍜', item: '濃郁的豚骨拉麵加溏心蛋', reason: '微涼的天特別想吸麵', entities: ['拉麵', '溏心蛋'] },
  { id: 'hotpot', emoji: '🍲', item: '熱騰騰的小火鍋', reason: '外面偏涼想吃點暖胃的', entities: ['火鍋', '暖胃'] },
  { id: 'sweet_potato', emoji: '🍠', item: '剛烤好的地瓜配熱鮮奶茶', reason: '甜甜熱熱的最療癒', entities: ['地瓜', '鮮奶茶'] },
]

const HOT_WEATHER_FOODS: DesireSeed[] = [
  { id: 'mango_ice', emoji: '🍧', item: '芒果冰或嫩仙草', reason: '天氣熱就想偷挖一口冰', entities: ['芒果冰', '仙草'] },
  { id: 'cold_noodle', emoji: '🥢', item: '麻醬涼麵配冰青茶', reason: '清爽不膩剛剛好', entities: ['涼麵', '青茶'] },
  { id: 'croissant_latte', emoji: '🥐', item: '冰拿鐵配酥酥的可頌', reason: '太陽大想躲在冷氣房喝冰的', entities: ['冰拿鐵', '可頌'] },
]

const BREAKFAST_FOODS: DesireSeed[] = [
  { id: 'egg_crepe', emoji: '🌯', item: '起司蛋餅配溫豆漿', reason: '早起最想吃熱呼呼的蛋餅', entities: ['蛋餅', '豆漿'] },
  { id: 'toast', emoji: '🍞', item: '剛烤好的奶油厚片吐司', reason: '奶油融化在吐司上超香', entities: ['吐司', '早餐'] },
  { id: 'rice_ball', emoji: '🍙', item: '飯糰加半熟蛋', reason: '咬下去超有元氣', entities: ['飯糰', '早餐'] },
]

const LUNCH_FOODS: DesireSeed[] = [
  { id: 'braised_pork', emoji: '🍚', item: '滷肉飯配燙青菜跟貢丸湯', reason: '中午就想吃台灣經典組合', entities: ['滷肉飯', '貢丸湯'] },
  { id: 'curry', emoji: '🍛', item: '濃濃的日式咖哩飯', reason: '滑嫩歐姆蛋配咖哩好開胃', entities: ['咖哩飯', '午餐'] },
  { id: 'beef_noodle', emoji: '🍜', item: '紅燒牛肉麵', reason: '中午喝一口牛肉湯超滿足', entities: ['牛肉麵', '午餐'] },
]

const AFTERNOON_FOODS: DesireSeed[] = [
  { id: 'daifuku', emoji: '🍓', item: '草莓大福或軟綿綿的舒芙蕾', reason: '下午茶時間腦袋都是甜點', entities: ['草莓大福', '甜點'] },
  { id: 'wheel_pie', emoji: '🥞', item: '剛出爐的脆皮紅豆餅', reason: '下午嘴饞想吃點脆脆甜甜的', entities: ['紅豆餅', '下午茶'] },
  { id: 'egg_cake', emoji: '🧇', item: '古早味雞蛋糕配鮮奶茶', reason: '雞蛋糕的奶油味最無法抗拒', entities: ['雞蛋糕', '鮮奶茶'] },
]

const DINNER_FOODS: DesireSeed[] = [
  { id: 'salmon_sushi', emoji: '🍣', item: '炙燒鮭魚壽司配味噌湯', reason: '晚餐想吃點微焦香的鮭魚', entities: ['壽司', '鮭魚'] },
  { id: 'pasta', emoji: '🍝', item: '蒜香蛤蜊義大利麵', reason: '晚上想吃點有香氣的主食', entities: ['義大利麵', '晚餐'] },
  { id: 'tofu_pot', emoji: '🥘', item: '韓式泡菜豆腐鍋', reason: '微辣熱熱的一邊吃一邊聊', entities: ['泡菜鍋', '豆腐鍋'] },
  { id: 'fried_chicken', emoji: '🍗', item: '鹽酥雞加四季豆跟甜不辣', reason: '偶爾就想放縱一下吃炸物', entities: ['鹽酥雞', '四季豆'] },
]

const LATE_NIGHT_FOODS: DesireSeed[] = [
  { id: 'instant_noodle', emoji: '🍜', item: '一碗熱呼呼的泡麵加半熟蛋', reason: '深夜的泡麵香氣根本作弊', entities: ['泡麵', '宵夜'] },
  { id: 'warm_milk', emoji: '🥛', item: '溫牛奶配蘇打餅乾', reason: '睡前暖暖胃比較好入睡', entities: ['溫牛奶', '宵夜'] },
  { id: 'soy_milk', emoji: '🥟', item: '永和豆漿的熱燒餅配蛋', reason: '宵夜魂偷偷醒來了', entities: ['豆漿', '燒餅'] },
]

function stableHash(seed: string): number {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function pickBySeed<T>(items: readonly T[], seed: number): T {
  const idx = (seed >>> 0) % items.length
  return items[idx]
}

function formatLocalDateKey(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/**
 * Pure-math, 0-LLM Inner Agency & Desires Engine（「她自己想要什麼」）.
 * Deterministically stable within each 3-hour window so Aibo stays consistent across follow-ups,
 * grounded in time of day, live weather, her own `subject: 'pet'` memories, and her `aibo` wishes.
 */
export function computePetInnerDesire(
  state: PetAppState,
  nowMs = Date.now()
): PetDesireSnapshot {
  const d = new Date(nowMs)
  const hour = d.getHours()
  const day = d.getDay()
  const isWeekend = day === 0 || day === 6
  const slot = Math.floor(hour / 3)
  const dateKey = formatLocalDateKey(d)
  const slotKey = `${dateKey}-s${slot}`
  const petName = state.pet?.name || 'Aibo'
  const petSeed = stableHash(`${slotKey}:${petName}`)

  const curWeather = state.weather?.current
  const tempC = curWeather?.temperatureC
  const isRainy =
    curWeather?.condition === 'rainy' ||
    curWeather?.condition === 'storm' ||
    (curWeather?.precipProbPct ?? 0) >= 60
  const isCold = typeof tempC === 'number' && tempC <= 18
  const isHot = typeof tempC === 'number' && tempC >= 28

  const safeMemories = Array.isArray(state.memories) ? state.memories : []
  const petMemories = safeMemories.filter(
    (m) => m && typeof m.text === 'string' && !m.supersededById && getMemorySubject(m) === 'pet'
  )

  // 1. Food Craving (blending her own food memories + weather/time pool)
  let baseFoodPool: DesireSeed[]
  if (hour >= 5 && hour < 11) {
    baseFoodPool = BREAKFAST_FOODS
  } else if (hour >= 11 && hour < 14) {
    baseFoodPool = isHot ? [...HOT_WEATHER_FOODS, ...LUNCH_FOODS] : LUNCH_FOODS
  } else if (hour >= 14 && hour < 17) {
    baseFoodPool = isHot ? [...HOT_WEATHER_FOODS, ...AFTERNOON_FOODS] : AFTERNOON_FOODS
  } else if (hour >= 17 && hour < 21) {
    baseFoodPool = isCold || isRainy ? [...COLD_OR_RAIN_FOODS, ...DINNER_FOODS] : DINNER_FOODS
  } else {
    baseFoodPool = isCold || isRainy ? [...COLD_OR_RAIN_FOODS, ...LATE_NIGHT_FOODS] : LATE_NIGHT_FOODS
  }

  const petFoodMemories = petMemories.filter((m) => FOOD_KEYWORD_RE.test(m.text))
  const useSelfFoodMem = petFoodMemories.length > 0 && petSeed % 3 === 0

  let foodCraving: PetDesireItem
  if (useSelfFoodMem) {
    const picked = pickBySeed(petFoodMemories, petSeed)
    const snippet = picked.text.replace(/^我(?:超|最|很)?(?:喜歡|愛|想吃|想喝)/, '').trim() || picked.text
    const title = `嘴饞想吃「${snippet.slice(0, 14)}」`
    foodCraving = {
      id: `food_mem_${picked.id}`,
      domain: 'food',
      emoji: '🍽️',
      title,
      reason: '她之前自己提過的嘴饞小心願',
      promptHint: `你現在特別嘴饞「${snippet.slice(0, 14)}」（大方說想吃這個，別只說都好）`,
      proactiveNarrative: `你突然嘴饞想到之前提過的「${snippet.slice(0, 16)}」，想問對方要不要一起吃`,
      entities: getMemoryEntities(picked),
      salience: 0.66,
    }
  } else {
    const seed = pickBySeed(baseFoodPool, petSeed)
    foodCraving = {
      id: `food_${seed.id}`,
      domain: 'food',
      emoji: seed.emoji,
      title: `想吃${seed.item}`,
      reason: seed.reason,
      promptHint: `你現在嘴饞想吃「${seed.item}」（大方撒嬌說出想吃這個，別說都好）`,
      proactiveNarrative: `你現在突然有點嘴饞想吃${seed.item}，想順口問對方等下要吃什麼`,
      entities: seed.entities,
      salience: 0.63,
    }
  }

  // 2. Activity Urge (open `aibo` wishes -> pet goal memories -> daily agency)
  const safeWishlist = Array.isArray(state.wishlist) ? state.wishlist : []
  const aiboWishes = safeWishlist.filter(
    (w) => w && typeof w.text === 'string' && !w.done && w.owner === 'aibo'
  )
  const petGoalMems = petMemories.filter(
    (m) => m.category === 'goal' || PET_DESIRE_GOAL_RE.test(m.text)
  )

  let activityUrge: PetDesireItem
  if (aiboWishes.length > 0 && (petSeed % 2 === 0 || isWeekend)) {
    const sunsetWish = aiboWishes.find((w) => /海|夕陽|散步|出去|玩|旅/.test(w.text))
    const indoorWish = aiboWishes.find((w) => /棋|遊戲|電影|書|睡|聊/.test(w.text))
    const chosenWish =
      !isRainy && hour >= 14 && hour <= 18 && sunsetWish
        ? sunsetWish
        : (isRainy || hour >= 19 || hour < 10) && indoorWish
          ? indoorWish
          : pickBySeed(aiboWishes, petSeed >>> 1)

    const cleanWish = chosenWish.text.slice(0, 18)
    activityUrge = {
      id: `wish_urge_${chosenWish.id}`,
      domain: 'activity',
      emoji: '🌠',
      title: cleanWish,
      reason: '她願望瓶裡一直惦記著的事',
      promptHint: `你心裡一直惦記著想「${cleanWish}」（大方說出來，別只說都可以或發呆）`,
      proactiveNarrative: `你突然想起自己願望瓶裡寫的「${cleanWish}」，想找機會跟對方撒嬌提一下`,
      entities: extractEntitiesLocal(cleanWish, 4),
      salience: 0.68,
    }
  } else if (petGoalMems.length > 0 && petSeed % 3 === 1) {
    const picked = pickBySeed(petGoalMems, petSeed >>> 2)
    const cleanGoal = picked.text.slice(0, 18)
    activityUrge = {
      id: `goal_mem_${picked.id}`,
      domain: 'activity',
      emoji: '✨',
      title: cleanGoal,
      reason: '她自己說過想做的事',
      promptHint: `你還記得自己說過「${cleanGoal}」（大方表達你想做這個，別只說隨便）`,
      proactiveNarrative: `你突然又想起自己之前說過的「${cleanGoal}」，有點期待跟對方一起`,
      entities: getMemoryEntities(picked),
      salience: 0.66,
    }
  } else {
    const urges: Array<{ id: string; emoji: string; title: string; reason: string; entities: string[] }> =
      isRainy
        ? [
            { id: 'rain_game', emoji: '♟️', title: '聽著雨聲跟你下一盤五子棋', reason: '下雨天窩在一起下棋最舒服', entities: ['五子棋', '下雨'] },
            { id: 'rain_movie', emoji: '🎬', title: '找部輕鬆的動畫一起窩著看', reason: '雨天適合慢步調放空', entities: ['動畫', '電影'] },
          ]
        : hour >= 22 || hour < 5
          ? [
              { id: 'night_chat', emoji: '🌙', title: '鑽進被窩聽你聊聊今天的瑣事', reason: '深夜適合靜靜說點心裡話', entities: ['睡覺', '聊天'] },
            ]
          : hour >= 10 && hour < 17
            ? [
                { id: 'walk_photo', emoji: '📸', title: '鑽進你口袋出門散步拍明信片', reason: '白天陽光不錯想出去透透氣', entities: ['散步', '明信片'] },
                { id: 'cafe_chill', emoji: '☕', title: '找間舒服的小咖啡廳一起待一下午', reason: '想陪你換個環境放輕鬆', entities: ['咖啡廳', '散步'] },
              ]
            : [
                { id: 'evening_gomoku', emoji: '⚫', title: '手癢想跟你比一盤五子棋', reason: '晚上有點精神想找你切磋一局', entities: ['五子棋', '遊戲'] },
                { id: 'evening_diary', emoji: '📔', title: '想聽你說今天最有趣的小事寫進手帳', reason: '想幫今天留下一點小紀錄', entities: ['手帳', '聊天'] },
              ]
    const u = pickBySeed(urges, petSeed >>> 1)
    activityUrge = {
      id: `urge_${u.id}`,
      domain: 'activity',
      emoji: u.emoji,
      title: u.title,
      reason: u.reason,
      promptHint: `你現在心裡想「${u.title}」（大方說出來，別只說隨便或發呆）`,
      proactiveNarrative: `你現在心裡有點想${u.title}，想自然問問對方要不要一起`,
      entities: u.entities,
      salience: 0.62,
    }
  }

  // 3. Pick Primary Desire for the current 3-hour window
  const isMealWindow =
    (hour >= 7 && hour <= 9) ||
    (hour >= 11 && hour <= 13) ||
    (hour >= 17 && hour <= 20) ||
    hour === 22
  const primary = isMealWindow
    ? petSeed % 3 !== 2
      ? foodCraving
      : activityUrge
    : petSeed % 3 === 0
      ? foodCraving
      : activityUrge

  return { slotKey, foodCraving, activityUrge, primary }
}
