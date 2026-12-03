"use client";

import {
  Children,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Check, ChevronDown, Search } from "lucide-react";

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps {
  label: string;
  hint?: string;
  error?: string;
  id?: string;
  name?: string;
  className?: string;
  children?: ReactNode;
  options?: SelectOption[];
  value?: string;
  defaultValue?: string;
  onChange?: (event: { target: { value: string } }) => void;
  disabled?: boolean;
  required?: boolean;
  placeholder?: string;
  hideLabel?: boolean;
  compact?: boolean;
  initialOpen?: boolean;
}

function extractNodeText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractNodeText).join("");
  }
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractNodeText(node.props.children);
  }
  return "";
}

function parseOptionsFromChildren(children: ReactNode): SelectOption[] {
  const result: SelectOption[] = [];

  Children.forEach(children, (child) => {
    if (!isValidElement<{ value?: string | number; disabled?: boolean; children?: ReactNode }>(child)) {
      return;
    }
    if (child.type === "option") {
      const label = extractNodeText(child.props.children).trim();
      const value =
        child.props.value !== undefined ? String(child.props.value) : label;
      result.push({
        value,
        label,
        disabled: Boolean(child.props.disabled),
      });
    } else if (child.props.children) {
      result.push(...parseOptionsFromChildren(child.props.children));
    }
  });

  return result;
}

