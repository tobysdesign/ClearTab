import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { Tooltip, TooltipContent, TooltipShortcut, TooltipTrigger } from "../ui/tooltip";

import styles from "./button.module.css";
import { ctButton, type CtButtonTier } from "./ct-button";
import { cn } from "@/lib/utils";

type ButtonVariant =
  | "primary"
  | "secondary"
  | "tertiary"
  | "destructive"
  | "success"
  | "link"
  // Legacy names, kept so existing call sites converge without edits.
  | "default"
  | "outline"
  | "ghost"
  | "ghost-icon"
  | "white";
type ButtonSize = "default" | "sm" | "lg" | "icon";

// Variant prop → shared tier class (named as in Figma). The code's old "secondary" look is
// Figma's Tertiary button; the old "tertiary" is a borderless ghost.
const TIER: Record<ButtonVariant, CtButtonTier> = {
  primary: "primary",
  white: "primary",
  secondary: "tertiary",
  default: "tertiary",
  outline: "tertiary",
  tertiary: "ghost",
  ghost: "ghost",
  "ghost-icon": "ghost",
  destructive: "danger",
  success: "success",
  link: "link",
};

/** The button's classes: the shared system (ct-button) — e.g. `ct-btn ct-btn--md ct-btn--tertiary`. */
function buttonVariants({
  variant,
  size,
  mini,
  className,
}: {
  variant?: ButtonVariant | null;
  size?: ButtonSize | null;
  mini?: boolean | null;
  className?: string;
} = {}) {
  return cn(
    ctButton({
      tier: TIER[variant ?? "default"],
      size: size === "sm" ? "sm" : size === "lg" ? "lg" : "md",
      icon: size === "icon",
    }),
    mini && styles.mini,
    className,
  );
}

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant | null;
  size?: ButtonSize | null;
  mini?: boolean | null;
  asChild?: boolean;
  tooltipLabel?: string;
  shortcut?: string;
  /** Which z-index band the tooltip sits in — use "overlay" for buttons that live above the
   *  ground (e.g. the recording toast) so the tooltip clears them. Defaults to "ground". */
  tooltipBand?: "ground" | "overlay";
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, mini, asChild = false, tooltipLabel, shortcut, tooltipBand = "ground", title, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    const contentLabel = tooltipLabel || (props["aria-label"] as string) || title || "";
    const hasTooltip = Boolean(contentLabel || shortcut);

    // The native title is dropped when our tooltip renders, so the browser's
    // own tooltip doesn't stack on top of it. aria-label keeps icon-only
    // buttons named for screen readers.
    const buttonEl = (
      <Comp
        className={cn(buttonVariants({ variant, size, mini, className }))}
        ref={ref}
        title={hasTooltip ? undefined : title}
        aria-label={props["aria-label"] ?? (hasTooltip ? contentLabel : undefined)}
        {...props}
      />
    );

    if (!hasTooltip) {
      return buttonEl;
    }

    return (
      <Tooltip>
        <TooltipTrigger asChild>{buttonEl}</TooltipTrigger>
        <TooltipContent band={tooltipBand}>
          <span>{contentLabel}</span>
          {shortcut ? <TooltipShortcut>{shortcut}</TooltipShortcut> : null}
        </TooltipContent>
      </Tooltip>
    );
  },
);
Button.displayName = "Button";

export { Button, buttonVariants };
