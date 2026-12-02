const store: { version: number } = { version: 0 }

export function getConfigVersion(): number {
  return store.version
}

export function setConfigVersion(version: number): void {
  store.version = version
}
