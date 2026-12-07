"use client";

import * as React from "react";
import { Button, useToast } from "@cleartab/ui";
import sharedStyles from "./settings-shared.module.css";
import drawerStyles from "./settings-drawer.module.css";
import styles from "./transcription-settings.module.css";
import {
  getTranscriptionConfig,
  setTranscriptionConfig,
  isValidGeminiKey,
  type TranscriptionEngine,
} from "@/lib/transcription-config";

interface TranscriptionSettingsProps {
  sectionId: string;
  heading: string;
  description?: string;
}

type EnginePill = { label: string; tone: "positive" | "feature" };

// Order mirrors the in-editor transcription dialog: on-device first, cloud last.
const ENGINE_CARDS: { engine: TranscriptionEngine; title: string; desc: string; pills: EnginePill[] }[] = [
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
];

export const TranscriptionSettings = React.forwardRef<
  HTMLElement,
  TranscriptionSettingsProps
>(function TranscriptionSettings({ sectionId, heading, description }, ref) {
  const { toast } = useToast();
  // undefined = nothing chosen yet (fresh, or just reset) — no card is selected.
  const [engine, setEngine] = React.useState<TranscriptionEngine | undefined>(undefined);
  const [geminiKey, setGeminiKey] = React.useState("");
  const [loading, setLoading] = React.useState(true);
  const [clearing, setClearing] = React.useState<null | "local-en" | "local-multi">(null);
  const [resetting, setResetting] = React.useState(false);
  const [cached, setCached] = React.useState<{ en: boolean; multi: boolean }>({ en: false, multi: false });
  // Whether a valid Gemini key is already saved (→ show the "configured" row, not the input).
  const [keySaved, setKeySaved] = React.useState(false);

  const refreshCached = React.useCallback(async () => {
    try {
      const { isModelCached } = await import("@/lib/transcription/local");
      const [en, multi] = await Promise.all([
        isModelCached("local-en"),
        isModelCached("local-multi"),
      ]);
      setCached({ en, multi });
    } catch {
      setCached({ en: false, multi: false });
    }
  }, []);

  React.useEffect(() => {
    let active = true;
    getTranscriptionConfig()
      .then((cfg) => {
        if (!active) return;
        setEngine(cfg.engine);
        setGeminiKey(cfg.geminiKey ?? "");
        setKeySaved(isValidGeminiKey(cfg.geminiKey));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    void refreshCached();
    return () => {
      active = false;
    };
  }, [refreshCached]);

  // Auto-save: persist as soon as the choice changes (no Save button). Gemini isn't
  // usable without a key, so we only persist it once a valid key has been entered.
  const persist = React.useCallback(
    async (nextEngine: TranscriptionEngine, nextKey: string) => {
      if (nextEngine === "gemini" && !isValidGeminiKey(nextKey)) return;
      try {
        await setTranscriptionConfig({ engine: nextEngine, geminiKey: nextKey });
      } catch {
        toast({
          title: "Couldn't save",
          description: "Please try again.",
          variant: "destructive",
        });
      }
    },
    [toast],
  );

  // TEMP (testing): clear the saved engine so the first-run model prompt appears
  // again on the next recording.
  const handleReset = async () => {
    setResetting(true);
    try {
      await setTranscriptionConfig({});
      setEngine(undefined);
      setGeminiKey("");
      toast({
        title: "Transcription reset",
        description: "The first-run model prompt will show on your next recording.",
      });
    } catch {
      toast({ title: "Couldn't reset", variant: "destructive" });
    } finally {
      setResetting(false);
    }
  };

  const handleClear = async (model: "local-en" | "local-multi") => {
    setClearing(model);
    try {
      const { clearModelCache } = await import("@/lib/transcription/local");
      await clearModelCache(model);
      toast({ title: `${model === "local-en" ? "English" : "Multilingual"} model cleared` });
      await refreshCached();
    } catch {
      toast({
        title: "Couldn't clear model",
        description: "Please try again.",
        variant: "destructive",
      });
    } finally {
      setClearing(null);
    }
  };

  // Remove the saved Gemini key (Gemini stays selected) so the input shows again.
  const handleResetKey = async () => {
    try {
      await setTranscriptionConfig({ engine: "gemini" });
      setGeminiKey("");
      setKeySaved(false);
    } catch {
      toast({ title: "Couldn't reset key", variant: "destructive" });
    }
  };

  return (
    <section ref={ref} className={sharedStyles.card} data-section-id={sectionId}>
      <div className={drawerStyles.sectionHeading}>
        <h2 className={drawerStyles.sectionTitle}>{heading}</h2>
        {description ? (
          <p className={drawerStyles.sectionDescription}>{description}</p>
        ) : null}
      </div>

      <div className={`${sharedStyles.innerCard} ${styles.form}`}>
        <div className={`${sharedStyles.field} ${sharedStyles.fieldAuto}`}>
          <span className={sharedStyles.label}>Transcription engine</span>
          <div
            className={styles.engineCards}
            role="radiogroup"
            aria-label="Transcription engine"
          >
            {ENGINE_CARDS.map((card) => {
              const selected = engine === card.engine;
              return (
                <button
                  key={card.engine}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  className={
                    selected
                      ? `${styles.engineCard} ${styles.engineCardSelected}`
                      : styles.engineCard
                  }
                  onClick={() => {
                    setEngine(card.engine);
                    void persist(card.engine, geminiKey);
                  }}
                  disabled={loading}
                >
                  <span className={styles.engineRadio} aria-hidden="true" />
                  <span className={styles.engineCardTitle}>{card.title}</span>
                  <span className={styles.engineCardDesc}>{card.desc}</span>
                  <span className={styles.pills}>
                    {card.pills.map((p) => (
                      <span
                        key={p.label}
                        className={`${styles.pill} ${p.tone === "positive" ? styles.pillPositive : styles.pillFeature}`}
                      >
                        {p.label}
                      </span>
                    ))}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {engine === "gemini" ? (
          <div className={`${sharedStyles.field} ${sharedStyles.fieldGrow}`}>
            <span className={sharedStyles.label}>Gemini API key</span>
            {keySaved ? (
              <div className={styles.keyConfigured}>
                <span className={styles.keyConfiguredLabel}>
                  <span className={styles.keyCheck} aria-hidden="true">✓</span>
                  API key configured
                </span>
                <button type="button" className={styles.keyReset} onClick={handleResetKey}>
                  Reset key
                </button>
              </div>
            ) : (
              <>
                <input
                  type="password"
                  value={geminiKey}
                  onChange={(event) => setGeminiKey(event.target.value)}
                  onBlur={() => {
                    void persist("gemini", geminiKey);
                    if (isValidGeminiKey(geminiKey)) setKeySaved(true);
                  }}
                  placeholder="AIza…"
                  autoComplete="off"
                  spellCheck={false}
                  className={sharedStyles.input}
                  disabled={loading}
                />
                <p className={styles.securityNote}>
                  Stored only on this device and sent to Google over HTTPS as a request
                  header — never in a URL, and never saved on ClearTab's servers. Get a free
                  key from{" "}
                  <a
                    href="https://aistudio.google.com/app/apikey"
                    target="_blank"
                    rel="noopener noreferrer"
                    className={styles.link}
                  >
                    Google AI Studio
                  </a>
                  .
                </p>
              </>
            )}
          </div>
        ) : null}

        {cached.en || cached.multi ? (
          <div className={`${sharedStyles.field} ${sharedStyles.fieldAuto}`}>
            <span className={sharedStyles.label}>Downloaded models</span>
            <div className={styles.modelList}>
              {cached.en ? (
                <div className={styles.modelRow}>
                  <span className={styles.modelName}>English · ~40MB</span>
                  <Button
                    className={`${sharedStyles.button} ${sharedStyles.buttonPill} ${sharedStyles.buttonSubtle}`}
                    onClick={() => handleClear("local-en")}
                    disabled={clearing === "local-en"}
                    tooltipLabel="Delete the English on-device model"
                  >
                    {clearing === "local-en" ? "Clearing…" : "Clear"}
                  </Button>
                </div>
              ) : null}
              {cached.multi ? (
                <div className={styles.modelRow}>
                  <span className={styles.modelName}>Multilingual · ~80MB</span>
                  <Button
                    className={`${sharedStyles.button} ${sharedStyles.buttonPill} ${sharedStyles.buttonSubtle}`}
                    onClick={() => handleClear("local-multi")}
                    disabled={clearing === "local-multi"}
                    tooltipLabel="Delete the Multilingual on-device model"
                  >
                    {clearing === "local-multi" ? "Clearing…" : "Clear"}
                  </Button>
                </div>
              ) : null}
            </div>
          </div>
        ) : null}

        {/* TEMP (testing): re-trigger the first-run model prompt. Remove before ship. */}
        <div className={sharedStyles.formActions}>
          <Button
            className={`${sharedStyles.button} ${sharedStyles.buttonPill} ${sharedStyles.buttonSubtle}`}
            onClick={handleReset}
            disabled={loading || resetting}
            tooltipLabel="Testing: clear the saved engine so the first-run prompt shows again"
          >
            {resetting ? "Resetting…" : "Reset (testing)"}
          </Button>
        </div>
      </div>
    </section>
  );
});

TranscriptionSettings.displayName = "TranscriptionSettings";
