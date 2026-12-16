package com.aibopet.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.util.Calendar

class PetNativeLogicTest {

    @Test
    fun bondStageNormalizationMapsBondedAndLegacyAliasesAccurately() {
        assertEquals(BondStage.SHY, PetStageRules.normalizeStage("shy"))
        assertEquals(BondStage.WARMING, PetStageRules.normalizeStage("warming"))
        assertEquals(BondStage.WARMING, PetStageRules.normalizeStage("curious"))
        assertEquals(BondStage.COZY, PetStageRules.normalizeStage("cozy"))
        // Critical regression guard: TypeScript Lv.4 sends "bonded"
        assertEquals(BondStage.BONDED, PetStageRules.normalizeStage("bonded"))
        assertEquals(BondStage.BONDED, PetStageRules.normalizeStage("close"))
        assertEquals(BondStage.SHY, PetStageRules.normalizeStage(null))
        assertEquals(BondStage.SHY, PetStageRules.normalizeStage("unknown"))
    }

    @Test
    fun lv4BondedPushAndOverlayCopyNeverRegressToShy() {
        val bonded = PetStageRules.normalizeStage("bonded")
        val shy = PetStageRules.normalizeStage("shy")

        val bondedMorning = PetStageRules.buildPushFallbackMessage("小明", bonded, "", "morning")
        val shyMorning = PetStageRules.buildPushFallbackMessage("小明", shy, "", "morning")
        assertTrue(bondedMorning.contains("小明"))
        assertFalse(bondedMorning == shyMorning)

        val bondedPet = PetOverlayCopy.petReaction(bonded)
        val shyPet = PetOverlayCopy.petReaction(shy)
        assertTrue(bondedPet.contains("暖暖的"))
        assertFalse(bondedPet == shyPet)

        val bondedSnack = PetOverlayCopy.snackReaction(bonded)
        assertTrue(bondedSnack.contains("懂事"))

        val quips = PetOverlayCopy.ambientQuipPool(bonded, weatherHint = "台北下雨 20°C", lastPush = "早安呀")
        assertTrue(quips.any { it.contains("帶傘") })
        assertTrue(quips.contains("早安呀"))
    }

    @Test
    fun updaterUrlValidatorAcceptsOfficialUrlsAndRejectsUntrustedSources() {
        // Valid official URLs & GitHub CDN redirect targets
        UpdateUrlValidator.validateTrustedUpdateUrl(
            "https://github.com/aaa7724998-eng/aibo-pet/releases/download/latest-apk/latest-version.json"
        )
        UpdateUrlValidator.validateTrustedUpdateUrl(
            "https://objects.githubusercontent.com/github-production-release-asset-2e65be/12345"
        )
        UpdateUrlValidator.validateTrustedUpdateUrl(
            "https://release-assets.githubusercontent.com/some-asset"
        )

        // Reject HTTP
        assertThrowsIllegalArg {
            UpdateUrlValidator.validateTrustedUpdateUrl(
                "http://github.com/aaa7724998-eng/aibo-pet/releases/download/latest-apk/aibo-pet.apk"
            )
        }
        // Reject untrusted host
        assertThrowsIllegalArg {
            UpdateUrlValidator.validateTrustedUpdateUrl("https://evil.example.com/aibo-pet.apk")
        }
        // Reject another repo on github.com
        assertThrowsIllegalArg {
            UpdateUrlValidator.validateTrustedUpdateUrl(
                "https://github.com/other-user/fake-repo/releases/download/v1/aibo-pet.apk"
            )
        }
    }

    @Test
    fun updaterSha256ValidationFailsClosed() {
        val validHex = "a".repeat(64)
        assertEquals(validHex, UpdateUrlValidator.requireValidSha256("  ${"A".repeat(64)}  "))

        assertThrowsIllegalArg { UpdateUrlValidator.requireValidSha256("") }
        assertThrowsIllegalArg { UpdateUrlValidator.requireValidSha256(null) }
        assertThrowsIllegalArg { UpdateUrlValidator.requireValidSha256("12345") }
        assertThrowsIllegalArg { UpdateUrlValidator.requireValidSha256("z".repeat(64)) }
    }

