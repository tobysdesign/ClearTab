"use client"
import * as React from "react"
import styles from "./transcription-choice.module.css"
import { isValidGeminiKey, type TranscriptionEngine } from "@/lib/transcription-config"

interface Props {
  hasKey: boolean
  savedEngine?: TranscriptionEngine
  onChoose: (engine: TranscriptionEngine, geminiKey?: string) => void
  onCancel?: () => void
}

type Pill = { label: string; tone: "positive" | "feature" }

// Pricing-table style: 3-across cards, description inside, badges pinned to the bottom.
// Order mirrors Settings: on-device first, cloud last.
const OPTIONS: { engine: TranscriptionEngine; title: string; desc: string; pills: Pill[] }[] = [
  {
    engine: "local-en",
    title: "English",
    desc: "Runs on this device. English only. Free and private: audio never leaves your computer. Doesn't identify speakers.",
    pills: [{ label: "FREE", tone: "positive" }, { label: "PRIVATE", tone: "positive" }],
  },
  {
    engine: "local-multi",
    title: "Multilingual",
    desc: "Runs on this device. Many languages. Free and private: audio never leaves your computer. Doesn't identify speakers.",
    pills: [{ label: "FREE", tone: "positive" }, { label: "PRIVATE", tone: "positive" }],
  },
  {
    engine: "gemini",
    title: "Gemini",
    desc: "Best for meetings. Identifies and labels multiple speakers. Up to ~30 mins per recording. Requires internet and your own API key.",
    pills: [{ label: "IDENTIFIES SPEAKERS", tone: "feature" }],
  },
]

export function TranscriptionChoice({ hasKey, savedEngine, onChoose, onCancel }: Props) {
  // No engine is pre-selected on first run — the user must make a deliberate choice.
  const [selected, setSelected] = React.useState<TranscriptionEngine | undefined>(savedEngine)
  const [key, setKey] = React.useState("")
  // Cancelling discards the recording for good, so it asks for confirmation first.
  const [confirmingCancel, setConfirmingCancel] = React.useState(false)

  // Gemini is confirmable only with a key: a freshly typed valid one, or one already saved.
  const geminiReady = hasKey || isValidGeminiKey(key)
  const canConfirm = selected != null && (selected !== "gemini" || geminiReady)

  const confirm = () => {
    if (!canConfirm) return
    onChoose(selected, selected === "gemini" && isValidGeminiKey(key) ? key.trim() : undefined)
  }

  return (
    <div className={styles.card} data-testid="transcription-choice">
      <h3 className={styles.title}>How should we transcribe this?</h3>

      <div className={styles.options} role="radiogroup" aria-label="Transcription engine">
        {OPTIONS.map((o) => {
          const isSel = o.engine === selected
          // Once a choice is made, the other cards fade back so the pick stands out.
          const dimmed = selected != null && !isSel
          return (
            <button
              key={o.engine}
              type="button"
              role="radio"
              aria-checked={isSel}
              data-testid={`choice-${o.engine}`}
              className={[
                styles.option,
                isSel ? styles.optionSelected : "",
                dimmed ? styles.optionDimmed : "",
              ]
                .filter(Boolean)
                .join(" ")}
              onClick={() => setSelected(o.engine)}
            >
              <span className={styles.radio} aria-hidden="true" />
              <span className={styles.optionTitle}>{o.title}</span>
              <span className={styles.optionDesc}>{o.desc}</span>
              <span className={styles.pills}>
                {o.pills.map((p) => (
                  <span
                    key={p.label}
                    className={`${styles.pill} ${p.tone === "positive" ? styles.pillPositive : styles.pillFeature}`}
                  >
                    {p.label}
                  </span>
                ))}
              </span>
            </button>
          )
        })}
      </div>

      {/* Gemini needs a key — shown only when it's the selected engine. */}
      {selected === "gemini" ? (
        <div className={styles.detail}>
          <input
            className={styles.input}
            type="password"
            placeholder={hasKey ? "Key saved — leave blank to keep it" : "AIza…"}
            value={key}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setKey(e.target.value)}
            data-testid="gemini-key-input"
            aria-label="Gemini API key"
          />
          <p className={styles.detailHint}>
            Get a free key from{" "}
            <a className={styles.link} href="https://aistudio.google.com/app/apikey" target="_blank" rel="noreferrer">
              Google AI Studio
            </a>
            .
          </p>
        </div>
      ) : null}

      <p className={styles.settingsNote}>You can change this anytime in Settings.</p>

      <div className={styles.row}>
        {onCancel ? (
          <div className={styles.cancelAnchor}>
            <button
              type="button"
              className={styles.textLink}
              onClick={() => setConfirmingCancel(true)}
              data-testid="choice-cancel"
            >
              Cancel and discard
            </button>
            {confirmingCancel ? (
              <div
                className={styles.cancelPopover}
                role="alertdialog"
                aria-label="Cancel transcription"
              >
                <h4 className={styles.cancelConfirmTitle}>Cancel transcription?</h4>
                <p className={styles.confirmCancelText}>
                  A transcription model is required to process your voice note. If you cancel now,
                  the audio will be discarded.
                </p>
                <div className={styles.row}>
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.secondary}`}
                    onClick={() => setConfirmingCancel(false)}
                    data-testid="choice-cancel-keep"
                  >
                    Back to models
                  </button>
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.cancel}`}
                    onClick={onCancel}
                    data-testid="choice-cancel-confirm"
                  >
                    Cancel and discard
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
        <button
          type="button"
          className={`${styles.btn} ${styles.primary}`}
          disabled={!canConfirm}
          onClick={confirm}
          data-testid="choice-confirm"
        >
          Confirm
        </button>
      </div>

      {/* Light click-away scrim (matches the main modal's wash) behind the popover. */}
      {confirmingCancel && onCancel ? (
        <div
          className={styles.cancelScrim}
          onClick={() => setConfirmingCancel(false)}
          aria-hidden="true"
        />
      ) : null}
    </div>
  )
}
