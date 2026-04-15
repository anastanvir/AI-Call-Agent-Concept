import { useEffect, useRef } from "react"
import { Mic, MicOff, Phone, PhoneOff, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { AudioVisualizer } from "@/components/audio-visualizer"
import { useVoiceCall } from "@/hooks/use-voice-call"

const STATUS_LABELS = {
  idle: "Ready to start",
  connecting: "Connecting...",
  listening: "Listening...",
  processing: "Transcribing...",
  thinking: "Thinking...",
  speaking: "Speaking...",
} as const

export function HomePage() {
  const { status, transcripts, error, startCall, endCall, clearTranscripts } =
    useVoiceCall()

  const transcriptEndRef = useRef<HTMLDivElement>(null)

  const isActive = status !== "idle"
  const isConnecting = status === "connecting"

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: "smooth" })
  }, [transcripts])

  return (
    <div className="min-h-screen flex flex-col items-center justify-center p-4 gap-8">
      <div className="text-center space-y-2">
        <h1 className="text-4xl font-bold tracking-tight text-foreground">
          AI Call Agent
        </h1>
        <p className="text-muted-foreground">
          Press the button to start a voice conversation
        </p>
      </div>

      <Card className="w-full max-w-md">
        <CardContent className="flex flex-col items-center gap-6 pt-2">
          <AudioVisualizer status={status} />

          <div className="flex items-center gap-2 text-sm">
            <span
              className={`inline-block size-2 rounded-full ${
                isActive ? "bg-green-500 animate-pulse" : "bg-muted-foreground"
              }`}
            />
            <span className="text-muted-foreground">
              {STATUS_LABELS[status]}
            </span>
          </div>

          <div className="flex items-center gap-3">
            <Button
              size="icon-lg"
              variant={isActive ? "destructive" : "default"}
              onClick={isActive ? endCall : startCall}
              disabled={isConnecting}
              className={
                isActive
                  ? "size-16 rounded-full"
                  : "size-16 rounded-full bg-green-600 hover:bg-green-700 text-white"
              }
            >
              {isActive ? (
                <PhoneOff className="size-6" />
              ) : (
                <Phone className="size-6" />
              )}
            </Button>
          </div>

          {isActive && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              {status === "listening" ? (
                <Mic className="size-3 text-green-500" />
              ) : (
                <MicOff className="size-3" />
              )}
              <span>
                {status === "listening"
                  ? "Speak now..."
                  : status === "processing"
                    ? "Transcribing your speech..."
                    : status === "thinking"
                      ? "AI is thinking..."
                      : status === "speaking"
                        ? "AI is responding..."
                        : "Connected"}
              </span>
            </div>
          )}

          {error && (
            <p className="text-sm text-destructive text-center">{error}</p>
          )}
        </CardContent>
      </Card>

      {transcripts.length > 0 && (
        <Card className="w-full max-w-md">
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle>Transcript</CardTitle>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={clearTranscripts}
            >
              <Trash2 className="size-3.5" />
            </Button>
          </CardHeader>
          <CardContent className="max-h-64 overflow-y-auto space-y-3">
            {transcripts.map((t) => (
              <div
                key={t.id}
                className={`flex flex-col gap-0.5 ${
                  t.role === "assistant" ? "items-start" : "items-end"
                }`}
              >
                <span className="text-xs text-muted-foreground uppercase tracking-wider">
                  {t.role === "assistant" ? "AI" : "You"}
                </span>
                <div
                  className={`rounded-lg px-3 py-2 text-sm max-w-[85%] ${
                    t.role === "assistant"
                      ? "bg-muted text-foreground"
                      : "bg-primary text-primary-foreground"
                  }`}
                >
                  {t.text}
                </div>
              </div>
            ))}
            <div ref={transcriptEndRef} />
          </CardContent>
        </Card>
      )}
    </div>
  )
}
