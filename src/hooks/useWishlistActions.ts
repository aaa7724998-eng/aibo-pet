import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
} from 'react'
import { applyCappedBondProgress } from '../services/bondProgression'
import { getDateKeyForTimestamp, updateDailyLogMap } from '../services/diaryService'
import { hapticLight, hapticSuccess } from '../services/nativeBridge'
import { MAX_OPEN_AIBO_WISHES, maybeSproutOrganicWish } from '../services/wishCycle'
import type { PetAppState } from '../types/pet'
import { uid } from '../utils/id'

interface UseWishlistActionsParams {
  stateRef: MutableRefObject<PetAppState>
  setState: Dispatch<SetStateAction<PetAppState>>
  showToast: (text: string) => void
  showWhisper: (text: string) => void
}

/**
 * Manages wishlist CRUD, soft-capped wish completion bond, and organic wish sprouting.
 */
export function useWishlistActions({
  stateRef,
  setState,
  showToast,
  showWhisper,
}: UseWishlistActionsParams) {
  const handleAddWish = useCallback(
    (text: string, owner: 'aibo' | 'user'): string | void => {
      const clean = text.trim().slice(0, 50)
      if (!clean) return
      const wishId = uid('wish')
      void hapticLight()
      setState((prev) => ({
        ...prev,
        wishlist: [
          {
            id: wishId,
            text: clean,
            owner,
            done: false,
            origin: 'manual' as const,
            createdAt: Date.now(),
          },
          ...prev.wishlist,
        ].slice(0, 50),
      }))
      showToast('🌠 已放進願望瓶！')
      return wishId
    },
    [setState, showToast]
  )

  const handleToggleWishDone = useCallback(
    (id: string) => {
      const target = stateRef.current.wishlist.find((w) => w.id === id)
      if (!target) return
      const nextDone = !target.done
      if (nextDone) {
        void hapticSuccess()
        showWhisper(`「${target.text}」實現了耶！好開心。`)
        showToast(`✨ 願望實現：${target.text}`)
      }
      const nowMs = Date.now()
      const todayKey = getDateKeyForTimestamp(nowMs)
      setState((prev) => {
        const bondRes = nextDone
          ? applyCappedBondProgress({ pet: prev.pet, dailyLogs: prev.dailyLogs, rawDelta: 2, nowMs })
          : null
        const nextWishlist = prev.wishlist.map((w) =>
          w.id === id ? { ...w, done: nextDone, completedAt: nextDone ? nowMs : undefined } : w
        )
        let finalWishlist = nextWishlist
        if (nextDone && target.owner === 'aibo') {
          const openAiboCount = nextWishlist.filter((w) => w.owner === 'aibo' && !w.done).length
          if (openAiboCount < 2) {
            const sprouted = maybeSproutOrganicWish(
              { ...prev, wishlist: nextWishlist },
              { nowMs }
            )
            if (sprouted) {
              finalWishlist = [sprouted.wish, ...nextWishlist].slice(0, 50)
            }
          }
        }
        return {
          ...prev,
          wishlist: finalWishlist,
          pet: bondRes ? { ...prev.pet, bond: bondRes.nextBond, activeExpression: '3clever' } : prev.pet,
          dailyLogs: bondRes
            ? updateDailyLogMap(bondRes.nextDailyLogs, todayKey, (cur) => ({
                ...cur,
                wishesDoneToday: [...(cur.wishesDoneToday ?? []), target.text].slice(-4),
              }))
            : prev.dailyLogs,
        }
      })
    },
    [setState, showToast, showWhisper, stateRef]
  )

  const handleDeleteWish = useCallback(
    (id: string) => {
      setState((prev) => ({ ...prev, wishlist: prev.wishlist.filter((w) => w.id !== id) }))
    },
    [setState]
  )

  const handleSproutWish = useCallback(() => {
    const snap = stateRef.current
    const openAiboCount = snap.wishlist.filter((w) => w.owner === 'aibo' && !w.done).length
    if (openAiboCount >= MAX_OPEN_AIBO_WISHES) {
      showToast('瓶子裡已經裝滿她的小心願了，實現幾個再問問她吧 ✨')
      return
    }
    const res = maybeSproutOrganicWish(snap, { nowMs: Date.now(), force: true })
    if (!res) {
      showToast('瓶子裡已經裝滿她的小心願了，實現幾個再問問她吧 ✨')
      return
    }
    void hapticLight()
    setState((prev) => ({
      ...prev,
      wishlist: [res.wish, ...prev.wishlist].slice(0, 50),
    }))
    showWhisper(`「${res.wish.text}」……我偷偷放進願望瓶囉。`)
    showToast(`🌱 ${snap.pet.name} 新長出一個心願：${res.wish.text}`)
  }, [setState, showToast, showWhisper, stateRef])

  return {
    handleAddWish,
    handleToggleWishDone,
    handleDeleteWish,
    handleSproutWish,
  }
}
