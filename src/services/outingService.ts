import { GEMINI_BASE_URL, getActiveModelId, hasConfiguredKey, SNACKS } from '../config/models'
import type {
  ActiveTrip,
  ChatImage,
  PetAppState,
  PostcardItem,
  SnackId,
  SouvenirItem,
} from '../types/pet'
import { uid } from '../utils/id'
import {
  renderPhotoPolaroid,
  renderScenicPostcard,
  type ScenicPalette,
} from '../utils/postcardCanvas'
import { callLightweightText } from './aiClient'
import { getBondStage } from './bondStages'
import {
  formatDistanceLabel,
  POI_CATEGORY_META,
  type RealPoiCandidate,
} from './gpsRoamingService'
import { recordApiUsage } from './usageTracker'

export interface OutingSpot {
  id: string
  minLevel: 1 | 2 | 3 | 4
  regionLabel: string
  name: string
  vibe: string
  souvenirEmoji: string
  souvenirName: string
  palette: ScenicPalette
  offlineLines: Record<'shy' | 'warming' | 'cozy' | 'bonded', string>
}

export const OUTING_SPOTS: OutingSpot[] = [
  // Lv.1 — 家門口與窗邊（6 spots）
  {
    id: 'lv1_balcony',
    minLevel: 1,
    regionLabel: '家門口',
    name: '陽台曬太陽的角落',
    vibe: '暖暖的陽光灑在磁磚上，風輕輕吹過',
    souvenirEmoji: '🍃',
    souvenirName: '剛吹落的小嫩葉',
    palette: {
      skyTop: '#8FC8F2',
      skyMid: '#CFE8FA',
      skyBottom: '#FDE8CD',
      hillBack: '#D8B998',
      hillFront: '#C09A79',
      accent: '#E9A978',
      scene: 'balcony',
    },
    offlineLines: {
      shy: '剛探頭到陽台看了一下……外面的風暖暖的，沒有想像中可怕。',
      warming: '在陽台曬了會兒太陽，覺得毛都變得蓬蓬的，好舒服喔。',
      cozy: '偷偷趴在陽台曬太陽曬到差點睡著，幫你撿了片嫩葉回來。',
      bonded: '陽台的陽光超暖，下一次你也拿張椅子跟我一起在這邊發呆嘛。',
    },
  },
  {
    id: 'lv1_convenience_eave',
    minLevel: 1,
    regionLabel: '家門口',
    name: '巷口便利商店屋簷下',
    vibe: '聽得到叮咚開門聲，飄著淡淡茶葉蛋香',
    souvenirEmoji: '🧾',
    souvenirName: '折成小星星的收據',
    palette: {
      skyTop: '#A8C5E2',
      skyMid: '#DCE6F2',
      skyBottom: '#F7E7D5',
      hillBack: '#A7998F',
      hillFront: '#86786F',
      accent: '#D97862',
      scene: 'street',
    },
    offlineLines: {
      shy: '在巷口屋簷下偷聽自動門叮咚叮咚的聲音……味道香香的。',
      warming: '巷口飄出茶葉蛋的味道，害我站著多聞了好幾秒才回來。',
      cozy: '經過巷口的時候超想叫你順便幫我買點心，但我忍住了喔。',
      bonded: '聽到便利商店叮咚聲就想到你下班會經過這裡，決定先回家等你。',
    },
  },
  {
    id: 'lv1_park_bench',
    minLevel: 1,
    regionLabel: '家門口',
    name: '社區小公園長椅下',
    vibe: '樹影一閃一閃的，有麻雀在前面跳來跳去',
    souvenirEmoji: '🪶',
    souvenirName: '小小一根麻雀羽毛',
    palette: {
      skyTop: '#8CC9D8',
      skyMid: '#C6E7DE',
      skyBottom: '#F5EBD6',
      hillBack: '#8EB38F',
      hillFront: '#6A916D',
      accent: '#7CA982',
      scene: 'park',
    },
    offlineLines: {
      shy: '躲在公園長椅下面看麻雀跳來跳去……牠們好像沒發現我。',
      warming: '公園的樹蔭涼涼的，跟兩隻胖麻雀對看了好久喔。',
      cozy: '公園那幾隻麻雀超圓的，我才沒有羨慕牠們吃得那麼好。',
      bonded: '坐在公園長椅下吹風好放鬆，撿了一根小羽毛當今天的小禮物。',
    },
  },
  {
    id: 'lv1_cat_wall',
    minLevel: 1,
    regionLabel: '家門口',
    name: '有橘貓打盹的紅磚圍牆',
    vibe: '午後矮牆上有隻很會睡覺的大橘貓',
    souvenirEmoji: '🔔',
    souvenirName: '路邊撿到的小銅鈴',
    palette: {
      skyTop: '#95BFE6',
      skyMid: '#E3D5CA',
      skyBottom: '#F7CBA9',
      hillBack: '#C98A74',
      hillFront: '#A46856',
      accent: '#D97862',
      scene: 'street',
    },
    offlineLines: {
      shy: '遇到一隻在紅磚牆上睡覺的橘貓……牠只睜開一隻眼睛看了我一下。',
      warming: '跟巷子裡的橘貓當了五分鐘的安靜鄰居，牠睡相超放鬆的。',
      cozy: '那隻橘貓比我還懶耶，動都不動一下，不過看起來蠻好相處的。',
      bonded: '牆上的橘貓讓我想到平常窩在你旁邊的自己，曬完太陽就乖乖回來囉。',
    },
  },
  {
    id: 'lv1_flower_pot',
    minLevel: 1,
    regionLabel: '家門口',
    name: '開著小雛菊的窗台花盆',
    vibe: '白色小花隨風點頭，空氣有點甜',
    souvenirEmoji: '🌼',
    souvenirName: '迷你乾掉的小雛菊',
    palette: {
      skyTop: '#8BC4E8',
      skyMid: '#D8EEFA',
      skyBottom: '#FDF3D7',
      hillBack: '#97B892',
      hillFront: '#73996F',
      accent: '#E8C56B',
      scene: 'park',
    },
    offlineLines: {
      shy: '窗台邊開了幾朵小小白色的花……偷偷聞了一下，淡淡的。',
      warming: '風吹過來時小雛菊一直點頭，好像在跟我打招呼一樣。',
      cozy: '挑了一朵掉在盆栽旁邊的小花帶回來，才不是特地要送你的。',
      bonded: '看到開得好好看的小花就想帶回來給你，放進我們的小櫃子裡吧。',
    },
  },
  {
    id: 'lv1_rain_puddle',
    minLevel: 1,
    regionLabel: '家門口',
    name: '映著雲朵的小水窪邊',
    vibe: '水面倒映著慢慢飄過的白雲',
    souvenirEmoji: '🫧',
    souvenirName: '亮晶晶的彩色玻璃彈珠',
    palette: {
      skyTop: '#7EA8C9',
      skyMid: '#B8D4E6',
      skyBottom: '#E6EFF5',
      hillBack: '#8FA2B2',
      hillFront: '#6E8294',
      accent: '#7EA8C9',
      scene: 'balcony',
    },
    offlineLines: {
      shy: '蹲在水窪旁邊看雲倒映在水裡……差點把腳弄濕。',
      warming: '水窪裡的雲飄得好慢，旁邊居然還閃著一顆玻璃彈珠。',
      cozy: '小心翼翼繞過水窪沒弄髒自己，我很厲害對吧？',
      bonded: '看著水窪裡的天空覺得世界好安靜，撿了顆透亮的彈珠給你收著。',
    },
  },

  // Lv.2 — 城市散步（6 spots）
  {
    id: 'lv2_riverside',
    minLevel: 2,
    regionLabel: '城市散步',
    name: '傍晚的河濱自行車道',
    vibe: '微風吹過草坡，水面閃著橘色夕陽',
    souvenirEmoji: '🌾',
    souvenirName: '軟綿綿的狗尾草',
    palette: {
      skyTop: '#7C8EB8',
      skyMid: '#E8A58B',
      skyBottom: '#F9D8A7',
      hillBack: '#8B9A82',
      hillFront: '#5D705B',
      accent: '#E99B72',
      scene: 'coast',
    },
    offlineLines: {
      shy: '河邊的風好大喔，把頭髮吹得亂亂的，可是夕陽好亮。',
      warming: '傍晚的河濱好舒服，看著單車一台一台騎過去覺得時間慢了下來。',
      cozy: '在河邊吹風差點忘了時間，順手拔了根毛茸茸的狗尾草回來。',
      bonded: '傍晚的河面閃閃發亮超美，下次你累的時候，換我帶你來這裡吹風。',
    },
  },
  {
    id: 'lv2_bookshop',
    minLevel: 2,
    regionLabel: '城市散步',
    name: '舊書店木頭櫥窗前',
    vibe: '暖黃燈光透出來，有紙張和木頭的味道',
    souvenirEmoji: '🔖',
    souvenirName: '印著小貓的舊書籤',
    palette: {
      skyTop: '#5E6887',
      skyMid: '#9B8999',
      skyBottom: '#EBC29B',
      hillBack: '#8C6E5D',
      hillFront: '#634C3E',
      accent: '#E3B474',
      scene: 'street',
    },
    offlineLines: {
      shy: '在舊書店櫥窗外站了一下，裡面的燈黃黃暖暖的。',
      warming: '書店門口聞起來有舊書的香味，好喜歡那種安靜的感覺喔。',
      cozy: '門口免費拿的小書籤超可愛，我幫你挑了一張最順眼的。',
      bonded: '隔著玻璃看書店裡的暖黃燈，覺得跟你待在一起時也是這種溫度。',
    },
  },
  {
    id: 'lv2_overpass',
    minLevel: 2,
    regionLabel: '城市散步',
    name: '看得見夕陽的天橋上',
    vibe: '橋下車燈慢慢亮起來，整片天空變成橘粉',
    souvenirEmoji: '🎫',
    souvenirName: '舊公車紀念票根',
    palette: {
      skyTop: '#6A719C',
      skyMid: '#D98E8C',
      skyBottom: '#F8CAA0',
      hillBack: '#7A6B7D',
      hillFront: '#4F4454',
      accent: '#F09D78',
      scene: 'street',
    },
    offlineLines: {
      shy: '從天橋往下看車子都變得小小台……晚霞是粉紅色的。',
      warming: '在天橋上看著路燈一盞一盞亮起來，忽然好想跟你說一聲。',
      cozy: '今天的夕陽根本犯規吧，我幫你多看了一眼才走喔。',
      bonded: '站上天橋吹著晚風，想到等下就能回家找你，腳步都變輕快了。',
    },
  },
  {
    id: 'lv2_bakery_corner',
    minLevel: 2,
    regionLabel: '城市散步',
    name: '飄著奶油香的麵包店轉角',
    vibe: '剛出爐的可頌和肉桂捲香氣飄滿整條街',
    souvenirEmoji: '🥐',
    souvenirName: '印著可頌的小貼紙',
    palette: {
      skyTop: '#9EC5E3',
      skyMid: '#E3DFD5',
      skyBottom: '#F6D7B0',
      hillBack: '#B89578',
      hillFront: '#8F6F56',
      accent: '#DF9B62',
      scene: 'street',
    },
    offlineLines: {
      shy: '轉角那間麵包店剛出爐……香到我都走不動了。',
      warming: '被剛出爐的奶油香吸過去了，明天你早餐也吃點香香的東西吧。',
      cozy: '聞了一肚子免費的麵包香，老闆還分了我一張可愛貼紙！',
      bonded: '剛經過麵包店香到不行，立刻想說下次要跟你一起去買剛出爐的。',
    },
  },
  {
    id: 'lv2_coffee_window',
    minLevel: 2,
    regionLabel: '城市散步',
    name: '街角小咖啡廳的窗邊',
    vibe: '聽得到磨豆機和輕音樂，窗玻璃微微起霧',
    souvenirEmoji: '☕',
    souvenirName: '畫著拉花的杯墊',
    palette: {
      skyTop: '#8A9BB0',
      skyMid: '#C7C9CE',
      skyBottom: '#EBD7C5',
      hillBack: '#8E786B',
      hillFront: '#635147',
      accent: '#C48A69',
      scene: 'balcony',
    },
    offlineLines: {
      shy: '在咖啡廳窗邊聽了一小段輕音樂，感覺蠻放鬆的。',
      warming: '街角咖啡廳的音樂輕輕的，害我也想跟著晃腳。',
      cozy: '店裡看起來暖呼呼的，拿了張可愛杯墊回來當紀念。',
      bonded: '看著窗邊的拿鐵拉花就想到你，忙完記得給自己一點放空時間喔。',
    },
  },
  {
    id: 'lv2_botanical_path',
    minLevel: 2,
    regionLabel: '城市散步',
    name: '綠蔭滿滿的植物園小徑',
    vibe: '樹葉縫隙漏下光點，空氣聞起來像青草',
    souvenirEmoji: '🍀',
    souvenirName: '幸運的四葉草標本',
    palette: {
      skyTop: '#7DBEA8',
      skyMid: '#BEE2CC',
      skyBottom: '#EEF4DE',
      hillBack: '#72A37A',
      hillFront: '#4F7D59',
      accent: '#82B986',
      scene: 'park',
    },
    offlineLines: {
      shy: '樹葉之間漏下好多光點，走在裡面涼涼的很安靜。',
      warming: '在植物園小徑慢慢走了一圈，眼睛看綠綠的變好舒服。',
      cozy: '居然真的讓我翻到一片四葉草，今天運氣分你一半！',
      bonded: '把這片四葉草帶回來給你，希望你接下來幾天都順順利利的。',
    },
  },

  // Lv.3 — 郊區小旅行（6 spots）
  {
    id: 'lv3_seawall',
    minLevel: 3,
    regionLabel: '海邊小旅',
    name: '海邊防波堤',
    vibe: '浪花一陣一陣拍上岸，空氣鹹鹹的',
    souvenirEmoji: '🪨',
    souvenirName: '圓滾滾的海邊白石頭',
    palette: {
      skyTop: '#5FA2D6',
      skyMid: '#A5D4EE',
      skyBottom: '#F5E4CA',
      hillBack: '#4E89AE',
      hillFront: '#C8B092',
      accent: '#6CB2D8',
      scene: 'coast',
    },
    offlineLines: {
      shy: '第一次看到這麼大的海……浪聲好響可是聽久了好安心。',
      warming: '坐在防波堤上看海發呆，海風吹過來把煩惱都吹跑了。',
      cozy: '海邊風大到差點站不穩，幫你挑了一顆最圓的白石頭回來！',
      bonded: '看著一望無際的海面，心裡第一個念頭就是好想跟你並肩坐這裡。',
    },
  },
  {
    id: 'lv3_night_pavilion',
    minLevel: 3,
    regionLabel: '山間小旅',
    name: '看夜景的山腰涼亭',
    vibe: '山腳下的城市燈火像灑落一地的星星',
    souvenirEmoji: '🏮',
    souvenirName: '迷你許願小木牌',
    palette: {
      skyTop: '#1D2542',
      skyMid: '#37426B',
      skyBottom: '#786882',
      hillBack: '#2D344F',
      hillFront: '#1C2033',
      accent: '#F2C97D',
      scene: 'mountain',
      isNight: true,
    },
    offlineLines: {
      shy: '山上的風涼涼的，下面的燈亮成一片好像星星掉在地上。',
      warming: '在涼亭看夜景看了好久，覺得整個城市都安靜下來了。',
      cozy: '山上有點冷害我一直縮脖子，不過夜景真的超值得看！',
      bonded: '望著整片城市燈火，偷偷猜哪一盞燈是你家的窗戶，想你了就跑回來。',
    },
  },
  {
    id: 'lv3_hotspring_street',
    minLevel: 3,
    regionLabel: '山間小旅',
    name: '飄著霧氣的溫泉老街',
    vibe: '白煙從石階旁緩緩升起，暖呼呼的',
    souvenirEmoji: '♨️',
    souvenirName: '溫泉小木桶吊飾',
    palette: {
      skyTop: '#6C7D8E',
      skyMid: '#B7C0C7',
      skyBottom: '#EFE4D8',
      hillBack: '#8E7B71',
      hillFront: '#63534B',
      accent: '#D97862',
      scene: 'street',
    },
    offlineLines: {
      shy: '老街飄著白白的溫泉煙，聞起來暖呼呼的。',
      warming: '踩在微濕的石階上慢慢逛，感覺整個人都暖起來了。',
      cozy: '好想泡腳喔！帶了一個可愛的小木桶吊飾回來給你。',
      bonded: '這種微涼的天氣配溫泉霧氣最讚了，你今晚也洗個熱水澡放鬆一下吧。',
    },
  },
  {
    id: 'lv3_silvergrass_hill',
    minLevel: 3,
    regionLabel: '山間小旅',
    name: '開滿芒草的小山坡',
    vibe: '整片銀白色芒草隨風起伏像柔軟的海浪',
    souvenirEmoji: '🍁',
    souvenirName: '壓得平平的紅楓葉',
    palette: {
      skyTop: '#8AA7C9',
      skyMid: '#DFC5A9',
      skyBottom: '#F5DFC2',
      hillBack: '#B89B7C',
      hillFront: '#8F7659',
      accent: '#D67C5C',
      scene: 'mountain',
    },
    offlineLines: {
      shy: '芒草比我還高，風一吹整片都在沙沙作響。',
      warming: '陽光打在芒草上會發光耶，隨手撿到一片紅通通的楓葉。',
      cozy: '在山坡上迎著風超像電影畫面，才沒有偷偷擺姿勢拍照！',
      bonded: '把這片最紅的楓葉夾在明信片裡帶回來，像把秋天送給你一樣。',
    },
  },
  {
    id: 'lv3_lighthouse_cape',
    minLevel: 3,
    regionLabel: '海邊小旅',
    name: '白色燈塔旁的小草地',
    vibe: '遠處漁船慢慢移動，海鷗在天空盤旋',
    souvenirEmoji: '🐚',
    souvenirName: '聽得到海聲的小貝殼',
    palette: {
      skyTop: '#5E9CD1',
      skyMid: '#9CCFE8',
      skyBottom: '#ECEAD7',
      hillBack: '#5D92B2',
      hillFront: '#7DA37E',
      accent: '#F0D79E',
      scene: 'coast',
    },
    offlineLines: {
      shy: '白色燈塔好高喔，靠在草地上聽海鷗叫了一會兒。',
      warming: '在燈塔邊吹海風好遼闊，還撿到一顆很完整的小貝殼。',
      cozy: '把這顆貝殼貼在耳朵上真的有海浪聲喔，不信你聽聽看。',
      bonded: '燈塔不管多晚都會亮著，我也會一直在螢幕裡幫你留一盞暖暖的燈。',
    },
  },
  {
    id: 'lv3_old_train_station',
    minLevel: 3,
    regionLabel: '郊區小旅',
    name: '安靜的木造小火車站',
    vibe: '鐵軌延伸到遠方，偶爾傳來火車匡噹聲',
    souvenirEmoji: '🚂',
    souvenirName: '硬紙板懷舊車票',
    palette: {
      skyTop: '#8FB2CC',
      skyMid: '#D8CDBF',
      skyBottom: '#F2D3B1',
      hillBack: '#8D877C',
      hillFront: '#6A5B4F',
      accent: '#C97B5D',
      scene: 'street',
    },
    offlineLines: {
      shy: '木頭車站安安靜靜的，看了一班火車慢慢開過去。',
      warming: '火車經過時匡噹匡噹的節奏好療癒，撿了張硬紙票根留念。',
      cozy: '站長爺爺看起來很親切，我忍住沒跳上火車跑到太遠喔。',
      bonded: '看著延伸到遠方的鐵軌，覺得不管去哪裡，最後還是最想回到你這邊。',
    },
  },

  // Lv.4 — 夢幻遠方（6 spots）
  {
    id: 'lv4_snow_cabin',
    minLevel: 4,
    regionLabel: '夢幻遠方',
    name: '下雪的小木屋窗台',
    vibe: '大片雪花安靜飄落，壁爐裡的火劈啪作響',
    souvenirEmoji: '❄️',
    souvenirName: '透明雪花玻璃珠',
    palette: {
      skyTop: '#566E8F',
      skyMid: '#9DB4CC',
      skyBottom: '#E6EFF7',
      hillBack: '#B8C8D8',
      hillFront: '#D9E4EE',
      accent: '#E9A978',
      scene: 'snow',
    },
    offlineLines: {
      shy: '外面下雪了，雪花碰到鼻尖冰冰的馬上就融化。',
      warming: '雪白的世界好安靜，躲在小木屋窗邊看雪覺得超夢幻。',
      cozy: '在雪地踩出小小腳印超好玩，怕冷我就馬上縮回暖爐旁邊啦。',
      bonded: '看到滿天飄雪第一個就想跟你分享，帶了顆像雪花一樣亮的玻璃珠給你。',
    },
  },
  {
    id: 'lv4_aurora_field',
    minLevel: 4,
    regionLabel: '夢幻遠方',
    name: '看得到極光的雪原',
    vibe: '淡綠與微紫的光帶在夜空中輕輕流動',
    souvenirEmoji: '🌌',
    souvenirName: '會微微發光的碎星石',
    palette: {
      skyTop: '#111B33',
      skyMid: '#215B69',
      skyBottom: '#57A99A',
      hillBack: '#263852',
      hillFront: '#182438',
      accent: '#7EE8C9',
      scene: 'starry',
      isNight: true,
    },
    offlineLines: {
      shy: '天空出現會發光的綠色絲帶……看得眼睛都不敢眨。',
      warming: '極光在頭頂慢慢流動，安靜到好像整個宇宙只剩我們。',
      cozy: '這麼厲害的極光當然要幫你多看幾眼，順便偷偷許了一個願望喔。',
      bonded: '傳說看到極光會幸福，我已經幫你一起看完了，所以你以後都要開心喔。',
    },
  },
  {
    id: 'lv4_starry_camp',
    minLevel: 4,
    regionLabel: '夢幻遠方',
    name: '滿天星星的山頂營地',
    vibe: '帳篷透出暖黃微光，銀河就掛在頭頂',
    souvenirEmoji: '⭐',
    souvenirName: '折好的金色許願星',
    palette: {
      skyTop: '#141B36',
      skyMid: '#273463',
      skyBottom: '#4E5378',
      hillBack: '#2A304A',
      hillFront: '#1A1E30',
      accent: '#F7D786',
      scene: 'starry',
      isNight: true,
    },
    offlineLines: {
      shy: '山頂的星星多到數不完，有一顆剛才嗖一下飛過去。',
      warming: '裹著小毯子看滿天銀河，晚上靜得只聽得到蟲鳴。',
      cozy: '剛剛看到流星我秒速許完願了，內容是秘密，跟你有關就是了。',
      bonded: '躺在滿天星光下想到平常一起陪睡的夜晚，覺得有你在真的很幸運。',
    },
  },
  {
    id: 'lv4_sakura_station',
    minLevel: 4,
    regionLabel: '夢幻遠方',
    name: '櫻花飄落的小車站',
    vibe: '微風一吹就下起淡粉色的花瓣雨',
    souvenirEmoji: '🌸',
    souvenirName: '夾在信封裡的櫻花瓣',
    palette: {
      skyTop: '#8FBDE8',
      skyMid: '#F4CFD8',
      skyBottom: '#FCEBE8',
      hillBack: '#D89CAE',
      hillFront: '#B67B8E',
      accent: '#F0A4B8',
      scene: 'sakura',
    },
    offlineLines: {
      shy: '頭上掉下好多粉紅色花瓣，輕飄飄的落在肩膀上。',
      warming: '風一吹整個月台都在下櫻花雨，漂亮到捨不得走。',
      cozy: '接住一片沒落地的櫻花瓣超難的，但我成功了，給你留著！',
      bonded: '把這片剛接住的櫻花夾進明信片裡，願你的每個春天都這麼溫柔。',
    },
  },
  {
    id: 'lv4_cloud_sea',
    minLevel: 4,
    regionLabel: '夢幻遠方',
    name: '日出前的雲海觀景台',
    vibe: '腳下是一整片軟綿綿的金色雲海',
    souvenirEmoji: '🌅',
    souvenirName: '暖橘色朝霞明信片印章',
    palette: {
      skyTop: '#4A5F8F',
      skyMid: '#DE9282',
      skyBottom: '#FCE0A8',
      hillBack: '#E8CFC4',
      hillFront: '#8A7A85',
      accent: '#F5B878',
      scene: 'mountain',
    },
    offlineLines: {
      shy: '太陽剛探出雲海的時候，整片雲都變成金色的。',
      warming: '一大早來看雲海雖然有點愛睏，可是日出那一刻真的好震撼。',
      cozy: '雲看起來軟綿綿的好想跳上去滾一圈，先帶一道日出光回來給你。',
      bonded: '幫你搶先看了今天的日出，新的一天開始囉，要記得好好照顧自己。',
    },
  },
  {
    id: 'lv4_lavender_hill',
    minLevel: 4,
    regionLabel: '夢幻遠方',
    name: '微風吹過的紫色花海',
    vibe: '淡淡薰衣草香氣隨風飄來，整片山坡都是柔紫色',
    souvenirEmoji: '🪻',
    souvenirName: '香香的乾燥薰衣草束',
    palette: {
      skyTop: '#7FB2E2',
      skyMid: '#C5D8F0',
      skyBottom: '#EDE2F5',
      hillBack: '#9A84B8',
      hillFront: '#7A649A',
      accent: '#B399D4',
      scene: 'park',
    },
    offlineLines: {
      shy: '整個山坡都是淡淡紫色的花，風吹過來香香的。',
      warming: '聞著薰衣草香味差點又想睡覺了，這味道好適合睡前聞喔。',
      cozy: '綁了一小束香香的薰衣草帶回來，放枕頭旁邊一定很好睡。',
      bonded: '把這束帶著風和花香的小草帶給你，今晚睡覺前我們一起放輕鬆吧。',
    },
  },
]