export function Select({
  label,
  hint,
  error,
  id,
  name,
  className = "",
  children,
  options,
  value,
  defaultValue,
  onChange,
  disabled = false,
  required = false,
  placeholder,
  hideLabel = false,
  compact = false,
  initialOpen = false,
}: SelectProps) {
  const generatedId = useId();
  const triggerId = id ?? generatedId;
  const listboxId = `${triggerId}-listbox`;
  const errorId = `${triggerId}-error`;
  const hintId = `${triggerId}-hint`;

  const parsedOptions = useMemo(() => {
    if (options) return options;
    return parseOptionsFromChildren(children);
  }, [options, children]);

  const [internalValue, setInternalValue] = useState<string>(defaultValue ?? "");
  const currentValue = value !== undefined ? value : internalValue;

  const [open, setOpen] = useState(initialOpen);
  const [searchQuery, setSearchQuery] = useState("");
  const [highlightedIndex, setHighlightedIndex] = useState<number>(-1);
  const [flipUp, setFlipUp] = useState(false);
  const [maxListHeight, setMaxListHeight] = useState(256);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const typeAheadRef = useRef<{ buffer: string; timer: ReturnType<typeof setTimeout> | null }>({
    buffer: "",
    timer: null,
  });

  const showSearch = parsedOptions.length > 8;

  const filteredOptions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!showSearch || !q) return parsedOptions;
    return parsedOptions.filter((opt) => opt.label.toLowerCase().includes(q));
  }, [parsedOptions, searchQuery, showSearch]);

  const selectedOption = parsedOptions.find((o) => o.value === currentValue);
  const emptyOption = parsedOptions.find((o) => o.value === "");
  const displayLabel =
    selectedOption && selectedOption.value !== ""
      ? selectedOption.label
      : placeholder ?? emptyOption?.label ?? "Select an option...";
  const isPlaceholder = !selectedOption || selectedOption.value === "";

  const updatePanelPlacement = useCallback(() => {
    if (!triggerRef.current || typeof window === "undefined") return;
    const rect = triggerRef.current.getBoundingClientRect();
    const margin = 12;
    const spaceBelow = Math.max(0, window.innerHeight - rect.bottom - margin);
    const spaceAbove = Math.max(0, rect.top - margin);
    const shouldFlip = spaceBelow < 220 && spaceAbove > spaceBelow;
    const available = shouldFlip ? spaceAbove : spaceBelow;
    const reservedForSearch = showSearch ? 56 : 12;
    setFlipUp(shouldFlip);
    setMaxListHeight(
      Math.max(120, Math.min(264, available - reservedForSearch)),
    );
  }, [showSearch]);

  const openMenu = useCallback(
    (focusSearch = true) => {
      if (disabled) return;
      updatePanelPlacement();
      setOpen(true);
      setSearchQuery("");
      const selectedIdx = parsedOptions.findIndex(
        (o) => o.value === currentValue && !o.disabled,
      );
      const firstEnabledIdx = parsedOptions.findIndex((o) => !o.disabled);
      setHighlightedIndex(selectedIdx >= 0 ? selectedIdx : firstEnabledIdx);
      if (focusSearch && showSearch) {
        requestAnimationFrame(() => {
          searchInputRef.current?.focus();
        });
      }
    },
    [disabled, updatePanelPlacement, parsedOptions, currentValue, showSearch],
  );

  const closeMenu = useCallback((returnFocus = false) => {
    setOpen(false);
    setSearchQuery("");
    setHighlightedIndex(-1);
    if (returnFocus) {
      requestAnimationFrame(() => {
        triggerRef.current?.focus();
      });
    }
  }, []);

  const commitValue = useCallback(
    (opt: SelectOption) => {
      if (opt.disabled) return;
      if (value === undefined) {
        setInternalValue(opt.value);
      }
      onChange?.({ target: { value: opt.value } });
      closeMenu(true);
    },
    [value, onChange, closeMenu],
  );

  useEffect(() => {
    if (!open) return;

    function handleOutsidePointer(event: PointerEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        closeMenu(false);
      }
    }

    function handleViewportChange() {
      updatePanelPlacement();
    }

    document.addEventListener("pointerdown", handleOutsidePointer);
    window.addEventListener("resize", handleViewportChange);
    window.addEventListener("scroll", handleViewportChange, true);

    return () => {
      document.removeEventListener("pointerdown", handleOutsidePointer);
      window.removeEventListener("resize", handleViewportChange);
      window.removeEventListener("scroll", handleViewportChange, true);
    };
  }, [open, closeMenu, updatePanelPlacement]);

  useEffect(() => {
    if (!open || highlightedIndex < 0) return;
    optionRefs.current[highlightedIndex]?.scrollIntoView({
      block: "nearest",
    });
  }, [open, highlightedIndex]);

  const moveHighlight = useCallback(
    (direction: 1 | -1) => {
      if (filteredOptions.length === 0) return;
      let idx = highlightedIndex;
      for (let step = 0; step < filteredOptions.length; step++) {
        idx =
          (idx + direction + filteredOptions.length) % filteredOptions.length;
        if (!filteredOptions[idx]?.disabled) {
          setHighlightedIndex(idx);
          return;
        }
      }
    },
    [filteredOptions, highlightedIndex],
  );

  const jumpEdge = useCallback(
    (edge: "start" | "end") => {
      const indices =
        edge === "start"
          ? filteredOptions.map((_, i) => i)
          : filteredOptions.map((_, i) => i).reverse();
      for (const i of indices) {
        if (!filteredOptions[i]?.disabled) {
          setHighlightedIndex(i);
          return;
        }
      }
    },
    [filteredOptions],
  );

  const handleTypeAhead = useCallback(
    (char: string) => {
      const state = typeAheadRef.current;
      if (state.timer) clearTimeout(state.timer);
      state.buffer = `${state.buffer}${char.toLowerCase()}`;
      state.timer = setTimeout(() => {
        state.buffer = "";
      }, 600);

      const matchIndex = filteredOptions.findIndex(
        (opt) =>
          !opt.disabled &&
          opt.label.toLowerCase().startsWith(state.buffer),
      );
      if (matchIndex >= 0) {
        setHighlightedIndex(matchIndex);
      }
    },
    [filteredOptions],
  );

  function handleTriggerKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
    if (disabled) return;

    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        if (!open) openMenu(true);
        else moveHighlight(1);
        break;
      case "ArrowUp":
        e.preventDefault();
        if (!open) openMenu(true);
        else moveHighlight(-1);
        break;
      case "Home":
        if (open) {
          e.preventDefault();
          jumpEdge("start");
        }
        break;
      case "End":
        if (open) {
          e.preventDefault();
          jumpEdge("end");
        }
        break;
      case "Enter":
      case " ":
        e.preventDefault();
        if (!open) {
          openMenu(true);
        } else if (
          highlightedIndex >= 0 &&
          filteredOptions[highlightedIndex] &&
          !filteredOptions[highlightedIndex].disabled
        ) {
          commitValue(filteredOptions[highlightedIndex]);
        }
        break;
      case "Escape":
        if (open) {
          e.preventDefault();
          closeMenu(true);
        }
        break;
      case "Tab":
        if (open) {
          closeMenu(false);
        }
        break;
      default:
        if (
          e.key.length === 1 &&
          !e.ctrlKey &&
          !e.metaKey &&
          !e.altKey
        ) {
          if (!open) {
            openMenu(false);
          }
          if (!showSearch) {
            handleTypeAhead(e.key);
          }
        }
    }
  }

  function handleSearchKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        moveHighlight(1);
        break;
      case "ArrowUp":
        e.preventDefault();
        moveHighlight(-1);
        break;
      case "Enter":
        e.preventDefault();
        if (
          highlightedIndex >= 0 &&
          filteredOptions[highlightedIndex] &&
          !filteredOptions[highlightedIndex].disabled
        ) {
          commitValue(filteredOptions[highlightedIndex]);
        }
        break;
      case "Escape":
        e.preventDefault();
        closeMenu(true);
        break;
      case "Tab":
        closeMenu(false);
        break;
    }
  }

  const describedBy =
    [error ? errorId : null, hint ? hintId : null].filter(Boolean).join(" ") ||
    undefined;

  const activeDescendant =
    open && highlightedIndex >= 0
      ? `${listboxId}-option-${highlightedIndex}`
      : undefined;

  return (
    <div ref={containerRef} className={`relative ${hideLabel ? "" : "space-y-1.5"}`}>
      {name ? <input type="hidden" name={name} value={currentValue} /> : null}

      <label
        htmlFor={triggerId}
        className={
          hideLabel
            ? "sr-only"
            : "block text-[var(--text-sm)] font-bold text-[var(--color-text-primary)]"
        }
      >
        {label}
      </label>

      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        role="combobox"
        disabled={disabled}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={listboxId}
        aria-activedescendant={activeDescendant}
        aria-invalid={Boolean(error)}
        aria-describedby={describedBy}
        aria-required={required}
        onClick={() => (open ? closeMenu(false) : openMenu(true))}
        onKeyDown={handleTriggerKeyDown}
        className={`flex w-full items-center justify-between gap-2 rounded-[var(--radius-control)] border bg-[var(--color-background)] text-left transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${
          compact
            ? "min-h-10 px-3 py-1.5 text-[var(--text-xs)] font-bold"
            : "min-h-11 px-3.5 py-2.5 text-[var(--text-sm)]"
        } ${
          error
            ? "border-[var(--color-danger-border)]"
            : open
              ? "border-[var(--color-focus)]"
              : "border-[var(--color-border-dark)]"
        } ${
          isPlaceholder
            ? "text-[var(--color-text-muted)]"
            : "text-[var(--color-text-primary)]"
        } ${className}`}
      >
        <span className="min-w-0 flex-1 truncate">{displayLabel}</span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-[var(--color-text-muted)] transition-transform ${
            open ? "rotate-180 text-[var(--color-brand-cyan)]" : ""
          }`}
          aria-hidden="true"
        />
      </button>

      {open ? (
        <div
          className={`absolute left-0 z-50 w-full min-w-[220px] rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-[var(--color-surface-dark)] ${
            flipUp ? "bottom-full mb-1.5" : "top-full mt-1.5"
          }`}
        >
          {showSearch ? (
            <div className="border-b border-[var(--color-border-dark)] p-2">
              <div className="relative flex items-center">
                <Search
                  className="pointer-events-none absolute left-3 h-4 w-4 text-[var(--color-text-muted)]"
                  aria-hidden="true"
                />
                <input
                  ref={searchInputRef}
                  type="text"
                  aria-label={`Search ${label}`}
                  placeholder="Search..."
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setHighlightedIndex(0);
                  }}
                  onKeyDown={handleSearchKeyDown}
                  className="min-h-10 w-full rounded-[var(--radius-sm)] border border-[var(--color-border-dark)] bg-[var(--color-background)] py-1.5 pl-9 pr-3 text-[var(--text-sm)] text-[var(--color-text-primary)] placeholder:text-[var(--color-disabled)]"
                />
              </div>
            </div>
          ) : null}

          <div
            id={listboxId}
            role="listbox"
            aria-label={label}
            className="overflow-y-auto p-1.5 scrollbar-thin"
            style={{ maxHeight: `${maxListHeight}px` }}
          >
            {filteredOptions.length === 0 ? (
              <p className="px-3 py-4 text-center text-[var(--text-sm)] text-[var(--color-text-muted)]">
                {parsedOptions.length === 0
                  ? "No options available."
                  : "No matching options."}
              </p>
            ) : (
              filteredOptions.map((opt, idx) => {
                const isSelected = opt.value === currentValue && opt.value !== "";
                const isHighlighted = idx === highlightedIndex;

                return (
                  <button
                    key={`${opt.value}-${idx}`}
                    ref={(el) => {
                      optionRefs.current[idx] = el;
                    }}
                    id={`${listboxId}-option-${idx}`}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    aria-disabled={opt.disabled}
                    disabled={opt.disabled}
                    onMouseEnter={() => {
                      if (!opt.disabled) setHighlightedIndex(idx);
                    }}
                    onClick={() => commitValue(opt)}
                    className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-[var(--radius-sm)] px-3 py-2 text-left text-[var(--text-sm)] transition-colors ${
                      opt.disabled
                        ? "cursor-not-allowed opacity-45 text-[var(--color-disabled)]"
                        : isHighlighted
                          ? "cursor-pointer bg-[var(--color-cyan-tint)] text-[var(--color-text-primary)]"
                          : "cursor-pointer text-[var(--color-text-primary)] hover:bg-[var(--color-cyan-tint)]"
                    } ${isSelected ? "font-bold text-[var(--color-brand-cyan)]" : ""}`}
                  >
                    <span className="min-w-0 flex-1 truncate">{opt.label}</span>
                    {isSelected ? (
                      <Check
                        className="h-4 w-4 shrink-0 text-[var(--color-brand-cyan)]"
                        aria-hidden="true"
                      />
                    ) : null}
                  </button>
                );
              })
            )}
          </div>
        </div>
      ) : null}

      {hint ? (
        <p
          id={hintId}
          className="text-[var(--text-xs)] text-[var(--color-text-muted)]"
        >
          {hint}
        </p>
      ) : null}
      {error ? (
        <p
          id={errorId}
          role="alert"
          className="text-[var(--text-xs)] font-bold text-[var(--color-danger-border)]"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}
