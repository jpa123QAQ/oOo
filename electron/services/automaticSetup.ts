export type SetupProgress = { stage: 'db' | 'key' | 'image' | 'connect' | 'done'; message: string }
type KeyResult = { success: boolean; key?: string; accountId?: string; dbPath?: string; error?: string; warning?: string }
type ImageResult = { success: boolean; aesKey?: string; xorKey?: number; verified?: boolean }
export interface SetupDependencies {
  get(name: string): any
  set(name: string, value: any): void | Promise<void>
  resolve(dbPath: string, accountId: string): string | null
  discoveryRoot(dbPath: string): string
  databaseKey(dbPath: string, accountId: string, status: (message: string) => void): Promise<KeyResult>
  imageKey(accountDir: string, accountId: string, status: (message: string) => void): Promise<ImageResult>
  imageMemory(accountDir: string, status: (message: string) => void): Promise<ImageResult>
  test(accountDir: string, key: string): Promise<{ success: boolean; error?: string }>
  connect(): Promise<{ success: boolean; error?: string }>
}

/** Validate before committing. Security preferences are deliberately outside this transaction. */
export async function automaticSetup(deps: SetupDependencies, options: { addAccount?: boolean; signal?: AbortSignal; progress?: (value: SetupProgress) => void } = {}) {
  const keys = ['dbPath', 'myAccountId', 'decryptKey', 'imageAesKey', 'imageXorKey', 'accountConfigs', 'onboardingDone']
  const previous = Object.fromEntries(keys.map(key => [key, deps.get(key)]))
  let committed = false
  const active = () => { if (options.signal?.aborted) throw Error('自动配置已取消') }
  const progress = (stage: SetupProgress['stage'], message: string) => { active(); options.progress?.({ stage, message }) }
  try {
    progress('db', '正在自动识别微信数据目录…')
    let dbPath = String(previous.dbPath || ''), accountId = String(previous.myAccountId || ''), key = String(previous.decryptKey || ''), warning = ''
    let accountDir = accountId && dbPath ? deps.resolve(dbPath, accountId) : null
    let verified = false
    if (!options.addAccount && accountDir && /^[a-f0-9]{64}$/i.test(key)) {
      progress('key', '正在验证已保存的账号连接…')
      verified = (await deps.test(accountDir, key)).success
    }
    if (!verified) {
      progress('key', '正在只读检测当前登录账号，无需填写账号或密钥…')
      const found = await deps.databaseKey(deps.discoveryRoot(dbPath), options.addAccount ? '' : accountId, message => progress('key', message))
      active()
      if (!found.success || !/^[a-f0-9]{64}$/i.test(found.key || '') || !found.accountId || !found.dbPath) throw Error(found.error || '未能识别已登录账号，请保持微信登录，程序稍后可自动重试')
      dbPath = found.dbPath; accountId = found.accountId; key = found.key!; warning = found.warning || ''
      accountDir = deps.resolve(dbPath, accountId)
      if (!accountDir) throw Error('自动识别的账号目录不可用')
      let checked = await deps.test(accountDir, key)
      for (let attempt = 0; !checked.success && attempt < 2; attempt++) {
        progress('key', '正在等待数据库完成写入并自动复验…')
        await new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1))); active()
        checked = await deps.test(accountDir, key)
      }
      if (!checked.success) throw Error('账号连接验证未完成：' + (checked.error || '数据库暂时不可读'))
    }
    active()
    progress('image', '正在自动获取并校验图片密钥…')
    let image = await deps.imageKey(accountDir!, accountId, message => progress('image', message))
    if (!image.success || !image.verified) image = await deps.imageMemory(accountDir!, message => progress('image', message))
    active()
    const imageReady = image.success && image.verified === true && !!image.aesKey && Number.isInteger(image.xorKey) && image.xorKey! >= 0 && image.xorKey! <= 255
    const existing = previous.accountConfigs?.[accountId] || {}
    const aesKey = imageReady ? image.aesKey! : String(existing.imageAesKey || (accountId === previous.myAccountId ? previous.imageAesKey : '') || '')
    const xorKey = imageReady ? image.xorKey! : existing.imageXorKey ?? (accountId === previous.myAccountId ? previous.imageXorKey : 0) ?? 0
    if (!imageReady) warning = [warning, '当前没有可验证的图片缓存，打开图片时会继续自动补取密钥'].filter(Boolean).join('；')
    progress('connect', '验证通过，正在保存账号并建立连接…')
    committed = true
    const values = { dbPath, myAccountId: accountId, decryptKey: key, imageAesKey: aesKey, imageXorKey: xorKey, accountConfigs: { ...previous.accountConfigs, [accountId]: { ...existing, decryptKey: key, imageAesKey: aesKey, imageXorKey: xorKey, updatedAt: Date.now() } } }
    for (const [name, value] of Object.entries(values)) { active(); await deps.set(name, value) }
    const connected = await deps.connect()
    if (!connected.success) throw Error(connected.error || '正式连接未能建立')
    active(); await deps.set('onboardingDone', true)
    progress('done', '自动配置完成，正在进入主界面…')
    return { success: true, dbPath, accountId, imageReady, warning }
  } catch (error) {
    if (committed) {
      for (const name of keys) await deps.set(name, previous[name])
      try { await deps.connect() } catch { /* Preserve the last usable configuration. */ }
    }
    return { success: false, error: String((error as Error)?.message || error).replace(/\b[a-f0-9]{32,}\b/gi, '[已隐藏]') }
  }
}
