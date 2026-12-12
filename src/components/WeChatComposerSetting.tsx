import { useState } from 'react'
import { setShowWeChatComposer } from '../services/config'
import { useShowWeChatComposer } from '../services/useShowWeChatComposer'

export default function WeChatComposerSetting() {
  const visible = useShowWeChatComposer()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(false)

  const change = async (next: boolean) => {
    setSaving(true)
    setError(false)
    try {
      await setShowWeChatComposer(next)
    } catch {
      setError(true)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="form-group">
      <label htmlFor="wechat-composer-toggle">微信聊天发送</label>
      <span id="wechat-composer-hint" className="form-hint">控制聊天页底部的连接微信和发送入口。</span>
      <div className="log-toggle-line">
        <span className="log-status" role="status">
          {saving ? '保存中…' : visible === undefined ? '读取中…' : visible ? '已开启' : '已隐藏'}
        </span>
        <label className="switch" htmlFor="wechat-composer-toggle">
          <input
            id="wechat-composer-toggle"
            className="switch-input"
            type="checkbox"
            role="switch"
            aria-label="微信聊天发送"
            aria-describedby="wechat-composer-hint"
            checked={visible === true}
            disabled={saving || visible === undefined}
            onChange={event => void change(event.currentTarget.checked)}
          />
          <span className="switch-slider" />
        </label>
      </div>
      {error && <span className="form-hint" role="alert">设置未能保存，请重试。</span>}
    </div>
  )
}
