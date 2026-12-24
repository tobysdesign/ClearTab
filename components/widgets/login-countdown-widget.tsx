"use client";

import {
  motion,
  AnimatePresence,
} from "framer-motion";
import { WidgetContainer, WidgetContent, WidgetHeader } from "@cleartab/ui";

import { useLayoutEffect, useRef, useState } from "react";
import countdownStyles from "./countdown-widget-main.module.css";
import { ClientOnly } from "@/components/ui/safe-motion";
import { PenIcon } from "@/components/icons";
import { AddButton } from "@/components/ui/add-button";

// Mock countdown data
const mockCountdownData = {
  countdownTitle: "Wedding anniversary",
  daysLeft: 12,
  totalDays: 30,
};

export function LoginCountdownWidget() {
  const { daysLeft, totalDays, countdownTitle } = mockCountdownData;
  const elapsedDots = totalDays - daysLeft;
  const [displayNumber] = useState(daysLeft);

  // DotGrid component matching the real widget
  function DotGrid({ count, gap = 7 }: { count: number; gap?: number }) {
    const ref = useRef<HTMLDivElement>(null);

    useLayoutEffect(() => {
      const el = ref.current!;
      const makeDot = (index: number) => {
        const d = document.createElement("div");
        d.className = getDotClass(index);
        return d;
      };

      // Match the real Counter widget's resting look: every remaining-day dot
      // is a solid pink dot (no past/active distinction here).
      const getDotClass = (_index: number) => countdownStyles.dot;

      const ensureDotCount = (n: number) => {
        const cur = el.children.length;
        if (cur < n) {
          for (let i = cur; i < n; i++) el.appendChild(makeDot(i));
        } else {
          while (el.children.length > n) el.lastChild?.remove();
        }
        // Update existing dot classes
        for (let i = 0; i < el.children.length; i++) {
          (el.children[i] as HTMLElement).className = getDotClass(i);
        }
      };

      const layout = () => {
        const W = el.clientWidth;
        const H = el.clientHeight;
        if (!W || !H) return;
        ensureDotCount(count);
        // Fixed 6 columns, so 12 dots read as two rows of six.
        const cols = 6;
        const rows = Math.ceil(count / cols);
        const dotW = (W - gap * (cols - 1)) / cols;
        const dotH = (H - gap * (rows - 1)) / rows;
        const size = Math.max(4, Math.floor(Math.min(dotW, dotH)));
        el.style.gap = `${gap}px`;
        el.style.gridTemplateColumns = `repeat(${cols}, ${size}px)`;
        el.style.setProperty("--dot-size", `${size}px`);
      };

      const ro = new ResizeObserver(layout);
      ro.observe(el);
      layout();
      return () => ro.disconnect();
    }, [count, gap, elapsedDots, totalDays]);

    return (
      <div
        ref={ref}
        className={countdownStyles.dotsGrid}
        style={{
          display: "grid",
          placeItems: "center",
          width: "100%",
          height: "100%",
        }}
      />
    );
  }

  const formattedDaysLeft = displayNumber.toString();

  return (
    <WidgetContainer>
      <WidgetHeader title="Counter">
        <AddButton tooltip="Edit countdown"><PenIcon size={16} /></AddButton>
      </WidgetHeader>
      <WidgetContent scrollable={false} className={countdownStyles.content}>
        <div className={countdownStyles.mainContainer} style={{ pointerEvents: 'none' }}>
          {/* Row2: Dots Grid — one pink dot per remaining day */}
          <DotGrid count={daysLeft} gap={7} />

          {/* Row3: Count and labels */}
          <div className={countdownStyles.bottomSection}>
            <div className={countdownStyles.numberSection}>
              <ClientOnly>
                <AnimatePresence mode="popLayout">
                  <motion.div
                    key={displayNumber}
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -20 }}
                    transition={{ duration: 0.4, ease: "easeOut" }}
                    className="countdown-number"
                  >
                    {formattedDaysLeft}
                  </motion.div>
                </AnimatePresence>
              </ClientOnly>
              <div className={countdownStyles.labelRow}>
                <span className={countdownStyles.daysLabel}>Days until </span>
                <span className={countdownStyles.eventLabel}>
                  {countdownTitle}
                </span>
              </div>
            </div>
          </div>
        </div>
      </WidgetContent>
    </WidgetContainer>
  );
}