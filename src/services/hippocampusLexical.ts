const FILLER_BIGRAMS = new Set([
  '什麼',
  '怎麼',
  '這個',
  '那個',
  '一下',
  '可以',
  '現在',
  '真的',
  '沒有',
  '不是',
  '就是',
  '覺得',
  '感覺',
  '今天',
  '昨天',
  '明天',
  '剛剛',
  '已經',
  '東西',
  '事情',
  '地方',
  '時間',
  '我們',
  '你們',
  '他們',
  '自己',
  '對方',
  '時候',
  '時光',
  '這樣',
  '那樣',
  '這邊',
  '那邊',
  '這裡',
  '那裡',
  '好像',
  '應該',
  '可能',
  '其實',
  '然後',
  '因為',
  '所以',
  '但是',
  '可是',
  '不過',
  '而且',
  '還是',
  '如果',
  '的話',
  '一個',
  '一點',
  '一些',
  '一起',
  '一直',
  '知道',
  '不會',
  '不能',
  '不要',
  '喜歡',
  '最愛',
  '很愛',
  '討厭',
  '平常',
  '習慣',
  '常常',
  '經常',
  '最近',
  '每天',
  '偶爾',
  '比較',
  '有點',
  '非常',
  '特別',
  '想要',
  '希望',
  '準備',
  '打算',
  '很多',
  '不錯',
  '很好',
  '還好',
  '記得',
  '忘記',
  '回憶',
  '聊天',
  '說話',
  '告訴',
  '以為',
  '原來',
  '果然',
  '終於',
  '剛好',
  '順便',
  '一次',
  '一天',
  '這次',
  '之前',
  '以前',
  '不然',
  '當然',
  '快點',
  '一定',
  '只有',
  '只要',
  '剛才',
  '上次',
  '下次',
  '每次',
  '起去',
  '早安',
  '午安',
  '晚安',
  '哈囉',
  '謝謝',
  '掰掰',
  '拜拜',
  '沒事',
  '沒關係',
])

const BOUNDARY_NOISE_CHAR_RE =
  /^[我你妳他她它的了嗎呢吧啊呀喔哦啦耶嘛咧也都很就又還]|[我你妳他她它的了嗎呢吧啊呀喔哦啦耶嘛咧也都很就又還]$/

export const FOOD_MEMORY_RE =
  /吃|喝|甜點|巧克力|蛋糕|餅乾|麵包|咖啡|拿鐵|茶|奶茶|飲料|酒|拉麵|火鍋|飯|麵|肉|海鮮|蝦|魚|牛|豬|雞|菜|香菜|辣|甜|酸|苦|鹹|冰|早餐|午餐|晚餐|宵夜|零食|水果|草莓|芒果|壽司|咖哩|泡麵/

export interface MemoryRecallIntent {
  scope: 'all' | 'owner' | 'pet'
  foodFocus: boolean
  preferenceFocus: boolean
  habitFocus: boolean
  identityFocus: boolean
  broad: boolean
}

const REMINDER_ACTION_RE =
  /記得(?:去|要|多|別|不要|幫我(?:買|訂|設|查|找|記|寫|傳|叫|提醒)|喝水|吃藥|吃飯|睡覺|休息|帶|穿|鎖|關)/

const DIRECT_RECALL_ASK_RE =
  /(?:(?:你|妳)(?:現在|還|到底)?(?:記(?:不記)?得|忘記|忘了|回憶|印象|知道|了解|認識)|^(?:還?記不記得|還記得嗎|記得嗎|忘記了嗎|幫我回憶|說說(?:你|妳)記得)).*(?:什麼|啥|哪些|多少|嗎|[？?]|回憶|事|說過|聊過|名字|生日|喜歡|討厭|愛|不吃|習慣|作息|工作|住在)/

const SELF_PROFILE_QUERY_RE =
  /(?:我|我的)(?:平常|平時|通常|最|比較|都|到底)?(?:喜歡吃什麼|愛吃什麼|不吃什麼|不敢吃什麼|討厭吃什麼|討厭什麼|喜歡做什麼|有什麼習慣|什麼作息|都幾點睡|幾點睡|叫什麼名字|做什麼工作|是什麼職業|住在哪|幾號生日|什麼星座)/

const PET_SELF_QUERY_RE =
  /(?:^|[\s，,])(?:那)?(?:你|妳)(?:平常|平時|通常|最|比較)?(?:(?:有沒有|有什麼)(?:特別|最|比較)?(?:喜歡|愛|想做|討厭|怕|在意|興趣|嗜好|習慣|願望)|(?:喜歡|最愛|愛吃|愛喝|想吃|想喝|討厭|不敢吃|怕)(?:什麼|啥|吃什麼|喝什麼|做什麼|哪種|哪一個|.{1,8}還是.{1,8}))/

