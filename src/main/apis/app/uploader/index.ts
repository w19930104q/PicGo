import {
  BrowserWindow,
  ipcMain,
  clipboard
} from 'electron'
import type { IpcMainEvent, WebContents } from 'electron'
import { AsyncLocalStorage } from 'node:async_hooks'
import crypto from 'node:crypto'
import dayjs from 'dayjs'
import isEqual from 'lodash/isEqual'
import picgo from '@core/picgo'
import windowManager from 'apis/app/window/windowManager'
import { IWindowList } from '#/types/enum'
import util from 'util'
import { resolveUploadOptions } from 'picgo'
import type { IPicGo, UploadOptions } from 'picgo'
import { showNotification, getClipboardFilePathList } from '~/main/utils/common'
import { GET_RENAME_FILE_NAME, RENAME_FILE_NAME, UPLOAD_BATCH_RESULT } from '~/universal/events/constants'
import logger from '@core/picgo/logger'
import { T } from '~/main/i18n'
import fse from 'fs-extra'
import path from 'path'
import { privacyManager } from '~/main/utils/privacyManager'
import writeFile from 'write-file-atomic'
import { CLIPBOARD_IMAGE_FOLDER } from '~/universal/utils/static'
import { dataReportManager } from '~/main/utils/dataReport'
import type { UploadTask, UploadBatchResult, RetryTask } from './types'

interface UploadTaskContext {
  active: boolean
  renameCleanups: Set<() => void>
  task: UploadTask
  batchId: string | null
}

const isAvailableWebContents = (webContents: WebContents | undefined): webContents is WebContents => {
  return webContents !== undefined && !webContents.isDestroyed()
}

const generateBatchId = (): string => {
  return crypto.randomUUID()
}

const waitForRename = (
  window: BrowserWindow,
  fileName: string | undefined,
  originalFileName: string | undefined,
  context: UploadTaskContext | undefined
): Promise<string | null> => {
  return new Promise((resolve) => {
    const windowId = window.id
    const replyChannel = `${RENAME_FILE_NAME}${window.webContents.id}`
    let settled = false
    let windowDeleted = false

    const deleteWindow = () => {
      if (windowDeleted) return
      windowDeleted = true
      windowManager.deleteById(windowId)
    }
    const cleanup = () => {
      ipcMain.removeListener(GET_RENAME_FILE_NAME, handleReady)
      ipcMain.removeListener(replyChannel, handleReply)
      window.removeListener('close', handleClose)
      context?.renameCleanups.delete(cancel)
    }
    const finish = (name: string | null) => {
      if (settled) return
      settled = true
      cleanup()
      resolve(name)
    }
    const closeWindow = () => {
      if (!window.isDestroyed()) {
        window.close()
      }
      deleteWindow()
    }
    function handleReady (evt: IpcMainEvent) {
      if (evt.sender.id === window.webContents.id) {
        logger.info('rename window ready, wait for rename...')
        window.webContents.send(RENAME_FILE_NAME, fileName, originalFileName, window.webContents.id)
      }
    }
    function handleReply (_evt: IpcMainEvent, newName: string) {
      finish(newName)
      closeWindow()
    }
    function handleClose () {
      finish(null)
      deleteWindow()
    }
    function cancel () {
      finish(null)
      closeWindow()
    }

    ipcMain.on(GET_RENAME_FILE_NAME, handleReady)
    ipcMain.on(replyChannel, handleReply)
    window.on('close', handleClose)
    context?.renameCleanups.add(cancel)
  })
}

interface IUploaderConfigSnapshot {
  uploader: string
  configId: string
  configName: string
}

const getActiveUploaderConfigSnapshot = (options?: UploadOptions): IUploaderConfigSnapshot | null => {
  const resolved = resolveUploadOptions(picgo, options)
  if (resolved) {
    const config = resolved.config
    return config?._id ? { uploader: resolved.uploader, configId: config._id, configName: config._configName ?? '' } : null
  }
  const type = picgo.getConfig<string>('picBed.uploader') || picgo.getConfig<string>('picBed.current')
  if (!type) {
    return null
  }
  const config = picgo.getConfig<IStringKeyMap>(`picBed.${type}`)
  if (!config?._id || typeof config._id !== 'string') {
    return null
  }
  return {
    uploader: type,
    configId: config._id,
    configName: typeof config._configName === 'string' ? config._configName : ''
  }
}

