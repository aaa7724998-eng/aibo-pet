import type { MemoryCategory, MemoryKind } from '../types/pet'
import { inferMemoryCategory } from './memoryObserver'

export const OWNER_ECHO_OR_SYSTEM_RE =
  /^(?:我記得|還知道|記得你|你之前說|你說過|你平常|幫你查|幫你記|已經幫你|已記錄|提醒你|外面現在|目前氣溫|降雨率|導航|為你|系統|額度|網路|模型)|(?:我記得|還知道你|你剛剛說|你剛才|你之前提過|幫你查到|幫你搜到)/

export const PASSIVE_DEFLECTION_RE =
  /只要是你|我都好|都可以|隨便都可以|你決定就好|看你想|你開心就好|陪你是應該的|貼在你旁邊發呆|只想發呆|發呆就好|黏著你就好|你碗裡|那一口|沒關係啦?|不客氣|不用謝|幹嘛突然|晚安喔?|早安喔?|快去睡|快去吃|去休息|去整理行李|記得喝水|記得帶傘|辛苦了|加油喔?|好啊好啊|沒問題啦?$/

export const REACTIVE_ANAPHORA_RE = /^(?:那就好|還好|太好了|沒事啦?|別擔心|真的嗎|咦)[，,、\s]/

export const PET_PREFERENCE_RE =
  /我(?:最|超|好|很|有點|特別|一直){0,2}(?:喜歡|愛吃|愛喝|愛|想吃|想喝|討厭|不敢|怕)|(?:^|[，,、\s])(?:突然|現在|特別|超|好|有點|一直|最){0,2}(?:想吃|想喝|愛吃|愛喝|最愛吃|最愛喝)(?![什麼啥哪])|我(?:要|選)(?!去睡|去忙|去休息|先去|先走|陪[你妳]|幫[你妳]|提醒|開始|看看|補回來|出去)[\u4e00-\u9fff]{2,12}|越[\u4e00-\u9fff]{1,2}越好/

export const PET_DESIRE_GOAL_RE =
  /我(?:好想去|好想看|好想玩|想去|想看|想玩|想學|想試試|想跟[你妳]一起|最想|一直想|希望可以|偷偷想)|(?:^|[，,、\s])(?:突然|現在|好|超|有點|一直|特別){0,2}(?:想去|想看|想玩|想試試|想跟[你妳]一起)(?![什麼啥哪])/

export const PET_VULNERABILITY_RE =
  /我會(?:睡不著|怕黑|害怕|寂寞|孤單|吃醋|害羞|緊張|想你)|一定要抱緊我|不然我會(?:睡不著|怕黑|害怕|寂寞|孤單|想你)|其實我(?:有點|超|很|一直|最)|偷偷告訴你/

export const PET_PROMISE_RE =
  /(?:我|到時候|下次|明天|週末|晚點).{0,10}(?:一定會|保證|答應[你妳]|陪[你妳]去|陪[你妳]玩|叫[你妳]起床|等[你妳]回來|幫[你妳]留)/

export const PURE_QUESTION_RE =
  /(?:嗎|呢|什麼|怎麼|哪裡|哪個|好不好|對不對|要不要)[？?！!\s]*$/

export const WARM_USER_ENGAGE_RE =
  /好啊|好喔|沒問題|一定|答應你|我也想|走啊|記住|約好|抱緊|可愛|哈哈|笑死|真的嗎|我也喜歡/

const PET_LEADING_FILLER_RE =
  /^(?:好啊好啊|想啊想啊|要啊要啊|太好了|好啊|對啊|嗯哼|欸|誒|對了|其實|話說|喔對了|哈哈+|嘻嘻+|嘿嘿+)[\s，,、。！!]+/

export function cleanPetClause(raw: string): string {
  return raw
    .replace(/\s+/g, ' ')
    .replace(PET_LEADING_FILLER_RE, '')
    .replace(/[\s，,]*(?:哈哈+|呵呵+|啦|啊|喔|呢|耶|吧|誒|欸)[！!？?。.…~～\s]*$/g, '')
    .replace(/[。.…~～！？!?]+$/g, '')
    .trim()
    .slice(0, 34)
}

export function splitReplyClauses(replyText: string): string[] {
  return replyText
    .split(/(?:\|\|\||[。！？!?\n]+)/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 4)
}

export function inferPetCategory(text: string): MemoryCategory {
  if (/討厭|不敢|怕黑|害怕/.test(text)) return 'dislike'
  if (PET_DESIRE_GOAL_RE.test(text)) return 'goal'
  if (PET_PREFERENCE_RE.test(text)) return 'preference'
  if (PET_VULNERABILITY_RE.test(text)) return 'habit'
  if (PET_PROMISE_RE.test(text)) return 'event'
  return inferMemoryCategory(text)
}

export function inferPetKind(text: string, hasOpenLoop: boolean, liked = false): MemoryKind {
  if (hasOpenLoop || PET_PROMISE_RE.test(text)) return 'episode'
  if (PET_VULNERABILITY_RE.test(text) && !liked) return 'episode'
  if (PET_PREFERENCE_RE.test(text) || PET_DESIRE_GOAL_RE.test(text) || PET_VULNERABILITY_RE.test(text)) {
    return 'profile'
  }
  return 'episode'
}