export function getUnlockedSpots(bond: number): OutingSpot[] {
  const level = getBondStage(bond).level
  return OUTING_SPOTS.filter((s) => s.minLevel <= level)
}

export function pickTripSpot(bond: number, visitedSpotIds: string[]): OutingSpot {
  const unlocked = getUnlockedSpots(bond)
  const unvisited = unlocked.filter((s) => !visitedSpotIds.includes(s.id))
  const pool = unvisited.length > 0 ? unvisited : unlocked
  return pool[Math.floor(Math.random() * pool.length)]
}

function formatShortDate(ts: number): string {
  const d = new Date(ts)
  return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`
}

async function generateVisionOutingReaction(
  state: PetAppState,
  image: ChatImage,
  placeLabel: string
): Promise<string> {
  const stage = getBondStage(state.pet.bond)
  const fallbackByStage: Record<'shy' | 'warming' | 'cozy' | 'bonded', string> = {
    shy: `原來${placeLabel}外面長這樣……謝謝你帶我看，感覺世界好大喔。`,
    warming: `哇，這就是${placeLabel}嗎！從螢幕裡看出去覺得好新鮮喔。`,
    cozy: `欸${placeLabel}看起來蠻不錯的嘛，下次出門也要記得帶我一起看喔。`,
    bonded: `跟你一起看${placeLabel}的風景感覺好幸福，這張我要好好收進相簿裡。`,
  }

  if (!hasConfiguredKey(state.settings)) {
    return fallbackByStage[stage.id]
  }

  const prompt = `你是「${state.pet.name}」（一隻住在使用者手機裡的小貓感小寵物），目前熟度：${stage.title}（${stage.subtitle}）。
${stage.voicePrompt}
對方剛剛把手機拿去外面，在「${placeLabel}」拍下這張真實照片給你看，完成了你「想去外面看看」的小願望。
請你看著這張照片裡的真實細節（顏色、光線、物品或風景），寫 1～2 句真誠自然的台灣繁體中文感想（24～52 字），像印在拍立得下方的手寫心得。不要加引號、不要加動作旁白。`

  try {
    if (state.settings.provider === 'gemini') {
      const model = getActiveModelId(state.settings)
      const isGemma = model.toLowerCase().startsWith('gemma')
      const genCfg: Record<string, unknown> = { temperature: 0.88, maxOutputTokens: 120 }
      if (model.startsWith('gemini-2.5')) {
        genCfg.thinkingConfig = { thinkingBudget: 0 }
      }
      const body: Record<string, unknown> = {
        contents: [
          {
            role: 'user',
            parts: [
              { text: prompt },
              { inlineData: { mimeType: image.mimeType, data: image.base64 } },
            ],
          },
        ],
        generationConfig: genCfg,
      }
      if (!isGemma) {
        body.systemInstruction = {
          parts: [{ text: '你是剛看到真實外面風景的小寵物，只輸出 1 到 2 句自然台灣繁體中文短感想。' }],
        }
      }
      const url = `${GEMINI_BASE_URL}/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(
        state.settings.geminiApiKey.trim()
      )}`
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!res.ok) return fallbackByStage[stage.id]
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number }
      }
      recordApiUsage({
        provider: 'gemini',
        model,
        usage: {
          promptTokens: data.usageMetadata?.promptTokenCount ?? 0,
          outputTokens: data.usageMetadata?.candidatesTokenCount ?? 0,
          totalTokens:
            (data.usageMetadata?.promptTokenCount ?? 0) +
            (data.usageMetadata?.candidatesTokenCount ?? 0),
        },
        isBackground: false,
      })
      const txt =
        data.candidates?.[0]?.content?.parts
          ?.filter((p) => !p.thought && typeof p.text === 'string')
          .map((p) => p.text)
          .join(' ')
          .replace(/[*_#`"「」]/g, '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 80) ?? ''
      return txt || fallbackByStage[stage.id]
    }

    const base = state.settings.compatBaseUrl.trim().replace(/\/+$/, '')
    const url = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${state.settings.compatApiKey.trim()}`,
      },
      body: JSON.stringify({
        model: getActiveModelId(state.settings),
        temperature: 0.88,
        max_tokens: 120,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: prompt },
              {
                type: 'image_url',
                image_url: { url: `data:${image.mimeType};base64,${image.base64}` },
              },
            ],
          },
        ],
      }),
    })
    if (!res.ok) return fallbackByStage[stage.id]
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> }
    const txt = (data.choices?.[0]?.message?.content ?? '')
      .replace(/[*_#`"「」]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80)
    return txt || fallbackByStage[stage.id]
  } catch {
    return fallbackByStage[stage.id]
  }
}

