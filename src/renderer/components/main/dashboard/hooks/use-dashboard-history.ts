import { useEffect, useState } from 'react'
import { useIPCOn } from '@/hooks/useIPC'
import { albumAdapter } from '@/adapters/album'
import { IRPCActionType } from '~/universal/types/enum'

export interface DashboardHistoryRecord extends ImgInfo {
  createdAt?: number
  updatedAt?: number
}

export function useDashboardHistory () {
  const [historyItems, setHistoryItems] = useState<DashboardHistoryRecord[]>([])
  const [refreshNonce, setRefreshNonce] = useState(0)

  useIPCOn(IRPCActionType.UPDATE_ALBUM, () => {
    setRefreshNonce((value) => value + 1)
  })

  useIPCOn(IRPCActionType.UPLOAD_COMPLETED, (items: ImgInfo[] = []) => {
    if (items.length > 0) {
      setHistoryItems((prev) => {
        const existingIds = new Set(prev.map((item) => item.id))
        const newItems = items
          .filter((item) => !existingIds.has(item.id))
          .map((item) => item as DashboardHistoryRecord)
        return [...newItems, ...prev]
      })
    }
  })

  useEffect(() => {
    let disposed = false
    let retryTimer: number | null = null

    async function refreshHistory () {
      try {
        const items = await albumAdapter.getRecentUploads(100)
        if (!disposed) {
          setHistoryItems(items)
        }
      } catch (error) {
        if (!disposed) {
          console.error(error)
        }
      }
    }

    refreshHistory()

    retryTimer = window.setTimeout(() => {
      refreshHistory()
    }, 300)

    return () => {
      disposed = true
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer)
      }
    }
  }, [refreshNonce])

  return historyItems
}
