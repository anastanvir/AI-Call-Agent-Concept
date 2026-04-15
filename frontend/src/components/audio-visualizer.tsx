import { useEffect, useRef } from "react"
import type { CallStatus } from "@/hooks/use-voice-call"

interface AudioVisualizerProps {
  readonly status: CallStatus
}

const BAR_COUNT = 40
const IDLE_HEIGHT = 2
const MAX_HEIGHT = 60

export function AudioVisualizer({ status }: AudioVisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const animationRef = useRef<number>(0)
  const phaseRef = useRef(0)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    const ctx = canvas.getContext("2d")
    if (!ctx) return

    const draw = () => {
      const { width, height } = canvas
      ctx.clearRect(0, 0, width, height)

      const isActive = status === "listening" || status === "speaking" || status === "processing" || status === "thinking"
      const barWidth = width / (BAR_COUNT * 2)
      const centerY = height / 2

      phaseRef.current += isActive ? 0.05 : 0.02

      for (let i = 0; i < BAR_COUNT; i++) {
        const x = (width / BAR_COUNT) * i + barWidth / 2
        let barHeight: number

        if (isActive) {
          const wave1 = Math.sin(phaseRef.current + i * 0.3) * 0.5
          const wave2 = Math.sin(phaseRef.current * 1.5 + i * 0.2) * 0.3
          const wave3 = Math.sin(phaseRef.current * 0.7 + i * 0.5) * 0.2
          const combined = (wave1 + wave2 + wave3 + 1) / 2

          const intensity = status === "speaking" ? 0.9 : status === "listening" ? 0.6 : 0.3
          barHeight = IDLE_HEIGHT + combined * MAX_HEIGHT * intensity
        } else {
          barHeight = IDLE_HEIGHT + Math.sin(phaseRef.current + i * 0.2) * 1.5
        }

        const gradient = ctx.createLinearGradient(x, centerY - barHeight / 2, x, centerY + barHeight / 2)

        if (status === "speaking") {
          gradient.addColorStop(0, "rgba(99, 102, 241, 0.9)")
          gradient.addColorStop(1, "rgba(139, 92, 246, 0.6)")
        } else if (status === "listening") {
          gradient.addColorStop(0, "rgba(34, 197, 94, 0.9)")
          gradient.addColorStop(1, "rgba(16, 185, 129, 0.6)")
        } else if (status === "processing" || status === "thinking" || status === "connecting") {
          gradient.addColorStop(0, "rgba(234, 179, 8, 0.9)")
          gradient.addColorStop(1, "rgba(245, 158, 11, 0.6)")
        } else {
          gradient.addColorStop(0, "rgba(161, 161, 170, 0.4)")
          gradient.addColorStop(1, "rgba(161, 161, 170, 0.2)")
        }

        ctx.fillStyle = gradient
        ctx.beginPath()
        ctx.roundRect(x, centerY - barHeight / 2, barWidth, barHeight, barWidth / 2)
        ctx.fill()
      }

      animationRef.current = requestAnimationFrame(draw)
    }

    draw()

    return () => {
      cancelAnimationFrame(animationRef.current)
    }
  }, [status])

  return (
    <canvas
      ref={canvasRef}
      width={400}
      height={120}
      className="w-full max-w-sm h-[120px]"
    />
  )
}