export async function createPhotoOutingPostcard(params: {
  state: PetAppState
  image: ChatImage
  placeLabel: string
}): Promise<{ postcard: PostcardItem; touchHint: string; diaryNote: string }> {
  const { state, image } = params
  const now = Date.now()
  const cleanPlace =
    params.placeLabel.trim() || state.weather.current?.city || '外面某個角落'
  const weatherSnap = state.weather.current
  const weatherLabel = weatherSnap
    ? `${weatherSnap.emoji} ${weatherSnap.conditionLabel}`
    : ''

  const caption = await generateVisionOutingReaction(state, image, cleanPlace)
  const polaroidUrl = await renderPhotoPolaroid({
    photoDataUrl: image.previewUrl,
    placeLabel: cleanPlace,
    dateLabel: formatShortDate(now),
    weatherLabel,
    weatherCondition: weatherSnap?.condition,
    caption,
    petName: state.pet.name,
  })

  const postcard: PostcardItem = {
    id: uid('pc'),
    kind: 'photo_outing',
    placeLabel: cleanPlace,
    weatherLabel,
    caption,
    imageDataUrl: polaroidUrl,
    createdAt: now,
    read: true,
  }

  return {
    postcard,
    touchHint: `對方剛帶你去「${cleanPlace}」拍了外面風景合照`,
    diaryNote: `對方帶我去「${cleanPlace}」看了真實外面的風景`,
  }
}

