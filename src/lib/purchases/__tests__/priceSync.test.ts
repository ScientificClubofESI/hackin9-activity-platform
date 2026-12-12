import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const stateSlots: { value: unknown } = {
  value: {
    slotPrice: 45,
    tiers: [
      { added_seconds: 30, total_cost: 10 },
      { added_seconds: 60, total_cost: 22 },
      { added_seconds: 90, total_cost: 36 },
      { added_seconds: 120, total_cost: 52 },
    ],
  },
};

vi.mock("@/lib/db/pg", () => ({
  withPgQuery: async <T>(fn: (db: { query: <R>(sql: string) => Promise<{ rows: R[]; rowCount: number }> }) => Promise<T>) => {
    const db = {
      async query<R>() {
        const current = stateSlots.value as {
          slotPrice: number | null;
          tiers: Array<{ added_seconds: number; total_cost: number }>;
        };
        const settingsRows: Array<{ key: string; value: unknown }> = [
          { key: "slot_purchases_status", value: "open" },
          { key: "time_purchases_status", value: "open" },
          { key: "slot_draw_done", value: false },
        ];
        if (current.slotPrice !== null) {
          settingsRows.push({
            key: "config:offers",
            value: { presentation_slot: { price: current.slotPrice } },
          });
        }
        return {
          rows: [
            {
              settings: settingsRows,
              teams: [{ number: 1, name: "Team Alpha" }],
              balances: [{ team_number: 1, balance: 80 }],
              slots: [
                {
                  number: 1,
                  start_time: "10:00",
                  team_number: null,
                  origin: null,
                  assigned_at: null,
                },
              ],
              tiers: current.tiers,
              presentations: [],
            },
          ] as unknown as R[],
          rowCount: 1,
        };
      },
    };
    return fn(db);
  },
  withPgTransaction: vi.fn(),
}));

let configSlotPriceMock = 45;
vi.mock("@/lib/config/loader", () => ({
  getConfig: vi.fn(() => ({
    offers: {
      presentation_slot: {
        price: configSlotPriceMock,
      },
    },
  })),
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    [key: string]: unknown;
  }) => React.createElement("a", { href, ...rest }, children),
}));

vi.mock("@/components/tech/OrganizerContext", () => ({
  useOrganizer: () => ({ organizer: "Hamza", setOrganizer: vi.fn() }),
}));

vi.mock("@/lib/supabase/client", () => ({
  getSupabaseBrowserClient: () => {
    const channelObj = {
      on: () => channelObj,
      subscribe: () => channelObj,
    };
    return {
      channel: () => channelObj,
      removeChannel: vi.fn(),
    };
  },
}));

import { PurchasesView } from "@/components/tech/PurchasesView";
import { getPurchasesSnapshot } from "../service";
import { resolveSlotPriceFromSettings } from "../purchasesState";

describe("purchases single source of truth & UI pricing", () => {
  beforeEach(() => {
    stateSlots.value = {
      slotPrice: 45,
      tiers: [
        { added_seconds: 30, total_cost: 10 },
        { added_seconds: 60, total_cost: 22 },
        { added_seconds: 90, total_cost: 36 },
        { added_seconds: 120, total_cost: 52 },
      ],
    };
    configSlotPriceMock = 45;
  });

  it("reflects changed DB config:offers slotPrice and extra_time_tiers immediately in getPurchasesSnapshot", async () => {
    const before = await getPurchasesSnapshot();
    expect(before.slotPrice).toBe(45);
    expect(before.tiers.map((t) => t.totalCost)).toEqual([10, 22, 36, 52]);

    // Simulate updated DB values after npm run import:config (even if a stale config cache would differ)
    stateSlots.value = {
      slotPrice: 25,
      tiers: [
        { added_seconds: 30, total_cost: 12 },
        { added_seconds: 60, total_cost: 17 },
        { added_seconds: 90, total_cost: 20 },
        { added_seconds: 120, total_cost: 25 },
      ],
    };

    const after = await getPurchasesSnapshot();
    expect(after.slotPrice).toBe(25);
    expect(after.tiers).toEqual([
      { addedSeconds: 30, totalCost: 12 },
      { addedSeconds: 60, totalCost: 17 },
      { addedSeconds: 90, totalCost: 20 },
      { addedSeconds: 120, totalCost: 25 },
    ]);

    // If settings['config:offers'] is missing in a partial environment, fallback uses fresh config.json
    stateSlots.value = {
      slotPrice: null,
      tiers: [{ added_seconds: 30, total_cost: 12 }],
    };
    configSlotPriceMock = 25;
    const fromFreshConfig = await getPurchasesSnapshot();
    expect(fromFreshConfig.slotPrice).toBe(25);

    // Throws explicitly when neither DB settings nor caller fallback provides a price (no hardcoded fallback)
    expect(() => resolveSlotPriceFromSettings(null, undefined)).toThrow(
      /not configured/i,
    );
  });

  it("renders PurchasesView banners, button labels, and tiers strictly from API snapshot without hardcoded fallbacks", async () => {
    stateSlots.value = {
      slotPrice: 25,
      tiers: [
        { added_seconds: 30, total_cost: 12 },
        { added_seconds: 60, total_cost: 17 },
        { added_seconds: 90, total_cost: 20 },
        { added_seconds: 120, total_cost: 25 },
      ],
    };

    const snapshot = await getPurchasesSnapshot();
    const html = renderToStaticMarkup(
      React.createElement(PurchasesView, {
        initialSnapshot: snapshot,
        currencyShort: "HP",
      }),
    );

    expect(html).toContain("Price: 25 HP per slot");
    expect(html).toContain("Buy slot (25 HP)");
    expect(html).not.toContain("45 HP");

    const customHtml = renderToStaticMarkup(
      React.createElement(PurchasesView, {
        initialSnapshot: {
          ...snapshot,
          slotPrice: 31,
          tiers: [{ addedSeconds: 30, totalCost: 14 }],
        },
        currencyShort: "HP",
      }),
    );
    expect(customHtml).toContain("Price: 31 HP per slot");
    expect(customHtml).toContain("Buy slot (31 HP)");
    expect(customHtml).not.toContain("25 HP per slot");

    // Verify PurchasesView.tsx source contains zero hardcoded offer price literals
    const uiSource = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/tech/PurchasesView.tsx"),
      "utf8",
    );
    expect(uiSource).not.toMatch(/\b(45|52|36|22)\b/);
  });
});
