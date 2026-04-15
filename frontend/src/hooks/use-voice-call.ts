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

const SAMPLE_RATE = 16000
const BUFFER_SIZE = 4096
const SILENCE_THRESHOLD = 0.05
const SILENCE_DURATION_MS = 1500
const MIN_SPEECH_CHUNKS = 3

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
  const audioContextRef = useRef<AudioContext | null>(null)
  const processorRef = useRef<ScriptProcessorNode | null>(null)
  const silenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const isSpeakingRef = useRef(false)
  const speechChunkCountRef = useRef(0)
  const transcriptCounterRef = useRef(0)
  const audioQueueRef = useRef<string[]>([])
  const isPlayingRef = useRef(false)
  const pendingAssistantTextRef = useRef("")
  const assistantTranscriptIdRef = useRef("")

  const cleanup = useCallback(() => {
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current)
      silenceTimerRef.current = null
    }

    processorRef.current?.disconnect()
    processorRef.current = null

    if (audioContextRef.current?.state !== "closed") {
      audioContextRef.current?.close()
    }
    audioContextRef.current = null

    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null

    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "stop" }))
      wsRef.current.close()
    }
    wsRef.current = null

    isSpeakingRef.current = false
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

  const startCall = useCallback(async () => {
    try {
      setState({ status: "connecting", transcripts: [], error: null })
      transcriptCounterRef.current = 0

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          sampleRate: SAMPLE_RATE,
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
        },
      })
      streamRef.current = stream

      const ws = new WebSocket(getWsUrl())
      wsRef.current = ws

      ws.onopen = () => {
        ws.send(JSON.stringify({ type: "start" }))

        const audioContext = new AudioContext({ sampleRate: SAMPLE_RATE })
        audioContextRef.current = audioContext

        const source = audioContext.createMediaStreamSource(stream)
        const processor = audioContext.createScriptProcessor(BUFFER_SIZE, 1, 1)
        processorRef.current = processor

        processor.onaudioprocess = (event) => {
          if (ws.readyState !== WebSocket.OPEN) return

          const inputData = event.inputBuffer.getChannelData(0)

          let sumSquares = 0
          for (let i = 0; i < inputData.length; i++) {
            sumSquares += inputData[i] * inputData[i]
          }
          const rms = Math.sqrt(sumSquares / inputData.length)

          if (rms > SILENCE_THRESHOLD) {
            isSpeakingRef.current = true
            speechChunkCountRef.current += 1

            if (silenceTimerRef.current) {
              clearTimeout(silenceTimerRef.current)
              silenceTimerRef.current = null
            }
          } else if (isSpeakingRef.current) {
            if (!silenceTimerRef.current) {
              silenceTimerRef.current = setTimeout(() => {
                if (speechChunkCountRef.current >= MIN_SPEECH_CHUNKS) {
                  if (ws.readyState === WebSocket.OPEN) {
                    ws.send(JSON.stringify({ type: "end_of_speech" }))
                  }
                }
                isSpeakingRef.current = false
                speechChunkCountRef.current = 0
                silenceTimerRef.current = null
              }, SILENCE_DURATION_MS)
            }
          }

          if (isSpeakingRef.current && speechChunkCountRef.current >= MIN_SPEECH_CHUNKS) {
            const pcm16 = new Int16Array(inputData.length)
            for (let i = 0; i < inputData.length; i++) {
              const s = Math.max(-1, Math.min(1, inputData[i]))
              pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff
            }

            const base64 = btoa(
              String.fromCharCode(...new Uint8Array(pcm16.buffer))
            )
            ws.send(JSON.stringify({ type: "audio", data: base64 }))
          }
        }

        source.connect(processor)
        processor.connect(audioContext.destination)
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
          // Prepare for streaming assistant response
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
          // Final transcript — update with complete text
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
  }, [cleanup, enqueueAudio])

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
