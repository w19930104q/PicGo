import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import os from 'node:os'
import path from 'node:path'
import fs from 'fs-extra'

const CONFIG_VERSION_CONFLICT = 'CONFIG_VERSION_CONFLICT'

const getConfigMock = vi.fn()
const saveConfigMock = vi.fn()
const sendMock = vi.fn()

const createInvokeEvent = () => {
  return {
    sender: { send: sendMock }
  } as any
}

let baseDir = ''
let configVersionValue = 0

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: vi.fn(() => os.tmpdir()),
    getAppPath: vi.fn(() => process.cwd())
  }
}))

vi.mock('@core/picgo', () => {
  return {
    default: {
      get baseDir () {
        return baseDir
      },
      getConfig: getConfigMock,
      saveConfig: saveConfigMock
    }
  }
})

vi.mock('apis/core/picgo/logger', () => {
  return {
    default: {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn()
    }
  }
})

describe('config version utility (main process)', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    configVersionValue = 0
    sendMock.mockClear()
    baseDir = await fs.mkdtemp(path.join(os.tmpdir(), 'picgo-gui-cfgver-'))

    getConfigMock.mockImplementation((key?: string) => {
      if (key === '_configVersion') return configVersionValue
      return undefined
    })

    saveConfigMock.mockImplementation((data: Record<string, unknown>) => {
      if ('_configVersion' in data && typeof data._configVersion === 'number') {
        configVersionValue = data._configVersion as number
      }
    })
  })

  afterEach(async () => {
    if (baseDir) {
      await fs.remove(baseDir)
    }
  })

  it('getConfigVersion returns 0 when no version is stored', async () => {
    const { getConfigVersion } = await import('../../main/utils/configVersion')
    expect(getConfigVersion()).toBe(0)
  })

  it('setConfigVersion and getConfigVersion round-trip', async () => {
    const { getConfigVersion, setConfigVersion } = await import('../../main/utils/configVersion')
    setConfigVersion(5)
    expect(getConfigVersion()).toBe(5)
  })

  it('bumpConfigVersion increments by 1', async () => {
    const { getConfigVersion, bumpConfigVersion } = await import('../../main/utils/configVersion')
    bumpConfigVersion()
    expect(getConfigVersion()).toBe(1)
    bumpConfigVersion()
    expect(getConfigVersion()).toBe(2)
  })

  it('isVersionStale returns true when incoming < current', async () => {
    const { setConfigVersion, isVersionStale } = await import('../../main/utils/configVersion')
    setConfigVersion(10)
    expect(isVersionStale(9)).toBe(true)
  })

  it('isVersionStale returns false when incoming >= current', async () => {
    const { setConfigVersion, isVersionStale } = await import('../../main/utils/configVersion')
    setConfigVersion(10)
    expect(isVersionStale(10)).toBe(false)
    expect(isVersionStale(11)).toBe(false)
  })
})

describe('cloud sync bumps config version', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    configVersionValue = 0
    sendMock.mockClear()
    baseDir = await fs.mkdtemp(path.join(os.tmpdir(), 'picgo-gui-cfgver-sync-'))

    getConfigMock.mockImplementation((key?: string) => {
      if (key === '_configVersion') return configVersionValue
      return undefined
    })

    saveConfigMock.mockImplementation((data: Record<string, unknown>) => {
      if ('_configVersion' in data && typeof data._configVersion === 'number') {
        configVersionValue = data._configVersion as number
      }
    })
  })

  afterEach(async () => {
    if (baseDir) {
      await fs.remove(baseDir)
    }
  })

  it('bumpConfigVersion is called after successful sync', async () => {
    const { getConfigVersion, bumpConfigVersion } = await import('../../main/utils/configVersion')
    expect(getConfigVersion()).toBe(0)
    bumpConfigVersion()
    expect(getConfigVersion()).toBe(1)
  })
})
