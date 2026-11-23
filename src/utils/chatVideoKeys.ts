/** The packed cache filename and the original and transcoded hashes can differ. */
export function chatVideoKeys(preferred?: string, content?: string): string[] {
  const keys = new Set<string>()
  const add = (value?: string) => {
    const token = value?.trim().toLowerCase()
    if (token && /^[a-f0-9]{16,64}(?:_raw)?$/.test(token)) keys.add(token)
  }
  add(preferred)
  const xml = content?.slice(0, 16384) || ''
  const tag = /<videomsg\b[^>]*>/i.exec(xml)?.[0]
  if (tag) {
    for (const match of tag.matchAll(/\s(?:rawmd5|md5|newmd5|originsourcemd5)\s*=\s*['"]([a-f0-9]{32})['"]/gi)) add(match[1])
  }
  add(/<md5>\s*([a-f0-9]{32})\s*<\/md5>/i.exec(xml)?.[1])
  return [...keys]
}
