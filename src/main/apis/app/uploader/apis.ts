import type { WebContents } from 'electron'
import windowManager from 'apis/app/window/windowManager'
import { IPasteStyle, IRPCActionType, IWindowList } from '#/types/enum'
import uploader from '.'
import pasteTemplate from '~/main/utils/pasteTemplate'
import { AlbumDB } from '~/main/apis/core/datastore'
import { handleCopyUrl, handleUrlEncodeWithSetting, showNotification } from '~/main/utils/common'
import { T } from '~/main/i18n/index'
import logger from '@core/picgo/logger'
import picgo from '@core/picgo'
import { UPLOAD_BATCH_RESULT } from '~/universal/events/constants'
import type { UploadOptions } from 'picgo'
import type { RetryTask, UploadBatchResult } from './types'

const handleClipboardUploading = async (options?: UploadOptions, webContents?: WebContents): Promise<false | ImgInfo[]> => {
  const useBuiltinClipboard = !!picgo.getConfig<boolean>('settings.useBuiltinClipboard')
  const uploadWebContents = webContents ?? windowManager.getAvailableWindow().webContents
  if (useBuiltinClipboard) {
    return await uploader.uploadWithBuildInClipboard({ webContents: uploadWebContents, options })
  }
  return await uploader.upload({ webContents: uploadWebContents, options })
}

export const uploadClipboardFilesWithInfo = async (options?: UploadOptions, webContents?: WebContents): Promise<ImgInfo[]> => {
  logger.info('upload clipboard file')
  const img = await handleClipboardUploading(options, webContents)
  if (img !== false) {
    if (img.length > 0) {
      const pasteStyle = picgo.getConfig<IPasteStyle>('settings.pasteStyle') || 'markdown'
      handleCopyUrl(pasteTemplate(pasteStyle, img[0], picgo.getConfig<string>('settings.customLink')))
      setTimeout(() => {
        showNotification({
          title: T('UPLOAD_SUCCEED'),
          body: img[0].imgUrl!
        })
      }, 100)
      await AlbumDB.getInstance().insert(img[0])
      const trayWindow = windowManager.get(IWindowList.TRAY_WINDOW)
      if (trayWindow && !trayWindow.webContents.isDestroyed()) {
        trayWindow.webContents.send('clipboardFiles', [])
        trayWindow.webContents.send(IRPCActionType.UPLOAD_COMPLETED, img)
      }
      if (windowManager.has(IWindowList.SETTING_WINDOW)) {
        const settingWindow = windowManager.get(IWindowList.SETTING_WINDOW)
        if (settingWindow && !settingWindow.webContents.isDestroyed()) {
          settingWindow.webContents.send(IRPCActionType.UPDATE_ALBUM)
        }
      }
      return img
    } else {
      showNotification({
        title: T('UPLOAD_FAILED'),
        body: T('TIPS_UPLOAD_NOT_PICTURES')
      })
      return []
    }
  } else {
    return []
  }
}

export const uploadClipboardFiles = async (options?: UploadOptions, webContents?: WebContents): Promise<string> => {
  const img = await uploadClipboardFilesWithInfo(options, webContents)
  return img[0]?.imgUrl ? handleUrlEncodeWithSetting(img[0].imgUrl) : ''
}

export const uploadSelectedFilesWithInfo = async (webContents: WebContents, files: IFileWithPath[], options?: UploadOptions): Promise<ImgInfo[]> => {
  const input = files.map(item => item.path)
  const imgs = await uploader.upload({ input, webContents, options })
  if (imgs !== false) {
    const pasteStyle = picgo.getConfig<IPasteStyle>('settings.pasteStyle') || 'markdown'
    const pasteText: string[] = []
    for (let i = 0; i < imgs.length; i++) {
      pasteText.push(pasteTemplate(pasteStyle, imgs[i], picgo.getConfig<string>('settings.customLink')))
      setTimeout(() => {
        showNotification({
          title: T('UPLOAD_SUCCEED'),
          body: imgs[i].imgUrl!
        })
      }, i * 100)
      await AlbumDB.getInstance().insert(imgs[i])
    }
    handleCopyUrl(pasteText.join('\n'))

    // Notify about partial failures if any
    const failedCount = input.length - imgs.length
    if (failedCount > 0) {
      setTimeout(() => {
        showNotification({
          title: T('UPLOAD_PARTIAL_FAILED'),
          body: T('UPLOAD_PARTIAL_FAILED_COUNT', { success: imgs.length, failed: failedCount })
        })
      }, imgs.length * 100 + 200)
    }

    const trayWindow = windowManager.get(IWindowList.TRAY_WINDOW)
    if (trayWindow && !trayWindow.webContents.isDestroyed()) {
      trayWindow.webContents.send(IRPCActionType.UPLOAD_COMPLETED, imgs)
    }
    if (windowManager.has(IWindowList.SETTING_WINDOW)) {
      const settingWindow = windowManager.get(IWindowList.SETTING_WINDOW)
      if (settingWindow && !settingWindow.webContents.isDestroyed()) {
        settingWindow.webContents.send(IRPCActionType.UPDATE_ALBUM)
      }
    }
    return imgs
  } else {
    // All failed
    showNotification({
      title: T('UPLOAD_FAILED'),
      body: T('UPLOAD_ALL_FAILED_COUNT', { count: input.length })
    })
    return []
  }
}

export const uploadSelectedFiles = async (webContents: WebContents, files: IFileWithPath[], options?: UploadOptions): Promise<string[]> => {
  const imgs = await uploadSelectedFilesWithInfo(webContents, files, options)
  return imgs
    .map(item => item.imgUrl)
    .filter((url): url is string => typeof url === 'string' && url !== '')
    .map(url => handleUrlEncodeWithSetting(url))
}

export const retryFailedUploads = async (retryTask: RetryTask, webContents: WebContents): Promise<UploadBatchResult> => {
  logger.info(`retrying failed uploads for batch ${retryTask.batchId}: ${retryTask.failedInputs.length} items`)
  const result = await uploader.retryFailedUploads(retryTask, webContents)

  // Insert successful retries into album DB and send notifications
  if (result.success.length > 0) {
    for (let i = 0; i < result.success.length; i++) {
      const img = result.success[i]
      setTimeout(() => {
        showNotification({
          title: T('UPLOAD_SUCCEED'),
          body: img.imgUrl!
        })
      }, i * 100)
      await AlbumDB.getInstance().insert(img)
    }

    const trayWindow = windowManager.get(IWindowList.TRAY_WINDOW)
    if (trayWindow && !trayWindow.webContents.isDestroyed()) {
      trayWindow.webContents.send(IRPCActionType.UPLOAD_COMPLETED, result.success)
    }
    if (windowManager.has(IWindowList.SETTING_WINDOW)) {
      const settingWindow = windowManager.get(IWindowList.SETTING_WINDOW)
      if (settingWindow && !settingWindow.webContents.isDestroyed()) {
        settingWindow.webContents.send(IRPCActionType.UPDATE_ALBUM)
      }
    }
  }

  // Notify about remaining failures
  if (result.failed.length > 0) {
    setTimeout(() => {
      showNotification({
        title: T('UPLOAD_RETRY_PARTIAL_FAILED'),
        body: T('UPLOAD_RETRY_FAILED_COUNT', { success: result.success.length, failed: result.failed.length })
      })
    }, 500)
  }

  // Send batch result back to the originating webContents using the same IPC channel
  if (!webContents.isDestroyed()) {
    webContents.send(UPLOAD_BATCH_RESULT, result)
  }

  return result
}
