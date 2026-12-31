import { forwardRef, useCallback, useEffect, useRef } from "react";
import type {
  ButtonHTMLAttributes,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from "react";
import { cn } from "@/lib/utils";

export interface HulyGlassButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /**
   * "primary": Huly luminous frosted-glass pill with cursor-tracking warm amber/white orb and outer bloom.
   * "secondary": Dark smoked-glass button with subtle cursor-tracking specular rim and cobalt-ice sheen.
   */
  variant?: "primary" | "secondary";
}

const REST_X_PCT = 16;
const REST_Y_PCT = 50;
const LERP_FACTOR = 0.24;
const SETTLE_THRESHOLD = 0.08;

/**
 * Interactive liquid-glass button inspired by Huly's signature login pill.
 * Tracks pointer position via a zero-rerender requestAnimationFrame spring loop
 * that updates CSS custom properties (--gx, --gy, --g-active) directly on the element.
 */
export const HulyGlassButton = forwardRef<HTMLButtonElement, HulyGlassButtonProps>(
  (
    {
      variant = "primary",
      className,
      children,
      disabled,
      onPointerMove,
      onPointerEnter,
      onPointerLeave,
      onMouseMove,
      onMouseEnter,
      onMouseLeave,
      onFocus,
      onBlur,
      ...rest
    },
    forwardedRef,
  ) => {
    const innerRef = useRef<HTMLButtonElement | null>(null);
    const stateRef = useRef({
      curX: REST_X_PCT,
      curY: REST_Y_PCT,
      targetX: REST_X_PCT,
      targetY: REST_Y_PCT,
      curActive: variant === "primary" ? 0.82 : 0,
      targetActive: variant === "primary" ? 0.82 : 0,
      running: false,
      rafId: 0,
    });

    const assignRef = useCallback(
      (node: HTMLButtonElement | null) => {
        innerRef.current = node;
        if (typeof forwardedRef === "function") {
          forwardedRef(node);
        } else if (forwardedRef) {
          forwardedRef.current = node;
        }
      },
      [forwardedRef],
    );

    const applyVars = useCallback((el: HTMLButtonElement, x: number, y: number, active: number) => {
      el.style.setProperty("--gx", `${x.toFixed(2)}%`);
      el.style.setProperty("--gy", `${y.toFixed(2)}%`);
      el.style.setProperty("--g-active", active.toFixed(3));
      // Normalized [-1, 1] horizontal tilt for diagonal glass specular refraction
      const tilt = ((x - 50) / 50).toFixed(3);
      el.style.setProperty("--g-tilt", tilt);
    }, []);

    const tick = useCallback(() => {
      const el = innerRef.current;
      const s = stateRef.current;
      if (!el) {
        s.running = false;
        s.rafId = 0;
        return;
      }

      const dx = s.targetX - s.curX;
      const dy = s.targetY - s.curY;
      const da = s.targetActive - s.curActive;

      if (
        Math.abs(dx) < SETTLE_THRESHOLD &&
        Math.abs(dy) < SETTLE_THRESHOLD &&
        Math.abs(da) < 0.005
      ) {
        s.curX = s.targetX;
        s.curY = s.targetY;
        s.curActive = s.targetActive;
        applyVars(el, s.curX, s.curY, s.curActive);
        s.running = false;
        s.rafId = 0;
        return;
      }

      s.curX += dx * LERP_FACTOR;
      s.curY += dy * LERP_FACTOR;
      s.curActive += da * LERP_FACTOR;
      applyVars(el, s.curX, s.curY, s.curActive);
      const nextId = window.requestAnimationFrame(tick);
      if (s.running) {
        s.rafId = nextId;
      }
    }, [applyVars]);

    const scheduleTick = useCallback(() => {
      const el = innerRef.current;
      const s = stateRef.current;
      if (!el) return;

      const reducedMotion =
        typeof window !== "undefined" &&
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;

      if (reducedMotion || typeof window.requestAnimationFrame !== "function") {
        s.curX = s.targetX;
        s.curY = s.targetY;
        s.curActive = s.targetActive;
        applyVars(el, s.curX, s.curY, s.curActive);
        return;
      }

      if (!s.running) {
        s.running = true;
        const id = window.requestAnimationFrame(tick);
        if (s.running) {
          s.rafId = id;
        }
      }
    }, [applyVars, tick]);

    useEffect(() => {
      const el = innerRef.current;
      const s = stateRef.current;
      if (el) {
        applyVars(el, s.curX, s.curY, s.curActive);
      }
      return () => {
        s.running = false;
        if (s.rafId) {
          window.cancelAnimationFrame(s.rafId);
          s.rafId = 0;
        }
      };
    }, [applyVars]);

    const updateTargetFromClientPoint = useCallback(
      (clientX: number, clientY: number) => {
        const el = innerRef.current;
        if (!el || disabled) return;
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;

        const rawX = ((clientX - rect.left) / rect.width) * 100;
        const rawY = ((clientY - rect.top) / rect.height) * 100;
        const clampedX = Math.max(0, Math.min(100, rawX));
        const clampedY = Math.max(0, Math.min(100, rawY));

        const s = stateRef.current;
        s.targetX = clampedX;
        s.targetY = clampedY;
        s.targetActive = 1;
        el.dataset.glassHover = "true";
        scheduleTick();
      },
      [disabled, scheduleTick],
    );

    const resetTarget = useCallback(() => {
      const el = innerRef.current;
      const s = stateRef.current;
      s.targetX = REST_X_PCT;
      s.targetY = REST_Y_PCT;
      s.targetActive = variant === "primary" ? 0.82 : 0;
      if (el) {
        el.dataset.glassHover = "false";
      }
      scheduleTick();
    }, [scheduleTick, variant]);

    const handlePointerEnter = (e: ReactPointerEvent<HTMLButtonElement>) => {
      updateTargetFromClientPoint(e.clientX, e.clientY);
      onPointerEnter?.(e);
    };

    const handlePointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
      updateTargetFromClientPoint(e.clientX, e.clientY);
      onPointerMove?.(e);
    };

    const handlePointerLeave = (e: ReactPointerEvent<HTMLButtonElement>) => {
      resetTarget();
      onPointerLeave?.(e);
    };

    const handleMouseEnter = (e: ReactMouseEvent<HTMLButtonElement>) => {
      updateTargetFromClientPoint(e.clientX, e.clientY);
      onMouseEnter?.(e);
    };

    const handleMouseMove = (e: ReactMouseEvent<HTMLButtonElement>) => {
      updateTargetFromClientPoint(e.clientX, e.clientY);
      onMouseMove?.(e);
    };

    const handleMouseLeave = (e: ReactMouseEvent<HTMLButtonElement>) => {
      resetTarget();
      onMouseLeave?.(e);
    };

    const handleFocus = (e: React.FocusEvent<HTMLButtonElement>) => {
      const s = stateRef.current;
      if (!disabled) {
        s.targetX = 50;
        s.targetY = 50;
        s.targetActive = 1;
        scheduleTick();
      }
      onFocus?.(e);
    };

    const handleBlur = (e: React.FocusEvent<HTMLButtonElement>) => {
      const s = stateRef.current;
      s.targetX = REST_X_PCT;
      s.targetY = REST_Y_PCT;
      s.targetActive = variant === "primary" ? 0.82 : 0;
      scheduleTick();
      onBlur?.(e);
    };

    return (
      <button
        ref={assignRef}
        disabled={disabled}
        data-glass-variant={variant}
        data-glass-hover="false"
        onPointerEnter={handlePointerEnter}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        onMouseEnter={handleMouseEnter}
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
        onFocus={handleFocus}
        onBlur={handleBlur}
        className={cn(
          variant === "primary" ? "huly-login-pill-btn" : "huly-login-oauth-btn",
          className,
        )}
        {...rest}
      >
        {variant === "primary" && (
          <span className="huly-glass-bloom" aria-hidden="true" />
        )}
        <span className="huly-glass-surface" aria-hidden="true">
          <span className="huly-glass-orb" />
          <span className="huly-glass-sheen" />
          <span className="huly-glass-rim" />
        </span>
        <span className="relative z-10 inline-flex items-center justify-center gap-2">
          {children}
        </span>
      </button>
    );
  },
);

HulyGlassButton.displayName = "HulyGlassButton";