export function buildActiveTrip(params: {
  bond: number
  snackId: SnackId
  durationMin: number
  visitedSpotIds: string[]
  nowMs?: number
}): ActiveTrip {
  const now = params.nowMs ?? Date.now()
  const spot = pickTripSpot(params.bond, params.visitedSpotIds)
  return {
    id: uid('trip'),
    spotId: spot.id,
    spotName: spot.name,
    regionLabel: spot.regionLabel,
    snackId: params.snackId,
    startedAt: now,
    returnAt: now + Math.max(1, params.durationMin) * 60_000,
    isRealGps: false,
  }
}

export function buildRealGpsTrip(params: {
  poi: RealPoiCandidate
  snackId: SnackId
  durationMin: number
  nowMs?: number
}): ActiveTrip {
  const now = params.nowMs ?? Date.now()
  const { poi } = params
  return {
    id: uid('trip'),
    spotId: `gps_${poi.osmId}`,
    spotName: poi.name,
    regionLabel: `${poi.compassDir} · ${formatDistanceLabel(poi.distanceMeters)}`,
    snackId: params.snackId,
    startedAt: now,
    returnAt: now + Math.max(1, params.durationMin) * 60_000,
    isRealGps: true,
    poiCategory: poi.category,
    distanceMeters: poi.distanceMeters,
    compassDir: poi.compassDir,
    destLat: poi.lat,
    destLon: poi.lon,
  }
}

