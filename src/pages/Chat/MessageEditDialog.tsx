import './MessageEditDialog.scss'
import { useRef } from 'react'
import { Dialog } from 'radix-ui'
import { Code2, ListFilter, Loader2, RotateCcw, SquarePen, X } from 'lucide-react'
import LocalDateField from '../../components/LocalDateField'

type Props = {
  textMessage: boolean
  content: string
  onContent: (content: string) => void
  time: string
  onTime: (time: string) => void
  mode: 'raw' | 'fields'
  fields: ReadonlyArray<{ key: string; value: string; tagName?: string; type: 'attr' | 'node' }>
  onField: (index: number, value: string) => void
  switchMode: () => void
  saving: boolean
  onClose: () => void
  onSave: () => void
}

export default function MessageEditDialog({
  textMessage, content, onContent, time, onTime, mode, fields, onField, switchMode, saving, onClose, onSave
}: Props) {
  const original = useRef(time)
  const label = textMessage ? '消息内容' : '消息源码'
  const validTime = time && new Date(time).getTime() > 0
  const empty = mode === 'raw' && !content.trim()
  return <Dialog.Root open onOpenChange={open => { if (!open && !saving) onClose() }}>
    <Dialog.Portal>
      <Dialog.Overlay className="modal-overlay message-compose-overlay">
        <Dialog.Content className="modal-content edit-message-modal" aria-describedby={undefined}
          aria-busy={saving} onPointerDownOutside={e => e.preventDefault()}
          onEscapeKeyDown={e => { if (saving || e.isComposing) e.preventDefault() }}
          onOpenAutoFocus={event => {
            const field = (event.target as HTMLElement).querySelector<HTMLElement>('.edit-message-textarea, .edit-xml-field input')
            if (field) { event.preventDefault(); field.focus({ preventScroll: true }) }
          }}>
          <header className="modal-header">
            <Dialog.Title asChild><h3><SquarePen size={17}/>{textMessage ? '修改消息' : '编辑消息'}</h3></Dialog.Title>
            <Dialog.Close type="button" disabled={saving} aria-label="关闭消息编辑" className="close-btn"><X size={17}/></Dialog.Close>
          </header>
          <div className="message-edit-body">
            <div className="message-edit-time">
              <div className="message-edit-label">
                <label htmlFor="message-edited-at">消息时间</label>
                {time !== original.current && <button type="button" className="message-time-reset"
                  disabled={saving} onClick={() => onTime(original.current)}>
                  <RotateCcw size={12}/>恢复原时间
                </button>}
              </div>
              <LocalDateField id="message-edited-at" label="消息时间" precision="second" value={time}
                onChange={onTime} disabled={saving} required/>
            </div>
            {mode === 'raw' ? (
              <label className="message-edit-copy">
                <span className="message-edit-label">{label}</span>
                <textarea className="edit-message-textarea" aria-label={label} spellCheck={false}
                  readOnly={saving} value={content} onChange={event => onContent(event.target.value)}
                  rows={textMessage ? 6 : 12} data-source={!textMessage}/>
              </label>
            ) : <div className="edit-xml-list">
              {fields.map((field, index) => <label key={index} className="edit-xml-field">
                <span className="message-edit-label"><span>{field.tagName && field.tagName + ' · '}{field.key}</span>
                  <small>{field.type === 'attr' ? '属性' : '文本内容'}</small>
                </span>
                <input type="text" readOnly={saving} value={field.value}
                  onChange={event => onField(index, event.target.value)}/>
              </label>)}
            </div>}
            {(!validTime || empty) && <span className="message-edit-warning" role="status">
              {!validTime ? '请填写完整的消息时间。' : '消息内容不能为空。'}
            </span>}
          </div>
          <footer className="modal-actions">
            {!textMessage && fields.length > 0 &&
              <button type="button" className="message-mode" disabled={saving} onClick={switchMode}>
                {mode === 'raw' ? <><ListFilter size={15}/>可视化编辑</> : <><Code2 size={15}/>源码编辑</>}
              </button>}
            <Dialog.Close type="button" disabled={saving} className="btn-secondary">取消</Dialog.Close>
            <button type="button" disabled={saving || !validTime || empty} className="btn-primary" onClick={onSave}>
              {saving ? <><Loader2 size={14} className="spin"/>保存中…</> : '保存'}
            </button>
          </footer>
        </Dialog.Content>
      </Dialog.Overlay>
    </Dialog.Portal>
  </Dialog.Root>
}
