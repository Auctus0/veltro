import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, ChevronUp } from "lucide-react";
import type { RibbonTab } from "../types.ts";

/* --------------------------------------------------------------------------
   RibbonGroup
   -------------------------------------------------------------------------- */
export interface RibbonGroupProps {
  label: string;
  children: ReactNode;
  className?: string;
}

export function RibbonGroup({ label, children, className = "" }: RibbonGroupProps) {
  return (
    <div className={`veltro-ribbon-group ${className}`.trim()} role="group" aria-label={label}>
      <div className="veltro-ribbon-group-body">{children}</div>
      <div className="veltro-ribbon-group-label">{label}</div>
    </div>
  );
}

/* --------------------------------------------------------------------------
   RibbonDivider
   -------------------------------------------------------------------------- */
export interface RibbonDividerProps {
  orientation?: "vertical" | "horizontal";
  className?: string;
}

export function RibbonDivider({ orientation = "vertical", className = "" }: RibbonDividerProps) {
  return (
    <div
      className={`veltro-ribbon-divider ${
        orientation === "horizontal" ? "veltro-ribbon-divider--horizontal" : ""
      } ${className}`.trim()}
      role="separator"
      aria-orientation={orientation}
    />
  );
}

/* --------------------------------------------------------------------------
   RibbonButton
   -------------------------------------------------------------------------- */
export interface RibbonButtonProps {
  size?: "lg" | "sm" | "icon";
  icon?: ReactNode;
  label?: string;
  active?: boolean;
  disabled?: boolean;
  shortcut?: string;
  tooltip?: string;
  ariaLabel?: string;
  onClick?: (event: ReactMouseEvent<HTMLButtonElement>) => void;
  className?: string;
}

export function RibbonButton({
  size = "sm",
  icon,
  label,
  active = false,
  disabled = false,
  shortcut,
  tooltip,
  ariaLabel,
  onClick,
  className = "",
}: RibbonButtonProps) {
  const baseTooltip = tooltip ?? label ?? ariaLabel ?? "";
  const fullTooltip = shortcut
    ? baseTooltip
      ? `${baseTooltip} (${shortcut})`
      : shortcut
    : baseTooltip;

  return (
    <button
      type="button"
      className={`veltro-ribbon-btn veltro-ribbon-btn--${size}${active ? " is-active" : ""} ${className}`.trim()}
      disabled={disabled}
      onClick={onClick}
      title={fullTooltip || undefined}
      aria-label={ariaLabel ?? (label || fullTooltip || undefined)}
      aria-pressed={active || undefined}
    >
      {icon ? <span className="veltro-ribbon-btn-icon">{icon}</span> : null}
      {size !== "icon" && label ? <span className="veltro-ribbon-btn-label">{label}</span> : null}
    </button>
  );
}

/* --------------------------------------------------------------------------
   RibbonDropdown
   -------------------------------------------------------------------------- */
/** Upper bound for dropdown popover height (matches `.veltro-dropdown-popover` in ui.css). */
const POPOVER_MAX_HEIGHT = 380;

export interface RibbonDropdownItem {
  id: string;
  label: string;
  icon?: ReactNode;
  shortcut?: string;
  selected?: boolean;
  disabled?: boolean;
  dividerBefore?: boolean;
  onSelect?: () => void;
}

export interface RibbonDropdownProps {
  size?: "lg" | "sm" | "icon";
  icon?: ReactNode;
  label?: string;
  active?: boolean;
  disabled?: boolean;
  shortcut?: string;
  tooltip?: string;
  ariaLabel?: string;
  items?: RibbonDropdownItem[];
  /** Optional custom popover content (e.g. ColorPicker). Receives a close helper. */
  children?: ReactNode | ((close: () => void) => ReactNode);
  align?: "start" | "end";
  closeOnSelect?: boolean;
  className?: string;
}

