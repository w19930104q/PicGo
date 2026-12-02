import { appConfigAdapter } from '@/adapters/app-config'
import {
  buildProviderSummaries,
  normalizeAppConfig,
  normalizePicBedList,
  resolveDefaultPicBed
} from '@/store/utils'
import type {
  PicGoCloudLoginStatus
} from './app-store'
import {
  useAppStore
} from './app-store'

import { getConfigVersion, setConfigVersion } from '@/utils/configVersionStore'

export const appActions = {
  async refreshAppConfig () {
    const config = await appConfigAdapter.getAppConfig()
    const picBeds = useAppStore.getState().picBeds
    const normalizedConfig = normalizeAppConfig(config ?? null, picBeds)
    const version = getConfigVersion()

    useAppStore.setState((state) => {
      state.appConfig = normalizedConfig
      state.defaultPicBed = resolveDefaultPicBed(config ?? null)
      state.providers = buildProviderSummaries(picBeds, normalizedConfig)
      state.configVersion = version
    })
  },
  async refreshPicBeds () {
    const picBeds = await appConfigAdapter.getPicBeds()

    useAppStore.setState((state) => {
      state.picBeds = picBeds

      if (state.appConfig) {
        state.appConfig.picBed.list = normalizePicBedList(state.appConfig, picBeds)
      }

      state.providers = buildProviderSummaries(picBeds, state.appConfig)
    })
  },
  async hydrateAppState () {
    const [config, picBeds] = await Promise.all([
      appConfigAdapter.getAppConfig(),
      appConfigAdapter.getPicBeds()
    ])
    const normalizedConfig = normalizeAppConfig(config ?? null, picBeds)
    const version = getConfigVersion()
    useAppStore.setState((state) => {
      state.appConfig = normalizedConfig
      state.defaultPicBed = resolveDefaultPicBed(config ?? null)
      state.picBeds = picBeds
      state.providers = buildProviderSummaries(picBeds, normalizedConfig)
      state.hasHydrated = true
      state.configVersion = version
    })
  },
  async ensureHydrated () {
    if (useAppStore.getState().hasHydrated) {
      return
    }

    await appActions.hydrateAppState()
  },
  async ensureSettingsHydrated () {
    if (useAppStore.getState().hasSettingsHydrated) {
      return
    }

    await appActions.ensureHydrated()

    useAppStore.setState((state) => {
      state.hasSettingsHydrated = true
    })
  },
  async setDefaultPicBed (type: string) {
    await appConfigAdapter.saveConfig({
      'picBed.current': type,
      'picBed.uploader': type
    })
    await appActions.hydrateAppState()
  },
  bumpConfigVersion () {
    const next = useAppStore.getState().configVersion + 1
    setConfigVersion(next)
    useAppStore.setState((state) => {
      state.configVersion = next
    })
  },
  setConfigVersionFromSync (version: number) {
    setConfigVersion(version)
    useAppStore.setState((state) => {
      state.configVersion = version
    })
  },
  setPicGoCloudLoginStatus (status: PicGoCloudLoginStatus) {
    useAppStore.setState((state) => {
      state.picgoCloud.loginStatus = status
    })
  },
  setPicGoCloudLoginError (error: string | null) {
    useAppStore.setState((state) => {
      state.picgoCloud.loginError = error
    })
  },
  setPicGoCloudHasAgreedToTermsAndPrivacy (hasAgreed: boolean) {
    useAppStore.setState((state) => {
      state.picgoCloud.hasAgreedToTermsAndPrivacy = hasAgreed
    })
  }
}
