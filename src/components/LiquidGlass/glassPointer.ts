export type GlassDeformation = 'fluid' | 'press' | 'none'

/** Event-driven optics: at most one update per frame, and no idle render loop. */
export function bindGlassPointer(element: HTMLElement, deformation: GlassDeformation = 'fluid') {
    const view = element.ownerDocument.defaultView!
    const doc = element.ownerDocument
    const reduced = view.matchMedia('(prefers-reduced-motion: reduce)')
    let frame = 0
    let rect: DOMRect | null = null
    let pending: { x: number; y: number } | null = null
    let pressed: number | null = null
    const originalOrigin = element.style.transformOrigin
    const set = (name: string, value: string) => {
        if (element.style.getPropertyValue(name) !== value) element.style.setProperty(name, value)
    }
    const invalidate = () => { rect = null }
    const measure = () => (rect ||= element.getBoundingClientRect())
    const cancelFrame = () => {
        if (frame) view.cancelAnimationFrame(frame)
        frame = 0
        pending = null
    }
    const resetMotion = () => {
        pressed = null
        view.removeEventListener('pointerup', release)
        view.removeEventListener('pointercancel', release)
        for (const [key, value] of Object.entries({ '--fluid-tx': '0px', '--fluid-ty': '0px', '--fluid-sx': '1', '--fluid-sy': '1', '--notify-press': '1' })) set(key, value)
        element.style.transformOrigin = originalOrigin
    }
    const reset = () => {
        cancelFrame()
        resetMotion()
        set('--light-x', '38%')
        set('--light-y', '0%')
        set('--reflection-angle', '135deg')
        set('--rim-energy', '.64')
        set('--counterlight-x', '66%')
        set('--counterlight-y', '100%')
        invalidate()
    }
    function release(event: PointerEvent) {
        if (pressed !== null && event.pointerId !== pressed) return
        cancelFrame()
        resetMotion()
        if (!(event.target instanceof view.Node) || !element.contains(event.target)) reset()
    }
    const eligible = (event: PointerEvent) => event.isPrimary !== false && !doc.hidden && !reduced.matches
    const schedule = (event: PointerEvent) => {
        pending = { x: event.clientX, y: event.clientY }
        if (frame) return
        frame = view.requestAnimationFrame(() => {
            frame = 0
            if (!pending || doc.hidden || reduced.matches) return
            const bounds = measure()
            if (!bounds.width || !bounds.height) return
            const x = Math.max(0, Math.min(1, (pending.x - bounds.left) / bounds.width))
            const y = Math.max(0, Math.min(1, (pending.y - bounds.top) / bounds.height))
            // The lit arc brightens at grazing angles, including at the rounded
            // corners. Smooth the falloff without polling after the last event.
            const u = Math.abs(x * 2 - 1)
            const v = Math.abs(y * 2 - 1)
            const edge = 1 - (1 - u * u) * (1 - v * v)
            const energy = .24 + .76 * edge * edge * (3 - 2 * edge)
            set('--rim-energy', energy.toFixed(2))
            set('--light-x', `${(x * 100).toFixed(2)}%`)
            set('--light-y', `${(y * 100).toFixed(2)}%`)
            set('--reflection-angle', `${(103 + x * 58 + y * 17).toFixed(1)}deg`)
            set('--counterlight-x', `${(96 - x * 86).toFixed(1)}%`)
            set('--counterlight-y', `${(102 - y * 100).toFixed(1)}%`)
            if (pressed !== null && deformation === 'fluid') {
                set('--fluid-tx', `${((x - .5) * 8).toFixed(2)}px`)
                set('--fluid-ty', `${((y - .5) * 6).toFixed(2)}px`)
                element.style.transformOrigin = `${(1 - x) * 100}% ${(1 - y) * 100}%`
            }
        })
    }
    const move = (event: PointerEvent) => {
        if (!eligible(event)) return
        if (pressed !== null && event.pointerId !== pressed) return
        if (pressed !== null && !(event.buttons & 1)) resetMotion()
        schedule(event)
    }
    const down = (event: PointerEvent) => {
        if (!eligible(event) || event.button !== 0 || pressed !== null) return
        if (event.target instanceof view.Element && event.target.closest('input,textarea,select,[contenteditable="true"],.notification-close')) return
        invalidate()
        measure() // Measure before deformation, then reuse until layout changes.
        pressed = event.pointerId
        if (deformation === 'fluid') { set('--fluid-sx', '1.025'); set('--fluid-sy', '.96') }
        if (deformation === 'press') set('--notify-press', '.975')
        view.addEventListener('pointerup', release)
        view.addEventListener('pointercancel', release)
        schedule(event)
    }
    const observer = new ResizeObserver(invalidate)
    observer.observe(element)
    element.addEventListener('pointerenter', move)
    element.addEventListener('pointermove', move)
    element.addEventListener('pointerdown', down)
    element.addEventListener('pointerleave', reset)
    view.addEventListener('blur', reset)
    view.addEventListener('resize', invalidate)
    view.addEventListener('scroll', invalidate, true)
    doc.addEventListener('visibilitychange', reset)
    reduced.addEventListener('change', reset)
    return () => {
        reset()
        observer.disconnect()
        element.removeEventListener('pointerenter', move)
        element.removeEventListener('pointermove', move)
        element.removeEventListener('pointerdown', down)
        element.removeEventListener('pointerleave', reset)
        view.removeEventListener('blur', reset)
        view.removeEventListener('resize', invalidate)
        view.removeEventListener('scroll', invalidate, true)
        doc.removeEventListener('visibilitychange', reset)
        reduced.removeEventListener('change', reset)
    }
}
