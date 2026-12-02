import type { WebContents } from 'electron'
import type { UploadOptions } from 'picgo'

export interface UploadTask {
  input?: IUploadOption
  webContents?: WebContents
  options?: UploadOptions
}

export interface UploadBatchResult {
  batchId: string
  success: ImgInfo[]
  failed: Array<{
    input: string
    error: string
  }>
}

export interface UploadTaskWithBatch extends UploadTask {
  batchId?: string
}

export interface RetryTask {
  batchId: string
  failedInputs: string[]
}
