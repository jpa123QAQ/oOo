import type { ElectronAPI } from '../types/electron'

/** Config changes close the old handle. Always connect after the last write. */
export async function saveAndConnectDatabase(api: Pick<ElectronAPI, 'config' | 'chat'>, dbPath: string, accountId: string, key: string) {
  const directory = dbPath.trim(), account = accountId.trim(), secret = key.trim()
  if (!directory || !account || !/^[a-f0-9]{64}$/i.test(secret)) return { success: false, error: '请填写有效的数据库目录、账号 ID 和 64 位十六进制密钥' }
  await api.config.set('dbPath', directory)
  await api.config.set('myAccountId', account)
  await api.config.set('decryptKey', secret)
  return api.chat.connect()
}
