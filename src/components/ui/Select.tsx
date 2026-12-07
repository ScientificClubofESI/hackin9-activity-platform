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
import { ArrowLeft, Check, ChevronDown, Pencil, Search } from "lucide-react";

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export type SelectOtherValue =
  | { kind: "option"; value: string }
  | { kind: "other"; text: string };

interface SelectBaseProps {
  label: string;
  hint?: string;
  error?: string;
  id?: string;
  name?: string;
  className?: string;
  children?: ReactNode;
  options?: SelectOption[];
  disabled?: boolean;
  required?: boolean;
  placeholder?: string;
  hideLabel?: boolean;
  compact?: boolean;
  initialOpen?: boolean;
}

export interface SelectStandardProps extends SelectBaseProps {
  allowOther?: false;
  value?: string;
  defaultValue?: string;
  onChange?: (event: { target: { value: string } }) => void;
}

export interface SelectWithOtherProps extends SelectBaseProps {
  allowOther: true;
  otherLabel?: string;
  otherPlaceholder?: string;
  otherMaxLength?: number;
  otherValidate?: (value: string) => string | null | undefined;
  initialOtherEditing?: boolean;
  value?: SelectOtherValue;
  defaultValue?: SelectOtherValue;
  onChange?: (value: SelectOtherValue) => void;
}

export type SelectProps = SelectStandardProps | SelectWithOtherProps;

