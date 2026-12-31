import { useEffect, useState } from 'react'

function openBackdrop(sourceId: string) {
    const dpr = window.devicePixelRatio || 1
    const captureW = Math.round(window.screen.width * dpr)
    const captureH = Math.round(window.screen.height * dpr)
    return navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
            // Electron 专有约束：按 sourceId 采集屏幕，无需用户手势
            mandatory: {
                chromeMediaSource: 'desktop',
                chromeMediaSourceId: sourceId,
                minWidth: captureW,
                maxWidth: captureW,
                minHeight: captureH,
                maxHeight: captureH,
                maxFrameRate: 60
            }
        }
    } as unknown as MediaStreamConstraints)
}

function stop(stream: MediaStream) {
    for (const track of stream.getTracks()) track.stop()
}

/** One fallback stream per visible source, independent of delivery and fade timers.
 * A pending media request cannot be aborted, so discard late or hidden results. */
export function watchVisibleBackdrop(
    open: () => Promise<MediaStream>,
    update: (stream: MediaStream | null) => void
) {
    let current: MediaStream | null = null
    let pending = false
    let disposed = false
    let generation = 0

    // A display change can end the stream while the popup remains visible.
    // Release it once. The next visibility cycle can open the new source.
    const release = () => {
        if (!current) return
        const stream = current
        current = null
        stream.removeEventListener?.('inactive', release)
        stop(stream)
        if (!disposed) update(null)
    }
    const sync = async () => {
        if (disposed) return
        if (document.hidden) {
            generation++
            release()
            return
        }
        if (pending || current) return
        pending = true
        const token = generation
        try {
            const stream = await open()
            if (disposed || document.hidden || token !== generation || stream.active === false) {
                stop(stream)
                return
            }
            current = stream
            stream.addEventListener?.("inactive", release)
            update(stream)
        } catch {
            // The toast remains usable with its CSS material.
        } finally {
            pending = false
            if (!disposed && !document.hidden && token !== generation) void sync()
        }
    }
    document.addEventListener('visibilitychange', sync)
    void sync()
    return () => {
        disposed = true
        document.removeEventListener('visibilitychange', sync)
        release()
    }
}

export function useNotificationStream(sourceId: string | null) {
    const [active, setActive] = useState<{ id: string; stream: MediaStream } | null>(null)
    useEffect(() => {
        setActive(null)
        if (!sourceId) return
        return watchVisibleBackdrop(() => openBackdrop(sourceId), stream => {
            if (stream) {
                for (const track of stream.getVideoTracks()) track.contentHint = 'motion'
            }
            setActive(stream ? { id: sourceId, stream } : null)
        })
    }, [sourceId])
    return active && active.id === sourceId && active.stream.active ? active.stream : null
}
