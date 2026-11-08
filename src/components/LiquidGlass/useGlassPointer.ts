import { useCallback, useRef } from 'react'
import { bindGlassPointer, type GlassDeformation } from './glassPointer'

/** A callback ref also binds correctly when a toast appears after an empty render. */
export function useGlassPointer(enabled: boolean, deformation: GlassDeformation = 'fluid') {
    const cleanup = useRef<(() => void) | null>(null)
    return useCallback((node: HTMLDivElement | null) => {
        cleanup.current?.()
        cleanup.current = node && enabled ? bindGlassPointer(node, deformation) : null
    }, [enabled, deformation])
}
