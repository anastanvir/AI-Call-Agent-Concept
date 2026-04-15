import { useCallback, useEffect, useRef, useState } from "react"

export type CallStatus =
  | "idle"
  | "connecting"
  | "listening"
  | "processing"
  | "thinking"
  | "speaking"

export interface Transcript {
  readonly id: string
  readonly role: "user" | "assistant"
  readonly text: string
}

interface VoiceCallState {
  readonly status: CallStatus
  readonly transcripts: readonly Transcript[]
  readonly error: string | null
}

const RECORD_INTERVAL_MS = 3000 // Record in 3-second chunks

function getWsUrl(): string {
  const protocol = window.location.protocol === "https:" ? "wss" : "ws"
  return `${protocol}://${window.location.host}/ws/audio`
}

export function useVoiceCall() {
  const [state, setState] = useState<VoiceCallState>({
    status: "idle",
    transcripts: [],
    error: null,
  })

  const wsRef = useRef<WebSocket | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const recordIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const transcriptCounterRef = useRef(0)
  const audioQueueRef = useRef<string[]>([])
  const isPlayingRef = useRef(false)
  const pendingAssistantTextRef = useRef("")
  const assistantTranscriptIdRef = useRef("")

  const cleanup = useCallback(() => {
    if (recordIntervalRef.current) {
      clearInterval(recordIntervalRef.current)
      recordIntervalRef.current = null
    }

    if (recorderRef.current?.state === "recording") {
      recorderRef.current.stop()
    }
    recorderRef.current = null

    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null

    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "stop" }))
      wsRef.current.close()
    }
    wsRef.current = null

    audioQueueRef.current = []
    isPlayingRef.current = false
    pendingAssistantTextRef.current = ""
    assistantTranscriptIdRef.current = ""
  }, [])

  const playNextInQueue = useCallback(() => {
    if (isPlayingRef.current || audioQueueRef.current.length === 0) return

    isPlayingRef.current = true
    const base64Wav = audioQueueRef.current.shift()!

    try {
      const binaryString = atob(base64Wav)
      const bytes = new Uint8Array(binaryString.length)
      for (let i = 0; i < binaryString.length; i++) {
        bytes[i] = binaryString.charCodeAt(i)
      }

      const blob = new Blob([bytes], { type: "audio/wav" })
      const url = URL.createObjectURL(blob)
      const audio = new Audio(url)

      audio.onended = () => {
        URL.revokeObjectURL(url)
        isPlayingRef.current = false
        playNextInQueue()
      }

      audio.onerror = () => {
        URL.revokeObjectURL(url)
        isPlayingRef.current = false
        playNextInQueue()
      }

      audio.play().catch(() => {
        URL.revokeObjectURL(url)
        isPlayingRef.current = false
        playNextInQueue()
      })
    } catch {
      isPlayingRef.current = false
      playNextInQueue()
    }
  }, [])

  const enqueueAudio = useCallback(
    (base64Wav: string) => {
      audioQueueRef.current.push(base64Wav)
      playNextInQueue()
    },
    [playNextInQueue]
  )

  const startRecordingChunk = useCallback((stream: MediaStream, ws: WebSocket) => {
    if (ws.readyState !== WebSocket.OPEN) return

    const recorder = new MediaRecorder(stream, {
      mimeType: MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : "audio/webm",
    })
    recorderRef.current = recorder

    const chunks: Blob[] = []

    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) {
        chunks.push(event.data)
      }
    }

    recorder.onstop = () => {
      if (chunks.length === 0 || ws.readyState !== WebSocket.OPEN) return

      const blob = new Blob(chunks, { type: recorder.mimeType })
      const reader = new FileReader()
      reader.onloadend = () => {
        const base64 = (reader.result as string).split(",")[1]
        if (base64 && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "audio", data: base64, format: "webm" }))
        }
      }
      reader.readAsDataURL(blob)
    }

    recorder.start()

    // Stop after interval to create a chunk
    setTimeout(() => {
      if (recorder.state === "recording") {
        recorder.stop()
      }
    }, RECORD_INTERVAL_MS)
  }, [])

  const startCall = useCallback(async () => {
    try {
      setState({ status: "connecting", transcripts: [], error: null })
      transcriptCounterRef.current = 0

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      })
      streamRef.current = stream

      const ws = new WebSocket(getWsUrl())
      wsRef.current = ws

      ws.onopen = () => {
        ws.send(JSON.stringify({ type: "start" }))

        // Start recording in chunks
        startRecordingChunk(stream, ws)
        recordIntervalRef.current = setInterval(() => {
          startRecordingChunk(stream, ws)
        }, RECORD_INTERVAL_MS)
      }

      ws.onmessage = (event) => {
        const message = JSON.parse(event.data)

        if (message.type === "status") {
          setState((prev) => ({
            ...prev,
            status: message.status as CallStatus,
          }))
        }

        if (message.type === "transcript" && message.role === "user") {
          transcriptCounterRef.current += 1
          const id = `user-${transcriptCounterRef.current}`
          setState((prev) => ({
            ...prev,
            transcripts: [
              ...prev.transcripts,
              { id, role: "user", text: message.text },
            ],
          }))
          pendingAssistantTextRef.current = ""
          transcriptCounterRef.current += 1
          assistantTranscriptIdRef.current = `assistant-${transcriptCounterRef.current}`
        }

        if (message.type === "transcript_delta" && message.role === "assistant") {
          pendingAssistantTextRef.current += message.delta
          const id = assistantTranscriptIdRef.current

          setState((prev) => {
            const existing = prev.transcripts.find((t) => t.id === id)
            if (existing) {
              return {
                ...prev,
                transcripts: prev.transcripts.map((t) =>
                  t.id === id
                    ? { ...t, text: pendingAssistantTextRef.current }
                    : t
                ),
              }
            }
            return {
              ...prev,
              transcripts: [
                ...prev.transcripts,
                { id, role: "assistant" as const, text: pendingAssistantTextRef.current },
              ],
            }
          })
        }

        if (message.type === "transcript" && message.role === "assistant") {
          const id = assistantTranscriptIdRef.current
          setState((prev) => ({
            ...prev,
            transcripts: prev.transcripts.map((t) =>
              t.id === id ? { ...t, text: message.text } : t
            ),
          }))
          pendingAssistantTextRef.current = ""
        }

        if (message.type === "audio") {
          enqueueAudio(message.data)
        }

        if (message.type === "error") {
          setState((prev) => ({
            ...prev,
            error: message.message ?? "An error occurred",
          }))
        }
      }

      ws.onerror = () => {
        setState((prev) => ({
          ...prev,
          status: "idle",
          error: "Connection failed. Is the backend running?",
        }))
        cleanup()
      }

      ws.onclose = () => {
        setState((prev) => ({ ...prev, status: "idle" }))
      }
    } catch (err) {
      const message =
        err instanceof DOMException && err.name === "NotAllowedError"
          ? "Microphone access denied. Please allow microphone permissions."
          : "Failed to start call. Please try again."
      setState((prev) => ({ ...prev, status: "idle", error: message }))
      cleanup()
    }
  }, [cleanup, enqueueAudio, startRecordingChunk])

  const endCall = useCallback(() => {
    cleanup()
    setState((prev) => ({ ...prev, status: "idle" }))
  }, [cleanup])

  const clearTranscripts = useCallback(() => {
    setState((prev) => ({ ...prev, transcripts: [] }))
  }, [])

  useEffect(() => {
    return cleanup
  }, [cleanup])

  return {
    status: state.status,
    transcripts: state.transcripts,
    error: state.error,
    startCall,
    endCall,
    clearTranscripts,
  } as const
}