interface ListEntry extends SelectOption {
  isOtherTrigger?: boolean;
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
    if (
      !isValidElement<{
        value?: string | number;
        disabled?: boolean;
        children?: ReactNode;
      }>(child)
    ) {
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

/**
 * Custom accessible Select dropdown built on theme tokens.
 * When `allowOther` is enabled, selecting the "Other..." option replaces the select
 * in place with a text input (`dir="auto"`, live validation, "Back to list" reset,
 * and confirmed display with inline "Edit" & "Back to list" controls) whose value
 * is `{ kind: "option", value } | { kind: "other", text }`.
 * Keyboard & Screen Reader: input is announced as "Other, type a value"; Enter or blur
 * validates and confirms; Escape or "Back to list" restores the select without a value.
 */
function scheduleFrame(cb: () => void): void {
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(cb);
  }
}

export function Select(props: SelectProps) {
  const {
    label,
    hint,
    error,
    id,
    name,
    className = "",
    children,
    options,
    disabled = false,
    required = false,
    placeholder,
    hideLabel = false,
    compact = false,
    initialOpen = false,
  } = props;

  const isAllowOther = props.allowOther === true;
  const otherLabel = isAllowOther ? (props.otherLabel ?? "Other...") : "Other...";
  const otherPlaceholder = isAllowOther
    ? (props.otherPlaceholder ?? "Type a value...")
    : "Type a value...";
  const otherMaxLength = isAllowOther ? props.otherMaxLength : undefined;
  const otherValidate = isAllowOther ? props.otherValidate : undefined;
  const initialOtherEditing = isAllowOther
    ? Boolean(props.initialOtherEditing)
    : false;

  const generatedId = useId();
  const triggerId = id ?? generatedId;
  const listboxId = `${triggerId}-listbox`;
  const errorId = `${triggerId}-error`;
  const hintId = `${triggerId}-hint`;

  const parsedOptions = useMemo(() => {
    if (options) return options;
    return parseOptionsFromChildren(children);
  }, [options, children]);

  const [internalStandardValue, setInternalStandardValue] = useState<string>(
    !isAllowOther ? (props.defaultValue ?? "") : "",
  );
  const [internalOtherValue, setInternalOtherValue] =
    useState<SelectOtherValue>(() =>
      isAllowOther
        ? (props.defaultValue ?? { kind: "option", value: "" })
        : { kind: "option", value: "" },
    );

  const activeOtherValue: SelectOtherValue = useMemo(() => {
    if (isAllowOther) {
      return props.value ?? internalOtherValue;
    }
    return {
      kind: "option",
      value: props.value !== undefined ? props.value : internalStandardValue,
    };
  }, [isAllowOther, props.value, internalOtherValue, internalStandardValue]);

  const currentOptionValue =
    activeOtherValue.kind === "option" ? activeOtherValue.value : "";

  const [otherEditing, setOtherEditing] = useState<boolean>(
    initialOtherEditing,
  );
  const [draftText, setDraftText] = useState<string>(() =>
    isAllowOther && activeOtherValue.kind === "other"
      ? activeOtherValue.text
      : "",
  );
  const [inlineOtherError, setInlineOtherError] = useState<string | null>(null);

  const [open, setOpen] = useState(initialOpen);
  const [searchQuery, setSearchQuery] = useState("");
  const [highlightedIndex, setHighlightedIndex] = useState<number>(-1);
  const [flipUp, setFlipUp] = useState(false);
  const [maxListHeight, setMaxListHeight] = useState(256);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const otherInputRef = useRef<HTMLInputElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const typeAheadRef = useRef<{
    buffer: string;
    timer: ReturnType<typeof setTimeout> | null;
  }>({
    buffer: "",
    timer: null,
  });

  const listEntries = useMemo<ListEntry[]>(() => {
    const base: ListEntry[] = parsedOptions.map((o) => ({ ...o }));
    if (isAllowOther) {
      base.push({
        value: "__allow_other_trigger__",
        label: otherLabel,
        disabled: false,
        isOtherTrigger: true,
      });
    }
    return base;
  }, [parsedOptions, isAllowOther, otherLabel]);

  const showSearch = parsedOptions.length > 8;

  const filteredOptions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!showSearch || !q) return listEntries;
    return listEntries.filter(
      (opt) => opt.isOtherTrigger || opt.label.toLowerCase().includes(q),
    );
  }, [listEntries, searchQuery, showSearch]);

  const selectedOption = parsedOptions.find(
    (o) => o.value === currentOptionValue,
  );
  const emptyOption = parsedOptions.find((o) => o.value === "");
  const displayLabel =
    selectedOption && selectedOption.value !== ""
      ? selectedOption.label
      : placeholder ?? emptyOption?.label ?? "Select an option...";
  const isPlaceholder = !selectedOption || selectedOption.value === "";

  const runOtherValidation = useCallback(
    (raw: string): string | null => {
      if (otherValidate) {
        return otherValidate(raw) ?? null;
      }
      return raw.trim().length > 0 ? null : "Please enter a value.";
    },
    [otherValidate],
  );

  const emitOtherChange = useCallback(
    (next: SelectOtherValue) => {
      if (!isAllowOther) return;
      if (props.value === undefined) {
        setInternalOtherValue(next);
      }
      props.onChange?.(next);
    },
    [isAllowOther, props],
  );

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
      const selectedIdx = listEntries.findIndex(
        (o) =>
          !o.isOtherTrigger && o.value === currentOptionValue && !o.disabled,
      );
      const firstEnabledIdx = listEntries.findIndex((o) => !o.disabled);
      setHighlightedIndex(selectedIdx >= 0 ? selectedIdx : firstEnabledIdx);
      if (focusSearch && showSearch) {
        scheduleFrame(() => {
          searchInputRef.current?.focus();
        });
      }
    },
    [disabled, updatePanelPlacement, listEntries, currentOptionValue, showSearch],
  );

  const closeMenu = useCallback((returnFocus = false) => {
    setOpen(false);
    setSearchQuery("");
    setHighlightedIndex(-1);
    if (returnFocus) {
      scheduleFrame(() => {
        triggerRef.current?.focus();
      });
    }
  }, []);

  const commitEntry = useCallback(
    (entry: ListEntry) => {
      if (entry.disabled) return;
      if (entry.isOtherTrigger && isAllowOther) {
        setOpen(false);
        setSearchQuery("");
        setHighlightedIndex(-1);
        setInlineOtherError(null);
        setDraftText("");
        setOtherEditing(true);
        emitOtherChange({ kind: "other", text: "" });
        scheduleFrame(() => {
          otherInputRef.current?.focus();
        });
        return;
      }

      if (isAllowOther) {
        setInlineOtherError(null);
        setOtherEditing(false);
        setDraftText("");
        emitOtherChange({ kind: "option", value: entry.value });
        closeMenu(true);
        return;
      }

      if (props.value === undefined) {
        setInternalStandardValue(entry.value);
      }
      props.onChange?.({ target: { value: entry.value } });
      closeMenu(true);
    },
    [closeMenu, emitOtherChange, isAllowOther, props],
  );

  const handleBackToList = useCallback(() => {
    setInlineOtherError(null);
    setOtherEditing(false);
    setDraftText("");
    if (isAllowOther) {
      emitOtherChange({ kind: "option", value: "" });
    }
    scheduleFrame(() => {
      triggerRef.current?.focus();
    });
  }, [emitOtherChange, isAllowOther]);

  const confirmOtherDraft = useCallback(() => {
    if (!isAllowOther) return false;
    const err = runOtherValidation(draftText);
    if (err) {
      setInlineOtherError(err);
      emitOtherChange({ kind: "other", text: "" });
      return false;
    }
    const trimmed = draftText.trim();
    setInlineOtherError(null);
    setOtherEditing(false);
    setDraftText(trimmed);
    emitOtherChange({ kind: "other", text: trimmed });
    return true;
  }, [draftText, emitOtherChange, isAllowOther, runOtherValidation]);

  const handleReopenEdit = useCallback(() => {
    if (!isAllowOther || disabled) return;
    const currentText =
      activeOtherValue.kind === "other" ? activeOtherValue.text : draftText;
    setInlineOtherError(null);
    setDraftText(currentText);
    setOtherEditing(true);
    emitOtherChange({ kind: "other", text: "" });
    scheduleFrame(() => {
      otherInputRef.current?.focus();
    });
  }, [activeOtherValue, disabled, draftText, emitOtherChange, isAllowOther]);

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
          commitEntry(filteredOptions[highlightedIndex]);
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
          commitEntry(filteredOptions[highlightedIndex]);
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

  function handleOtherInputKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      e.preventDefault();
      confirmOtherDraft();
    } else if (e.key === "Escape") {
      e.preventDefault();
      handleBackToList();
    }
  }

  const showOtherInput = isAllowOther && otherEditing;
  const showOtherConfirmed =
    isAllowOther &&
    !otherEditing &&
    activeOtherValue.kind === "other" &&
    activeOtherValue.text.trim().length > 0;

  const displayedError = error ?? (isAllowOther ? inlineOtherError : null);
  const describedBy =
    [displayedError ? errorId : null, hint ? hintId : null]
      .filter(Boolean)
      .join(" ") || undefined;

  const activeDescendant =
    open && highlightedIndex >= 0
      ? `${listboxId}-option-${highlightedIndex}`
      : undefined;

  const hiddenValue =
    activeOtherValue.kind === "other"
      ? activeOtherValue.text
      : activeOtherValue.value;

  const controlSizing = compact
    ? "min-h-10 px-3 py-1.5 text-[var(--text-xs)] font-bold"
    : "min-h-11 px-3.5 py-2.5 text-[var(--text-sm)]";

  return (
    <div
      ref={containerRef}
      className={`relative ${hideLabel ? "" : "space-y-1.5"}`}
    >
      {name ? <input type="hidden" name={name} value={hiddenValue} /> : null}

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

      {showOtherInput ? (
        <div
          className={`flex w-full items-center gap-1.5 rounded-[var(--radius-control)] border bg-[var(--color-surface-control)] transition-colors ${
            compact ? "min-h-10 pl-3 pr-1.5" : "min-h-11 pl-3.5 pr-1.5"
          } ${
            displayedError
              ? "border-[var(--color-danger-border)]"
              : "border-[var(--color-border-dark)] focus-within:border-[var(--color-focus)]"
          } ${className}`}
        >
          <input
            ref={otherInputRef}
            id={triggerId}
            type="text"
            autoFocus
            dir="auto"
            disabled={disabled}
            placeholder={otherPlaceholder}
            maxLength={otherMaxLength}
            value={draftText}
            aria-label="Other, type a value"
            aria-invalid={Boolean(displayedError)}
            aria-describedby={describedBy}
            aria-required={required}
            onChange={(e) => {
              const next = e.target.value;
              setDraftText(next);
              const err = runOtherValidation(next);
              setInlineOtherError(err);
            }}
            onKeyDown={handleOtherInputKeyDown}
            onBlur={() => {
              confirmOtherDraft();
            }}
            className={`min-w-0 flex-1 bg-transparent text-[var(--color-text-primary)] placeholder:text-[var(--color-disabled)] focus:outline-none ${
              compact ? "text-[var(--text-xs)] font-bold" : "text-[var(--text-sm)]"
            }`}
          />
          <button
            type="button"
            aria-label="Back to list"
            title="Back to list"
            disabled={disabled}
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleBackToList}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-surface-dark)] px-2 text-[var(--text-xs)] font-bold text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)] cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            {!compact ? <span className="hidden sm:inline">Back to list</span> : null}
          </button>
        </div>
      ) : showOtherConfirmed ? (
        <div
          className={`flex w-full items-center justify-between gap-2 rounded-[var(--radius-control)] border bg-[var(--color-surface-control)] transition-colors ${
            compact ? "min-h-10 pl-3 pr-1.5" : "min-h-11 pl-3.5 pr-1.5"
          } ${
            displayedError
              ? "border-[var(--color-danger-border)]"
              : "border-[var(--color-border-dark)]"
          } ${className}`}
        >
          <span
            id={triggerId}
            dir="auto"
            className={`min-w-0 flex-1 truncate text-[var(--color-text-primary)] ${
              compact ? "text-[var(--text-xs)] font-bold" : "text-[var(--text-sm)]"
            }`}
          >
            {activeOtherValue.kind === "other" ? activeOtherValue.text : ""}
          </span>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              aria-label="Edit"
              title="Edit"
              disabled={disabled}
              onClick={handleReopenEdit}
              className="inline-flex h-8 w-8 items-center justify-center rounded-[var(--radius-sm)] text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)] cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="Back to list"
              title="Back to list"
              disabled={disabled}
              onClick={handleBackToList}
              className="inline-flex h-8 items-center gap-1 rounded-[var(--radius-sm)] border border-[var(--color-border-dark)] bg-[var(--color-surface-dark)] px-2 text-[var(--text-xs)] font-bold text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)] cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              {!compact ? <span className="hidden sm:inline">Back to list</span> : null}
            </button>
          </div>
        </div>
      ) : (
        <>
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
            aria-invalid={Boolean(displayedError)}
            aria-describedby={describedBy}
            aria-required={required}
            onClick={() => (open ? closeMenu(false) : openMenu(true))}
            onKeyDown={handleTriggerKeyDown}
            className={`flex w-full items-center justify-between gap-2 rounded-[var(--radius-control)] border bg-[var(--color-surface-control)] text-left transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${controlSizing} ${
              displayedError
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
              className={`absolute left-0 z-50 w-full min-w-[220px] rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-[var(--color-surface-elevated)] shadow-[var(--shadow-elevated)] backdrop-blur-xl ${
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
                      className="min-h-10 w-full rounded-[var(--radius-sm)] border border-[var(--color-border-dark)] bg-[var(--color-surface-control)] py-1.5 pl-9 pr-3 text-[var(--text-sm)] text-[var(--color-text-primary)] placeholder:text-[var(--color-disabled)]"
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
                    const isSelected =
                      !opt.isOtherTrigger &&
                      opt.value === currentOptionValue &&
                      opt.value !== "";
                    const isHighlighted = idx === highlightedIndex;

                    return (
                      <div
                        key={`${opt.value}-${idx}`}
                        className={
                          opt.isOtherTrigger && idx > 0
                            ? "mt-1 border-t border-[var(--color-border-dark)] pt-1"
                            : ""
                        }
                      >
                        <button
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
                          onClick={() => commitEntry(opt)}
                          className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-[var(--radius-sm)] px-3 py-2 text-left text-[var(--text-sm)] transition-colors ${
                            opt.disabled
                              ? "cursor-not-allowed opacity-45 text-[var(--color-disabled)]"
                              : isHighlighted
                                ? "cursor-pointer bg-[var(--color-cyan-tint)] text-[var(--color-text-primary)]"
                                : "cursor-pointer text-[var(--color-text-primary)] hover:bg-[var(--color-cyan-tint)]"
                          } ${isSelected ? "font-bold text-[var(--color-brand-cyan)]" : ""}`}
                        >
                          <span className="min-w-0 flex-1 truncate">
                            {opt.label}
                          </span>
                          {isSelected ? (
                            <Check
                              className="h-4 w-4 shrink-0 text-[var(--color-brand-cyan)]"
                              aria-hidden="true"
                            />
                          ) : null}
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          ) : null}
        </>
      )}

      {hint ? (
        <p
          id={hintId}
          className="text-[var(--text-xs)] text-[var(--color-text-muted)]"
        >
          {hint}
        </p>
      ) : null}
      {displayedError ? (
        <p
          id={errorId}
          role="alert"
          className="text-[var(--text-xs)] font-bold text-[var(--color-danger-border)]"
        >
          {displayedError}
        </p>
      ) : null}
    </div>
  );
}
