"use client";

import { useState, type ReactNode } from "react";

export interface TabItem {
  id: string;
  label: string;
  content: ReactNode;
}

export interface TabsProps {
  items: TabItem[];
  value?: string;
  onChange?: (id: string) => void;
  ariaLabel?: string;
}

export function Tabs({
  items,
  value,
  onChange,
  ariaLabel = "Sections",
}: TabsProps) {
  const [internalId, setInternalId] = useState<string>(items[0]?.id ?? "");
  const activeId = value ?? internalId;
  const activeItem = items.find((i) => i.id === activeId) ?? items[0];

  function selectTab(id: string) {
    if (value === undefined) setInternalId(id);
    onChange?.(id);
  }

  return (
    <div className="space-y-4">
      <div
        role="tablist"
        aria-label={ariaLabel}
        className="flex flex-wrap gap-1.5 rounded-[var(--radius-md)] border border-[var(--color-border-dark)] bg-[var(--color-surface-control)] p-1.5"
      >
        {items.map((item) => {
          const selected = item.id === activeItem?.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => selectTab(item.id)}
              className={`min-h-10 rounded-[var(--radius-sm)] px-3.5 py-2 text-[var(--text-sm)] font-bold transition-colors cursor-pointer ${
                selected
                  ? "bg-[var(--color-brand-cyan)] [background-image:var(--gradient-cta)] text-[var(--color-text-dark)] shadow-[var(--shadow-cyan-glow)]"
                  : "text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)]"
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {activeItem ? <div role="tabpanel">{activeItem.content}</div> : null}
    </div>
  );
}
