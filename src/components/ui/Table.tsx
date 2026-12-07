"use client";

import { Fragment, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";

export interface TableColumn<T> {
  key: string;
  header: string;
  align?: "left" | "right";
  cell: (row: T) => ReactNode;
  headerClassName?: string;
  cellClassName?: string;
}

export interface TableProps<T> {
  columns: TableColumn<T>[];
  rows: T[];
  getRowKey: (row: T) => string | number;
  renderExpandedRow?: (row: T) => ReactNode;
  expandedKeys?: Set<string | number>;
  onToggleExpand?: (key: string | number) => void;
  expandLabel?: string;
  bigScreen?: boolean;
  caption?: string;
}

export function Table<T>({
  columns,
  rows,
  getRowKey,
  renderExpandedRow,
  expandedKeys: controlledExpandedKeys,
  onToggleExpand,
  expandLabel = "Toggle row details",
  bigScreen = false,
  caption,
}: TableProps<T>) {
  const [expandedKeys, setExpandedKeys] = useState<Set<string | number>>(
    () => new Set(),
  );

  function toggleRow(key: string | number) {
    if (onToggleExpand) {
      onToggleExpand(key);
      return;
    }
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  const activeExpandedKeys = controlledExpandedKeys ?? expandedKeys;

  const colSpan = columns.length + (renderExpandedRow ? 1 : 0);

  return (
    <div className="overflow-x-auto lg:overflow-x-visible rounded-[var(--radius-control)] border border-[var(--color-border-dark)] bg-[var(--color-surface-dark)] shadow-[var(--shadow-card)] backdrop-blur-md scrollbar-thin">
      <table className="w-full border-collapse text-left">
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        <thead className="sticky top-0 z-10">
          <tr className="border-b border-[var(--color-border-dark)] bg-[var(--color-surface-control)] text-[var(--text-xs)] font-bold uppercase tracking-wider text-[var(--color-text-muted)]">
            {renderExpandedRow ? (
              <th className="w-11 px-3 py-3">
                <span className="sr-only">{expandLabel}</span>
              </th>
            ) : null}
            {columns.map((col) => (
              <th
                key={col.key}
                className={`px-4 py-3 ${
                  col.align === "right" ? "text-right" : "text-left"
                } ${col.headerClassName ?? ""}`}
              >
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--color-border-dark)]">
          {rows.map((row) => {
            const key = getRowKey(row);
            const isExpanded = Boolean(
              renderExpandedRow && activeExpandedKeys.has(key),
            );

            return (
              <Fragment key={key}>
                <tr
                  className={`transition-colors hover:bg-[var(--color-surface-hover)] ${
                    bigScreen
                      ? "text-[var(--text-lg)] sm:text-[var(--text-2xl)]"
                      : "text-[var(--text-sm)] sm:text-[var(--text-base)]"
                  }`}
                >
                  {renderExpandedRow ? (
                    <td className="px-2 py-2.5 align-middle">
                      <button
                        type="button"
                        aria-expanded={isExpanded}
                        aria-label={expandLabel}
                        onClick={() => toggleRow(key)}
                        className="inline-flex h-10 w-10 items-center justify-center rounded-[var(--radius-sm)] text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)] cursor-pointer"
                      >
                        {isExpanded ? (
                          <ChevronDown className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <ChevronRight className="h-4 w-4" aria-hidden="true" />
                        )}
                      </button>
                    </td>
                  ) : null}

                  {columns.map((col) => (
                    <td
                      key={col.key}
                      className={`px-4 ${bigScreen ? "py-4" : "py-3"} ${
                        col.align === "right" ? "text-right" : "text-left"
                      } ${col.cellClassName ?? ""}`}
                    >
                      {col.cell(row)}
                    </td>
                  ))}
                </tr>

                {renderExpandedRow && isExpanded ? (
                  <tr className="bg-[var(--color-surface-control)]">
                    <td colSpan={colSpan} className="px-4 py-3 text-[var(--text-sm)]">
                      {renderExpandedRow(row)}
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
