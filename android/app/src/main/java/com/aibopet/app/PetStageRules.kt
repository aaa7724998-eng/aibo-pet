package com.aibopet.app

/**
 * Single source of truth on Android for the 4 bond stages shared with TypeScript (`BondStageId`):
 * - `shy` (Lv.1)
 * - `warming` (Lv.2)
 * - `cozy` (Lv.3)
 * - `bonded` (Lv.4)
 *
 * Also accepts legacy aliases (`curious` -> `WARMING`, `close` -> `BONDED`) so older persisted
 * SharedPreferences values migrate seamlessly without dropping Lv.4 back to Lv.1.
 */
enum class BondStage(val wireId: String, val level: Int) {
    SHY("shy", 1),
    WARMING("warming", 2),
    COZY("cozy", 3),
    BONDED("bonded", 4);

    companion object {
        fun fromRaw(raw: String?): BondStage {
            return when (raw?.trim()?.lowercase()) {
                "warming", "curious" -> WARMING
                "cozy" -> COZY
                "bonded", "close" -> BONDED
                else -> SHY
            }
        }
    }
}

object PetStageRules {
    fun normalizeStage(raw: String?): BondStage = BondStage.fromRaw(raw)

    fun toneDescription(stage: BondStage): String {
        return when (stage) {
            BondStage.WARMING -> "有點好奇、慢慢放鬆、偶爾試探"
            BondStage.COZY -> "熟起來、自然撒嬌、會輕輕惦記對方"
            BondStage.BONDED -> "很親近黏人、帶一點小傲嬌嘴硬心軟"
            BondStage.SHY -> "剛來到新環境、害羞怕生、講話簡短輕聲"
        }
    }

    fun buildPushFallbackMessage(
        ownerName: String,
        stage: BondStage,
        sleepHint: String,
        slot: String,
    ): String {
        val who = if (ownerName == "你") "" else ownerName
        if (sleepHint.isNotBlank() && slot == "morning") {
            return when (stage) {
                BondStage.BONDED -> "早安$who，看到你昨晚睡得還行，起來記得喝口水。"
                BondStage.COZY -> "早安呀$who，醒了的話跟我說一聲。"
                else -> "……早安。睡得還好嗎？"
            }
        }
        return when (stage) {
            BondStage.BONDED -> when (slot) {
                "morning" -> "起來沒$who？我都在旁邊等一下了喔。"
                "night" -> "不准再滑手機了，快去窩被子，我陪你。"
                else -> "喂，忙完了沒？過來摸我一下啦。"
            }
            BondStage.COZY -> when (slot) {
                "morning" -> "早安呀$who，今天也要順順的喔。"
                "night" -> "晚一點了，想睡的話可以開陪睡模式喔。"
                else -> "剛剛晃來晃去，順便探頭看看你在幹嘛。"
            }
            BondStage.WARMING -> when (slot) {
                "morning" -> "早安……今天天氣不知道好不好。"
                "night" -> "好像有點晚了，記得早點休息喔。"
                else -> "欸，你現在在忙嗎？"
            }
            BondStage.SHY -> when (slot) {
                "morning" -> "……早安。"
                "night" -> "……晚安，早點睡。"
                else -> "……我坐在角落看看你。"
            }
        }
    }
}