const applyUploaderConfigSnapshot = (
  output: ImgInfo[],
  snapshot: IUploaderConfigSnapshot | null
) => {
  output.forEach((item) => {
    delete item._configId
    delete item._configName
    if (!snapshot || item.type !== snapshot.uploader) return
    item._configId = snapshot.configId
    item._configName = snapshot.configName
  })
}

/**
 * Determine which inputs from the original batch failed to produce a successful output.
 * Matches by origin (full path stored by PicGo core) with fallback to fileName (basename).
 */
const computeFailedInputs = (
  input: IUploadOption | undefined,
  output: ImgInfo[]
): Array<{ input: string, error: string }> => {
  if (!input || !Array.isArray(input) || input.length === 0) {
    return []
  }
  const inputPaths = input.filter((item): item is string => typeof item === 'string')
  if (inputPaths.length === 0) {
    return []
  }

  // Build index: full path → input, basename → [inputs with that basename]
  const inputByPath = new Map<string, string>()
  const inputByBasename = new Map<string, string[]>()
  for (const inputPath of inputPaths) {
    inputByPath.set(inputPath, inputPath)
    const basename = path.basename(inputPath)
    const entries = inputByBasename.get(basename) ?? []
    entries.push(inputPath)
    inputByBasename.set(basename, entries)
  }

  const succeeded = new Set<string>()
  for (const img of output) {
    if (!img.imgUrl) continue
    // Match by origin (full path stored by PicGo core)
    if (typeof img.origin === 'string' && img.origin.length > 0) {
      if (inputByPath.has(img.origin)) {
        succeeded.add(img.origin)
        continue
      }
    }
    // Fallback: match by fileName (basename)
    if (typeof img.fileName === 'string' && img.fileName.length > 0) {
      const candidates = inputByBasename.get(img.fileName)
      if (candidates && candidates.length > 0) {
        if (candidates.length === 1) {
          succeeded.add(candidates[0])
          continue
        }
        for (const candidate of candidates) {
          if (!succeeded.has(candidate)) {
            succeeded.add(candidate)
            break
          }
        }
      }
    }
  }

  return inputPaths
    .filter((inputPath) => !succeeded.has(inputPath))
    .map((inputPath) => ({
      input: inputPath,
      error: 'UPLOAD_TIMEOUT_OR_FAILED'
    }))
}

class Uploader {
  private readonly uploadTaskStorage = new AsyncLocalStorage<UploadTaskContext>()
  constructor () {
    this.init()
  }

  init () {
    picgo.on('notification', (message: IShowNotificationOption | undefined) => {
      if (!message) return
      showNotification(message)
    })

    picgo.on('uploadProgress', (progress: unknown) => {
      const context = this.uploadTaskStorage.getStore()
      if (!context?.active || !isAvailableWebContents(context.task.webContents)) return
      try {
        context.task.webContents.send('uploadProgress', progress)
      } catch (error: unknown) {
        logger.error(error)
      }
    })
    picgo.on('beforeTransform', () => {
      if (picgo.getConfig<boolean>('settings.uploadNotification')) {
        showNotification({
          title: T('UPLOAD_PROGRESS'),
          body: T('UPLOADING')
        })
      }
    })
    picgo.helper.beforeUploadPlugins.register('renameFn', {
      handle: async (ctx: IPicGo) => {
        const rename = ctx.getConfig<boolean>('settings.rename')
        const autoRename = ctx.getConfig<boolean>('settings.autoRename')
        if (autoRename || rename) {
          await Promise.all(ctx.output.map(async (item, index) => {
            let name: undefined | string | null
            let fileName: string | undefined
            if (autoRename) {
              fileName = dayjs().add(index, 'ms').format('YYYYMMDDHHmmssSSS') + item.extname
            } else {
              fileName = item.fileName
            }
            if (rename) {
              const window = windowManager.create(IWindowList.RENAME_WINDOW)!
              logger.info('wait for rename window ready...')
              name = await waitForRename(
                window,
                fileName,
                item.fileName,
                this.uploadTaskStorage.getStore()
              )
            }
            item.fileName = name || fileName
          }))
        }
      }
    })
  }

  private cleanupRenameListeners (context: UploadTaskContext) {
    for (const cleanup of [...context.renameCleanups]) {
      cleanup()
    }
    context.renameCleanups.clear()
  }

