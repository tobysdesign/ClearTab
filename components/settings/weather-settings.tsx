"use client";

import * as React from "react";
import { usePreferences } from "@/hooks/use-preferences";
import { useWeatherUnit, type TemperatureUnit } from "@/hooks/use-weather-unit";
import sharedStyles from "./settings-shared.module.css";
import drawerStyles from "./settings-drawer.module.css";
import { SearchIcon } from "@/components/icons";
import { Select, SelectItem, useToast } from "@cleartab/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api-fetch";

interface WeatherSettingsProps {
  sectionId: string;
  heading: string;
  description?: string;
}

export const WeatherSettings = React.forwardRef<
  HTMLElement,
  WeatherSettingsProps
>(function WeatherSettings({ sectionId, heading, description }, ref) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [query, setQuery] = React.useState("");
  const { unit, setUnit } = useWeatherUnit();

  // Typeahead state
  const [suggestions, setSuggestions] = React.useState<{ description: string; placeId?: string }[]>([]);
  const [open, setOpen] = React.useState(false);
  const [activeIndex, setActiveIndex] = React.useState(-1);
  // Suppress the autocomplete fetch when `query` is set programmatically (loaded
  // prefs or an accepted suggestion) rather than typed.
  const skipFetchRef = React.useRef(false);
  const reqRef = React.useRef(0);
  const blurTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  // Load current preferences
  const { data: prefs, isLoading } = usePreferences();

  // Sync state with loaded preferences
  React.useEffect(() => {
    if (prefs?.location) {
      skipFetchRef.current = true;
      setQuery(prefs.location);
    }
  }, [prefs]);

  // Debounced city typeahead via /api/weather/autocomplete.
  React.useEffect(() => {
    if (skipFetchRef.current) {
      skipFetchRef.current = false;
      return;
    }
    const q = query.trim();
    if (q.length < 2) {
      setSuggestions([]);
      setOpen(false);
      return;
    }
    const id = ++reqRef.current;
    const t = setTimeout(async () => {
      try {
        const res = await apiFetch(`/api/weather/autocomplete?q=${encodeURIComponent(q)}`);
        if (!res.ok || reqRef.current !== id) return;
        const { data } = await res.json();
        if (reqRef.current !== id) return;
        setSuggestions(data || []);
        setActiveIndex(-1);
        setOpen((data || []).length > 0);
      } catch {
        /* ignore */
      }
    }, 250);
    return () => clearTimeout(t);
  }, [query]);

  const saveMutation = useMutation({
    mutationFn: async (newLocation: string) => {
      // Look up + validate the city first; save the canonical resolved name so a
      // typo is caught here instead of silently failing when the widget fetches.
      const geo = await apiFetch(`/api/weather/geocode?location=${encodeURIComponent(newLocation)}`);
      if (!geo.ok) throw new Error(geo.status === 404 ? "not-found" : "lookup-failed");
      const { data: resolved } = await geo.json();
      const address: string = resolved?.address || newLocation;

      const res = await apiFetch("/api/preferences", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ location: address }),
      });
      if (!res.ok) throw new Error("save-failed");
      return { address };
    },
    onSuccess: ({ address }) => {
      skipFetchRef.current = true;
      setQuery(address);
      setSuggestions([]);
      setOpen(false);
      queryClient.invalidateQueries({ queryKey: ["preferences"] });
      queryClient.invalidateQueries({ queryKey: ["weather"] });
      toast({
        title: "Location set",
        description: `Weather will now show for ${address}.`,
      });
    },
    onError: (error) => {
      const notFound = error instanceof Error && error.message === "not-found";
      toast({
        title: notFound ? "Couldn't find that location" : "Failed to save location",
        description: notFound
          ? 'Try a city with its region, e.g. "London, UK".'
          : "Please try again.",
        variant: "destructive",
      });
    },
  });

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!query.trim()) return;
    saveMutation.mutate(query.trim());
  };

  const acceptSuggestion = (description: string) => {
    skipFetchRef.current = true;
    setQuery(description);
    setSuggestions([]);
    setOpen(false);
    setActiveIndex(-1);
    saveMutation.mutate(description);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open || suggestions.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((i) => (i + 1) % suggestions.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
    } else if (event.key === "Enter" && activeIndex >= 0) {
      event.preventDefault();
      acceptSuggestion(suggestions[activeIndex].description);
    } else if (event.key === "Escape") {
      setOpen(false);
    }
  };

  return (
    <section
      ref={ref}
      className={sharedStyles.card}
      data-section-id={sectionId}
    >
      <div className={drawerStyles.sectionHeading}>
        <h2 className={drawerStyles.sectionTitle}>{heading}</h2>
        {description ? (
          <p className={drawerStyles.sectionDescription}>{description}</p>
        ) : null}
      </div>
      <form
        className={`${sharedStyles.innerCard} ${sharedStyles.fieldGrid}`}
        onSubmit={handleSubmit}
      >
        <div className={`${sharedStyles.field} ${sharedStyles.fieldGrow}`}>
          <span className={sharedStyles.label}>Set location</span>

          <div className={sharedStyles.locationSearch}>
            <div className={sharedStyles.inputGroup}>
              <span className={sharedStyles.inputGroupIcon}>
                <SearchIcon size={16} aria-hidden />
              </span>
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={handleKeyDown}
                onFocus={() => { if (suggestions.length > 0) setOpen(true); }}
                onBlur={() => { blurTimer.current = setTimeout(() => setOpen(false), 150); }}
                placeholder="Type a city (e.g. London, UK)"
                className={sharedStyles.inputGroupField}
                disabled={isLoading || saveMutation.isPending}
                autoComplete="off"
                role="combobox"
                aria-expanded={open}
                aria-autocomplete="list"
              />
              <button
                type="submit"
                className={sharedStyles.inputGroupButton}
                disabled={isLoading || saveMutation.isPending || !query.trim()}
              >
                {saveMutation.isPending ? "Saving…" : "Save"}
              </button>
            </div>
            {open && suggestions.length > 0 ? (
              <ul className={sharedStyles.suggestions} role="listbox">
                {suggestions.map((s, i) => (
                  <li key={s.placeId || s.description} role="option" aria-selected={i === activeIndex}>
                    <button
                      type="button"
                      className={`${sharedStyles.suggestionItem} ${i === activeIndex ? sharedStyles.suggestionActive : ""}`}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => acceptSuggestion(s.description)}
                    >
                      {s.description}
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </div>

        <div className={`${sharedStyles.field} ${sharedStyles.fieldAuto}`}>
          <span className={sharedStyles.label}>Display unit</span>

          <Select
            id="weather-units"
            value={unit}
            onValueChange={(val) => {
              const nextUnit = val as TemperatureUnit;
              setUnit(nextUnit);
              toast({
                title: "Display unit updated",
                description: `Weather will now show in ${nextUnit === "fahrenheit" ? "Fahrenheit (°F)" : "Celsius (°C)"}.`,
              });
            }}
            className={sharedStyles.selectAuto}
          >
            <SelectItem value="celsius">Celsius</SelectItem>
            <SelectItem value="fahrenheit">Fahrenheit</SelectItem>
          </Select>
        </div>
      </form>
    </section>
  );
});

WeatherSettings.displayName = "WeatherSettings";
