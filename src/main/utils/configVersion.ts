import picgo from '@core/picgo'
import logger from 'apis/core/picgo/logger'

const CONFIG_VERSION_KEY = '_configVersion'

export function getConfigVersion(): number {
  const version = picgo.getConfig<number>(CONFIG_VERSION_KEY)
  if (typeof version === 'number' && Number.isFinite(version) && version >= 0) {
    return version
  }
  return 0
}

export function setConfigVersion(version: number): void {
  picgo.saveConfig({ [CONFIG_VERSION_KEY]: version })
}

export function bumpConfigVersion(): number {
  const next = getConfigVersion() + 1
  setConfigVersion(next)
  logger.info(`[config-version] bumped to ${next}`)
  return next
}

export function isVersionStale(incomingVersion: number): boolean {
  const current = getConfigVersion()
  return incomingVersion < current
}