  private sendBatchResult (webContents: WebContents | undefined, result: UploadBatchResult) {
    if (!isAvailableWebContents(webContents)) return
    try {
      webContents.send(UPLOAD_BATCH_RESULT, result)
    } catch (error: unknown) {
      logger.error(error)
    }
  }

  /**
   * use electron's clipboard image to upload
   */
  async uploadWithBuildInClipboard (task: Omit<UploadTask, 'input'> = {}): Promise<ImgInfo[] | false> {
    const clipboardTask = { ...task, options: task.options && { ...task.options } }
    let filePath = ''
    try {
      const imgPath = getClipboardFilePathList()
      if (!imgPath.length) {
        const nativeImage = clipboard.readImage()
        if (nativeImage.isEmpty()) {
          return false
        }
        const buffer = nativeImage.toPNG()
        const baseDir = picgo.baseDir
        const fileName = `${dayjs().format('YYYYMMDDHHmmssSSS')}.png`
        filePath = path.join(baseDir, CLIPBOARD_IMAGE_FOLDER, fileName)
        await fse.ensureDir(path.dirname(filePath))
        await writeFile(filePath, buffer)
        return await this.upload({ ...clipboardTask, input: [filePath] })
      } else {
        return await this.upload({ ...clipboardTask, input: imgPath })
      }
    } catch (e: unknown) {
      logger.error(e)
      return false
    } finally {
      if (filePath) {
        try {
          await fse.unlink(filePath)
        } catch (e: unknown) {
          logger.error(e)
        }
      }
    }
  }

  /**
   * Retry failed uploads from a previous batch. Uses the original file paths
   * stored in the batch result. Calls picgo.upload directly (not this.upload)
   * so that the retry does not generate a new batch-id or duplicate batch result.
   */
  async retryFailedUploads (retryTask: RetryTask, webContents?: WebContents): Promise<UploadBatchResult> {
    const { batchId, failedInputs } = retryTask
    logger.info(`retrying ${failedInputs.length} failed uploads for batch ${batchId}`)

    if (failedInputs.length === 0) {
      return { batchId, success: [], failed: [] }
    }

    const startTime = Date.now()
    const privacyCheckRes = await privacyManager.check()
    if (!privacyCheckRes) {
      return {
        batchId,
        success: [],
        failed: failedInputs.map((input) => ({ input, error: 'PRIVACY_TIPS' }))
      }
    }

    const configSnapshot = getActiveUploaderConfigSnapshot(undefined)
    const type = picgo.getConfig<string>('picBed.uploader') || picgo.getConfig<string>('picBed.current')
    const canPinConfig = configSnapshot !== null &&
      Boolean(picgo.helper.uploader.get(configSnapshot.uploader)) &&
      picgo.uploaderConfig.getConfigList(configSnapshot.uploader).some(config =>
        config._id === configSnapshot.configId && isEqual(config, picgo.getConfig(`picBed.${configSnapshot.uploader}`))
      )
    const uploadOptions = canPinConfig
      ? { uploader: configSnapshot.uploader, configId: configSnapshot.configId }
      : undefined

    let output: ImgInfo[] | Error
    try {
      output = await picgo.upload(failedInputs, uploadOptions)
    } catch (e: unknown) {
      logger.error(e)
      return {
        batchId,
        success: [],
        failed: failedInputs.map((input) => ({ input, error: util.format(e instanceof Error ? e.message : e) }))
      }
    }

    if (!Array.isArray(output)) {
      return {
        batchId,
        success: [],
        failed: failedInputs.map((input) => ({ input, error: 'RETRY_FAILED' }))
      }
    }

    const successItems = output.filter((item: ImgInfo) => item.imgUrl)
    applyUploaderConfigSnapshot(successItems, canPinConfig ? configSnapshot : null)

    if (isAvailableWebContents(webContents)) {
      try {
        await dataReportManager.reportUploadData(webContents, {
          fromClipboard: false,
          duration: Date.now() - startTime,
          outputList: successItems
        })
      } catch (e: unknown) {
        logger.error(e)
      }
    }

    // Match succeeded files back to input paths
    const succeeded = new Set<string>()
    for (const img of successItems) {
      if (typeof img.origin === 'string' && img.origin.length > 0) {
        succeeded.add(img.origin)
      } else if (typeof img.fileName === 'string' && img.fileName.length > 0) {
        const candidate = failedInputs.find((p) => path.basename(p) === img.fileName && !succeeded.has(p))
        if (candidate) {
          succeeded.add(candidate)
        }
      }
    }

    const stillFailed = failedInputs
      .filter((inputPath) => !succeeded.has(inputPath))
      .map((inputPath) => ({ input: inputPath, error: 'RETRY_FAILED' }))

    return {
      batchId,
      success: successItems,
      failed: stillFailed
    }
  }