export function extractTokens(text: string): Set<string> {
  const clean = text.toLowerCase().trim()
  const tokens = new Set<string>()
  if (!clean) return tokens

  for (const m of clean.matchAll(/[a-z0-9]{2,}/g)) {
    tokens.add(m[0])
  }
  for (const seg of clean.matchAll(/[\u4e00-\u9fff]+/g)) {
    const run = seg[0]
    if (run.length === 1) {
      if (!BOUNDARY_NOISE_CHAR_RE.test(run)) tokens.add(run)
    } else {
      for (let i = 0; i < run.length - 1; i++) {
        const bg = run.slice(i, i + 2)
        if (!FILLER_BIGRAMS.has(bg) && !BOUNDARY_NOISE_CHAR_RE.test(bg)) {
          tokens.add(bg)
        }
      }
    }
  }
  return tokens
}

export function computeLexicalScore(query: string, memoryText: string): number {
  const q = extractTokens(query)
  const m = extractTokens(memoryText)
  if (q.size === 0 || m.size === 0) return 0
  let overlap = 0
  let substantiveOverlap = 0
  for (const tok of q) {
    if (m.has(tok)) {
      overlap++
      if (tok.length >= 2) substantiveOverlap++
    }
  }
  if (overlap === 0) return 0
  const minSize = Math.min(q.size, m.size)
  const ratioScore =
    (overlap / Math.max(1, minSize)) * 0.72 + ((2 * overlap) / (q.size + m.size)) * 0.28
  // A single shared non-filler 2-char Chinese word or English token (e.g. "早起", "拉麵")
  // is a genuine topical match even in longer natural sentences with many overlapping bigrams.
  const hitFloor = substantiveOverlap >= 2 ? 0.72 : substantiveOverlap === 1 ? 0.56 : 0
  return Math.min(1, Math.max(ratioScore, hitFloor))
}

/**
 * Small zero-cost contextual boost when a memory naturally aligns with the current time of day
 * or day of week (e.g., morning/bedtime routines, weekday work, weekend leisure).
 */
export function computeTimeAffinityBonus(memoryText: string, now: Date): number {
  const hour = now.getHours()
  const day = now.getDay() // 0 = Sun, 6 = Sat
  const isWeekend = day === 0 || day === 6

  if ((hour >= 5 && hour < 10) || hour >= 21 || hour < 2) {
    if (/早起|早上|起床|作息|睡覺|熬夜|晚睡|咖啡|早餐/.test(memoryText)) return 0.1
  }
  if (!isWeekend && hour >= 17 && hour <= 22) {
    if (/上班|加班|下班|工作|晚餐|通勤/.test(memoryText)) return 0.1
  }
  if (isWeekend) {
    if (/放假|假日|連假|耍廢|休假|週末|出門/.test(memoryText)) return 0.1
  }
  return 0
}

const VISUAL_OR_OBJECT_DEICTIC_RE =
  /(?:這|那)(?:個|張|隻|台|碗|杯|瓶|件|東西|照片|圖)?(?:是|叫|長)?(?:什麼|啥|誰|哪裡|哪個|怎樣)|(?:這是什麼|這個是什麼|那是什麼|這張是什麼)/
const EXPLICIT_MEMORY_OR_SELF_CUE_RE =
  /我|我的|記(?:不記)?得|忘記|忘了|回憶|之前|以前|說過|聊過|名字/

export function detectMemoryRecallIntent(queryText: string): MemoryRecallIntent | null {
  const clean = queryText.trim()
  if (clean.length < 3) return null
  if (REMINDER_ACTION_RE.test(clean)) return null
  if (VISUAL_OR_OBJECT_DEICTIC_RE.test(clean) && !EXPLICIT_MEMORY_OR_SELF_CUE_RE.test(clean)) {
    return null
  }

  const isDirectRecall = DIRECT_RECALL_ASK_RE.test(clean)
  const isSelfQuery = SELF_PROFILE_QUERY_RE.test(clean)
  const isPetSelfQuery = PET_SELF_QUERY_RE.test(clean)
  if (!isDirectRecall && !isSelfQuery && !isPetSelfQuery) return null

  const mentionsOwner = /我|我的|我平常|我平時|我喜歡|我討厭|我愛|我不吃|我說過/.test(clean)
  const mentionsPet = /你自己|妳自己|你的事|妳的事|你平常|妳平常|你之前說|妳之前說|你喜歡|妳喜歡/.test(
    clean
  )

  let scope: 'all' | 'owner' | 'pet' = 'all'
  if (isPetSelfQuery && !isDirectRecall) scope = 'pet'
  else if (mentionsOwner && !mentionsPet) scope = 'owner'
  else if ((mentionsPet || isPetSelfQuery) && !mentionsOwner) scope = 'pet'
  else if (isSelfQuery) scope = 'owner'

  const foodFocus = /吃|喝|食物|口味|飲料|甜點|餐廳|菜/.test(clean)
  const preferenceFocus = /喜歡|愛吃|愛喝|最愛|討厭|不喜歡|不吃|不敢吃|吃不了|喝不了|忌口|過敏|偏好/.test(clean)
  const habitFocus = /習慣|作息|幾點睡|睡覺|早起|熬夜|平常|平時|興趣|學什麼/.test(clean)
  const identityFocus = /名字|叫什麼|生日|幾歲|星座|住在|哪裡|工作|職業|做什麼/.test(clean)
  const broad =
    !foodFocus && !preferenceFocus && !habitFocus && !identityFocus

  return {
    scope,
    foodFocus,
    preferenceFocus,
    habitFocus,
    identityFocus,
    broad,
  }
}