export function RibbonDropdown({
  size = "sm",
  icon,
  label,
  active = false,
  disabled = false,
  shortcut,
  tooltip,
  ariaLabel,
  items,
  children,
  align = "start",
  closeOnSelect = true,
  className = "",
}: RibbonDropdownProps) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; maxHeight?: number }>({
    top: 0,
    left: 0,
  });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const close = useCallback(() => setOpen(false), []);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const margin = 8;
    const gap = 4;
    const rect = trigger.getBoundingClientRect();
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const popover = popoverRef.current;
    const popoverWidth = popover?.offsetWidth ?? 220;
    // scrollHeight reflects natural content height even when max-height currently clips it.
    const popoverHeight = popover?.scrollHeight ?? 0;

    const rawLeft = align === "end" ? rect.right - popoverWidth : rect.left;
    const maxLeft = Math.max(margin, viewportW - popoverWidth - margin);
    const left = Math.min(Math.max(margin, rawLeft), maxLeft);

    const spaceBelow = viewportH - rect.bottom - gap - margin;
    const spaceAbove = rect.top - gap - margin;
    let top: number;
    let maxHeight: number;
    if (popoverHeight <= spaceBelow || spaceBelow >= spaceAbove) {
      // Open downward (default), constrained to the viewport.
      top = rect.bottom + gap;
      maxHeight = Math.min(POPOVER_MAX_HEIGHT, Math.max(120, spaceBelow));
      if (top + Math.min(popoverHeight, maxHeight) > viewportH - margin) {
        top = Math.max(margin, viewportH - margin - Math.min(popoverHeight, maxHeight));
      }
    } else {
      // Not enough room below: flip upward.
      maxHeight = Math.min(POPOVER_MAX_HEIGHT, Math.max(120, spaceAbove));
      const height = Math.min(popoverHeight, maxHeight);
      top = Math.max(margin, rect.top - gap - height);
    }
    setCoords({ top, left, maxHeight });
  }, [align]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (
        triggerRef.current?.contains(target) ||
        popoverRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const handleScrollOrResize = () => updatePosition();

    window.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleScrollOrResize);
    window.addEventListener("scroll", handleScrollOrResize, true);

    return () => {
      window.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleScrollOrResize);
      window.removeEventListener("scroll", handleScrollOrResize, true);
    };
  }, [open, updatePosition]);

  const baseTooltip = tooltip ?? label ?? ariaLabel ?? "";
  const fullTooltip = shortcut
    ? baseTooltip
      ? `${baseTooltip} (${shortcut})`
      : shortcut
    : baseTooltip;

  return (
    <div className={`veltro-dropdown ${className}`.trim()}>
      <button
        ref={triggerRef}
        type="button"
        className={`veltro-ribbon-btn veltro-ribbon-btn--${size}${active || open ? " is-active" : ""}`}
        disabled={disabled}
        onClick={() => setOpen((prev) => !prev)}
        title={fullTooltip || undefined}
        aria-label={ariaLabel ?? (label || fullTooltip || undefined)}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        {icon ? <span className="veltro-ribbon-btn-icon">{icon}</span> : null}
        {size === "lg" ? (
          <span className="veltro-ribbon-btn-label-row">
            {label ? <span className="veltro-ribbon-btn-label">{label}</span> : null}
            <span className="veltro-dropdown-chevron" aria-hidden="true">
              <ChevronDown size={11} strokeWidth={1.5} />
            </span>
          </span>
        ) : (
          <>
            {size !== "icon" && label ? (
              <span className="veltro-ribbon-btn-label">{label}</span>
            ) : null}
            <span className="veltro-dropdown-chevron" aria-hidden="true">
              <ChevronDown size={size === "icon" ? 10 : 12} strokeWidth={1.5} />
            </span>
          </>
        )}
      </button>

      {open && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={popoverRef}
              className="veltro-dropdown-popover"
              style={{ top: coords.top, left: coords.left, maxHeight: coords.maxHeight }}
              role="menu"
            >
              {items
                ? items.map((item) => (
                    <div key={item.id}>
                      {item.dividerBefore ? <div className="veltro-dropdown-separator" /> : null}
                      <button
                        type="button"
                        role="menuitem"
                        className={`veltro-dropdown-item${item.selected ? " is-selected" : ""}`}
                        disabled={item.disabled}
                        onClick={() => {
                          item.onSelect?.();
                          if (closeOnSelect) setOpen(false);
                        }}
                      >
                        <span className="veltro-dropdown-item-left">
                          {item.icon ? (
                            <span className="veltro-ribbon-btn-icon">{item.icon}</span>
                          ) : null}
                          <span>{item.label}</span>
                        </span>
                        <span className="veltro-dropdown-shortcut">
                          {item.selected ? (
                            <Check size={13} strokeWidth={1.5} />
                          ) : (
                            item.shortcut ?? null
                          )}
                        </span>
                      </button>
                    </div>
                  ))
                : null}
              {typeof children === "function" ? children(close) : children}
            </div>,
            document.body
          )
        : null}
    </div>
  );
}

