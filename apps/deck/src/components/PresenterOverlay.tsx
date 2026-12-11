import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  ChevronLeft,
  ChevronRight,
  CircleDot,
  MonitorOff,
  Square,
  StickyNote,
  X,
} from "lucide-react";
import { isTauriRuntime } from "../tauri/commands.ts";
import type { AspectRatio, SlideData } from "../types/presentation.ts";
import { getSlideDimensions } from "../types/presentation.ts";
import { SlideElementRenderer } from "./SlideElementRenderer.tsx";

export interface PresenterOverlayProps {
  slides: SlideData[];
  aspectRatio: AspectRatio;
  initialSlideIndex: number;
  onExit: () => void;
}

type ScreenPauseMode = "black" | "white" | null;

export function PresenterOverlay({
  slides,
  aspectRatio,
  initialSlideIndex,
  onExit,
}: PresenterOverlayProps) {
  const [currentIndex, setCurrentIndex] = useState<number>(() =>
    Math.min(Math.max(0, initialSlideIndex), Math.max(0, slides.length - 1))
  );
  const [ended, setEnded] = useState<boolean>(false);
  const [showNotesPeek, setShowNotesPeek] = useState<boolean>(false);
  const [laserActive, setLaserActive] = useState<boolean>(false);
  const [screenPause, setScreenPause] = useState<ScreenPauseMode>(null);
  const [viewport, setViewport] = useState<{ w: number; h: number }>({
    w: typeof window !== "undefined" ? window.innerWidth : 1280,
    h: typeof window !== "undefined" ? window.innerHeight : 720,
  });

  const laserDotRef = useRef<HTMLDivElement>(null);
  const dims = getSlideDimensions(aspectRatio);

  const exitPresenter = useCallback(async () => {
    try {
      if (isTauriRuntime()) {
        await getCurrentWindow().setFullscreen(false);
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      // Yoksay
    }
    onExit();
  }, [onExit]);

  useEffect(() => {
    let active = true;
    const enterFullscreen = async () => {
      try {
        if (isTauriRuntime()) {
          await getCurrentWindow().setFullscreen(true);
        } else if (document.documentElement.requestFullscreen && !document.fullscreenElement) {
          await document.documentElement.requestFullscreen();
        }
      } catch {
        // Tarayıcı tam ekran izni reddedilirse katman tam pencere olarak çalışır
      }
    };
    void enterFullscreen();

    const handleResize = () => {
      if (!active) return;
      setViewport({ w: window.innerWidth, h: window.innerHeight });
    };
    const handleFsChange = () => {
      if (!isTauriRuntime() && !document.fullscreenElement && active) {
        onExit();
      }
    };

    window.addEventListener("resize", handleResize);
    document.addEventListener("fullscreenchange", handleFsChange);

    return () => {
      active = false;
      window.removeEventListener("resize", handleResize);
      document.removeEventListener("fullscreenchange", handleFsChange);
      if (isTauriRuntime()) {
        void getCurrentWindow().setFullscreen(false).catch(() => {});
      }
    };
  }, [onExit]);

  const goNext = useCallback(() => {
    if (screenPause !== null) {
      setScreenPause(null);
      return;
    }
    if (ended) {
      void exitPresenter();
      return;
    }
    if (currentIndex >= slides.length - 1) {
      setEnded(true);
    } else {
      setCurrentIndex((i) => Math.min(slides.length - 1, i + 1));
    }
  }, [currentIndex, ended, exitPresenter, screenPause, slides.length]);

  const goPrev = useCallback(() => {
    if (screenPause !== null) {
      setScreenPause(null);
      return;
    }
    if (ended) {
      setEnded(false);
      return;
    }
    setCurrentIndex((i) => Math.max(0, i - 1));
  }, [ended, screenPause]);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        void exitPresenter();
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const lower = e.key.toLowerCase();
      if (lower === "l") {
        e.preventDefault();
        setLaserActive((v) => !v);
        return;
      }
      if (lower === "b") {
        e.preventDefault();
        setScreenPause((prev) => (prev === "black" ? null : "black"));
        return;
      }
      if (lower === "w") {
        e.preventDefault();
        setScreenPause((prev) => (prev === "white" ? null : "white"));
        return;
      }
      if (lower === "n") {
        e.preventDefault();
        setShowNotesPeek((v) => !v);
        return;
      }

      if (screenPause !== null) return;

      if (
        e.key === "ArrowRight" ||
        e.key === "ArrowDown" ||
        e.key === " " ||
        e.key === "Enter" ||
        e.key === "PageDown"
      ) {
        e.preventDefault();
        goNext();
      } else if (
        e.key === "ArrowLeft" ||
        e.key === "ArrowUp" ||
        e.key === "Backspace" ||
        e.key === "PageUp"
      ) {
        e.preventDefault();
        goPrev();
      }
    };
    window.addEventListener("keydown", handleKey, true);
    return () => window.removeEventListener("keydown", handleKey, true);
  }, [exitPresenter, goNext, goPrev, screenPause]);

  const slide = slides[currentIndex] ?? slides[0];
  const scale = Math.min(viewport.w / dims.width, viewport.h / dims.height);
  const transitionClass =
    slide?.transition === "Fade"
      ? "deck-presenter-anim-fade"
      : slide?.transition === "Slide"
      ? "deck-presenter-anim-slide"
      : "";

  const sortedElements = useMemo(
    () => (slide ? [...slide.elements].sort((a, b) => a.z_index - b.z_index) : []),
    [slide]
  );

  const showLaserOnSlide = laserActive && screenPause === null && !ended;

  const handleStageMouseMove = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>) => {
      const dot = laserDotRef.current;
      if (!dot || !showLaserOnSlide) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      dot.style.opacity = "1";
      dot.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    },
    [showLaserOnSlide]
  );

  const handleStageMouseLeave = useCallback(() => {
    const dot = laserDotRef.current;
    if (dot) {
      dot.style.opacity = "0";
    }
  }, []);

  return (
    <div
      className="deck-presenter-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Slayt Gösterisi"
      onClick={() => {
        if (screenPause === null) goNext();
      }}
    >
      {ended || !slide ? (
        <div className="deck-presenter-end">
          <p className="deck-presenter-end-title">Sunum sona erdi.</p>
          <p className="deck-presenter-end-sub">Çıkmak için tıklayın veya Esc tuşuna basın.</p>
        </div>
      ) : (
        <div
          key={`${slide.id}-${currentIndex}`}
          className={`deck-presenter-stage ${transitionClass}${
            showLaserOnSlide ? " is-laser-active" : ""
          }`.trim()}
          style={{
            width: dims.width * scale,
            height: dims.height * scale,
          }}
          onMouseMove={handleStageMouseMove}
          onMouseLeave={handleStageMouseLeave}
        >
          <div
            className="deck-slide-canvas deck-slide-canvas--presenter"
            style={{
              width: dims.width,
              height: dims.height,
              backgroundColor: slide.background_color || "#FFFFFF",
              transform: `scale(${scale})`,
              transformOrigin: "top left",
            }}
          >
            {sortedElements.map((element) => (
              <div
                key={element.id}
                className="deck-element-box deck-element-box--static"
                style={{
                  left: element.x,
                  top: element.y,
                  width: element.width,
                  height: element.height,
                  transform: element.rotation ? `rotate(${element.rotation}deg)` : undefined,
                  zIndex: element.z_index,
                }}
              >
                <SlideElementRenderer element={element} />
              </div>
            ))}
          </div>

          {showLaserOnSlide ? (
            <div
              ref={laserDotRef}
              className="deck-presenter-laser-dot"
              aria-hidden="true"
            />
          ) : null}
        </div>
      )}

      {screenPause !== null ? (
        <div
          className={`deck-presenter-pause-screen deck-presenter-pause-screen--${screenPause}`}
          onClick={(e) => {
            e.stopPropagation();
            setScreenPause(null);
          }}
          aria-label={screenPause === "black" ? "Siyah Ekran" : "Beyaz Ekran"}
        />
      ) : null}

      {showNotesPeek && slide && !ended && screenPause === null ? (
        <div
          className="deck-presenter-notes-peek"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="deck-presenter-notes-title">Konuşmacı Notları</div>
          <div className="deck-presenter-notes-body">
            {slide.notes.trim() || "Bu slayt için konuşmacı notu yok."}
          </div>
        </div>
      ) : null}

      <div
        className="deck-presenter-hud"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="deck-presenter-hud-btn"
          onClick={goPrev}
          disabled={!ended && currentIndex <= 0}
          title="Önceki Slayt"
          aria-label="Önceki Slayt"
        >
          <ChevronLeft size={16} />
        </button>

        <span className="deck-presenter-counter">
          Slayt {currentIndex + 1} / {slides.length}
        </span>

        <button
          type="button"
          className="deck-presenter-hud-btn"
          onClick={goNext}
          title="Sonraki Slayt"
          aria-label="Sonraki Slayt"
        >
          <ChevronRight size={16} />
        </button>

        <div className="deck-presenter-hud-sep" />

        <button
          type="button"
          className={`deck-presenter-hud-btn${laserActive ? " is-active" : ""}`}
          onClick={() => setLaserActive((v) => !v)}
          title="Lazer İşaretçi (L)"
          aria-label="Lazer İşaretçi"
          aria-pressed={laserActive}
        >
          <CircleDot size={15} />
        </button>

        <button
          type="button"
          className={`deck-presenter-hud-btn${screenPause === "black" ? " is-active" : ""}`}
          onClick={() => setScreenPause((p) => (p === "black" ? null : "black"))}
          title="Siyah Ekran (B)"
          aria-label="Siyah Ekran"
          aria-pressed={screenPause === "black"}
        >
          <MonitorOff size={15} />
        </button>

        <button
          type="button"
          className={`deck-presenter-hud-btn${screenPause === "white" ? " is-active" : ""}`}
          onClick={() => setScreenPause((p) => (p === "white" ? null : "white"))}
          title="Beyaz Ekran (W)"
          aria-label="Beyaz Ekran"
          aria-pressed={screenPause === "white"}
        >
          <Square size={14} />
        </button>

        <button
          type="button"
          className={`deck-presenter-hud-btn${showNotesPeek ? " is-active" : ""}`}
          onClick={() => setShowNotesPeek((v) => !v)}
          title="Konuşmacı Notları (N)"
          aria-label="Konuşmacı Notları"
          aria-pressed={showNotesPeek}
        >
          <StickyNote size={15} />
        </button>

        <div className="deck-presenter-hud-sep" />

        <button
          type="button"
          className="deck-presenter-hud-btn"
          onClick={() => void exitPresenter()}
          title="Sunumdan Çık (Esc)"
          aria-label="Sunumdan Çık"
        >
          <X size={16} />
          <span className="deck-presenter-exit-label">Çık</span>
        </button>
      </div>
    </div>
  );
}
