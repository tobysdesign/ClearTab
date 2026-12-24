import { useState, useRef, useCallback, useEffect } from 'react'
import { isExtension, saveAudioToExtensionStorage, getEnvironmentConfig } from '@/lib/chrome-extension-utils'
import { apiFetch } from '@/lib/api-fetch'
import { getDemoAudio } from '@/lib/demo/mode'
import { getTranscriptionConfig, type TranscriptionEngine } from '@/lib/transcription-config'
import { runTranscription } from '@/lib/transcription/run'
import type { LocalProgress } from '@/lib/transcription/local'

export type RecordingState = 'idle' | 'requesting-permission' | 'permission-denied' | 'recording' | 'paused' | 'processing'

interface UseAudioRecorderOptions {
  onTranscriptionComplete?: (text: string) => void
  onError?: (error: string) => void
  /** Each captured audio chunk, as it arrives (used to stream to recovery storage). */
  onChunk?: (chunk: Blob) => void
}

export function useAudioRecorder({ onTranscriptionComplete, onError, onChunk }: UseAudioRecorderOptions = {}) {
  const onChunkRef = useRef(onChunk)
  useEffect(() => {
    onChunkRef.current = onChunk
  }, [onChunk])
  const [state, setState] = useState<RecordingState>('idle')
  const [duration, setDuration] = useState(0)
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null)
  const [isMuted, setIsMuted] = useState(false)
  const [audioData, setAudioData] = useState<Uint8Array>(new Uint8Array(50))
  const [localProgress, setLocalProgress] = useState<LocalProgress | null>(null)
  
  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const intervalRef = useRef<NodeJS.Timeout | null>(null)
  const audioContextRef = useRef<AudioContext | null>(null)
  const analyserRef = useRef<AnalyserNode | null>(null)
  const animationFrameRef = useRef<number | null>(null)

  // Tear down any running timer / animation frame on unmount so they don't leak across
  // dev hot-reloads (orphaned intervals are what make the duration count up too fast).
  useEffect(() => {
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current)
      if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current)
    }
  }, [])

  const startTimer = useCallback(() => {
    // Clear any existing interval first — otherwise repeated starts (or dev hot-reloads)
    // orphan the old one, which keeps ticking and makes the timer run many times too fast.
    if (intervalRef.current) clearInterval(intervalRef.current)
    intervalRef.current = setInterval(() => {
      setDuration(prev => prev + 1)
    }, 1000)
  }, [])

  const stopTimer = useCallback(() => {
    if (intervalRef.current) {
      clearInterval(intervalRef.current)
      intervalRef.current = null
    }
  }, [])

  const requestPermission = useCallback(async () => {
    setState('requesting-permission')
    
    try {
      // The landing page demo records a synthetic signal instead of the microphone
      const demoAudio = getDemoAudio()
      const stream = demoAudio ? demoAudio.createStream() : await navigator.mediaDevices.getUserMedia({ audio: true })
      streamRef.current = stream
      return true
    } catch (error: any) {
      console.error('Error accessing microphone:', error)
      
      let errorMessage = 'Failed to access microphone. Please check permissions.'
      
      if (error.name === 'NotAllowedError') {
        setState('permission-denied')
        errorMessage = 'Microphone access denied. Please allow microphone permissions in your browser settings and try again.'
      } else if (error.name === 'NotFoundError') {
        setState('idle')
        errorMessage = 'No microphone found. Please connect a microphone and try again.'
      } else if (error.name === 'NotSupportedError') {
        setState('idle')
        errorMessage = 'Microphone access is not supported in this browser.'
      } else if (error.name === 'NotReadableError') {
        setState('idle')
        errorMessage = 'Microphone is already in use by another application. Please close other apps using the microphone and try again.'
      } else if (error.name === 'SecurityError') {
        setState('idle')
        errorMessage = 'Microphone access blocked due to security restrictions. Please ensure you are using HTTPS or localhost.'
      } else {
        setState('idle')
      }
      
      onError?.(errorMessage)
      return false
    }
  }, [onError])

  const startRecording = useCallback(async () => {
    if (!streamRef.current) {
      const hasPermission = await requestPermission()
      if (!hasPermission) return
    }

    if (!streamRef.current) return

    chunksRef.current = []
    setAudioBlob(null)
    setDuration(0)

    // Set up Web Audio API for visualization
    const audioContext = new AudioContext()
    const analyser = audioContext.createAnalyser()
    analyser.fftSize = 1024 // Even larger FFT for better frequency resolution
    analyser.smoothingTimeConstant = 0.3 // Much less smoothing for faster response
    analyser.minDecibels = -90 // Adjust dynamic range
    analyser.maxDecibels = -10
    
    const source = audioContext.createMediaStreamSource(streamRef.current)
    source.connect(analyser)
    
    audioContextRef.current = audioContext
    analyserRef.current = analyser

    // Start audio visualization loop with throttling for slower update rate
    let lastUpdateTime = 0
    const updateInterval = 100 // Update every 100ms (10 times per second) for slower, smoother scrolling
    
    const updateAudioData = (timestamp: number) => {
      if (!analyserRef.current) return
      
      // Throttle updates to control scroll speed
      if (timestamp - lastUpdateTime < updateInterval) {
        animationFrameRef.current = requestAnimationFrame(updateAudioData)
        return
      }
      
      lastUpdateTime = timestamp
      
      // Sample more bars from the frequency data for higher fidelity
      const numBars = 50

      // Demo: an audio context started without a click is silent, so draw synthetic levels
      const demoAudio = getDemoAudio()
      if (demoAudio) {
        setAudioData(demoAudio.levels(timestamp, numBars))
        animationFrameRef.current = requestAnimationFrame(updateAudioData)
        return
      }

      const bufferLength = analyser.frequencyBinCount
      const dataArray = new Uint8Array(bufferLength)
      analyserRef.current.getByteFrequencyData(dataArray)
      const sampledData = new Uint8Array(numBars)
      
      // Focus on lower frequencies where voice is most prominent
      // Sample from bins representing roughly 85Hz to 3000Hz
      const startBin = Math.floor(85 * bufferLength / (audioContext.sampleRate / 2))
      const endBin = Math.floor(3000 * bufferLength / (audioContext.sampleRate / 2))
      const binRange = endBin - startBin
      
      for (let i = 0; i < numBars; i++) {
        const binIndex = Math.floor(startBin + (i / numBars) * binRange)
        sampledData[i] = dataArray[binIndex]
      }
      
      setAudioData(sampledData)
      animationFrameRef.current = requestAnimationFrame(updateAudioData)
    }
    animationFrameRef.current = requestAnimationFrame(updateAudioData)

    const mediaRecorder = new MediaRecorder(streamRef.current, {
      mimeType: MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/mp4'
    })

    mediaRecorder.ondataavailable = (event) => {
      console.log('Data available:', event.data.size)
      if (event.data.size > 0) {
        chunksRef.current.push(event.data)
        onChunkRef.current?.(event.data)
      }
    }

    mediaRecorder.onstop = () => {
      console.log('MediaRecorder stopped, chunks:', chunksRef.current.length)
      const blob = new Blob(chunksRef.current, { type: mediaRecorder.mimeType })
      console.log('Created audio blob, size:', blob.size)
      setAudioBlob(blob)
      
      // Stop audio visualization
      if (animationFrameRef.current) {
        cancelAnimationFrame(animationFrameRef.current)
        animationFrameRef.current = null
      }
      if (audioContextRef.current) {
        audioContextRef.current.close()
        audioContextRef.current = null
      }
    }

    mediaRecorderRef.current = mediaRecorder
    mediaRecorder.start(1000) // Collect data every second
    setState('recording')
    startTimer()
  }, [requestPermission, startTimer, onError])

  const pauseRecording = useCallback(() => {
    if (mediaRecorderRef.current && state === 'recording') {
      mediaRecorderRef.current.pause()
      setState('paused')
      stopTimer()
    }
  }, [state, stopTimer])

  const resumeRecording = useCallback(() => {
    if (mediaRecorderRef.current && state === 'paused') {
      mediaRecorderRef.current.resume()
      setState('recording')
      startTimer()
    }
  }, [state, startTimer])

  const stopRecording = useCallback(() => {
    console.log('stopRecording called, mediaRecorder exists:', !!mediaRecorderRef.current)
    if (mediaRecorderRef.current) {
      mediaRecorderRef.current.stop()
      stopTimer()
    }

    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop())
      streamRef.current = null
    }

    setState('processing')
  }, [stopTimer])

  const transcribeAudio = useCallback(async (engineArg?: TranscriptionEngine) => {
    console.log('transcribeAudio called, audioBlob:', !!audioBlob)
    if (!audioBlob) {
      console.error('No audio blob available')
      onError?.('No audio recorded')
      return
    }

    console.log('Audio blob size:', audioBlob.size)
    let cfg: Awaited<ReturnType<typeof getTranscriptionConfig>>
    try {
      cfg = await getTranscriptionConfig()
    } catch (e) {
      onError?.(e instanceof Error ? e.message : 'Failed to read transcription settings')
      setState('idle')
      return
    }
    const engine = engineArg ?? cfg.engine ?? 'local-en'
    setLocalProgress(null)
    try {
      await runTranscription({
        blob: audioBlob,
        engine,
        geminiKey: cfg.geminiKey,
        // apiFetch resolves the API base URL for the extension build
        fetchImpl: ((input: RequestInfo | URL, init?: RequestInit) =>
          apiFetch(String(input), init)) as typeof fetch,
        onProgress: (p) => setLocalProgress(p),
        // Keep state as 'processing' on success - let the component handle state changes
        onComplete: async (text) => { await onTranscriptionComplete?.(text) },
        onError: (msg) => {
          onError?.(msg)
          setState('idle')
        },
      })
    } finally {
      // Never leave a stale "downloading" value behind after success or failure
      setLocalProgress(null)
    }
  }, [audioBlob, onTranscriptionComplete, onError])

  const toggleMute = useCallback(() => {
    if (!streamRef.current) return

    const audioTracks = streamRef.current.getAudioTracks()
    audioTracks.forEach(track => {
      track.enabled = isMuted
    })
    setIsMuted(!isMuted)
  }, [isMuted])

  const saveAudioLocally = useCallback(async () => {
    if (!audioBlob) return

    const filename = `voice-note-${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.webm`
    const config = getEnvironmentConfig()

    if (config.isExtension) {
      // Save to Chrome extension storage
      try {
        const storageKey = await saveAudioToExtensionStorage(audioBlob, filename)
        if (storageKey) {
          console.log('Audio saved to extension storage with key:', storageKey)
          // You could also trigger a download or show in extension popup
        }
      } catch (error) {
        console.error('Failed to save to extension storage:', error)
        // Fallback to regular download
        downloadAudioFile(audioBlob, filename)
      }
    } else {
      // Regular web download
      downloadAudioFile(audioBlob, filename)
    }
  }, [audioBlob])

  const downloadAudioFile = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  }

  const reset = useCallback(() => {
    stopTimer()
    setDuration(0)
    setAudioBlob(null)
    setIsMuted(false)
    setState('idle')
    setAudioData(new Uint8Array(50))
    
    if (animationFrameRef.current) {
      cancelAnimationFrame(animationFrameRef.current)
      animationFrameRef.current = null
    }
    
    if (audioContextRef.current) {
      audioContextRef.current.close()
      audioContextRef.current = null
    }
    
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop())
      streamRef.current = null
    }
  }, [stopTimer])

  // Throw away the in-progress recording without producing a blob, so nothing
  // gets transcribed.
  const discardRecording = useCallback(() => {
    const recorder = mediaRecorderRef.current
    if (recorder) {
      recorder.onstop = null
      if (recorder.state !== 'inactive') recorder.stop()
      mediaRecorderRef.current = null
    }
    chunksRef.current = []
    reset()
  }, [reset])

  return {
    state,
    duration,
    audioBlob,
    isMuted,
    audioData,
    startRecording,
    pauseRecording,
    resumeRecording,
    stopRecording,
    toggleMute,
    transcribeAudio,
    localProgress,
    saveAudioLocally,
    reset,
    discardRecording
  }
}