  async upload (task: UploadTask = {}): Promise<ImgInfo[] | false> {
    const capturedTask: UploadTask = { ...task, options: task.options && { ...task.options } }
    const hasExplicitInput = Array.isArray(capturedTask.input) && capturedTask.input.length > 0
    const batchId = hasExplicitInput ? generateBatchId() : null

    const context: UploadTaskContext = {
      active: true,
      renameCleanups: new Set(),
      task: capturedTask,
      batchId
    }
    return await this.uploadTaskStorage.run(context, async () => {
      try {
        const privacyCheckRes = await privacyManager.check()
        if (!privacyCheckRes) {
          throw Error(T('PRIVACY_TIPS'))
        }
        const startTime = Date.now()
        const configSnapshot = getActiveUploaderConfigSnapshot(capturedTask.options)
        const hasUploadSelector = Boolean(
          capturedTask.options?.uploader || capturedTask.options?.configId || capturedTask.options?.configName
        )
        const canPinConfig = configSnapshot !== null &&
          Boolean(picgo.helper.uploader.get(configSnapshot.uploader)) &&
          picgo.uploaderConfig.getConfigList(configSnapshot.uploader).some(config =>
            config._id === configSnapshot.configId && (hasUploadSelector || isEqual(config, picgo.getConfig(`picBed.${configSnapshot.uploader}`)))
          )
        const uploadOptions = canPinConfig
          ? { ...capturedTask.options, uploader: configSnapshot.uploader, configId: configSnapshot.configId }
          : capturedTask.options

        const output = await picgo.upload(capturedTask.input, uploadOptions)

        if (Array.isArray(output) && output.some((item: ImgInfo) => item.imgUrl)) {
          applyUploaderConfigSnapshot(output, canPinConfig || hasUploadSelector ? configSnapshot : null)

          if (context.active && isAvailableWebContents(capturedTask.webContents)) {
            try {
              await dataReportManager.reportUploadData(capturedTask.webContents, {
                fromClipboard: !hasExplicitInput,
                duration: Date.now() - startTime,
                outputList: output
              })
            } catch (e: unknown) {
              logger.error(e)
            }
          }

          // Compute and send batch result for uploads with explicit input
          if (batchId && hasExplicitInput) {
            const failedInputs = computeFailedInputs(capturedTask.input, output)
            const batchResult: UploadBatchResult = {
              batchId,
              success: output.filter(item => item.imgUrl),
              failed: failedInputs
            }
            this.sendBatchResult(capturedTask.webContents, batchResult)
          }

          return output.filter(item => item.imgUrl)
        }

        // All failed: report all inputs as failed
        if (batchId && hasExplicitInput && Array.isArray(capturedTask.input)) {
          const inputPaths = capturedTask.input.filter((item): item is string => typeof item === 'string')
          const batchResult: UploadBatchResult = {
            batchId,
            success: [],
            failed: inputPaths.map((inputPath) => ({ input: inputPath, error: 'UPLOAD_FAILED' }))
          }
          this.sendBatchResult(capturedTask.webContents, batchResult)
        }

        return false
      } catch (e: unknown) {
        logger.error(e)
        setTimeout(() => {
          showNotification({
            title: T('UPLOAD_FAILED'),
            body: util.format(e instanceof Error ? e.stack : e),
            clickToCopy: true
          })
        }, 500)

        // Report all inputs as failed on catastrophic error
        if (batchId && hasExplicitInput && Array.isArray(capturedTask.input)) {
          const inputPaths = capturedTask.input.filter((item): item is string => typeof item === 'string')
          const batchResult: UploadBatchResult = {
            batchId,
            success: [],
            failed: inputPaths.map((inputPath) => ({ input: inputPath, error: 'UPLOAD_FAILED' }))
          }
          this.sendBatchResult(capturedTask.webContents, batchResult)
        }

        return false
      } finally {
        context.active = false
        this.cleanupRenameListeners(context)
      }
    })
  }
}

export default new Uploader()
export type { UploadTask, UploadBatchResult, RetryTask } from './types'
