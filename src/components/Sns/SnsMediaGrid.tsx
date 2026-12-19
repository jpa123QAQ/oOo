import { resolvePhoto, type MomentPhoto } from '../../utils/momentImage'
import React, { useState, useRef } from 'react'
import { Play, Download } from 'lucide-react'
import { LivePhotoIcon } from '../../components/LivePhotoIcon'
import { RefreshCw } from 'lucide-react'

interface SnsMedia {
    url: string
    thumb: string
    md5?: string
    token?: string
    key?: string
    thumbKey?: string
    encIdx?: string
    livePhoto?: {
        url: string
        thumb: string
        token?: string
        key?: string
        encIdx?: string
    }
}

interface SnsMediaGridProps {
    mediaList: SnsMedia[]
    postType?: number
    onPreview: (src: string, isVideo?: boolean, liveVideoPath?: string) => void
}

const isSnsVideoUrl = (url?: string): boolean => {
    if (!url) return false
    const lower = url.toLowerCase()
    return lower.includes('.mp4') || lower.includes('video')
}

const extractVideoFrame = async (videoPath: string): Promise<string> => {
    return new Promise((resolve, reject) => {
        const video = document.createElement('video')
        video.preload = 'auto'
        video.src = videoPath
        video.muted = true
        video.currentTime = 0 // Initial reset
        // video.crossOrigin = 'anonymous' // Not needed for file:// usually

        const onSeeked = () => {
            try {
                const canvas = document.createElement('canvas')
                canvas.width = video.videoWidth
                canvas.height = video.videoHeight
                const ctx = canvas.getContext('2d')
                if (ctx) {
                    ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
                    const dataUrl = canvas.toDataURL('image/jpeg', 0.8)
                    resolve(dataUrl)
                } else {
                    reject(new Error('Canvas context failed'))
                }
            } catch (e) {
                reject(e)
            } finally {
                // Cleanup
                video.removeEventListener('seeked', onSeeked)
                video.src = ''
                video.load()
            }
        }

        video.onloadedmetadata = () => {
            if (video.duration === Infinity || isNaN(video.duration)) {
                // Determine duration failed, try a fixed small offset
                video.currentTime = 1
            } else {
                video.currentTime = Math.max(0.1, video.duration / 2)
            }
        }

        video.onseeked = onSeeked

        video.onerror = (e) => {
            reject(new Error('Video load failed'))
        }
    })
}