    @Test
    fun dailyNotificationStalenessGuardAndNextTriggerComputation() {
        val expected = 1_700_000_000_000L
        // 30 min late -> still valid
        assertFalse(PetDailyNotificationReceiver.isStaleDelivery(expected, expected + 30 * 60_000L, isTest = false))
        // 76 min late -> stale and dropped
        assertTrue(PetDailyNotificationReceiver.isStaleDelivery(expected, expected + 76 * 60_000L, isTest = false))
        // Test notifications bypass staleness guard
        assertFalse(PetDailyNotificationReceiver.isStaleDelivery(expected, expected + 120 * 60_000L, isTest = true))

        // Next trigger computation: if target time is earlier than now, schedules for tomorrow
        val base = Calendar.getInstance().apply {
            set(2026, Calendar.DECEMBER, 4, 14, 0, 0)
            set(Calendar.MILLISECOND, 0)
        }
        val noonTrigger = PetDailyNotificationReceiver.computeNextTriggerMillis(
            hour = 12,
            minute = 30,
            forceTomorrow = false,
            nowMillis = base.timeInMillis
        )
        val noonCal = Calendar.getInstance().apply { timeInMillis = noonTrigger }
        assertEquals(5, noonCal.get(Calendar.DAY_OF_MONTH))
        assertEquals(12, noonCal.get(Calendar.HOUR_OF_DAY))
        assertEquals(30, noonCal.get(Calendar.MINUTE))

        val nightTrigger = PetDailyNotificationReceiver.computeNextTriggerMillis(
            hour = 22,
            minute = 0,
            forceTomorrow = false,
            nowMillis = base.timeInMillis
        )
        val nightCal = Calendar.getInstance().apply { timeInMillis = nightTrigger }
        assertEquals(4, nightCal.get(Calendar.DAY_OF_MONTH))
        assertEquals(22, nightCal.get(Calendar.HOUR_OF_DAY))
    }

    @Test
    fun exportFileNameSanitizerStripsUnsafePathChars() {
        assertEquals("aibo_backup_1.json", PetExportHelper.sanitizeFileName("aibo/backup:1.json", "fallback.json"))
        assertEquals("fallback.json", PetExportHelper.sanitizeFileName("   ", "fallback.json"))
    }

    @Test
    fun overlayGeometryComputesSnapXAndClampedY() {
        // Right & left normal edge docking (screenW=1080, petW=120, margin=4)
        assertEquals(956, PetOverlayWindowHelper.computeSnapX(1080, 120, 4, dockedOnRight = true, isDockedPeek = false))
        assertEquals(4, PetOverlayWindowHelper.computeSnapX(1080, 120, 4, dockedOnRight = false, isDockedPeek = false))

        // Right & left peek docking (tuckOffset = 52)
        assertEquals(1012, PetOverlayWindowHelper.computeSnapX(1080, 120, 4, dockedOnRight = true, isDockedPeek = true))
        assertEquals(-52, PetOverlayWindowHelper.computeSnapX(1080, 120, 4, dockedOnRight = false, isDockedPeek = true))

        // Y clamping within status/nav bounds (screenH=2400, statusH=80, navH=100, petH=146, topPad=20, bottomPad=30)
        // minY = 100, maxY = 2400 - 100 - 146 - 30 = 2124
        assertEquals(100, PetOverlayWindowHelper.computeClampedY(-40, 2400, 80, 100, 146, 20, 30))
        assertEquals(2124, PetOverlayWindowHelper.computeClampedY(2300, 2400, 80, 100, 146, 20, 30))
        assertEquals(900, PetOverlayWindowHelper.computeClampedY(900, 2400, 80, 100, 146, 20, 30))
    }

    private fun assertThrowsIllegalArg(block: () -> Unit) {
        try {
            block()
            fail("Expected IllegalArgumentException to be thrown")
        } catch (_: IllegalArgumentException) {
            // expected
        }
    }
}
