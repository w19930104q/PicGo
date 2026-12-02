import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type RefObject
} from 'react'
import { useIPCOn } from '@/hooks/useIPC'
import { dashboardAdapter } from '@/adapters/dashboard'
import { webUtils } from '@/utils/bridge'
import { UPLOAD_BATCH_RESULT } from '#/events/constants'
import type { UploadBatchResult } from '~/main/apis/app/uploader/types'

interface UseDashboardUploadResult {
  fileInputRef: RefObject<HTMLInputElement | null>
  isUploading: boolean
  uploadProgress: number
  lastBatchResult: UploadBatchResult | null
  startUpload: () => void
  handleFileChange: (event: ChangeEvent<HTMLInputElement>) => void
  uploadFileList: (files: FileList) => void
  uploadClipboardFiles: () => void
  uploadUrls: (urls: string[]) => void
  retryLastBatch: () => void
  clearBatchResult: () => void
}

function toUploadFiles (files: FileList) {
  return Array.from(files)
    .map((item) => {
      const filePath = webUtils.getPathForFile(item)
      if (!filePath) {
        return null
      }

      return {
        name: item.name,
        path: filePath
      } satisfies IFileWithPath
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
}

export function useDashboardUpload (): UseDashboardUploadResult {
  const [isUploading, setIsUploading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState(0)
  const [lastBatchResult, setLastBatchResult] = useState<UploadBatchResult | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const resetTimeoutRef = useRef<number | null>(null)

  useIPCOn('uploadProgress', (progress: number) => {
    if (progress === -1) {
      setIsUploading(false)
      setUploadProgress(100)

      if (resetTimeoutRef.current !== null) {
        window.clearTimeout(resetTimeoutRef.current)
      }

      resetTimeoutRef.current = window.setTimeout(() => {
        setUploadProgress(0)
      }, 800)
      return
    }

    setIsUploading(progress < 100)
    setUploadProgress(progress)
  })

  useIPCOn(UPLOAD_BATCH_RESULT, (result: UploadBatchResult) => {
    setLastBatchResult(result)
  })

  useEffect(() => {
    return () => {
      if (resetTimeoutRef.current !== null) {
        window.clearTimeout(resetTimeoutRef.current)
      }
    }
  }, [])

  const uploadFileList = (files: FileList) => {
    const nextFiles = toUploadFiles(files)
    if (!nextFiles.length) {
      return
    }

    setLastBatchResult(null)
    dashboardAdapter.uploadSelectedFiles(nextFiles)
  }

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    if (!event.target.files || event.target.files.length === 0) {
      return
    }

    uploadFileList(event.target.files)
    event.target.value = ''
  }

  const startUpload = () => {
    fileInputRef.current?.click()
  }

  const uploadClipboardFiles = () => {
    setLastBatchResult(null)
    dashboardAdapter.uploadClipboardFiles()
  }

  const uploadUrls = (urls: string[]) => {
    setLastBatchResult(null)
    dashboardAdapter.uploadSelectedFiles(
      urls.map((url) => ({
        path: url
      }))
    )
  }

  const retryLastBatch = () => {
    if (!lastBatchResult || lastBatchResult.failed.length === 0) {
      return
    }
    const failedInputs = lastBatchResult.failed.map((f) => f.input)
    setLastBatchResult(null)
    dashboardAdapter.retryFailedUploads({
      batchId: lastBatchResult.batchId,
      failedInputs
    })
  }

  const clearBatchResult = () => {
    setLastBatchResult(null)
  }

  return {
    fileInputRef,
    isUploading,
    uploadProgress,
    lastBatchResult,
    startUpload,
    handleFileChange,
    uploadFileList,
    uploadClipboardFiles,
    uploadUrls,
    retryLastBatch,
    clearBatchResult
  }
}
