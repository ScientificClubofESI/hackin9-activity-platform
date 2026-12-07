"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  MessageSquare,
  Presentation,
  SlidersHorizontal,
  Star,
} from "lucide-react";

const NAV_ITEMS = [
  {
    href: "/tech/evaluations",
    label: "Presentation Control",
    icon: SlidersHorizontal,
  },
  {
    href: "/tech/evaluations/rate",
    label: "Evaluate",
    icon: Star,
  },
  {
    href: "/tech/evaluations/live",
    label: "Received Evaluations",
    icon: MessageSquare,
  },
  {
    href: "/tech/evaluations/present",
    label: "Juror Mode",
    icon: Presentation,
  },
];

export function EvaluationsNav() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Evaluation views"
      className="flex flex-wrap gap-2 rounded-[var(--radius-md)] border border-[var(--color-border-dark)] bg-[var(--color-surface-control)] p-1.5"
    >
      {NAV_ITEMS.map((item) => {
        const Icon = item.icon;
        const active = pathname === item.href;
        return (
          <Link
            key={item.href}
            href={item.href}
            className={`inline-flex min-h-11 items-center gap-2 rounded-[var(--radius-sm)] px-3.5 py-2 text-[var(--text-sm)] font-bold transition-colors ${
              active
                ? "bg-[var(--color-brand-cyan)] [background-image:var(--gradient-cta)] text-[var(--color-text-dark)] shadow-[var(--shadow-cyan-glow)]"
                : "text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)]"
            }`}
          >
            <Icon className="h-4 w-4" aria-hidden="true" />
            <span>{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
