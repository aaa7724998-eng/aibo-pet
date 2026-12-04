package com.aibopet.app

/**
 * Centralized 4-stage copy for the floating desktop pet overlay.
 * Consumes normalized [BondStage] from [PetStageRules] so Lv.4 (`bonded`) always renders accurately.
 */
object PetOverlayCopy {
    fun introMessage(stage: BondStage): String {
        return when (stage) {
            BondStage.BONDED -> "我出來陪你囉 ✨ 輕點開選單、長按摸頭，拖到邊邊可以半躲起來。"
            BondStage.COZY -> "我在螢幕旁邊待著囉 🐾 輕點開選單，長按可以摸我。"
            BondStage.WARMING -> "……我出來陪你待一下喔。輕點可以開選單，長按可以摸摸頭。"
            BondStage.SHY -> "……我就乖乖待在角落。輕點我一下可以叫出選單。"
        }
    }

    fun petReaction(stage: BondStage): String {
        return when (stage) {
            BondStage.BONDED -> "唔……突然摸頭幹嘛啦，手暖暖的（偷偷蹭一下）"
            BondStage.COZY -> "呼嚕……再摸一下下就好喔 💗"
            BondStage.WARMING -> "啊……輕輕的還可以。"
            BondStage.SHY -> "……唔、有點癢，但是不討厭。"
        }
    }

    fun snackReaction(stage: BondStage): String {
        return when (stage) {
            BondStage.BONDED -> "嚼嚼……算你懂事！回房間記得再陪我聊一下 🍪"
            BondStage.COZY -> "啊姆～好好吃喔，已偷偷記下小點心 +1 🍪"
            BondStage.WARMING -> "欸，給我的嗎？好好吃喔，謝謝你 🍪"
            BondStage.SHY -> "……給我吃的嗎？謝謝，小口吃掉了 🍪"
        }
    }

    fun ambientQuipPool(
        stage: BondStage,
        weatherHint: String = "",
        lastPush: String = "",
    ): List<String> {
        val pool = when (stage) {
            BondStage.BONDED -> mutableListOf(
                "盯——又在滑別的 App 了對吧？",
                "長按我可以摸頭……才不是故意提醒你的。",
                "忙完了記得點「開啟聊天」回房間找我喔。",
                "偷偷蹲在螢幕旁邊陪你，不會吵你的。"
            )
            BondStage.COZY -> mutableListOf(
                "我在旁邊乖乖待著喔，有空再找我說話～",
                "喝口水休息一下吧，眼睛會酸喔。",
                "點一下小點心我可以先偷吃一口 🍪",
                "如果擋到字了，可以把我拖到螢幕邊邊半藏起來。"
            )
            BondStage.WARMING -> mutableListOf(
                "欸，你在看什麼呀？",
                "這裡的螢幕好亮喔……我靠邊邊一點。",
                "長按可以摸摸我喔。",
                "有空的話可以回房間聊兩句。"
            )
            BondStage.SHY -> mutableListOf(
                "……我就安靜待在這裡。",
                "……點我一下可以開選單。",
                "……別太累了喔。"
            )
        }

        if (weatherHint.isNotBlank()) {
            if (weatherHint.contains("雨")) {
                pool.add("外面好像在下雨（$weatherHint），出門記得帶傘喔 ☂️")
            } else {
                pool.add("剛剛偷看了一下天氣：$weatherHint")
            }
        }
        if (lastPush.isNotBlank()) {
            pool.add(lastPush)
        }
        return pool
    }
}
