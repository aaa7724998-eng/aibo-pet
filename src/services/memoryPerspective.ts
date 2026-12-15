import type { MemoryNote, MemorySubject } from '../types/pet'

export function getMemorySubject(memory: Pick<MemoryNote, 'subject'>): MemorySubject {
  return memory.subject === 'pet' ? 'pet' : 'owner'
}

export function partitionMemoriesBySubject(memories: MemoryNote[]): {
  ownerMemories: MemoryNote[]
  petMemories: MemoryNote[]
} {
  const ownerMemories: MemoryNote[] = []
  const petMemories: MemoryNote[] = []
  for (const m of memories) {
    if (getMemorySubject(m) === 'pet') {
      petMemories.push(m)
    } else {
      ownerMemories.push(m)
    }
  }
  return { ownerMemories, petMemories }
}

const LEADING_REPLY_FILLER_RE =
  /^(?:沒有啊|沒啊|沒有啦|沒有|對啊|對喔|嗯啊|其實|對了|然後|那個|欸|誒|就是)[\s，,、。]+/

const ALREADY_HAS_OWNER_SUBJECT_RE = /^(?:他|她|對方|主人|我們)/
const ALREADY_HAS_PET_SUBJECT_RE = /^(?:你|妳|我們)/

const PREDICATE_START_RE =
  /^(?:(?:突然|特別|超|好|有點|一直|最)?(?:不?喜歡|愛|想)|討厭|怕|不敢|過敏|習慣|常|每天|平常|偶爾|正在|已經|準備|打算|要|會|能|有|沒有|沒|是|住|在|剛|睡|早起|熬夜|失眠|加班|上班|工作|運動|跑步|減糖|減肥|答應|承諾|幫|給|買|吃|喝|看|去|玩|寫|做)/

const EXPLICIT_MD_RE =
  /(?<!\d)(\d{1,2})\/(\d{1,2})(?!\d)(?!\s*[（(](?:今天|明天|後天|昨天)[）)])/g
const PRECEDED_BY_REL_LABEL_RE = /(?:今天|明天|後天|昨天)\s*[（(]?$/

function annotateRelativeMdDates(text: string, now: Date): string {
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const baseYear = now.getFullYear()
  return text.replace(
    EXPLICIT_MD_RE,
    (full, mStr: string, dStr: string, offset: number, src: string) => {
      if (PRECEDED_BY_REL_LABEL_RE.test(src.slice(Math.max(0, offset - 8), offset))) {
        return full
      }
      const month = Number(mStr)
      const day = Number(dStr)
      if (month < 1 || month > 12 || day < 1 || day > 31) return full

      let bestDiff: number | null = null
      let bestAbs = Infinity
      for (const year of [baseYear - 1, baseYear, baseYear + 1]) {
        const cand = new Date(year, month - 1, day)
        if (cand.getMonth() !== month - 1 || cand.getDate() !== day) continue
        const diff = Math.round((cand.getTime() - todayStart.getTime()) / 86_400_000)
        const absDiff = Math.abs(diff)
        if (absDiff < bestAbs) {
          bestAbs = absDiff
          bestDiff = diff
        }
      }

      const label =
        bestDiff === 0
          ? '今天'
          : bestDiff === 1
            ? '明天'
            : bestDiff === 2
              ? '後天'
              : bestDiff === -1
                ? '昨天'
                : null
      return label ? `${full}（${label}）` : full
    }
  )
}

/**
 * Deterministically converts a stored memory into Aibo's 2nd-person system-prompt perspective
 * (where 「你」= Aibo, 「他／對方」= owner) so Aibo NEVER flips pronouns between herself and the user.
 *
 * - subject === 'owner': owner's 「我」 -> 「他」, owner's 「你/妳」 -> 「你」(Aibo), 「我們」 stays 「我們」.
 * - subject === 'pet':   pet's   「我」 -> 「你」(Aibo), pet's 「你/妳」 -> 「他」(owner), 「我們」 stays 「我們」.
 */
export function formatMemoryForPetPerspective(
  memory: Pick<MemoryNote, 'text' | 'subject'>,
  opts?: { ownerName?: string; now?: Date }
): string {
  const subject = getMemorySubject(memory)
  const ownerName = opts?.ownerName?.trim() || ''
  let s = memory.text.trim().replace(LEADING_REPLY_FILLER_RE, '').trim()
  if (!s) return memory.text.trim()

  // Protect multi-char words containing 我/你 so single-char swaps never corrupt them
  s = s
    .replace(/我們/g, '\uE001')
    .replace(/你們/g, '\uE002')
    .replace(/他們/g, '\uE003')
    .replace(/她們/g, '\uE004')
    .replace(/自我/g, '\uE005')
    .replace(/忘我/g, '\uE006')
    .replace(/無我/g, '\uE007')

  if (subject === 'owner') {
    s = s
      .replace(/我自己/g, '\uE010')
      .replace(/我的/g, '\uE011')
      .replace(/我/g, '\uE012')
      .replace(/[你妳]自己/g, '\uE013')
      .replace(/[你妳]的/g, '\uE014')
      .replace(/[你妳]/g, '\uE015')
      .replace(/\uE010/g, '他自己')
      .replace(/\uE011/g, '他的')
      .replace(/\uE012/g, '他')
      .replace(/\uE013/g, '你自己')
      .replace(/\uE014/g, '你的')
      .replace(/\uE015/g, '你')
  } else {
    s = s
      .replace(/我自己/g, '\uE020')
      .replace(/我的/g, '\uE021')
      .replace(/我/g, '\uE022')
      .replace(/[你妳]自己/g, '\uE023')
      .replace(/[你妳]的/g, '\uE024')
      .replace(/[你妳]/g, '\uE025')
      .replace(/\uE020/g, '你自己')
      .replace(/\uE021/g, '你的')
      .replace(/\uE022/g, '你')
      .replace(/\uE023/g, '他自己')
      .replace(/\uE024/g, '他的')
      .replace(/\uE025/g, '他')
  }

  // Restore protected compounds
  s = s
    .replace(/\uE001/g, '我們')
    .replace(/\uE002/g, '你們')
    .replace(/\uE003/g, '他們')
    .replace(/\uE004/g, '她們')
    .replace(/\uE005/g, '自我')
    .replace(/\uE006/g, '忘我')
    .replace(/\uE007/g, '無我')

  if (subject === 'owner') {
    const startsWithOwner =
      ALREADY_HAS_OWNER_SUBJECT_RE.test(s) || (ownerName.length > 0 && s.startsWith(ownerName))
    if (!startsWithOwner) {
      s = PREDICATE_START_RE.test(s) ? `他${s}` : `他說：${s}`
    }
  } else {
    if (!ALREADY_HAS_PET_SUBJECT_RE.test(s)) {
      s = PREDICATE_START_RE.test(s) ? `你${s}` : `你說過：${s}`
    }
  }

  return opts?.now ? annotateRelativeMdDates(s, opts.now) : s
}
