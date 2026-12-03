"use client";

import type { ReactNode } from "react";
import { Lock } from "lucide-react";
import {
  Alert,
  Badge,
  EmptyState,
  Table,
  type TableColumn,
} from "@/components/ui";
import { UI_TEXT } from "@/lib/i18n";

export interface TeamActivityRowBase {
  teamNumber: number;
  teamName: string;
}

export interface TeamActivityTableProps<T extends TeamActivityRowBase> {
  rows: T[];
  columns: TableColumn<T>[];
  renderExpandedRow?: (row: T) => ReactNode;
  expandedKeys?: Set<string | number>;
  onToggleExpand?: (key: string | number) => void;
  readOnly?: boolean;
  caption?: string;
}

export function TeamActivityTable<T extends TeamActivityRowBase>({
  rows,
  columns,
  renderExpandedRow,
  expandedKeys,
  onToggleExpand,
  readOnly = false,
  caption,
}: TeamActivityTableProps<T>) {
  return (
    <div className="space-y-3">
      {readOnly ? (
        <Alert variant="warning">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="closed">
              <Lock className="h-3 w-3" aria-hidden="true" />
              <span>Read-only</span>
            </Badge>
            <span>{UI_TEXT.tech.activities.readOnlyNotice}</span>
          </div>
        </Alert>
      ) : null}

      {rows.length === 0 ? (
        <EmptyState title={UI_TEXT.common.noData} />
      ) : (
        <Table<T>
          rows={rows}
          columns={columns}
          getRowKey={(row) => row.teamNumber}
          renderExpandedRow={renderExpandedRow}
          expandedKeys={expandedKeys}
          onToggleExpand={onToggleExpand}
          caption={caption}
        />
      )}
    </div>
  );
}
