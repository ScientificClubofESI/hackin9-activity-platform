import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ORGANIZER_STORAGE_KEY,
  OrganizerProvider,
  useOrganizer,
} from "@/components/tech/OrganizerContext";

function DisplayOrganizer() {
  const { organizer } = useOrganizer();
  return React.createElement("span", null, organizer || "Select organizer...");
}

describe("OrganizerProvider SSR hydration safety", () => {
  const originalWindow = globalThis.window;

  afterEach(() => {
    globalThis.window = originalWindow;
  });

  it("ignores localStorage during initial render so client hydration matches SSR output", () => {
    const getItemSpy = vi.fn(() => "Dalila");
    globalThis.window = {
      localStorage: {
        getItem: getItemSpy,
        setItem: vi.fn(),
        removeItem: vi.fn(),
      },
    } as unknown as Window & typeof globalThis;

    const OrgProvider = OrganizerProvider as React.ComponentType<{
      organizers: string[];
      initialOrganizer: string;
    }>;

    const html = renderToStaticMarkup(
      React.createElement(
        OrgProvider,
        {
          organizers: ["Dalila", "Yacine"],
          initialOrganizer: "",
        },
        React.createElement(DisplayOrganizer),
      ),
    );

    expect(html).toContain("Select organizer...");
    expect(html).not.toContain("Dalila");
    expect(getItemSpy).not.toHaveBeenCalled();
    expect(ORGANIZER_STORAGE_KEY).toBe("hackin_organizer");
  });
});
