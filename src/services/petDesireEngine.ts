import type { PetAppState } from '../types/pet'
import { extractEntitiesLocal, getMemoryEntities } from './associativeMemory'
import { resolveEffectiveRhythm } from './lifeRhythm'
import { getMemorySubject } from './memoryPerspective'
import { isWishInBackoff } from './wishCycle'

export type PetDesireOrigin = 'memory' | 'wish' | 'sensory'

export interface PetDesireItem {
  id: string
  domain: 'food' | 'activity'
  origin: PetDesireOrigin
  emoji: string
  title: string
  reason: string
  /** Concise <= 52-char 2nd-person cue injected ONLY on relevant food/agency turns */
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

interface SensoryAxisSeed {
  id: string
  emoji: string
  vibe: string
  reason: string
  entities: string[]
}

const FOOD_KEYWORD_RE =
  /吃|喝|麵|飯|湯|茶|餅|冰|鍋|烤|炸|燒|酥|甜|酸|辣|鹹|奶|咖啡|拿鐵|豆漿|壽司|咖哩|拉麵|火鍋|大福|蛋糕|草莓|抹茶|布丁|沙拉|春捲|水餃|便當|點心|宵夜|飲料|水果|碗裡/

const PET_DESIRE_GOAL_RE =
  /(?:我)?(?:好想去|好想看|好想玩|超想去|超想看|超想玩|想去|想看|想玩|想學|想試試|想跟[你妳]一起|最想|一直想|希望可以|偷偷想)/

/**
 * Pure sensory flavor-axis impulses (ZERO hardcoded dish names).
 * Gives Aibo a grounded bodily craving (temperature, texture, flavor direction)
 * so the LLM freely invents concrete dishes in the moment—and whatever she invents
 * gets organically saved into her `subject: 'pet'` memory block!
 */
const HOT_SENSORY_FOODS: SensoryAxisSeed[] = [
  { id: 'cool_crisp', emoji: '🧊', vibe: '冰涼爽口、不想吃太油膩的', reason: '天氣偏熱，體感偏愛清爽降溫', entities: ['清爽', '冰涼'] },
  { id: 'tangy_light', emoji: '🍋', vibe: '帶點微酸或清甜、開胃好入口的', reason: '悶熱時特別需要提味解膩', entities: ['微酸', '開胃'] },
  { id: 'chilled_sip', emoji: '🧋', vibe: '透心涼、可以慢慢喝或挖著吃的', reason: '想找點冰冰涼涼的消暑感', entities: ['冰涼', '消暑'] },
]

const COLD_OR_RAIN_SENSORY_FOODS: SensoryAxisSeed[] = [
  { id: 'warm_broth', emoji: '♨️', vibe: '熱呼呼、喝得到暖湯的', reason: '天氣涼涼的，特別想暖胃', entities: ['熱湯', '暖胃'] },
  { id: 'rich_aroma', emoji: '🔥', vibe: '香氣濃郁、吃完身體會暖起來的', reason: '微涼或雨天偏愛厚實溫熱口感', entities: ['溫熱', '濃郁'] },
  { id: 'cozy_savory', emoji: '🍲', vibe: '燙口療癒、帶點溫潤鹹香的', reason: '想窩著吃點熱騰騰的食物', entities: ['熱騰騰', '療癒'] },
]

const BREAKFAST_SENSORY_FOODS: SensoryAxisSeed[] = [
  { id: 'morning_warm', emoji: '☀️', vibe: '溫熱開胃、不要太重口味的早點', reason: '剛醒來偏愛溫和順口的香氣', entities: ['早餐', '溫熱'] },
  { id: 'morning_toasty', emoji: '🥐', vibe: '帶點焙烤香氣或淡淡奶香的', reason: '早上聞到烤香特別有精神', entities: ['早餐', '焙烤香'] },
]

const LUNCH_SENSORY_FOODS: SensoryAxisSeed[] = [
  { id: 'lunch_hearty', emoji: '🥢', vibe: '有飽足感、香氣夠又下飯的', reason: '中午正餐想吃得紮實滿足', entities: ['午餐', '鹹香'] },
  { id: 'lunch_balanced', emoji: '🍽️', vibe: '清爽中帶點鹹香、配順口飲料的', reason: '想吃得舒服又不會下午犯睏', entities: ['午餐', '清爽'] },
]

const AFTERNOON_SENSORY_FOODS: SensoryAxisSeed[] = [
  { id: 'sweet_soft', emoji: '🍓', vibe: '甜甜軟軟、或外酥內香的小點心', reason: '下午茶時段偷偷想吃甜的', entities: ['下午茶', '甜點'] },
  { id: 'tea_bitter_sweet', emoji: '🍵', vibe: '帶點茶香或微苦回甘的配點小嘴饞', reason: '午後想換個口味提提神', entities: ['下午茶', '茶香'] },
]

const DINNER_SENSORY_FOODS: SensoryAxisSeed[] = [
  { id: 'dinner_comfort', emoji: '✨', vibe: '香氣撲鼻、很有幸福感的正餐', reason: '忙完一天想好好犒賞一下', entities: ['晚餐', '香氣'] },
  { id: 'dinner_spicy_char', emoji: '🌶️', vibe: '帶點微辣、蒜香或焦香層次的', reason: '晚上突然很想吃重一點的味道', entities: ['晚餐', '微辣'] },
  { id: 'dinner_crispy', emoji: '😋', vibe: '口感酥脆或咬起來很過癮的', reason: '今晚有點想小小放縱一下', entities: ['晚餐', '酥脆'] },
]

const LATE_NIGHT_SENSORY_FOODS: SensoryAxisSeed[] = [
  { id: 'midnight_guilty', emoji: '🌙', vibe: '香氣太犯規、有點罪惡但超暖胃的宵夜', reason: '深夜嘴饞魂偷偷醒來了', entities: ['宵夜', '暖胃'] },
  { id: 'midnight_gentle', emoji: '🥛', vibe: '不會太撐、溫溫甜甜好入睡的小東西', reason: '睡前只想稍微暖一下肚子', entities: ['宵夜', '溫熱'] },
]

/**
 * Pure emotional / energy-axis impulses (ZERO hardcoded activity scripts).
 * Gives Aibo her current inner energy & social vibe so she freely invents what she wants to do.
 */
const RAINY_ACTIVITY_VIBES: SensoryAxisSeed[] = [
  { id: 'cozy_quiet', emoji: '🌧️', vibe: '外面濕答答的，想找件安靜又窩心的小事一起慢慢磨時間', reason: '雨天偏愛窩在室內的鬆弛感', entities: ['雨天', '窩在一起'] },
  { id: 'playful_indoor', emoji: '🎲', vibe: '雨天出不去但手有點癢，想在室內找個輕鬆小樂子互相比一下', reason: '室內待久了有點想動動腦', entities: ['雨天', '小樂子'] },
]

const NIGHT_ACTIVITY_VIBES: SensoryAxisSeed[] = [
  { id: 'soft_talk', emoji: '🌙', vibe: '夜深了心裡柔柔的，想安靜靠著你聊點平常不會提的小心事', reason: '深夜時段特別想靠近說說話', entities: ['深夜', '聊天'] },
  { id: 'wind_down', emoji: '🕯️', vibe: '今天快結束了，想一起做件很慢、很放鬆的睡前小儀式', reason: '準備把節奏慢慢放下來', entities: ['睡前', '放鬆'] },
]

const DAYTIME_ACTIVITY_VIBES: SensoryAxisSeed[] = [
  { id: 'curious_explore', emoji: '🌤️', vibe: '精神不錯有點靜不下來，想出去透透氣或看點新鮮事物', reason: '白天好奇心偏高想往外看', entities: ['透氣', '新鮮事'] },
  { id: 'slow_wander', emoji: '🍃', vibe: '想挑個步調慢一點的地方換個環境，陪你一起放空充電', reason: '午後適合輕鬆換個風景', entities: ['放空', '散步'] },
]

const EVENING_ACTIVITY_VIBES: SensoryAxisSeed[] = [
  { id: 'playful_spark', emoji: '✨', vibe: '傍晚精神又回來了一點，想找件有點好玩、能一起笑出來的事', reason: '下班放空時段想玩點輕鬆的', entities: ['好玩', '放鬆'] },
  { id: 'daily_share', emoji: '💬', vibe: '有點好奇你今天遇到什麼怪事，想邊聽你講邊一起亂聊', reason: '晚上最想聽你的生活碎片', entities: ['聊天', '日常'] },
]

const MORNING_ACTIVITY_VIBES: SensoryAxisSeed[] = [
  { id: 'morning_stretch', emoji: '🌅', vibe: '剛醒來還帶點懶洋洋的感覺，想慢慢伸個懶腰陪你一起開機', reason: '剛睡醒適合輕鬆暖機的節奏', entities: ['剛醒來', '慢慢來'] },
  { id: 'morning_check', emoji: '☀️', vibe: '早上腦袋剛清亮起來，有點好奇你今天接下來打算怎麼過', reason: '一早精神剛回來想聊今天安排', entities: ['早上', '今天安排'] },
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
 * Pure-math, 0-LLM Emergent Inner Agency & Sensory Impulse Engine（「她自己想要什麼」）.
 * - ZERO hardcoded dish names or scripted activities.
 * - Grounded in time of day, live weather, her OWN `subject: 'pet'` memories (which capture
 *   whatever dishes/activities she freely invents over time!), and her open `aibo` wishes.
 * - Stable across each 3-hour window so follow-up questions feel consistent.
 */
export function computePetInnerDesire(
  state: PetAppState,
  nowMs = Date.now()
): PetDesireSnapshot {
  const d = new Date(nowMs)
  const hour = d.getHours()
  const rhythm = resolveEffectiveRhythm(state.settings, state.turns, nowMs)
  const isWeekend = rhythm.isRestDay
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

  // 1. Food Impulse: her OWN learned food memories vs pure sensory flavor-axis (0 hardcoded dishes)
  const petFoodMemories = petMemories.filter((m) => FOOD_KEYWORD_RE.test(m.text))
  const useSelfFoodMem =
    petFoodMemories.length >= 2
      ? petSeed % 2 === 0
      : petFoodMemories.length === 1 && petSeed % 3 === 0

  let foodCraving: PetDesireItem
  if (useSelfFoodMem) {
    const picked = pickBySeed(petFoodMemories, petSeed)
    const snippet =
      picked.text
        .replace(/^(?:我)?(?:突然|現在|特別|超|好|最|很)?(?:喜歡|愛吃|愛喝|愛|想吃|想喝)/, '')
        .trim() || picked.text
    const shortSnippet = snippet.slice(0, 14)
    foodCraving = {
      id: `food_mem_${picked.id}`,
      domain: 'food',
      origin: 'memory',
      emoji: '🍽️',
      title: `又想到「${shortSnippet}」`,
      reason: '她自己曾提過的真實口味記憶',
      promptHint: `你此刻有點嘴饞之前提過的「${shortSnippet}」`,
      proactiveNarrative: `此刻有點嘴饞之前提過的「${shortSnippet}」，想問對方要不要一起吃`,
      entities: getMemoryEntities(picked),
      salience: 0.66,
    }
  } else {
    let pool: SensoryAxisSeed[]
    if (hour >= 5 && hour < 11) {
      pool = BREAKFAST_SENSORY_FOODS
    } else if (hour >= 11 && hour < 14) {
      pool = isHot ? [...HOT_SENSORY_FOODS, ...LUNCH_SENSORY_FOODS] : LUNCH_SENSORY_FOODS
    } else if (hour >= 14 && hour < 17) {
      pool = isHot ? [...HOT_SENSORY_FOODS, ...AFTERNOON_SENSORY_FOODS] : AFTERNOON_SENSORY_FOODS
    } else if (hour >= 17 && hour < 21) {
      pool = isCold || isRainy ? [...COLD_OR_RAIN_SENSORY_FOODS, ...DINNER_SENSORY_FOODS] : DINNER_SENSORY_FOODS
    } else {
      pool = isCold || isRainy ? [...COLD_OR_RAIN_SENSORY_FOODS, ...LATE_NIGHT_SENSORY_FOODS] : LATE_NIGHT_SENSORY_FOODS
    }
    const axis = pickBySeed(pool, petSeed)
    const tempTag = typeof tempC === 'number' ? `${Math.round(tempC)}°C・` : ''
    foodCraving = {
      id: `sensory_food_${axis.id}`,
      domain: 'food',
      origin: 'sensory',
      emoji: axis.emoji,
      title: `想吃${axis.vibe}`,
      reason: `${tempTag}${axis.reason}`,
      promptHint: `你現在偏想吃${axis.vibe}東西，自己自由想一樣具體的說出來`,
      proactiveNarrative: `此刻有點嘴饞，特別想吃${axis.vibe}東西，想順口跟對方聊點吃的`,
      entities: axis.entities,
      salience: 0.61,
    }
  }

  // 2. Activity Impulse: open `aibo` wishes -> her OWN goal memories -> pure mood/energy vibe
  const safeWishlist = Array.isArray(state.wishlist) ? state.wishlist : []
  const isDarkNow = curWeather?.isDay === false || hour >= 18 || hour < 5
  const aiboWishes = safeWishlist.filter((w) => {
    if (!w || typeof w.text !== 'string' || w.done || w.owner !== 'aibo') return false
    if (isDarkNow && /夕陽|黃昏|落日|日落/.test(w.text)) return false
    if (isWishInBackoff(w, state.resonance, nowMs)) return false
    return true
  })
  const petGoalMems = petMemories.filter((m) => {
    if (!(m.category === 'goal' || PET_DESIRE_GOAL_RE.test(m.text))) return false
    if (isDarkNow && /夕陽|黃昏|落日|日落/.test(m.text)) return false
    return true
  })

  let activityUrge: PetDesireItem
  if (aiboWishes.length > 0 && (petSeed % 3 === 0 || (isWeekend && petSeed % 2 === 0))) {
    const sunsetWish = aiboWishes.find((w) => /海|夕陽|散步|出去|玩|旅/.test(w.text))
    const indoorWish = aiboWishes.find((w) => /棋|遊戲|電影|書|睡|聊/.test(w.text))
    const chosenWish =
      !isRainy && !isDarkNow && hour >= 14 && hour <= 17 && sunsetWish
        ? sunsetWish
        : (isRainy || isDarkNow || hour < 10) && indoorWish
          ? indoorWish
          : pickBySeed(aiboWishes, petSeed >>> 1)

    const cleanWish = chosenWish.text.slice(0, 18)
    activityUrge = {
      id: `wish_urge_${chosenWish.id}`,
      domain: 'activity',
      origin: 'wish',
      emoji: '🌠',
      title: cleanWish,
      reason: '她願望瓶裡一直惦記著的事',
      promptHint: `你心裡一直惦記著想「${cleanWish}」`,
      proactiveNarrative: `心裡惦記著願望瓶裡寫的「${cleanWish}」，想找機會跟對方撒嬌提一下`,
      entities: extractEntitiesLocal(cleanWish, 4),
      salience: 0.67,
    }
  } else if (petGoalMems.length > 0 && petSeed % 3 === 1) {
    const picked = pickBySeed(petGoalMems, petSeed >>> 2)
    const cleanGoal = picked.text.slice(0, 18)
    activityUrge = {
      id: `goal_mem_${picked.id}`,
      domain: 'activity',
      origin: 'memory',
      emoji: '✨',
      title: cleanGoal,
      reason: '她自己曾說過想做的事',
      promptHint: `你心裡還惦記著「${cleanGoal}」`,
      proactiveNarrative: `心裡還惦記著之前說過的「${cleanGoal}」，有點期待跟對方一起`,
      entities: getMemoryEntities(picked),
      salience: 0.65,
    }
  } else {
    const standbyVibes: SensoryAxisSeed[] = [
      { id: 'standby_calm', emoji: '🫶', vibe: '值班空檔步調穩穩的，想安靜窩在旁邊不吵你、有空就聊兩句', reason: '備勤待命期間安靜陪伴', entities: ['備勤', '陪伴'] },
    ]
    const vibePool = isRainy
      ? RAINY_ACTIVITY_VIBES
      : rhythm.duty === 'on_duty'
        ? standbyVibes
        : hour >= 22 || hour < 5
          ? NIGHT_ACTIVITY_VIBES
          : hour >= 5 && hour < 10
            ? MORNING_ACTIVITY_VIBES
            : hour >= 10 && hour < 17
              ? DAYTIME_ACTIVITY_VIBES
              : EVENING_ACTIVITY_VIBES
    const u = pickBySeed(vibePool, petSeed >>> 1)
    activityUrge = {
      id: `sensory_act_${u.id}`,
      domain: 'activity',
      origin: 'sensory',
      emoji: u.emoji,
      title: u.vibe,
      reason: u.reason,
      promptHint: `你現在的心情：${u.vibe.slice(0, 26)}，想到什麼具體想做的就直接說`,
      proactiveNarrative: `你現在心情是「${u.vibe}」，想自然跟對方提議一起做點什麼`,
      entities: u.entities,
      salience: 0.6,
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
