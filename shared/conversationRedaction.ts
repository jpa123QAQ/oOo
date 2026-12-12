export function redactConversationText(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/\b(?:accountId|wxid)_[a-z0-9_-]+\b/gi, '[账号]')
    .replace(/https?:\/\/\S+|www\.\S+/gi, '[链接]')
    .replace(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi, '[邮箱]')
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '[地址]')
    .replace(/(?:[a-zA-Z]:\\|\\\\)[^<>"|?*\r\n，。！？；]+/g, '[路径]')
    .replace(/(?:^|\s)\/(?:[^<>\r\n，。！？；/]+\/){1,}[^<>\r\n，。！？；]*/g, ' [路径]')
    .replace(/@[^\s，。！？；：,.!?;:]{1,32}/g, '@[用户]')
    .replace(/(?<!\d)(?:\+?86[-\s]?)?1[3-9]\d{9}(?!\d)/g, '[电话]')
    .replace(/(?<!\d)\d{7,}(?!\d)/g, '[编号]')
    .replace(/\s+/g, ' ')
    .trim()
}
