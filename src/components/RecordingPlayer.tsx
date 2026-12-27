import { Maximize, Minimize, Pause, Play, Volume2, VolumeX } from 'lucide-react'
import { useEffect, useImperativeHandle, useRef, useState, type ComponentProps } from 'react'
import { Button } from './ui/button'
import '@/styles/recording.css'

type PlayerProps = Pick<
  ComponentProps<'video'>,
  'ref' | 'src' | 'aria-label' | 'autoPlay' | 'muted' | 'onLoadedMetadata' | 'onTimeUpdate' | 'onRateChange' | 'onError'
> & {
  offset?: number
}

function clock(seconds: number) {
  const n = Math.floor(seconds)
  const two = (value: number) => String(value).padStart(2, '0')
  return (n >= 3600 ? Math.floor(n / 3600) + ':' : '') + two(Math.floor(n / 60) % 60) + ':' + two(n % 60)
}

export default function RecordingPlayer({ ref, src, offset, onTimeUpdate, onLoadedMetadata, ...props }: PlayerProps) {
  const video = useRef<HTMLVideoElement>(null)
  useImperativeHandle(ref, () => video.current!, [])
  const root = useRef<HTMLDivElement>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [buffered, setBuffered] = useState(0)
  const length = duration || Math.max(buffered, time)
  const [full, setFull] = useState(false)
  const [sound, setSound] = useState(false)
  const [volume, setVolume] = useState(props.muted ? 0 : 1)
  const [issue, setIssue] = useState('')
  // Local files can fire loadedmetadata before a lazy subtree is committed.
  // Start loading only after React has attached the media handlers.
  useEffect(() => {
    const el = video.current
    if (el && src && el.getAttribute('src') !== src) el.src = src
  }, [src])
  useEffect(() => {
    const el = video.current
    if (!el || offset === undefined) return
    const seek = () => {
      el.currentTime = Number.isFinite(el.duration) ? Math.min(offset, el.duration) : offset
    }
    if (el.readyState >= 1) seek()
    else el.addEventListener('loadedmetadata', seek, { once: true })
    return () => el.removeEventListener('loadedmetadata', seek)
  }, [offset, src])
  useEffect(() => {
    const changed = () => setFull(document.fullscreenElement === root.current)
    document.addEventListener('fullscreenchange', changed)
    return () => document.removeEventListener('fullscreenchange', changed)
  }, [])
  function toggle() {
    const el = video.current
    if (!el) return
    setIssue('')
    if (!el.paused) el.pause()
    else
      void el.play().catch((e: unknown) => {
        if (!(e instanceof DOMException && e.name === 'AbortError')) setIssue('无法播放录屏，请重新打开后再试。')
      })
  }
  function seek(value: number) {
    const el = video.current
    if (!el) return
    el.currentTime = Math.max(0, Math.min(duration || Infinity, value))
    setTime(el.currentTime)
  }
  function updateRange(el: HTMLVideoElement) {
    // Some WebM files report infinite duration and seekable.end(). Keep the
    // loaded part scrubbable without presenting a buffer as the total length.
    if (Number.isFinite(el.duration)) setDuration(el.duration)
    else if (el.buffered.length) setBuffered(el.buffered.end(el.buffered.length - 1))
  }
  function fullscreen() {
    setIssue('')
    const change = full ? document.exitFullscreen() : root.current?.requestFullscreen()
    void change?.catch(() => setIssue('当前窗口不支持全屏。'))
  }
  const playLabel = playing ? '暂停录屏' : '播放录屏'
  const fullLabel = full ? '退出全屏' : '全屏播放'
  const soundLabel = volume > 0 ? '静音' : '取消静音'
  const total = duration ? clock(duration) : '--:--'
  return (
    <div className="recording-player" ref={root}>
      <video
        {...props}
        ref={video}
        playsInline
        preload="metadata"
        onClick={toggle}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onLoadedMetadata={(e) => {
          const el = e.currentTarget as HTMLVideoElement & { audioTracks?: { length: number } }
          setSound(el.audioTracks?.length !== 0)
          updateRange(el)
          onLoadedMetadata?.(e)
        }}
        onDurationChange={(e) => updateRange(e.currentTarget)}
        onProgress={(e) => updateRange(e.currentTarget)}
        onSeeking={(e) => setTime(e.currentTarget.currentTime)}
        onTimeUpdate={(e) => {
          if (!duration) updateRange(e.currentTarget)
          setTime(e.currentTarget.currentTime)
          onTimeUpdate?.(e)
        }}
        onVolumeChange={({ currentTarget: el }) => setVolume(el.muted ? 0 : el.volume)}
      />
      <div className="playback-bar" role="group" aria-label="录屏播放控制">
        <Button size="icon-xs" variant="ghost" title={playLabel} aria-label={playLabel} onClick={toggle}>
          {playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
        </Button>
        <input
          className="playback-seek"
          type="range"
          aria-label="录屏进度"
          aria-valuetext={clock(time) + ' / ' + total}
          min={0}
          max={length || 1}
          disabled={!length}
          step="any"
          value={Math.min(time, length)}
          style={{ backgroundSize: (length ? Math.min(time / length, 1) * 100 : 0) + '% 3px, 100% 3px' }}
          onChange={(e) => seek(e.target.valueAsNumber)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
              e.preventDefault()
              seek(time + (e.key === 'ArrowRight' ? 1 : -1))
            }
          }}
        />
        <span className="playback-clock">
          {clock(time)}
          <span> / {total}</span>
        </span>
        {sound && (
          <div className="playback-sound">
            <Button
              size="icon-xs"
              variant="ghost"
              title={soundLabel}
              aria-label={soundLabel}
              onClick={() => {
                const el = video.current
                if (!el) return
                if (!el.volume) el.volume = 1
                el.muted = volume > 0
                setVolume(el.muted ? 0 : el.volume)
              }}
            >
              {volume > 0 ? <Volume2 /> : <VolumeX />}
            </Button>
            <input
              aria-label="录屏音量"
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={volume}
              onChange={(e) => {
                const el = video.current
                if (!el) return
                el.volume = e.target.valueAsNumber
                el.muted = el.volume === 0
                setVolume(el.volume)
              }}
            />
          </div>
        )}
        {document.fullscreenEnabled && (
          <Button size="icon-xs" variant="ghost" title={fullLabel} aria-label={fullLabel} onClick={fullscreen}>
            {full ? <Minimize /> : <Maximize />}
          </Button>
        )}
      </div>
      {issue && <p role="status">{issue}</p>}
    </div>
  )
}