/* --------------------------------------------------------------------------
   Ribbon
   -------------------------------------------------------------------------- */
export interface RibbonProps {
  tabs: RibbonTab[];
  activeTab?: string;
  defaultTab?: string;
  onTabChange?: (tabId: string) => void;
  collapsed?: boolean;
  defaultCollapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
  onFileClick?: () => void;
  fileButtonLabel?: string;
  rightSlot?: ReactNode;
}

export function Ribbon({
  tabs,
  activeTab: controlledActiveTab,
  defaultTab,
  onTabChange,
  collapsed: controlledCollapsed,
  defaultCollapsed = false,
  onCollapsedChange,
  onFileClick,
  fileButtonLabel = "Dosya",
  rightSlot,
}: RibbonProps) {
  const [uncontrolledTab, setUncontrolledTab] = useState<string>(
    () => defaultTab ?? tabs[0]?.id ?? ""
  );
  const [uncontrolledCollapsed, setUncontrolledCollapsed] = useState(defaultCollapsed);

  const activeTabId = controlledActiveTab ?? uncontrolledTab;
  const isCollapsed = controlledCollapsed ?? uncontrolledCollapsed;

  const setActiveTab = useCallback(
    (tabId: string) => {
      if (controlledActiveTab === undefined) {
        setUncontrolledTab(tabId);
      }
      onTabChange?.(tabId);
    },
    [controlledActiveTab, onTabChange]
  );

  const setCollapsed = useCallback(
    (next: boolean) => {
      if (controlledCollapsed === undefined) {
        setUncontrolledCollapsed(next);
      }
      onCollapsedChange?.(next);
    },
    [controlledCollapsed, onCollapsedChange]
  );

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key === "F1") {
        event.preventDefault();
        setCollapsed(!isCollapsed);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isCollapsed, setCollapsed]);

  const currentTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0];

  return (
    <section className="veltro-ribbon" aria-label="Komut Şeridi">
      <div className="veltro-ribbon-tabbar">
        <div className="veltro-ribbon-tabs" role="tablist" aria-label="Şerit Sekmeleri">
          {onFileClick ? (
            <button
              type="button"
              className="veltro-file-tab-btn"
              onClick={onFileClick}
              aria-label={`${fileButtonLabel} Menüsü`}
            >
              {fileButtonLabel}
            </button>
          ) : null}

          {tabs.map((tab) => {
            const isActive = currentTab?.id === tab.id && !isCollapsed;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={currentTab?.id === tab.id}
                className={`veltro-ribbon-tab${isActive ? " is-active" : ""}`}
                onClick={() => {
                  if (currentTab?.id === tab.id && isCollapsed) {
                    setCollapsed(false);
                  } else {
                    setActiveTab(tab.id);
                    if (isCollapsed) setCollapsed(false);
                  }
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="veltro-ribbon-tabbar-right">
          {rightSlot}
          <button
            type="button"
            className="veltro-ribbon-collapse-btn"
            onClick={() => setCollapsed(!isCollapsed)}
            title={isCollapsed ? "Şeridi Genişlet (Ctrl+F1)" : "Şeridi Daralt (Ctrl+F1)"}
            aria-label={isCollapsed ? "Şeridi Genişlet" : "Şeridi Daralt"}
            aria-expanded={!isCollapsed}
          >
            {isCollapsed ? (
              <ChevronDown size={14} strokeWidth={1.5} />
            ) : (
              <ChevronUp size={14} strokeWidth={1.5} />
            )}
          </button>
        </div>
      </div>

      {!isCollapsed && currentTab ? (
        <div className="veltro-ribbon-panel" role="tabpanel" aria-label={currentTab.label}>
          {currentTab.content}
        </div>
      ) : null}
    </section>
  );
}