const MediaItem = ({ media, postType, onPreview }: { media: SnsMedia; postType?: number; onPreview: (src: string, isVideo?: boolean, liveVideoPath?: string) => void }) => {
    const [error, setError] = useState(false)
    const photo=useRef<MomentPhoto|undefined>(undefined)
    const generation=useRef(0)
    const [thumbnailOnly,setThumbnailOnly]=useState(false)
    const [loading, setLoading] = useState(true)
    const retryCount = useRef(0)
    const [retryKey, setRetryKey] = useState(0)
    const [thumbSrc, setThumbSrc] = useState<string>('')
    const [videoPath, setVideoPath] = useState<string>('')
    const [liveVideoPath, setLiveVideoPath] = useState<string>('')
    const [isDecrypting, setIsDecrypting] = useState(false)
    const [isGeneratingCover, setIsGeneratingCover] = useState(false)

    const isVideo = isSnsVideoUrl(media.url)
    const isLive = !!media.livePhoto
    // type 7 的朋友圈媒体不需要解密，直接使用原始 URL
    const skipDecrypt = postType === 7

    const videoRetryOrFail = (status?: number) => {
        if (status !== 404 && status !== 410 && retryCount.current++ < 2) setRetryKey(k=>k+1)
        else setError(true)
    }

    const bestPhoto=async()=>{
        const id=generation.current
        const result=await resolvePhoto(media,window.electronAPI.sns.proxyImage,{
            skipKey:skipDecrypt,current:photo.current,cancelled:()=>generation.current!==id
        })
        if(generation.current!==id || !result)return
        photo.current=result
        setThumbnailOnly(result.quality==='thumbnail')
        return result
    }

    const handleRetry = (e: React.MouseEvent) => {
        e.stopPropagation()
        retryCount.current = 0
        setError(false)
        setRetryKey(k => k + 1)
    }

    // Simple effect to load image/decrypt
    React.useEffect(() => {
        let cancelled = false
        generation.current++
        photo.current=undefined
        setThumbnailOnly(false)
        setThumbSrc('')
        setVideoPath('')
        setLiveVideoPath('')
        setIsDecrypting(false)
        setLoading(true)
        setError(false)

        const load = async () => {
            try {
                if (!isVideo) {
                    const pic=await resolvePhoto(media,window.electronAPI.sns.proxyImage,{
                        skipKey:skipDecrypt,cancelled:()=>cancelled
                    })
                    if(cancelled)return
                    photo.current=pic
                    if(pic)setThumbSrc(pic.src)
                    else { setError(true);setLoading(false);return }

                    // Pre-load live photo video if needed
                    if (isLive && media.livePhoto?.url) {
                        window.electronAPI.sns.proxyImage({
                            url: media.livePhoto.url,
                            key: skipDecrypt ? undefined : (media.livePhoto.key || media.key)
                        }).then((res: any) => {
                            if (!cancelled && res.success && res.videoPath) {
                                setLiveVideoPath(`file://${res.videoPath.replace(/\\/g, '/')}`)
                            }
                        }).catch(() => { })
                    }
                    setLoading(false)
                } else {
                    // Video logic: Decrypt -> Extract Frame
                    setIsGeneratingCover(true)

                    // First check if we already have it decryptable? 
                    // Usually we need to call proxyImage with the video URL to decrypt it to cache
                    const result = await window.electronAPI.sns.proxyImage({
                        url: media.url,
                        key: skipDecrypt ? undefined : media.key
                    })

                    if (cancelled) return

                    if (result.success && result.videoPath) {
                        const localPath = `file://${result.videoPath.replace(/\\/g, '/')}`
                        setVideoPath(localPath)

                        try {
                            const coverDataUrl = await extractVideoFrame(localPath)
                            if (!cancelled) setThumbSrc(coverDataUrl)
                        } catch (err) {
                            console.error('Frame extraction failed', err)
                            // 封面提取失败，用视频路径作为 fallback，让 <video> 标签显示
                            if (!cancelled) setThumbSrc(localPath)
                        }
                    } else {
                        videoRetryOrFail(result.status)
                    }

                    setIsGeneratingCover(false)
                    setLoading(false)
                }
            } catch (e) {
                console.error(e)
                if (!cancelled) {
                    if (isVideo) {
                        videoRetryOrFail()
                    } else {
                        setError(true)
                    }
                    setLoading(false)
                    setIsGeneratingCover(false)
                }
            }
        }

        load()
        return () => { cancelled = true; generation.current++ }
    }, [media.url,media.thumb,media.thumbKey,media.key,media.livePhoto?.url,media.livePhoto?.key,isVideo,isLive,skipDecrypt,retryKey])

    const handlePreview = async (e: React.MouseEvent) => {
        e.stopPropagation()
        if (isVideo) {
            // Decrypt video on demand if not already
            if (!videoPath) {
                setIsDecrypting(true)
                try {
                    const res = await window.electronAPI.sns.proxyImage({
                        url: media.url,
                        key: skipDecrypt ? undefined : media.key
                    })
                    if (res.success && res.videoPath) {
                        const local = `file://${res.videoPath.replace(/\\/g, '/')}`
                        setVideoPath(local)
                        onPreview(local, true, undefined)
                    } else {
                        alert('视频解密失败')
                    }
                } catch (e) {
                    console.error(e)
                } finally {
                    setIsDecrypting(false)
                }
            } else {
                onPreview(videoPath, true, undefined)
            }
        } else {
            if(isDecrypting||!photo.current)return
            setIsDecrypting(true)
            const id=generation.current
            try{
                const best=await bestPhoto()
                if(best&&id===generation.current)onPreview(best.src,false,liveVideoPath)
            }finally{if(id===generation.current)setIsDecrypting(false)}
        }
    }

    const handleDownload = async (e: React.MouseEvent) => {
        e.stopPropagation()
        if(loading||isDecrypting)return
        if(!isVideo){
            const id=generation.current
            setIsDecrypting(true)
            try{
                const best=await bestPhoto()
                if(!best||generation.current!==id)return
                const extension=best.src.match(/^data:image\/(jpeg|png|webp|gif|bmp)/i)?.[1]||'jpg'
                const link=document.createElement('a')
                link.href=best.src
                link.download='朋友圈_'+Date.now()+(best.quality==='thumbnail'?'_缩略图':'')+'.'+extension
                link.click()
            }finally{if(generation.current===id)setIsDecrypting(false)}
            return
        }
        setLoading(true)
        try {
            const result = await window.electronAPI.sns.proxyImage({
                url: media.url,
                key: skipDecrypt ? undefined : media.key
            })

            if (result.success) {
                const link = document.createElement('a')
                link.download = `sns_media_${Date.now()}.${isVideo ? 'mp4' : 'jpg'}`

                if (result.dataUrl) {
                    link.href = result.dataUrl
                } else if (result.videoPath) {
                    // For local video files, we need to fetch as blob to force download behavior
                    // or just use the file protocol url if the browser supports it
                    try {
                        const response = await fetch(`file://${result.videoPath}`)
                        const blob = await response.blob()
                        const url = URL.createObjectURL(blob)
                        link.href = url
                        setTimeout(() => URL.revokeObjectURL(url), 60000)
                    } catch (err) {
                        console.error('Video fetch failed, falling back to direct link', err)
                        link.href = `file://${result.videoPath}`
                    }
                }

                document.body.appendChild(link)
                link.click()
                document.body.removeChild(link)
            } else {
                alert('下载失败: 无法获取资源')
            }
        } catch (e) {
            console.error('Download error:', e)
            alert('下载出错')
        } finally {
            setLoading(false)
        }
    }

    if (error) {
        return (
            <div className="sns-media-item failed-media" role="button" tabIndex={0} onClick={handleRetry} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();e.currentTarget.click()}}} title={isVideo?'视频暂不可用，点击重试':'原图和缩略图均未能打开，点击重试'}>
                <div className="failed-placeholder">
                    <RefreshCw size={18} />
                    <span>暂不可用</span><span>点击重试</span>
                </div>
            </div>
        )
    }

    return (
        <div
            className={`sns-media-item ${isDecrypting ? 'decrypting' : ''}`}
            onClick={handlePreview}
        >
            {(thumbSrc && !thumbSrc.startsWith('data:') && (thumbSrc.toLowerCase().endsWith('.mp4') || thumbSrc.includes('video'))) ? (
                <video
                    key={thumbSrc}
                    src={`${thumbSrc}#t=0.1`}
                    className="media-image"
                    preload="auto"
                    muted
                    playsInline
                    disablePictureInPicture
                    disableRemotePlayback
                    onLoadedMetadata={(e) => {
                        e.currentTarget.currentTime = 0.1
                    }}
                />
            ) : thumbSrc ? (
                <img
                    src={thumbSrc}
                    className="media-image"
                    loading="lazy"
                    onError={() => { if (!loading && !isVideo) setError(true) }}
                    alt=""
                />
            ) : null}

            {thumbnailOnly && <span className="media-badge" style={{bottom:4,left:4,top:'auto',fontSize:11}}>仅缩略图</span>}
            {((isDecrypting&&!isVideo)||isGeneratingCover) && (
                <div className="media-decrypting-mask">
                    <RefreshCw className="spin" size={24} />
                    <span>{isVideo?'读取视频':'读取原图'}</span>
                </div>
            )}

            {isVideo && (
                <div className="media-badge video">
                    {/* If we have a cover, show Play. If decrypting for preview, show spin. Generating cover has its own mask. */}
                    {isDecrypting ? <RefreshCw className="spin" size={16} /> : <Play size={16} fill="currentColor" />}
                </div>
            )}

            {isLive && !isVideo && (
                <div className="media-badge live">
                    <LivePhotoIcon size={16} />
                </div>
            )}

            <div className="media-download-btn" onClick={handleDownload} title="下载">
                <Download size={16} />
            </div>
        </div>
    )
}

export const SnsMediaGrid: React.FC<SnsMediaGridProps> = ({ mediaList, postType, onPreview }) => {
    if (!mediaList || mediaList.length === 0) return null

    const count = mediaList.length
    let gridClass = ''

    if (count === 1) gridClass = 'grid-1'
    else if (count === 2) gridClass = 'grid-2'
    else if (count === 3) gridClass = 'grid-3'
    else if (count === 4) gridClass = 'grid-4' // 2x2
    else if (count <= 6) gridClass = 'grid-6' // 3 cols
    else gridClass = 'grid-9' // 3x3

    return (
        <div className={`sns-media-grid ${gridClass}`}>
            {mediaList.map((media, idx) => (
                <MediaItem key={idx} media={media} postType={postType} onPreview={onPreview} />
            ))}
        </div>
    )
}
