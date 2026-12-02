import type { IConfig } from 'picgo'
import { getConfig, getPicBeds, saveConfig } from '@/utils/dataSender'
import { setConfigVersion } from '@/utils/configVersionStore'

export const appConfigAdapter = {
  async getAppConfig (): Promise<IConfig | undefined> {
    const config = await getConfig<IConfig & { _configVersion?: number }>()
    if (config && typeof config._configVersion === 'number') {
      setConfigVersion(config._configVersion)
    }
    const { _configVersion: _, ...rest } = (config ?? {}) as IConfig & { _configVersion?: number }
    return Object.keys(rest).length > 0 ? (rest as IConfig) : undefined
  },
  getPicBeds () {
    return getPicBeds()
  },
  saveConfig
}