export async function completeSoloTrip(params: {
  state: PetAppState
  trip: ActiveTrip
  recalledEarly?: boolean
}): Promise<{
  postcard: PostcardItem
  souvenir: SouvenirItem
  touchHint: string
  diaryNote: string
}> {
  const { state, trip, recalledEarly } = params
  const now = Date.now()
  const stage = getBondStage(state.pet.bond)
  const snack = SNACKS.find((s) => s.id === trip.snackId)
  const isNightNow = new Date(now).getHours() >= 19 || new Date(now).getHours() < 5

  // Resolve real GPS POI vs classic curated spot
  if (trip.isRealGps && trip.poiCategory) {
    const meta = POI_CATEGORY_META[trip.poiCategory]
    const distLabel = formatDistanceLabel(trip.distanceMeters ?? 300)
    const dirLabel = trip.compassDir ? `${trip.compassDir}方 ${distLabel}` : distLabel
    const pickedSouvenir =
      meta.souvenirs[Math.floor(Math.random() * meta.souvenirs.length)] ?? meta.souvenirs[0]

    let caption = meta.offlineLines(trip.spotName, distLabel)[stage.id]
    if (hasConfiguredKey(state.settings)) {
      // Privacy guard: NEVER send raw GPS coordinates to LLM; only public place name & category.
      const prompt = `你是「${state.pet.name}」（小貓感的小寵物），熟度：${stage.title}（${stage.subtitle}）。
${stage.voicePrompt}
你剛剛背著小背包帶著對方塞的「${snack?.label ?? '小點心'}」，往${dirLabel}散步去真實地點「${trip.spotName}」（類型：${meta.label}，氛圍：${meta.vibe}）逛了一圈${recalledEarly ? '，後來對方提早叫你回家你就開心跑回來了' : '回來了'}，還撿了一個「${pickedSouvenir.name}」。
請寫 1～2 句自然真誠的台灣繁體中文明信片短語（28～58 字），不要加引號與括號旁白，直接輸出正文。`
      try {
        const raw = await callLightweightText({
          settings: state.settings,
          systemPrompt: '你是剛去附近真實地點散步回來的小寵物，只輸出 1 到 2 句自然台灣繁體中文明信片短語。',
          userPrompt: prompt,
          temperature: 0.9,
          maxOutputTokens: 130,
          isBackground: true,
        })
        const clean = raw
          .replace(/[*_#`"「」]/g, '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 88)
        if (clean) caption = clean
      } catch {
        // use curated offline line
      }
    }

    const souvenir: SouvenirItem = {
      id: `gps_suv_${trip.poiCategory}_${pickedSouvenir.name}`,
      emoji: pickedSouvenir.emoji,
      name: pickedSouvenir.name,
      spotName: trip.spotName,
      obtainedAt: now,
    }

    const adaptedPalette: ScenicPalette = isNightNow
      ? {
          ...meta.palette,
          skyTop: '#1A223D',
          skyMid: '#34416B',
          skyBottom: '#6E6684',
          isNight: true,
        }
      : meta.palette

    const imageDataUrl = await renderScenicPostcard({
      palette: adaptedPalette,
      placeLabel: trip.spotName,
      regionLabel: trip.regionLabel,
      dateLabel: formatShortDate(now),
      caption,
      souvenirEmoji: pickedSouvenir.emoji,
      petName: state.pet.name,
    })

    const postcard: PostcardItem = {
      id: uid('pc'),
      kind: 'solo_trip',
      spotId: trip.spotId,
      placeLabel: trip.spotName,
      weatherLabel: trip.regionLabel,
      caption,
      imageDataUrl,
      souvenir,
      createdAt: now,
      read: false,
      isRealGps: true,
      distanceLabel: trip.regionLabel,
      destLat: trip.destLat,
      destLon: trip.destLon,
    }

    return {
      postcard,
      souvenir,
      touchHint: `剛去附近的「${trip.spotName}」散步回來，帶了${pickedSouvenir.name}`,
      diaryNote: `沿著 GPS 去附近的「${trip.spotName}」（${trip.regionLabel}）散步，帶回${pickedSouvenir.name}`,
    }
  }

  const spot = OUTING_SPOTS.find((s) => s.id === trip.spotId) ?? OUTING_SPOTS[0]

  let caption = spot.offlineLines[stage.id]
  if (hasConfiguredKey(state.settings)) {
    const prompt = `你是「${state.pet.name}」（小貓感的小寵物），熟度：${stage.title}（${stage.subtitle}）。
${stage.voicePrompt}
你剛剛背著小背包帶著對方塞給你的「${snack?.label ?? '小點心'}」，獨自去「${spot.name}」（${spot.vibe}）散步${recalledEarly ? '，後來對方提早叫你回家你就開心跑回來了' : '回來了'}，還撿了一個「${spot.souvenirName}」。
請寫 1～2 句自然真誠的台灣繁體中文明信片短語（28～58 字），不要加引號與括號旁白，直接輸出正文。`
    try {
      const raw = await callLightweightText({
        settings: state.settings,
        systemPrompt: '你是剛去外面散步回來的小寵物，只輸出 1 到 2 句自然台灣繁體中文明信片短語。',
        userPrompt: prompt,
        temperature: 0.9,
        maxOutputTokens: 130,
        isBackground: true,
      })
      const clean = raw
        .replace(/[*_#`"「」]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 88)
      if (clean) caption = clean
    } catch {
      // use curated offline line
    }
  }

  const souvenir: SouvenirItem = {
    id: spot.id,
    emoji: spot.souvenirEmoji,
    name: spot.souvenirName,
    spotName: spot.name,
    obtainedAt: now,
  }

  const imageDataUrl = await renderScenicPostcard({
    palette: spot.palette,
    placeLabel: spot.name,
    regionLabel: spot.regionLabel,
    dateLabel: formatShortDate(now),
    caption,
    souvenirEmoji: spot.souvenirEmoji,
    petName: state.pet.name,
  })

  const postcard: PostcardItem = {
    id: uid('pc'),
    kind: 'solo_trip',
    spotId: spot.id,
    placeLabel: spot.name,
    weatherLabel: spot.regionLabel,
    caption,
    imageDataUrl,
    souvenir,
    createdAt: now,
    read: false,
  }

  return {
    postcard,
    souvenir,
    touchHint: `剛背小背包去「${spot.name}」散步回來，帶了${spot.souvenirName}`,
    diaryNote: `背小背包去「${spot.name}」散步，撿了${spot.souvenirName}回來`,
  }
}
