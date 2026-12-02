import { LOG_INVALID_URL_LINES, RETRY_FAILED_UPLOADS, SHOW_UPLOAD_PAGE_MENU } from '#/events/constants'
import { saveConfig, sendToMain } from '@/utils/dataSender'
import type { RetryTask, UploadBatchResult } from '~/main/apis/app/uploader/types'

export const dashboardAdapter = {
  uploadSelectedFiles (files: IFileWithPath[]) {
    sendToMain('uploadChoosedFiles', files)
  },
  uploadClipboardFiles () {
    sendToMain('uploadClipboardFilesFromUploadPage')
  },
  retryFailedUploads (retryTask: RetryTask) {
    sendToMain(RETRY_FAILED_UPLOADS, retryTask)
  },
  openUploaderMenu () {
    sendToMain(SHOW_UPLOAD_PAGE_MENU)
  },
  logInvalidUrlLines (lines: string[]) {
    sendToMain(LOG_INVALID_URL_LINES, lines)
  },
  savePasteStyle (pasteStyle: string) {
    return saveConfig({
      'settings.pasteStyle': pasteStyle
    })
  }
}
